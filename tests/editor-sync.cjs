'use strict';
// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { readFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');
const { parseHTML } = require('linkedom');

const root = path.join(__dirname, '..');
const issuer = 'https://conta.invalid';
const redirect = 'https://editor.invalid/callback';
const clientId = 'synthetic-editor';
const publishableKey = 'synthetic';
const clone = structuredClone;
const json = (value, status) => Response.json(value, { status });
const oracle = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const art = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const original = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const image = 'https://cards.scryfall.io/normal/front/b/b/' + art + '.jpg';
const proof = { object: 'card', id: art, oracle_id: oracle, name: 'Candidata', set: 'abc',
    collector_number: '42', lang: 'pt', image_uris: { normal: image } };
const fixtures = () => ({ settings: { maxSimilar: 8 }, activeDeckId: 'main',
    decks: [{ id: 'main', name: 'Deck de teste', cards: [
        { name: 'Comandante', board: 'Commander', count: 1 },
        { name: 'Candidata', board: 'Considering', count: 2, owned: 1, note: 'Nota local', functions: [],
            oracleId: oracle, printingId: original, printingRef: { set: 'abc', number: '42', lang: 'pt' },
            preferredArt: { oracleId: oracle, printingId: art, edition: 'abc', collector: '42',
                images: [{ name: 'Candidata', normal: image, small: '', large: '' }] } },
    ] }, { id: 'private', name: 'Deck privado', cards: [] }] });

