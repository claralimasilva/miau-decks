'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { test } = require('node:test');
const { DeckSync, MiauAccount } = new Function(
    ['deck-sync.js', 'miau-account.js'].map(file => fs.readFileSync(require.resolve('../src/' + file), 'utf8'))
        .join('\n') + '\nreturn { DeckSync, MiauAccount };',
)();
const fixture = require('./fixtures/deck-sync-v1.json');
const deck = () => structuredClone(fixture.decks[0]);
const id = fixture.decks[0].id;
const issuer = 'https://issuer.invalid';
const redirect = 'https://extension.invalid/return';
const generation = randomUUID();
const consentEpoch = '1';
const clone = structuredClone;
const json = (body, status = 200) => Response.json(body, { status });

function sharedWriter() {
    const queues = new Map();
    return (scope, work) => {
        const key = JSON.stringify(scope);
        const job = (queues.get(key) ?? Promise.resolve()).then(work);
        const tail = job.catch(() => {});
        queues.set(key, tail);
        void tail.then(() => {
            if (queues.get(key) === tail) queues.delete(key);
        });
        return job;
    };
}

function storage(map = new Map(), withWriter = sharedWriter()) {
    const key = scope => JSON.stringify(scope);
    return {
        withWriter,
        read: scope => clone(map.get(key(scope))),
        write: (scope, data) => map.set(key(scope), clone(data)),
    };
}

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}

function accountOptions(service, overrides = {}) {
    return {
        issuer, clientId: 'decks-test', redirect, publishableKey: 'synthetic',
        request: service.request,
        launch: url => redirect + '?code=alice&state=' + new URL(url).searchParams.get('state'),
        ...overrides,
    };
}

