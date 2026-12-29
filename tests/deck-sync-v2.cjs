// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const DeckSyncV2 = new Function(fs.readFileSync(path.join(__dirname, '../src/deck-sync-v2.js'), 'utf8') + '\nreturn DeckSyncV2;')();
const fixture = require('./fixtures/deck-sync-v2.json');
const v1 = require('./fixtures/deck-sync-v1.json');

const clone = structuredClone;
const deck = () => clone(fixture.portable.decks[0]);
const scope = () => clone(fixture.scenarios.negotiate.expected);
const scenario = fixture.scenarios;
const opFields = ({ opId, deckId, expectedRevision, changes }) => ({ opId, deckId, expectedRevision, changes });
const receiptFor = (request, expected) => ({
    schema: request.schema, generation: request.generation, consentEpoch: request.consentEpoch,
    opId: request.opId, deckId: request.deckId, revision: expected.revision, cursor: expected.cursor,
    status: 'committed',
});

test('SDK v2 portable retains two commanders, Considering, distinct rows and catalog references', () => {
    const portable = clone(fixture.portable);
    assert.deepEqual(DeckSyncV2.validatePortable(portable), fixture.portable);
    const rows = portable.decks[0].rows;
    assert.equal(rows.filter(row => row.board === 'Commander').length, 2);
    const considered = rows.find(row => row.board === 'Considering');
    assert.equal(considered.note, 'considerar 🐈\nsegunda versão');
    assert.equal(considered.functions, null);
    assert.ok(considered.artPrintingId);
    assert.notEqual(considered.id, rows[0].id);
    assert.deepEqual(rows.find(row => row.board === 'Sideboard').functions, []);
    assert.throws(() => DeckSyncV2.validatePortable({ ...portable, schema: 1 }));
    assert.throws(() => DeckSyncV2.validatePortable(v1));
    assert.deepEqual(DeckSyncV2.upgradePortableV1(v1), { ...v1, schema: 2 });
    assert.equal(v1.schema, 1);
    assert.throws(() => DeckSyncV2.upgradePortableV1({ ...portable, schema: 1 }));
});

test('local projection preserves UUIDs and proven art without exporting private data', () => {
    const expected = deck();
    const preferred = expected.rows[0];
    const local = {
        id: 'old-editor-id', name: expected.name, apiKey: 'local-only-test',
        cards: [
            { name: preferred.name, board: 'Considering', count: 1, owned: 1,
                note: preferred.note, functions: [], preferredArt: {
                    oracleId: preferred.oracleId, printingId: preferred.artPrintingId,
                    image: 'https://example.invalid/only-local',
                } },
            { name: 'Terreno local', count: 3, owned: 2, functions: null,
                image: 'https://example.invalid/not-uploaded' },
        ],
    };
    const before = clone(local);
    const proof = row => row.preferredArt ? {
        oracleId: preferred.oracleId, printingId: preferred.printingId,
        artPrintingId: preferred.artPrintingId, printingRef: preferred.printingRef,
    } : null;
    const ids = [expected.id, preferred.id, expected.rows[1].id];
    const identified = DeckSyncV2.identifyLocal(local, proof, () => ids.shift());
    const projected = DeckSyncV2.projectLocal(identified, proof);
    assert.deepEqual(local, before);
    assert.equal(projected.id, expected.id);
    assert.equal(projected.rows[0].board, 'Considering');
    assert.equal(projected.rows[0].owned, 1);
    assert.deepEqual(projected.rows[0].functions, []);
    assert.equal(projected.rows[0].printingId, preferred.printingId);
    assert.equal(projected.rows[0].artPrintingId, preferred.artPrintingId);
    assert.equal(projected.rows[1].oracleId, null);
    assert.equal(projected.rows[1].functions, null);
    assert.doesNotMatch(JSON.stringify(projected), /local-only-test|https:|apiKey|image/);
    assert.deepEqual(DeckSyncV2.identifyLocal(identified, proof, () => assert.fail('must not create IDs again')), identified);
    assert.throws(() => DeckSyncV2.projectLocal(identified), { code: 'unverified_art' });
    assert.throws(() => DeckSyncV2.projectLocal(identified, row => row.preferredArt ? { ...proof(row), artPrintingId: null } : null), { code: 'unverified_art' });
    const explicit = clone(identified);
    explicit.cards[1].printingId = preferred.printingId;
    assert.throws(() => DeckSyncV2.projectLocal(explicit, proof), { code: 'unverified_catalog' });
    assert.deepEqual(local, before);
});

