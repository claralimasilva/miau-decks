// SPDX-License-Identifier: GPL-3.0-only
// Contract boundary for schema 2. Network activation is gated by the host.
// SDK 36f383a322e05eb00cbe9d164044650dc893f333.
const DeckSyncV2 = (() => {
    'use strict';
    const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    const nil = '00000000-0000-0000-0000-000000000000';
    const boards = new Set(['Main', 'Commander', 'Sideboard', 'Considering']);
    const roles = new Set('ramp draw counter removal wipe tutor protect recursion gravehate discard tokens burn lifegain wheel cost stax win'.split(' '));
    const catalogFields = ['oracleId', 'printingId', 'artPrintingId', 'printingRef'];
    const rowFields = ['id', 'name', 'board', 'count', 'owned', 'note', 'functions', ...catalogFields];
    const copy = value => structuredClone(value);
    const bytes = value => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const fail = (code = 'invalid_data') => { throw Object.assign(new Error(code), { code }); };
    const need = (condition, code) => { if (!condition) fail(code); };
    const id = value => typeof value === 'string' && v4.test(value);
    const catalogId = value => typeof value === 'string' && uuid.test(value) && value !== nil;
    const revision = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value) &&
        BigInt(value) <= 9223372036854775807n;
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
        (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
    const fields = (value, ...keys) => record(value) && Object.keys(value).length === keys.length &&
        keys.every(key => Object.hasOwn(value, key));
    const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    const text = (value, max, note = false) => typeof value === 'string' && value.length <= max &&
        (note || value.trim().length > 0) && !/[\uD800-\uDFFF]/u.test(value) &&
        !(note ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/ : /[\x00-\x1F\x7F-\x9F]/).test(value);
    const printingRef = ref => ref === null || (fields(ref, 'set', 'number', 'lang') &&
        typeof ref.set === 'string' && /^[a-z0-9]{2,8}$/.test(ref.set) &&
        text(ref.number, 32) && ref.number.trim() === ref.number && !/[\\/?#%]/.test(ref.number) &&
        typeof ref.lang === 'string' && /^[a-z]{2,8}$/.test(ref.lang));
    const nullCatalog = () => ({ oracleId: null, printingId: null, artPrintingId: null, printingRef: null });

    function validateRow(row) {
        need(fields(row, ...rowFields) && id(row.id) && text(row.name, 250) && boards.has(row.board) &&
            integer(row.count, 1, 999) && integer(row.owned, 0, row.count) && text(row.note, 4000, true));
        need(row.functions === null || (Array.isArray(row.functions) &&
            new Set(row.functions).size === row.functions.length && [...row.functions].every(role => roles.has(role))));
        need([row.oracleId, row.printingId, row.artPrintingId].every(value => value === null || catalogId(value)));
        need(printingRef(row.printingRef));
        return row;
    }

    function validateDeck(deck) {
        need(fields(deck, 'id', 'name', 'rows') && id(deck.id) && text(deck.name, 200) &&
            Array.isArray(deck.rows) && deck.rows.length <= 500);
        const identities = new Set([deck.id]);
        for (const row of deck.rows) {
            validateRow(row);
            need(!identities.has(row.id));
            identities.add(row.id);
        }
        need(bytes(deck) <= 512 * 1024, 'deck_limit');
        return deck;
    }

    function validatePortable(value) {
        need(fields(value, 'format', 'schema', 'decks') && value.format === 'miau.decks.portable' &&
            value.schema === 2 && Array.isArray(value.decks) && value.decks.length <= 100);
        const identities = new Set();
        for (const deck of value.decks) {
            validateDeck(deck);
            for (const item of [deck, ...deck.rows]) {
                need(!identities.has(item.id));
                identities.add(item.id);
            }
        }
        need(bytes(value) <= 8 * 1024 * 1024, 'portable_limit');
        return value;
    }

    // Explicit LOCAL format conversion only. Never upgrade a remote space,
    // its journal, or a v1 receipt. All UUIDs, rows and metadata are retained.
    function upgradePortableV1(input) {
        need(fields(input, 'format', 'schema', 'decks') && input.format === 'miau.decks.portable' &&
            input.schema === 1 && Array.isArray(input.decks) && input.decks.length <= 100);
        for (const deck of input.decks) {
            validateDeck(deck);
            need(deck.rows.every(row => row.board !== 'Considering'));
        }
        const upgraded = copy(input);
        upgraded.schema = 2;
        return validatePortable(upgraded);
    }

    // The editor/host must prove exact catalog identities independently,
    // including Oracle correspondence to both original printing and art.
    // This function must never be used to fill missing fields of a remote row
    // that the editor cannot represent: preserve that envelope and block edit.
    // New local decks without proof carry null catalog references.
    function projectLocal(local, verifiedCatalog) {
        need(record(local) && Array.isArray(local.cards));
        return validateDeck({
            id: local.syncId,
            name: local.name,
            rows: local.cards.map(row => {
                need(record(row));
                const proof = verifiedCatalog?.(row);
                need(proof === undefined || proof === null || fields(proof, ...catalogFields), 'unverified_catalog');
                const catalog = proof ?? nullCatalog();
                // Explicit stored catalog metadata may not silently disappear.
                for (const key of catalogFields) {
                    if (row[key] === undefined || row[key] === null) continue;
                    if (key === 'printingRef') {
                        need(fields(row[key], 'set', 'number', 'lang') && catalog.printingRef !== null &&
                            ['set', 'number', 'lang'].every(k => row[key][k] === catalog.printingRef?.[k]), 'unverified_catalog');
                    } else need(row[key] === catalog[key], 'unverified_catalog');
                }
                if (row.preferredArt !== undefined && row.preferredArt !== null) {
                    need(record(row.preferredArt) && catalogId(row.preferredArt.oracleId) &&
                        catalogId(row.preferredArt.printingId) && catalog.oracleId === row.preferredArt.oracleId &&
                        catalog.artPrintingId === row.preferredArt.printingId, 'unverified_art');
                }
                // Explicit projection, no local URLs/cache/API keys/derived Tokens.
                return {
                    id: row.syncId, name: row.name, board: row.board ?? 'Main',
                    count: row.count, owned: row.owned ?? 0, note: row.note ?? '',
                    functions: row.functions ?? null,
                    oracleId: catalog.oracleId, printingId: catalog.printingId,
                    artPrintingId: catalog.artPrintingId, printingRef: catalog.printingRef,
                };
            }),
        });
    }

    function identifyLocal(deck, verifiedCatalog, newId = () => crypto.randomUUID()) {
        need(record(deck) && Array.isArray(deck.cards));
        const local = copy(deck);
        if (!Object.hasOwn(local, 'syncId')) local.syncId = newId();
        for (const row of local.cards) {
            need(record(row));
            if (!Object.hasOwn(row, 'syncId')) row.syncId = newId();
        }
        projectLocal(local, verifiedCatalog);
        return local; // caller must atomically persist copy before staging
    }

    // This engine supports only schema 2. No negotiation fallback to v1.
    const bootstrapRequest = () => ({ supportedSchemas: [2] });
    function validateBootstrap(snapshot) {
        need(fields(snapshot, 'schema', 'generation', 'consentEpoch', 'consentEnabled'));
        if (snapshot.schema !== 2) fail('schema_upgrade_required');
        need(typeof snapshot.consentEnabled === 'boolean');
        if (snapshot.generation === null || snapshot.consentEpoch === null) {
            need(snapshot.generation === null && snapshot.consentEpoch === null && !snapshot.consentEnabled);
        } else {
            need(catalogId(snapshot.generation) && revision(snapshot.consentEpoch) && snapshot.consentEpoch !== '0');
        }
        return snapshot;
    }

    // Building a request does not consent, mutate a journal, or issue an RPC.
    // Caller must obtain explicit per-action confirmation and recheck the
    // authenticated user/session before and after the request.
    function consentRequest(previous, enabled, confirmed) {
        validateBootstrap(previous);
        need(typeof enabled === 'boolean' && confirmed === true, 'confirmation_required');
        return {
            schema: 2, enabled,
            expectedGeneration: previous.generation,
            expectedConsentEpoch: previous.consentEpoch,
        };
    }

    function validateConsentResponse(previous, enabled, response) {
        validateBootstrap(previous);
        validateBootstrap(response);
        need(typeof enabled === 'boolean' && response.consentEnabled === enabled);
        if (previous.generation === null) {
            if (!enabled) need(response.generation === null);
            else need(catalogId(response.generation) && response.consentEpoch !== null);
        } else {
            need(response.generation === previous.generation, 'resync_required');
            const advance = previous.consentEnabled === enabled ? 0n : 1n;
            need(BigInt(response.consentEpoch ?? '-1') === BigInt(previous.consentEpoch) + advance, 'resync_required');
        }
        return response;
    }

    // Only a server-confirmed enabled scope can build a commit or pull.
    function envelope(snapshot) {
        validateBootstrap(snapshot);
        need(snapshot.consentEnabled && snapshot.generation !== null, 'consent_required');
        return { schema: 2, generation: snapshot.generation, consentEpoch: snapshot.consentEpoch };
    }
    function verifyScope(snapshot, data) {
        const expected = envelope(snapshot);
        need(data?.schema === expected.schema && data.generation === expected.generation &&
            data.consentEpoch === expected.consentEpoch, 'resync_required');
    }

    function commitRequest(snapshot, op) {
        need(fields(op, 'opId', 'deckId', 'expectedRevision', 'changes') &&
            id(op.opId) && id(op.deckId) && revision(op.expectedRevision) &&
            Array.isArray(op.changes) && op.changes.length > 0);
        const changes = op.changes;
        if (op.expectedRevision === '0') {
            const creation = changes[0];
            need(changes.length === 1 && fields(creation, 'type', 'name', 'rows') && creation.type === 'create');
            validateDeck({ id: op.deckId, name: creation.name, rows: creation.rows });
        } else {
            for (const change of changes) {
                if (change?.type === 'delete') need(changes.length === 1 && fields(change, 'type'));
                else if (change?.type === 'rename') need(fields(change, 'type', 'name') && text(change.name, 200));
                else if (change?.type === 'putRow') {
                    need(fields(change, 'type', 'row'));
                    validateRow(change.row);
                    need(change.row.id !== op.deckId);
                } else if (change?.type === 'removeRow') {
                    need(fields(change, 'type', 'rowId') && id(change.rowId) && change.rowId !== op.deckId);
                } else fail();
            }
        }
        const request = { ...envelope(snapshot), ...copy(op) };
        need(bytes(request) <= 512 * 1024, 'deck_limit');
        return request;
    }

    function validateCommitReceipt(snapshot, request, receipt) {
        verifyScope(snapshot, request);
        const { opId, deckId, expectedRevision, changes } = request;
        const expected = commitRequest(snapshot, { opId, deckId, expectedRevision, changes });
        need(fields(request, ...Object.keys(expected)));
        verifyScope(snapshot, receipt);
        need(fields(receipt, 'schema', 'generation', 'consentEpoch', 'opId', 'deckId', 'revision', 'cursor', 'status') &&
            receipt.status === 'committed' && receipt.opId === opId && receipt.deckId === deckId &&
            revision(receipt.revision) && BigInt(receipt.revision) === BigInt(expectedRevision) + 1n &&
            revision(receipt.cursor) && receipt.cursor !== '0');
        return receipt;
    }

    function pullRequest(snapshot, cursor, limit = 50) {
        need(revision(cursor) && integer(limit, 1, 50));
        return { ...envelope(snapshot), cursor, limit };
    }

    function validatePullPage(snapshot, request, page, previousChanges = []) {
        verifyScope(snapshot, request);
        need(fields(request, 'schema', 'generation', 'consentEpoch', 'cursor', 'limit'));
        pullRequest(snapshot, request.cursor, request.limit);
        verifyScope(snapshot, page);
        need(fields(page, 'schema', 'generation', 'consentEpoch', 'nextCursor', 'hasMore', 'changes') &&
            revision(page.nextCursor) && typeof page.hasMore === 'boolean' && Array.isArray(page.changes) &&
            page.changes.length <= request.limit && (!page.hasMore || page.changes.length > 0));
        let cursor = request.cursor;
        // These identities are scoped to this complete page. The durable
        // journal must also compare against previously applied pages before
        // atomically replacing data and moving the cursor.
        const decks = new Map();
        const rowOwners = new Map();
        for (const change of previousChanges) {
            const active = new Set(change.deck?.rows.map(row => row.id));
            const removed = new Set(change.rowTombstones);
            decks.set(change.deckId, { revision: change.revision, deleted: change.deleted, removed, active });
            for (const rowId of [...active, ...removed]) rowOwners.set(rowId, change.deckId);
        }
        for (const change of page.changes) {
            need(fields(change, 'cursor', 'deckId', 'revision', 'deleted', 'deck', 'rowTombstones') &&
                revision(change.cursor) && BigInt(change.cursor) > BigInt(cursor) && id(change.deckId) &&
                revision(change.revision) && change.revision !== '0' && typeof change.deleted === 'boolean' &&
                Array.isArray(change.rowTombstones) && [...change.rowTombstones].every(id) &&
                new Set(change.rowTombstones).size === change.rowTombstones.length &&
                !change.rowTombstones.includes(change.deckId));
            const previous = decks.get(change.deckId);
            // A deck identity cannot also be a row identity anywhere in this
            // account's page; deleted decks cannot receive another change.
            need(!rowOwners.has(change.deckId));
            if (previous) {
                need(!previous.deleted && BigInt(change.revision) > BigInt(previous.revision));
            }
            const removed = new Set(change.rowTombstones);
            let active = new Set();
            if (change.deleted) need(change.deck === null);
            else {
                validateDeck(change.deck);
                need(change.deck.id === change.deckId && !change.deck.rows.some(row => removed.has(row.id)));
                active = new Set(change.deck.rows.map(row => row.id));
            }
            if (previous) {
                // Cumulative tombstones cannot vanish; any known row that
                // disappears must be explicitly tombstoned, even on delete.
                need([...previous.removed].every(rowId => removed.has(rowId)));
                need([...previous.active].every(rowId => active.has(rowId) || removed.has(rowId)));
            }
            for (const rowId of [...removed, ...active]) {
                need(rowId !== change.deckId && !decks.has(rowId));
                need(!rowOwners.has(rowId) || rowOwners.get(rowId) === change.deckId);
                rowOwners.set(rowId, change.deckId);
            }
            decks.set(change.deckId, { revision: change.revision, deleted: change.deleted, removed, active });
            cursor = change.cursor;
        }
        need(page.nextCursor === cursor);
        return page; // caller may commit the validated page and cursor atomically
    }

    // A 409 never means success; only exact v2 error envelopes expose fields.
    // Transport must bound raw response bytes, reject duplicate JSON keys and
    // map HTTP status before this function; do not log raw bodies.
    function conflictError(status, body) {
        need(status === 409 && record(body));
        if (body.error === 'revision_conflict') {
            need(fields(body, 'error', 'actualRevision', 'deleted') &&
                revision(body.actualRevision) && typeof body.deleted === 'boolean');
            return Object.assign(new Error(body.error), {
                code: body.error, status, actualRevision: body.actualRevision, deleted: body.deleted,
            });
        }
        if (body.error === 'schema_upgrade_required') {
            need(fields(body, 'error', 'requiredSchema') && Number.isSafeInteger(body.requiredSchema) &&
                body.requiredSchema > 0);
            return Object.assign(new Error(body.error), { code: body.error, status, requiredSchema: body.requiredSchema });
        }
        if (body.error === 'resync_required') {
            need(fields(body, 'error'));
            return Object.assign(new Error(body.error), { code: body.error, status });
        }
        fail('invalid_conflict');
    }

    return {
        validateRow, validateDeck, validatePortable, upgradePortableV1, projectLocal, identifyLocal,
        bootstrapRequest, validateBootstrap, consentRequest, validateConsentResponse, envelope,
        commitRequest, validateCommitReceipt, pullRequest, validatePullPage, conflictError,
    };
})();