// Synthetic HTTP request/response server, deliberately independent of the
// synchronizer's CAS, identity and receipt code. No outbound network.
function server() {
    const people = new Map();
    let dropReply = false;
    const createSpace = () => ({ decks: new Map(), ops: new Map(), log: [], cursor: 9007199254740993n });
    async function request(url, init) {
        const req = new Request(url, init);
        assert.equal(new URL(req.url).origin, issuer);
        const path = new URL(req.url).pathname;
        const token = req.headers.get('authorization')?.slice(7);
        if (path === '/auth/v1/oauth/token') {
            const form = await req.formData();
            assert.equal(form.get('client_id'), 'decks-test');
            const owner = form.get('grant_type') === 'authorization_code'
                ? form.get('code') : form.get('refresh_token')?.split(':')[1];
            if (!['alice', 'bob'].includes(owner)) return json({}, 400);
            if (form.get('grant_type') === 'authorization_code') {
                assert.equal(form.get('redirect_uri'), redirect);
                assert.equal(form.get('code_verifier').length, 43);
            }
            return json({ access_token: owner, refresh_token: 'refresh:' + owner,
                token_type: 'bearer', expires_in: 3600 });
        }
        if (!['alice', 'bob'].includes(token)) return json({}, 403);
        if (path === '/auth/v1/oauth/userinfo') {
            return json({ sub: token, email: token + '@example.invalid', email_verified: true });
        }
        if (path === '/auth/v1/logout') {
            assert.equal(new URL(req.url).searchParams.get('scope'), 'local');
            return new Response(null, { status: 204 });
        }
        const body = await req.json();
        if (body.schema !== 1 || body.generation !== generation || body.consentEpoch !== consentEpoch) {
            return json({ code: 'resync_required' }, 409);
        }
        assert.equal(body.account, undefined);
        if (!people.has(token)) people.set(token, createSpace());
        const space = people.get(token);
        const envelope = { schema: 1, generation, consentEpoch };
        if (path.endsWith('/deck_sync_v1_pull')) {
            const available = space.log.filter(change => BigInt(change.cursor) > BigInt(body.cursor));
            const changes = available.slice(0, body.limit);
            return json({ ...envelope, changes, hasMore: available.length > changes.length,
                nextCursor: changes.at(-1)?.cursor ?? body.cursor });
        }
        assert.equal(path, '/rest/v1/rpc/deck_sync_v1_commit');
        const replay = space.ops.get(body.opId);
        if (replay) {
            return replay.payload === JSON.stringify(body) ? json(replay.receipt) : json({ code: 'op_reused' }, 409);
        }
        const previous = space.decks.get(body.deckId);
        if (body.expectedRevision !== (previous?.revision ?? '0')) {
            return json({ code: 'revision_conflict', revision: previous?.revision ?? '0' }, 409);
        }
        const change = {
            cursor: String(space.cursor + 1n), deckId: body.deckId,
            revision: String(BigInt(body.expectedRevision) + 1n), deleted: previous?.deleted ?? false,
            deck: clone(previous?.deck ?? null), rowTombstones: clone(previous?.rowTombstones ?? []),
        };
        for (const op of body.changes) {
            if (change.deleted) return json({ code: 'tombstoned_identity' }, 409);
            switch (op.type) {
                case 'create':
                    assert.equal(body.changes.length, 1);
                    assert.equal(body.expectedRevision, '0');
                    change.deck = { id: body.deckId, name: op.name, rows: op.rows };
                    break;
                case 'rename':
                    change.deck.name = op.name;
                    break;
                case 'putRow': {
                    if (change.rowTombstones.includes(op.row.id)) return json({ code: 'tombstoned_identity' }, 409);
                    const index = change.deck.rows.findIndex(row => row.id === op.row.id);
                    if (index < 0) change.deck.rows.push(op.row);
                    else change.deck.rows[index] = op.row;
                    break;
                }
                case 'removeRow':
                    change.deck.rows = change.deck.rows.filter(row => row.id !== op.rowId);
                    change.rowTombstones.push(op.rowId);
                    break;
                case 'delete':
                    assert.equal(body.changes.length, 1);
                    change.deleted = true;
                    change.deck = null;
                    break;
                default:
                    assert.fail('Unknown commit operation');
            }
        }
        const receipt = { ...envelope, opId: body.opId, deckId: body.deckId,
            cursor: change.cursor, revision: change.revision, status: 'committed' };
        space.cursor++;
        space.decks.set(body.deckId, change);
        space.log.push(change);
        space.ops.set(body.opId, { payload: JSON.stringify(body), receipt });
        if (dropReply) {
            dropReply = false;
            throw Object.assign(new Error('synthetic connection lost after commit'), { code: 'offline' });
        }
        return json(receipt);
    }
    function rpc(owner) {
        return async (name, body) => {
            const response = await request(issuer + '/rest/v1/rpc/' + name, {
                method: 'POST', headers: { Authorization: 'Bearer ' + owner }, body: JSON.stringify(body),
            });
            const value = await response.json();
            if (!response.ok) throw Object.assign(new Error(value.code ?? 'unauthorized'), value);
            return value;
        };
    }
    return { request, rpc, people, dropReply: () => { dropReply = true; } };
}

function journal(service, account = 'alice', options = {}) {
    return DeckSync.createJournal({
        account, generation, consentEpoch, storage: storage(),
        rpc: service.rpc(account), isCurrent: () => true, ...options,
    });
}