test('reject unknown or malformed metadata and preserve local content', () => {
    const valid = fixture.portable;
    const withMutation = fn => { const bad = clone(valid); fn(bad); assert.throws(() => DeckSyncV2.validatePortable(bad)); };
    const row = data => data.decks[0].rows[0];
    withMutation(data => { row(data).board = 'Em avaliação'; }); // canonical wire enum only
    withMutation(data => { row(data).owned = row(data).count + 1; });
    withMutation(data => { row(data).functions = ['draw', 'draw']; });
    withMutation(data => { row(data).functions = new Array(1); });
    withMutation(data => { row(data).note = '\ud800'; });
    withMutation(data => { row(data).printingRef = { set: 'abc', number: '../x', lang: 'en' }; });
    withMutation(data => { row(data).oracleId = '00000000-0000-0000-0000-000000000000'; });
    withMutation(data => { row(data).apiKey = 'fake'; });
    withMutation(data => { data.decks[0].rows[1].id = row(data).id; });
    withMutation(data => { data.decks[0].rows[1].id = data.decks[0].id; });
    withMutation(data => { data.decks[0].rows = Array(501).fill(row(data)); });
    assert.deepEqual(DeckSyncV2.validatePortable(clone(valid)), valid);
});

test('bootstrap only v2 and explicit consent preserve generation and exact epoch', () => {
    assert.deepEqual(DeckSyncV2.bootstrapRequest(), { supportedSchemas: [2] });
    const initial = scope();
    const consent = scenario.consent;
    assert.deepEqual(DeckSyncV2.validateBootstrap(initial), initial);
    assert.throws(() => DeckSyncV2.validateBootstrap({ ...initial, schema: 1 }), { code: 'schema_upgrade_required' });
    assert.throws(() => DeckSyncV2.validateBootstrap({ ...initial, generation: null }));
    assert.throws(() => DeckSyncV2.validateBootstrap({ ...initial, token: 'fake' }));
    assert.throws(() => DeckSyncV2.consentRequest(initial, true, false), { code: 'confirmation_required' });
    for (const name of ['noOp', 'revoke']) {
        const entry = consent[name];
        assert.deepEqual(DeckSyncV2.consentRequest(initial, entry.request.enabled, true), entry.request);
        assert.deepEqual(DeckSyncV2.validateConsentResponse(initial, entry.request.enabled, entry.expected.response), entry.expected.response);
    }
    const revoked = consent.revoke.expected.response;
    assert.deepEqual(DeckSyncV2.consentRequest(revoked, true, true), consent.reconsent.request);
    assert.deepEqual(DeckSyncV2.validateConsentResponse(revoked, true, consent.reconsent.expected.response), consent.reconsent.expected.response);
    assert.throws(() => DeckSyncV2.envelope(revoked), { code: 'consent_required' });
    const absent = consent.initialDisabled.expected.response;
    assert.deepEqual(DeckSyncV2.consentRequest(absent, false, true), consent.initialDisabled.request);
    assert.deepEqual(DeckSyncV2.validateConsentResponse(absent, false, absent), absent);
    assert.throws(() => DeckSyncV2.validateConsentResponse(initial, false, { ...revoked, generation: consent.staleGeneration.request.expectedGeneration }), { code: 'resync_required' });
    assert.throws(() => DeckSyncV2.validateConsentResponse(initial, false, { ...revoked, consentEpoch: initial.consentEpoch }), { code: 'resync_required' });
});