function server() {
    const spaces = new Map(), log = [], issued = new Map(), authorizations = new Map();
    const generation = randomUUID();
    function space(owner) {
        if (!spaces.has(owner)) spaces.set(owner, { enabled: false, epoch: null, decks: new Map(),
            changes: [], receipts: new Map(), cursor: 9007199254740996n });
        return spaces.get(owner);
    }
    const bootstrap = value => ({ schema: 2, generation: value.epoch === null ? null : generation,
        consentEpoch: value.epoch, consentEnabled: value.enabled });
    const envelope = value => ({ schema: 2, generation, consentEpoch: value.epoch });
    const service = {
        spaces, log, offline: false, loseReceipt: false, beforeCommit: null, deny: false, spoofCatalog: false,
        async authorize(url, owner) {
            const { searchParams: query, pathname } = new URL(url);
            assert.equal(pathname, '/auth/v1/oauth/authorize');
            assert.equal(query.get('code_challenge_method'), 'S256');
            assert.equal(query.get('client_id'), clientId);
            const code = randomUUID();
            authorizations.set(code, { owner, challenge: query.get('code_challenge') });
            return redirect + '?code=' + code + '&state=' + query.get('state');
        },
        async request(url, options) {
            const request = new Request(url, options);
            const parsed = new URL(request.url);
            if (parsed.origin === 'https://api.scryfall.com') {
                if (parsed.pathname.endsWith('/collection')) return json({ data: [] });
                if (parsed.pathname.endsWith('/' + art)) return json(service.spoofCatalog ? { ...proof, oracle_id: randomUUID() } : proof);
                if (parsed.pathname.endsWith('/' + original)) return json({ ...proof, id: original });
                return json({}, 404);
            }
            assert.equal(parsed.origin, issuer);
            assert.equal(request.redirect, 'error');
            assert.equal(request.credentials, 'omit');
            assert.equal(request.headers.get('apikey'), publishableKey);
            if (service.offline) throw Error('offline');
            const owner = issued.get(request.headers.get('authorization')?.slice(7));
            if (parsed.pathname === '/auth/v1/oauth/token') {
                const form = await request.formData();
                assert.equal(form.get('client_id'), clientId);
                let subject;
                if (form.get('grant_type') === 'authorization_code') {
                    const code = form.get('code'), authentication = authorizations.get(code);
                    assert.ok(authentication);
                    authorizations.delete(code);
                    assert.equal(form.get('redirect_uri'), redirect);
                    assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'),
                        authentication.challenge);
                    subject = authentication.owner;
                } else subject = form.get('refresh_token')?.slice(8);
                assert.ok(['alice', 'bob'].includes(subject));
                const token = randomUUID();
                issued.set(token, subject);
                return json({ access_token: token, refresh_token: 'refresh:' + subject, token_type: 'Bearer', expires_in: 3600 });
            }
            assert.ok(owner);
            if (parsed.pathname === '/auth/v1/oauth/userinfo') return json({ sub: owner, email: owner + '@example.invalid', email_verified: true });
            if (parsed.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
            if (service.deny) return json({}, 403);
            assert.ok(parsed.pathname.startsWith('/rest/v1/rpc/'));
            const method = parsed.pathname.split('/').at(-1), body = await request.json(), storage = space(owner);
            log.push({ method, body: clone(body), owner });
            assert.doesNotMatch(JSON.stringify(body), /refresh:|synthetic_myp|synthetic_reef|cards\.scryfall\.io|Deck privado/);
            if (method === 'deck_sync_bootstrap') {
                assert.deepEqual(body, { supportedSchemas: [2] });
                return json(bootstrap(storage));
            }
            if (method === 'deck_sync_consent') {
                assert.equal(body.expectedConsentEpoch, storage.epoch);
                storage.enabled = body.enabled;
                storage.epoch = String(BigInt(storage.epoch ?? '0') + 1n);
                return json(bootstrap(storage));
            }
            if (!storage.enabled || body.consentEpoch !== storage.epoch || body.generation !== generation) {
                return json({ error: 'resync_required' }, 409);
            }
            assert.equal(body.schema, 2);
            if (method === 'deck_sync_v2_pull') {
                const available = storage.changes.filter(change => BigInt(change.cursor) > BigInt(body.cursor));
                const changes = available.slice(0, Math.min(body.limit, 2));
                return json({ ...envelope(storage), changes, nextCursor: changes.at(-1)?.cursor ?? body.cursor,
                    hasMore: changes.length < available.length });
            }
            assert.equal(method, 'deck_sync_v2_commit');
            if (service.beforeCommit) await service.beforeCommit(owner, body);
            const replay = storage.receipts.get(body.opId);
            if (replay) {
                assert.deepEqual(replay.body, body, 'retry uses original operation and payload');
                return json(replay.receipt);
            }
            const before = storage.decks.get(body.deckId);
            if (body.expectedRevision !== (before?.revision ?? '0') || before?.deleted) {
                return json({ error: 'revision_conflict', actualRevision: before?.revision ?? '0',
                    deleted: !!before?.deleted }, 409);
            }
            const removed = new Set(before?.rowTombstones);
            let deck = clone(before?.deck ?? null);
            for (const update of body.changes) {
                switch (update.type) {
                    case 'create': deck = { id: body.deckId, name: update.name, rows: update.rows }; break;
                    case 'rename': deck.name = update.name; break;
                    case 'putRow': {
                        assert.ok(!removed.has(update.row.id));
                        const index = deck.rows.findIndex(row => row.id === update.row.id);
                        if (index < 0) deck.rows.push(update.row);
                        else deck.rows[index] = update.row;
                        break;
                    }
                    case 'removeRow':
                        removed.add(update.rowId);
                        deck.rows = deck.rows.filter(row => row.id !== update.rowId);
                        break;
                    case 'delete':
                        for (const row of deck.rows) removed.add(row.id);
                        deck = null;
                        break;
                    default: assert.fail('Unknown operation');
                }
            }
            const cursor = String(++storage.cursor), revision = String(BigInt(body.expectedRevision) + 1n);
            const change = { cursor, deckId: body.deckId, revision, deck, deleted: !deck, rowTombstones: [...removed] };
            storage.decks.set(body.deckId, change);
            storage.changes.push(change);
            const receipt = { ...envelope(storage), revision, cursor, status: 'committed', opId: body.opId, deckId: body.deckId };
            storage.receipts.set(body.opId, { body, receipt });
            if (service.loseReceipt) {
                service.loseReceipt = false;
                throw Error('Connection lost after commit');
            }
            return json(receipt);
        },
    };
    return service;
}