test('SDK fixture round-trip, strict fields and stable IDs without changing a legacy deck', () => {
    assert.deepEqual(DeckSync.validatePortable(JSON.parse(JSON.stringify(fixture))), fixture);
    const legacy = { id: 'legacy', name: 'Sintético', cards: [{ name: 'Fictícia 🐈', count: 1,
        note: 'linha\n2', mypSecret: 'synthetic' }], settings: { reef: 'synthetic' } };
    const migrated = DeckSync.identifyLocal(legacy);
    assert.deepEqual(DeckSync.identifyLocal(migrated), migrated);
    assert.equal(legacy.syncId, undefined);
    migrated.cards[0].board = 'Commander';
    assert.equal(DeckSync.projectLocal(migrated).rows[0].id, migrated.cards[0].syncId);
    assert.doesNotMatch(JSON.stringify(DeckSync.projectLocal(migrated)), /synthetic|mypSecret|reef/);
    for (const patch of [{ token: 'secret' }, { note: '\uD800' }, { note: '\u0081' },
        { functions: ['draw', 'draw'] }, { printingRef: { set: 'aa', lang: 'en', number: '../1' } }]) {
        const data = clone(fixture);
        Object.assign(data.decks[0].rows[0], patch);
        assert.throws(() => DeckSync.validatePortable(data), /invalid_data/);
    }
    const ambiguous = clone(fixture);
    ambiguous.decks[0].rows.push({ ...ambiguous.decks[0].rows[1], id: randomUUID() });
    assert.equal(DeckSync.validatePortable(ambiguous).decks[0].rows.length, 4);
    assert.throws(() => DeckSync.identifyLocal({ ...legacy, cards: [{ name: 'Arte', count: 1,
        preferredArt: { oracleId: randomUUID(), printingId: randomUUID() } }] }), /unverified_art/);
});

test('restart offline, replay after lost response, frozen op and high precision cursor', async t => {
    const service = server();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miau-decks-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = scope => path.join(dir, createHash('sha256').update(JSON.stringify(scope)).digest('hex'));
    const disk = {
        withWriter: sharedWriter(),
        read(scope) {
            const key = file(scope);
            return fs.existsSync(key) ? JSON.parse(fs.readFileSync(key)) : undefined;
        },
        write(scope, data) {
            const key = file(scope);
            fs.writeFileSync(key + '.new', JSON.stringify(data));
            fs.renameSync(key + '.new', key);
        },
    };
    const first = journal(service, 'alice', { storage: disk });
    await first.stage(deck());
    service.dropReply();
    await assert.rejects(first.push(id), { code: 'offline' });
    const pending = (await first.snapshot()).entries[id].pending;
    const restart = journal(service, 'alice', { storage: disk });
    await restart.stage({ ...deck(), name: 'Editado offline' });
    assert.deepEqual((await restart.snapshot()).entries[id].pending, pending);
    await assert.rejects(restart.pull(), /retry_pending/);
    assert.equal(await restart.push(id), 'committed');
    assert.equal(service.people.get('alice').log.length, 1);
    assert.equal(await restart.push(id), 'committed');
    await restart.pull();
    assert.equal((await restart.snapshot()).cursor, '9007199254740995');
    assert.equal(service.people.get('alice').decks.get(id).deck.name, 'Editado offline');
    await assert.rejects(service.rpc('alice')('deck_sync_v1_commit', {
        ...pending.request, changes: [{ type: 'rename', name: 'Outro' }],
    }), /op_reused/);
    assert.equal((await journal(service, 'bob', { storage: disk }).snapshot()).cursor, '0');
});

test('two clients, explicit selection, disjoint CAS rebase and preserved conflicting notes', async () => {
    const service = server();
    const a = journal(service);
    const b = journal(service);
    await a.stage(deck());
    await a.push(id);
    await b.pull();
    assert.deepEqual((await b.snapshot()).entries, {});
    await assert.rejects(b.stage(deck()), /unlinked_remote/);
    await b.selectRemote(id);
    await a.stage({ ...deck(), name: 'Nome novo' });
    await a.push(id);
    const edited = deck();
    edited.rows[1].note = 'B';
    await b.stage(edited);
    assert.equal(await b.push(id), 'pull_required');
    await b.pull();
    assert.equal((await b.snapshot()).entries[id].local.name, 'Nome novo');
    await b.push(id);
    await a.pull();
    const left = (await a.snapshot()).entries[id].local;
    const right = clone(left);
    left.rows[1].note = 'A concorrente';
    right.rows[1].note = 'B concorrente';
    await a.stage(left);
    await b.stage(right);
    await a.push(id);
    await b.push(id);
    await b.pull();
    const conflict = (await b.snapshot()).entries[id].conflict;
    assert.equal(conflict.base.rows[1].note, 'B');
    assert.equal(conflict.local.rows[1].note, 'B concorrente');
    assert.equal(conflict.remote.deck.rows[1].note, 'A concorrente');
    await assert.rejects(b.push(id), /resolve_conflict/);
    await b.resolve(id, 'local');
    await b.push(id);
    assert.equal((await b.snapshot()).entries[id].resolved.length, 1);
});