test('promotion and removal exact SDK requests; archived receipts cannot cross schema or scope', () => {
    const active = scope();
    for (const name of ['promotion', 'removal']) {
        const { request, expected } = scenario[name];
        assert.deepEqual(DeckSyncV2.commitRequest(active, opFields(request)), request);
        const receipt = receiptFor(request, expected);
        assert.deepEqual(DeckSyncV2.validateCommitReceipt(active, request, receipt), receipt);
        assert.equal(BigInt(receipt.revision), BigInt(request.expectedRevision) + 1n);
        assert.throws(() => DeckSyncV2.validateCommitReceipt(active, request, { ...receipt, schema: 1 }), { code: 'resync_required' });
        assert.throws(() => DeckSyncV2.validateCommitReceipt(active, request, { ...receipt, consentEpoch: '8' }), { code: 'resync_required' });
        assert.throws(() => DeckSyncV2.validateCommitReceipt(active, request, { ...receipt, revision: Number(receipt.revision) }));
    }
    const archived = scenario.consent.archivedV1Receipt;
    assert.throws(() => DeckSyncV2.validateCommitReceipt(active, archived.request, archived.receipt), { code: 'resync_required' });
    const stale = scenario.staleCAS.expected;
    const error = DeckSyncV2.conflictError(stale.status, { error: stale.error, actualRevision: stale.actualRevision, deleted: stale.deleted });
    assert.equal(error.code, 'revision_conflict');
    assert.equal(error.actualRevision, stale.actualRevision);
    assert.equal(error.deleted, false);
    assert.throws(() => DeckSyncV2.conflictError(409, { error: stale.error, actualRevision: Number(stale.actualRevision), deleted: false }));
    assert.equal(DeckSyncV2.conflictError(409, { error: 'schema_upgrade_required', requiredSchema: 2 }).requiredSchema, 2);
    assert.equal(DeckSyncV2.conflictError(409, { error: 'resync_required' }).code, 'resync_required');
    assert.throws(() => DeckSyncV2.conflictError(409, { error: 'resync_required', deck: deck() }));
    assert.throws(() => DeckSyncV2.commitRequest(active, { ...opFields(scenario.promotion.request), expectedRevision: '00' }));
    assert.throws(() => DeckSyncV2.commitRequest(active, { ...opFields(scenario.promotion.request), expectedRevision: '0' }));
    const creation = { opId: scenario.promotion.request.opId, deckId: deck().id, expectedRevision: '0',
        changes: [{ type: 'create', name: deck().name, rows: deck().rows }] };
    assert.equal(DeckSyncV2.commitRequest(active, creation).schema, 2);
    assert.throws(() => DeckSyncV2.commitRequest(active, { ...creation, changes: [...creation.changes, { type: 'delete' }] }));
});

test('validating whole pull page does not advance cursor on rejection or resurrect a tombstone', () => {
    const active = scope(), original = deck();
    const { promotion, removal } = scenario;
    const promoted = { ...original, rows: original.rows.map(row => row.id === promotion.expected.row.id ? promotion.expected.row : row) };
    const removed = { ...promoted, rows: promoted.rows.filter(row => row.id !== removal.expected.tombstones[0]) };
    const request = DeckSyncV2.pullRequest(active, fixture.initial.cursor, 2);
    const page = {
        ...DeckSyncV2.envelope(active), nextCursor: removal.expected.cursor, hasMore: false,
        changes: [
            { cursor: promotion.expected.cursor, deckId: original.id, revision: promotion.expected.revision, deleted: false, deck: promoted, rowTombstones: [] },
            { cursor: removal.expected.cursor, deckId: original.id, revision: removal.expected.revision, deleted: false, deck: removed, rowTombstones: removal.expected.tombstones },
        ],
    };
    assert.deepEqual(DeckSyncV2.validatePullPage(active, request, page), page);
    const invalid = fn => { const candidate = clone(page); fn(candidate); assert.throws(() => DeckSyncV2.validatePullPage(active, request, candidate)); };
    invalid(candidate => { candidate.nextCursor = promotion.expected.cursor; });
    invalid(candidate => { candidate.changes.reverse(); });
    invalid(candidate => { candidate.changes[1].deck.rows.push(promotion.expected.row); });
    invalid(candidate => { candidate.changes[0].cursor = request.cursor; });
    invalid(candidate => { candidate.schema = 1; });
    invalid(candidate => { candidate.changes[1].deleted = true; });
    assert.equal(request.cursor, fixture.initial.cursor);
    assert.deepEqual(DeckSyncV2.validatePullPage(active, request, page), page);
});