function host(kind, directory, service) {
    const { window, document } = parseHTML('<html><body><main id="root"></main></body></html>');
    const viewRoot = document.querySelector('#root');
    const localStorage = new Map();
    const secrets = new Map([['myp-token', 'synthetic_myp']]);
    const storage = key => ({
        read: async () => secrets.get(key),
        write: async value => { if (value === null) secrets.delete(key); else secrets.set(key, value); },
    });
    const file = path.join(directory, kind + '.json');
    const disk = async () => {
        try { return JSON.parse(await fs.readFile(file, 'utf8')); }
        catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
    };
    const write = async data => {
        await fs.writeFile(file + '.tmp', JSON.stringify(data));
        await fs.rename(file + '.tmp', file);
    };
    let failWrite = false;
    function checkWrite(data) {
        if (failWrite && data.decks.some(deck => deck.syncId)) throw Error('write interrupted');
    }
    const adapter = {
        write: fs.writeFile, remove: fs.unlink,
        exists: file => fs.access(file).then(() => true, () => false),
        async rename(from) {
            checkWrite(JSON.parse(await fs.readFile(from, 'utf8')));
            await fs.rename(from, file);
        },
    };
    window.localStorage = { getItem: key => localStorage.get(key) ?? null, setItem: (key, value) => localStorage.set(key, value) };
    window.confirm = () => true;
    const chrome = { storage: {
        local: { get: async key => ({ [key]: await disk() }), set: async data => { const snapshot = data['miau-decks-data']; checkWrite(snapshot); await write(snapshot); } },
        session: { get: key => ({ [key]: secrets.get(key) }), set: data => { for (const [key, value] of Object.entries(data)) secrets.set(key, value); },
            remove: key => secrets.delete(key) },
    } };
    class Plugin {
        constructor() {
            this.manifest = { dir: directory, id: 'miau-decks' };
            this.app = { vault: { adapter },
                secretStorage: { getSecret: name => secrets.get(name) } };
        }
        loadData() { return disk(); }
        saveData(data) { return write(data); }
    }
    class ItemView {
        constructor() { this.contentEl = viewRoot; this.app = {}; }
    }
    const obsidian = { Plugin, ItemView, Modal: class {}, PluginSettingTab: class {},
        Notice: class {}, requestUrl: async options => {
            const response = await service.request(options.url, options);
            return { status: response.status, json: await response.json() };
        } };
    const exports = {};
    const lookup = () => obsidian;
    const readBrowser = () => readFileSync(path.join(root, 'extension/dist/app.js'), 'utf8');
    const browser = kind === 'browser';
    const bundle = browser ? readBrowser() : readFileSync(path.join(root, 'main.js'), 'utf8');
    const prefix = browser ? bundle.slice(0, bundle.lastIndexOf('window.addEventListener')) : bundle;
    const instrumentation = 'return { MiauDecksPlugin, MiauDecksView, MiauAccount, DeckEditorSync, artPreference' +
        (browser ? ', BrowserDecksView, mergeBackupDecks, readBackup, portableData' : '') + ' };';
    // Execute the official distribution JS. The browser bootstrap is omitted
    // so OAuth and host globals can be supplied only inside this fixture.
    const source = browser ? prefix.replace('(() => {', 'return (() => {') : prefix;
    const runtime = new Function('require', 'exports', 'window', 'document', 'HTMLElement', 'chrome', 'fetch',
        source + '\n' + instrumentation + (browser ? '\n})();' : ''))(
        lookup, exports, window, document, window.HTMLElement, chrome, service.request,
    );
    async function open(owner = 'alice') {
        const editor = new runtime.MiauDecksPlugin();
        await editor.loadSettings();
        const options = { issuer, clientId, redirect, publishableKey, request: service.request,
            launch: url => service.authorize(url, owner),
            storage: browser ? runtime.MiauAccount.chromiumStorage(chrome.storage.session) : storage('oauth') };
        const account = runtime.MiauAccount.create(options);
        const sync = editor.enableDeckSync(account, runtime.DeckEditorSync.transport(options));
        const View = browser ? runtime.BrowserDecksView : runtime.MiauDecksView;
        const view = new View({ root: viewRoot, app: editor.app }, editor);
        view.deck = editor.getActiveDeck().cards;
        // Avoid layout and animation in these persistence scenarios. Calls
        // below use the actual editor's save/import/delete operations.
        view.render = () => {};
        view.enrichCurrent = async () => {};
        return { view, editor, account, sync };
    }
    return { open, disk, write, runtime, interruptWrite: () => { failWrite = true; } };
}

execFileSync(process.execPath, [path.join(root, 'extension/build.cjs')]);