test('tombstones, scoped sessions and invalid pull pages preserve committed local data', async () => {
    const service = server();
    const a = journal(service);
    const disk = storage();
    let current = true;
    const b = journal(service, 'alice', { storage: disk, isCurrent: () => current });
    await a.stage(deck());
    await a.push(id);
    await b.pull();
    await b.selectRemote(id);
    const smaller = deck();
    smaller.rows.pop();
    await a.stage(smaller);
    await a.push(id);
    await b.pull();
    await assert.rejects(b.stage(deck()), /tombstoned_identity/);
    await b.stage({ ...smaller, name: 'Edição local' });
    await a.deleteRemote(id);
    await a.push(id);
    await b.pull();
    await assert.rejects(b.resolve(id, 'local'), /tombstoned_identity/);
    const version = await b.snapshot();
    assert.equal(version.entries[id].conflict.local.name, 'Edição local');
    const invalid = journal(service, 'alice', { storage: disk, rpc: async () => ({
        schema: 1, generation, consentEpoch, hasMore: false, nextCursor: '999999', changes: [],
    }) });
    await assert.rejects(invalid.pull(), /invalid_data/);
    assert.deepEqual(await b.snapshot(), version);
    const stale = journal(service, 'alice', { storage: disk, isCurrent: () => current,
        rpc: async () => { current = false; return {}; } });
    await assert.rejects(stale.pull(), /session_changed/);
    current = true;
    assert.deepEqual(await b.snapshot(), version);
    await b.resolve(id, 'remote');
    await assert.rejects(b.stage(deck()), /resolve_conflict/);
});

test('official OAuth protocol with PKCE and platform stores, optional login and local logout', async () => {
    const service = server();
    const values = new Map();
    const secrets = { getSecret: key => values.get(key), setSecret: (key, value) => values.set(key, value) };
    const browser = {
        get: async key => ({ [key]: values.get('browser:' + key) }),
        set: async entries => Object.entries(entries).forEach(([key, value]) => values.set('browser:' + key, value)),
        remove: async key => values.delete('browser:' + key),
    };
    let challenge;
    const requested = [];
    const request = (url, options) => {
        requested.push(url.pathname);
        if (url.pathname.endsWith('/oauth/token') && options.body.get('code_verifier')) {
            assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), challenge);
        }
        assert.equal(options.redirect, 'error');
        assert.equal(options.credentials, 'omit');
        return service.request(url, options);
    };
    const baseOptions = { issuer, clientId: 'decks-test', redirect, publishableKey: 'synthetic', request };
    for (const session of [MiauAccount.obsidianStorage(secrets), MiauAccount.chromiumStorage(browser)]) {
        const launch = url => {
            const auth = new URL(url);
            assert.equal(auth.pathname, '/auth/v1/oauth/authorize');
            assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
            challenge = auth.searchParams.get('code_challenge');
            return redirect + '?code=alice&state=' + auth.searchParams.get('state');
        };
        const account = MiauAccount.create({ ...baseOptions, storage: session, launch });
        assert.equal(await account.status(), null);
        assert.equal((await account.signIn()).owner, 'alice');
        assert.deepEqual(Object.keys(await session.read()).sort(), ['clientId', 'owner', 'refresh']);
        const resumed = MiauAccount.create({ ...baseOptions, storage: session, launch });
        const [a, b] = await Promise.all([resumed.credential(), resumed.credential()]);
        assert.equal(a.owner, 'alice');
        assert.equal(b.owner, 'alice');
        const durable = storage();
        const sync = await DeckSync.connect({
            session: resumed, generation, consentEpoch, storage: durable,
            rpc: (name, body, token) => service.rpc(token)(name, body),
        });
        await sync.stage(deck());
        assert.doesNotMatch(JSON.stringify(await sync.snapshot()), /refresh:alice|alice@example/);
        assert.equal((await resumed.signOut()).revoked, true);
        await assert.rejects(sync.push(id), /session_changed/);
        assert.equal((await durable.read(['alice', generation, consentEpoch])).entries[id].local.id, id);
        assert.equal(a.isCurrent(), false);
        assert.equal(await resumed.status(), null);
    }
    assert.equal(requested.filter(path => path.endsWith('/oauth/token')).length, 4);
    const invalid = MiauAccount.create({ ...baseOptions, storage: MiauAccount.obsidianStorage(null),
        launch: url => redirect + '?code=alice&state=wrong&state=' + new URL(url).searchParams.get('state') });
    await assert.rejects(invalid.signIn(), /oauth_callback/);
    const local = deck();
    assert.deepEqual(local, fixture.decks[0]);
});