test('pull page fences revisions and permanent deck/row identities across successive changes', () => {
    const active = scope(), original = deck();
    const considered = original.rows.find(row => row.board === 'Considering');
    const baseCursor = BigInt(fixture.initial.cursor);
    const baseRevision = BigInt(fixture.initial.revision);
    const tick = (base, step) => (base + BigInt(step)).toString();
    const otherDeckId = scenario.staleCAS.request.opId;
    const change = (step, revision, snapshot, removed = [], deleted = false, deckId = original.id) => ({
        cursor: tick(baseCursor, step), deckId, revision: tick(baseRevision, revision), deleted,
        deck: snapshot, rowTombstones: removed,
    });
    const first = change(1, 1, original);
    const withoutRow = { ...original, rows: original.rows.filter(row => row.id !== considered.id) };
    const removal = change(2, 2, withoutRow, [considered.id]);
    const page = changes => ({ ...DeckSyncV2.envelope(active),
        nextCursor: changes.at(-1).cursor, hasMore: false, changes });
    const request = DeckSyncV2.pullRequest(active, fixture.initial.cursor, 5);
    const accepts = changes => assert.deepEqual(DeckSyncV2.validatePullPage(active, request, page(changes)), page(changes));
    const rejects = changes => assert.throws(() => DeckSyncV2.validatePullPage(active, request, page(changes)));

    // Removing a row and then editing the surviving deck is normal when
    // every later snapshot carries the cumulative tombstone.
    const update = change(3, 3, { ...withoutRow, name: 'outro nome' }, [considered.id]);
    accepts([first, removal, update]);
    rejects([first, change(2, 1, withoutRow, [considered.id])]); // repeat revision
    rejects([first, change(2, 0, withoutRow, [considered.id])]); // regress revision
    rejects([first, change(2, 2, withoutRow)]); // silent removal
    rejects([first, removal, change(3, 3, withoutRow)]); // lost tombstone
    rejects([first, removal, change(3, 3, original)]); // resurrect removed row

    const allRows = original.rows.map(row => row.id);
    const deletion = change(2, 2, null, allRows, true);
    accepts([first, deletion]);
    rejects([first, change(2, 2, null, [], true)]); // silent removal on delete
    rejects([first, deletion, change(3, 3, original)]); // resurrect deleted deck
    rejects([first, deletion, change(3, 3, null, allRows, true)]); // mutate deleted deck

    const foreign = { id: otherDeckId, name: 'Outro deck', rows: [] };
    accepts([first, removal, change(3, 1, foreign, [], false, otherDeckId)]);
    rejects([first, change(2, 1, { ...foreign, rows: [considered] }, [], false, otherDeckId)]);
    rejects([first, removal, change(3, 1, { ...foreign, rows: [considered] }, [], false, otherDeckId)]);
    rejects([first, removal, change(3, 1, foreign, [considered.id], false, otherDeckId)]);
    rejects([first, change(2, 1, { ...foreign, id: considered.id }, [], false, considered.id)]);
    const identityCollision = { ...foreign, rows: [{ ...considered, id: original.id }] };
    rejects([first, change(2, 1, identityCollision, [], false, otherDeckId)]);

    const valid = page([first, removal, update]);
    assert.throws(() => DeckSyncV2.validatePullPage(active, request, { ...valid, consentEpoch: '8' }), { code: 'resync_required' });
    assert.throws(() => DeckSyncV2.validatePullPage(active, request, { ...valid, generation: scenario.consent.staleGeneration.request.expectedGeneration }), { code: 'resync_required' });
    assert.equal(request.cursor, fixture.initial.cursor);
});