test('Obsidian and MV3 editor saves round-trip v2 with durable consent, OAuth, CAS and restart', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'decks-editor-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const service = server();
    const obsidian = host('obsidian', dir, service);
    const browser = host('browser', dir, service);
    await obsidian.write(fixtures());
    await browser.write({ decks: [{ id: 'private-b', name: 'Local no navegador', cards: [] }], activeDeckId: 'private-b' });

    let left = await obsidian.open(), right = await browser.open();
    await left.account.signIn();
    await assert.rejects(left.sync.enroll('main', false), { code: 'confirmation_required' });
    assert.equal(service.log.length, 0);
    await left.sync.enroll('main', true);
    const first = (await obsidian.disk()).decks[0], id = first.syncId, rowId = first.cards[1].syncId;
    assert.ok(id && rowId);
    assert.equal((await obsidian.disk()).decks[1].syncId, undefined);

    service.spoofCatalog = true;
    await assert.rejects(left.sync.sync(), { code: 'unverified_catalog' });
    assert.equal(service.log.filter(call => call.method.endsWith('_commit')).length, 0);
    assert.equal((await obsidian.disk()).decks[0].cards[1].preferredArt.printingId, art);
    service.spoofCatalog = false;

    service.loseReceipt = true;
    await assert.rejects(left.sync.sync(), { code: 'offline' });
    const saved = await obsidian.disk();
    const slot = saved.editorSync.scopes[saved.editorSync.selected];
    assert.equal(slot.entries[id].pending.request.expectedRevision, '0');
    assert.equal(slot.entries[id].pending.request.changes[0].rows[1].id, rowId);
    assert.equal(saved.decks[0].cards[1].preferredArt.printingId, art);

    service.offline = true;
    left = await obsidian.open();
    left.view.deck[1].note = 'Editado offline após reabrir';
    await left.view.saveRow(left.view.deck[1]);
    await assert.rejects(left.sync.sync(), { code: 'offline' });
    assert.equal((await obsidian.disk()).decks[0].cards[1].syncId, rowId);

    service.offline = false;
    await left.sync.sync();
    assert.equal(service.spaces.get('alice').decks.get(id).deck.rows[1].note, 'Editado offline após reabrir');
    assert.equal(service.spaces.get('alice').receipts.size, 2);
    await right.account.signIn();
    let state = await right.sync.sync();
    assert.equal(state.available[0].deckId, id);
    assert.equal(right.editor.decks.length, 1, 'pull never imports without selection');
    await right.sync.choose(id, state.available[0].revision, 'remote', true);
    const imported = right.editor.decks.find(deck => deck.syncId === id);
    await right.view.switchDeck(imported.id);
    assert.equal(imported.cards[0].board, 'Commander');
    assert.deepEqual(imported.cards[1].preferredArt, first.cards[1].preferredArt);
    assert.equal(imported.cards[1].owned, 1);
    assert.equal(imported.cards[1].board, 'Considering');
    assert.deepEqual(imported.cards[1].functions, []);
    assert.equal(imported.cards[1].printingId, original);

    left.view.deck[1].note = 'Obsidian';
    await left.view.saveRow(left.view.deck[1]);
    right.view.deck[1].note = 'Extensão';
    right.view.deck[1].owned = 2;
    await right.view.saveRow(right.view.deck[1]);
    // Inject a real competing editor write between pull and commit.
    service.beforeCommit = async (_owner, body) => {
        if (!body.changes.some(update => update.row?.note === 'Extensão')) return;
        service.beforeCommit = null;
        await left.sync.sync();
    };
    state = await right.sync.sync();
    assert.ok(state.entries[0].conflict);
    assert.equal((await browser.disk()).decks[1].cards[1].note, 'Extensão');
    assert.equal(service.spaces.get('alice').decks.get(id).deck.rows[1].note, 'Obsidian');
    await right.sync.choose(id, state.entries[0].conflict.revision, 'local', true);
    await right.sync.sync();
    assert.equal(service.spaces.get('alice').decks.get(id).deck.rows[1].owned, 2);

    await right.sync.pause(id, true);
    right.view.deck[1].note = 'Pausado';
    await right.view.saveRow(right.view.deck[1]);
    const committed = service.spaces.get('alice').receipts.size;
    await right.sync.sync();
    assert.equal(service.spaces.get('alice').receipts.size, committed);
    await right.sync.signOut();
    right = await browser.open('bob');
    await right.account.signIn();
    await right.sync.sync();
    assert.equal(service.log.some(call => call.owner === 'bob' && call.method.endsWith('_commit')), false);
    assert.equal((await browser.disk()).decks[1].cards[1].note, 'Pausado');

    await left.sync.sync();
    state = left.sync.overview();
    await left.sync.choose(id, state.entries[0].conflict.revision, 'remote', true);
    await left.view.deleteDeck();
    await left.sync.sync();
    assert.equal(service.spaces.get('alice').decks.get(id).deleted, true);
    await left.view.importText('1 Comandante\n\nConsidering\n2 Candidata', { newDeckName: 'Deck de teste', strictTxt: true });
    await left.sync.enroll(left.editor.activeDeckId, true);
    await left.sync.sync();
    const recreated = (await obsidian.disk()).decks.find(deck => deck.name === 'Deck de teste');
    assert.notEqual(recreated.syncId, id);
    assert.ok(recreated.cards.every(row => row.syncId !== rowId));

    service.deny = true;
    await assert.rejects(left.sync.sync(), { code: 'session_revoked' });
    assert.equal((await obsidian.disk()).editorSync.selected, null);
    assert.equal(await left.account.status(), null);
    assert.ok((await obsidian.disk()).decks.find(deck => deck.syncId === recreated.syncId));
});