test('failed session removal leaves a durable signed-out marker and cannot silently restore', async () => {
    const service = server();
    const values = new Map();
    let refuseRemoval = true;
    let refreshes = 0;
    const browser = {
        get: async key => ({ [key]: values.get(key) }),
        set: async entries => Object.entries(entries).forEach(([key, value]) => values.set(key, clone(value))),
        remove: async key => {
            if (refuseRemoval) throw new Error('synthetic removal failure');
            values.delete(key);
        },
    };
    const options = accountOptions(service, {
        request: (url, init) => {
            if (init.body?.get('grant_type') === 'refresh_token') refreshes++;
            return service.request(url, init);
        },
    });
    const account = MiauAccount.create({ ...options, storage: MiauAccount.chromiumStorage(browser) });
    await account.signIn();
    const lease = await account.credential();
    await assert.rejects(account.signOut(), { code: 'session_remove_failed' });
    assert.equal(lease.isCurrent(), false);
    assert.equal(await account.status(), null);
    assert.deepEqual([...values.values()], [{ signedOut: true }]);
    const reopened = MiauAccount.create({ ...options, storage: MiauAccount.chromiumStorage(browser) });
    assert.equal(await reopened.status(), null);
    assert.equal(refreshes, 0);
    assert.equal((await reopened.signIn()).owner, 'alice');
    refuseRemoval = false;
    await reopened.signOut();
    assert.equal(values.size, 0);
});

test('late commit replies after refresh, logout or revocation cannot consume the outbox', async t => {
    for (const transition of ['refresh', 'logout', 'revocation']) {
        await t.test(transition, async () => {
            const service = server();
            let now = 0;
            const sessionStorage = MiauAccount.obsidianStorage(null);
            const rotationStarted = deferred();
            const releaseRotation = deferred();
            const options = accountOptions(service, {
                storage: sessionStorage,
                now: () => now,
                async request(url, init) {
                    if (init.body?.get('grant_type') === 'refresh_token') {
                        rotationStarted.resolve();
                        await releaseRotation.promise;
                    }
                    return service.request(url, init);
                },
            });
            const session = MiauAccount.create(options);
            await session.signIn();
            const oldLease = await session.credential();
            const disk = storage();
            const scope = ['alice', generation, consentEpoch];
            const sent = deferred();
            const releaseReply = deferred();
            const sync = await DeckSync.connect({
                session, generation, consentEpoch, storage: disk,
                async rpc(name, body, token) {
                    const reply = await service.rpc(token)(name, body);
                    sent.resolve();
                    await releaseReply.promise;
                    return reply;
                },
            });
            await sync.stage(deck());
            const rejected = assert.rejects(sync.push(id), { code: 'session_changed' });
            await sent.promise;
            const pending = disk.read(scope).entries[id].pending;
            let rotation;
            if (transition === 'refresh') {
                now = 3600000;
                rotation = session.credential();
                await rotationStarted.promise;
            } else if (transition === 'logout') {
                await session.signOut();
            } else {
                await session.revoke();
            }
            assert.equal(oldLease.isCurrent(), false);
            releaseReply.resolve();
            await rejected;
            if (rotation) {
                releaseRotation.resolve();
                assert.equal((await rotation).owner, 'alice');
            }
            const preserved = disk.read(scope).entries[id];
            assert.equal(preserved.revision, '0');
            assert.deepEqual(preserved.pending, pending);
            if (transition !== 'refresh') await session.signIn();
            const resumed = await DeckSync.connect({
                session, generation, consentEpoch, storage: disk,
                rpc: (name, body, token) => service.rpc(token)(name, body),
            });
            assert.equal(await resumed.push(id), 'committed');
            assert.equal(service.people.get('alice').log.length, 1);
        });
    }
});

test('RPC revocation invalidates the session and discards another late reply', async () => {
    const service = server();
    const session = MiauAccount.create(accountOptions(service, { storage: MiauAccount.obsidianStorage(null) }));
    await session.signIn();
    const sent = deferred();
    const releaseReply = deferred();
    const disk = storage();
    const first = await DeckSync.connect({ session, generation, consentEpoch, storage: disk,
        async rpc(name, body, token) {
            const reply = await service.rpc(token)(name, body);
            sent.resolve();
            await releaseReply.promise;
            return reply;
        },
    });
    const otherScope = await DeckSync.connect({ session, generation, consentEpoch: '2', storage: disk,
        async rpc() { throw Object.assign(new Error('consent_revoked'), { status: 403 }); },
    });
    const rejected = assert.rejects(first.pull(), { code: 'session_changed' });
    await sent.promise;
    await assert.rejects(otherScope.pull(), /consent_revoked/);
    assert.equal(await session.status(), null);
    releaseReply.resolve();
    await rejected;
    assert.equal(disk.read(['alice', generation, consentEpoch]), undefined);
});

test('two journal instances share staging and the frozen outbox without lost writes', async () => {
    const service = server();
    const records = new Map();
    const writer = sharedWriter();
    const left = storage(records, writer);
    const right = storage(records, writer);
    const sent = deferred();
    const finish = deferred();
    const a = journal(service, 'alice', { storage: left, async rpc(name, body) {
        await service.rpc('alice')(name, body);
        sent.resolve();
        await finish.promise;
        throw Object.assign(new Error('synthetic lost reply'), { code: 'offline' });
    } });
    const b = journal(service, 'alice', { storage: right });
    const otherDeck = { id: randomUUID(), name: 'Outro deck', rows: [] };
    await Promise.all([a.stage(deck()), b.stage(otherDeck)]);
    assert.deepEqual(Object.keys((await a.snapshot()).entries).sort(), [id, otherDeck.id].sort());
    const lost = assert.rejects(a.push(id), { code: 'offline' });
    await sent.promise;
    const scope = ['alice', generation, consentEpoch];
    const pending = left.read(scope).entries[id].pending;
    const edit = b.stage({ ...deck(), name: 'Editado pela outra instância' });
    const push = b.push(otherDeck.id);
    assert.deepEqual(left.read(scope).entries[id].pending, pending);
    finish.resolve();
    await lost;
    await edit;
    assert.equal(await push, 'committed');
    const state = await a.snapshot();
    assert.deepEqual(state.entries[id].pending, pending);
    assert.equal(state.entries[id].local.name, 'Editado pela outra instância');
    assert.equal(state.entries[otherDeck.id].revision, '1');
    assert.equal(await b.push(id), 'committed');
    assert.equal(await b.push(id), 'committed');
    assert.equal(service.people.get('alice').log.length, 3);
    assert.throws(() => journal(service, 'alice', { storage: { read() {}, write() {} } }), /journal_writer_required/);
});