test('RPC transport rejects escaped duplicate JSON keys before using a response', async () => {
    const source = readFileSync(path.join(root, 'src/deck-editor-sync.js'), 'utf8');
    const { transport } = new Function(source + '\nreturn DeckEditorSync;')();
    const rpc = transport({ issuer, publishableKey, request: async () =>
        new Response('{"schema":2,"\\u0073chema":2}', { status: 200 }) });
    await assert.rejects(rpc('deck_sync_bootstrap', {}, 'synthetic'), { code: 'rpc_response' });
});

test('a failed atomic save leaves neither new identities nor an operation on either host', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'decks-storage-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const kind of ['browser', 'obsidian']) {
        const service = server(), persistence = host(kind, dir, service);
        await persistence.write(fixtures());
        const { account, sync, editor } = await persistence.open();
        await account.signIn();
        editor.showStorageFailure = () => {};
        persistence.interruptWrite();
        await assert.rejects(sync.enroll('main', true));
        const data = await persistence.disk();
        assert.deepEqual(data.editorSync.scopes[data.editorSync.selected].entries, {});
        assert.equal(data.decks[0].syncId, undefined);
        assert.equal(editor.decks[0].syncId, undefined);
        assert.ok(editor.syncWriteFailed);
        assert.equal(service.log.some(call => call.method.endsWith('_commit')), false);
    }
});

test('switching accounts while a commit is in flight fences the receipt and freezes the old draft', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'decks-accounts-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const service = server(), persistence = host('browser', dir, service);
    await persistence.write(fixtures());
    let connected = await persistence.open();
    await connected.account.signIn();
    await connected.sync.enroll('main', true);
    const id = (await persistence.disk()).decks[0].syncId;
    let release, started;
    const blocked = new Promise(resolve => { release = resolve; });
    const dispatched = new Promise(resolve => { started = resolve; });
    service.beforeCommit = async () => { started(); await blocked; };
    const attempt = assert.rejects(connected.sync.sync(), { code: 'session_changed' });
    await dispatched;
    await connected.sync.signOut();
    release();
    await attempt;
    service.beforeCommit = null;
    connected = await persistence.open('bob');
    await connected.account.signIn();
    connected.view.deck[1].note = 'Edição da conta B';
    await connected.view.saveRow(connected.view.deck[1]);
    await connected.sync.sync();
    assert.ok(!service.log.some(call => call.owner === 'bob' && call.method.endsWith('_commit')));
    await connected.sync.signOut();
    connected = await persistence.open();
    await connected.account.signIn();
    await connected.sync.sync();
    assert.equal(service.spaces.get('alice').decks.get(id).deck.rows[1].note, 'Nota local');
    assert.equal((await persistence.disk()).decks[0].cards[1].note, 'Edição da conta B');
});
