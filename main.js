"use strict";
// SPDX-License-Identifier: GPL-3.0-only
const DeckSync = (() => {
    'use strict';
    const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    const roles = new Set('ramp draw counter removal wipe tutor protect recursion gravehate discard tokens burn lifegain wheel cost stax win'.split(' '));
    const board = new Set(['Main', 'Commander', 'Sideboard']);
    const rowFields = 'id name board count owned note functions oracleId printingId artPrintingId printingRef'.split(' ');
    const structuralFields = ['name', 'board', 'count', 'owned', 'oracleId', 'printingId', 'printingRef', 'artPrintingId'];
    const copy = value => structuredClone(value);
    const size = value => new TextEncoder().encode(JSON.stringify(value)).length;
    const fail = (code = 'invalid_data') => { throw Object.assign(new Error(code), { code }); };
    const need = (condition, code) => { if (!condition) fail(code); };
    const id = value => typeof value === 'string' && v4.test(value);
    const catalogId = value => value === null || (typeof value === 'string' &&
        uuid.test(value) && value !== '00000000-0000-0000-0000-000000000000');
    const revision = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value) &&
        BigInt(value) <= 9223372036854775807n;
    const fields = (value, ...keys) => value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
    const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    const text = (value, max, note = false) => typeof value === 'string' && value.length <= max &&
        (note || value.trim().length > 0) && !/[\uD800-\uDFFF]/u.test(value) &&
        !(note ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/ : /[\x00-\x1F\x7F-\x9F]/).test(value);

    function validateRow(row) {
        need(fields(row, ...rowFields) && id(row.id) && text(row.name, 250) && board.has(row.board) &&
            integer(row.count, 1, 999) && integer(row.owned, 0, row.count) && text(row.note, 4000, true));
        need(row.functions === null || (Array.isArray(row.functions) &&
            new Set(row.functions).size === row.functions.length && row.functions.every(role => roles.has(role))));
        need([row.oracleId, row.printingId, row.artPrintingId].every(catalogId));
        const ref = row.printingRef;
        need(ref === null || (fields(ref, 'set', 'number', 'lang') &&
            typeof ref.set === 'string' && /^[a-z0-9]{2,8}$/.test(ref.set) &&
            text(ref.number, 32) && ref.number.trim() === ref.number && !/[\\/?#%]/.test(ref.number) &&
            typeof ref.lang === 'string' && /^[a-z]{2,8}$/.test(ref.lang)));
        // The wire format carries references, not evidence from the catalog.
        // Consumers must verify compatibility before using them in the editor.
        return row;
    }

    function validateDeck(deck) {
        need(fields(deck, 'id', 'name', 'rows') && id(deck.id) && text(deck.name, 200) &&
            Array.isArray(deck.rows) && deck.rows.length <= 500);
        const ids = new Set([deck.id]);
        for (const row of deck.rows) {
            validateRow(row);
            need(!ids.has(row.id));
            ids.add(row.id);
        }
        need(size(deck) <= 512 * 1024, 'deck_limit');
        return deck;
    }

    function validatePortable(value) {
        need(fields(value, 'format', 'schema', 'decks') && value.format === 'miau.decks.portable' &&
            value.schema === 1 && Array.isArray(value.decks) && value.decks.length <= 100);
        const ids = new Set();
        for (const deck of value.decks) {
            validateDeck(deck);
            for (const item of [deck, ...deck.rows]) {
                need(!ids.has(item.id));
                ids.add(item.id);
            }
        }
        need(size(value) <= 8 * 1024 * 1024, 'portable_limit');
        return value;
    }

    // The caller persists this copy with the editor snapshot before staging.
    // Existing editor deck IDs and unknown local-only fields are retained.
    function identifyLocal(deck, verifyArt, newId = () => crypto.randomUUID()) {
        const local = copy(deck);
        if (!Object.hasOwn(local, 'syncId')) local.syncId = newId();
        for (const row of local.cards) {
            if (!Object.hasOwn(row, 'syncId')) row.syncId = newId();
        }
        projectLocal(local, verifyArt);
        return local;
    }

    function projectLocal(local, verifyArt) {
        return validateDeck({
            id: local.syncId,
            name: local.name,
            rows: local.cards.map(row => {
                need(!row.preferredArt || verifyArt?.(row) === true, 'unverified_art');
                return {
                    id: row.syncId,
                    name: row.name,
                    board: row.board ?? 'Main',
                    count: row.count,
                    owned: row.owned ?? 0,
                    note: row.note ?? '',
                    functions: row.functions ?? null,
                    oracleId: row.preferredArt?.oracleId ?? null,
                    printingId: null,
                    artPrintingId: row.preferredArt?.printingId ?? null,
                    printingRef: null,
                };
            }),
        });
    }

    function normalized(value) {
        if (Array.isArray(value)) return value.map(normalized);
        if (value && typeof value === 'object') {
            return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalized(value[key])]));
        }
        return value;
    }
    const rowMap = deck => new Map(deck.rows.map(row => [row.id, row]));
    const same = (a, b) => JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
    function sameDeck(a, b) {
        if (!a || !b) return a === b;
        const rows = rowMap(b);
        return a.name === b.name && a.id === b.id && a.rows.length === rows.size &&
            a.rows.every(row => same(row, rows.get(row.id)));
    }

    function diff(base, local) {
        if (!base) return local ? [{ type: 'create', name: local.name, rows: local.rows }] : [];
        if (!local) return [{ type: 'delete' }];
        const before = rowMap(base);
        const after = rowMap(local);
        const changes = [];
        if (base.name !== local.name) changes.push({ type: 'rename', name: local.name });
        for (const old of base.rows) if (!after.has(old.id)) changes.push({ type: 'removeRow', rowId: old.id });
        for (const row of local.rows) if (!same(row, before.get(row.id))) changes.push({ type: 'putRow', row });
        return changes;
    }

    function merge(base, local, remote) {
        if (sameDeck(local, remote)) return { deck: local };
        if (sameDeck(base, local)) return { deck: remote };
        if (sameDeck(base, remote)) return { deck: local };
        if (!base || !local || !remote) return null;
        const localRows = rowMap(local), remoteRows = rowMap(remote), baseRows = rowMap(base);
        const structural = deck => deck.rows.map(row => structuralFields.map(key => row[key])
            .concat(row.id)).sort((a, b) => a.at(-1).localeCompare(b.at(-1)));
        if (!same(structural(base), structural(local)) && !same(structural(base), structural(remote)) &&
            !same(structural(local), structural(remote))) return null;
        let conflict = false;
        const choose = (old, a, b) => {
            if (same(a, b) || same(old, b)) return a;
            if (same(old, a)) return b;
            conflict = true;
            return a;
        };
        const rows = [];
        for (const key of new Set([...localRows.keys(), ...remoteRows.keys()])) {
            const old = baseRows.get(key), a = localRows.get(key), b = remoteRows.get(key);
            if (!old || !a || !b) {
                const row = choose(old, a, b);
                if (row) rows.push(row);
                continue;
            }
            rows.push(Object.fromEntries(rowFields.map(field => [field, choose(old[field], a[field], b[field])])));
        }
        const deck = { id: base.id, name: choose(base.name, local.name, remote.name), rows };
        if (conflict) return null;
        try { return { deck: validateDeck(deck) }; }
        catch { return null; }
    }

    // The backend shares one exclusive writer per scope across all its
    // clients. Hold it from read through atomic replacement (or RPC receipt).
    function createJournal({ account, generation, consentEpoch, storage, rpc, isCurrent, newId = () => crypto.randomUUID() }) {
        need(typeof account === 'string' && account.length > 0 && generation !== null && catalogId(generation) && revision(consentEpoch));
        const scope = [account, generation, consentEpoch];
        need(typeof storage?.withWriter === 'function', 'journal_writer_required');
        const current = () => need(isCurrent(), 'session_changed');
        async function transact(work) {
            current();
            return storage.withWriter(scope, async () => {
                current();
                const data = (await storage.read(scope)) ?? { schema: 1, cursor: '0', entries: {}, available: {} };
                need(data.schema === 1 && revision(data.cursor), 'resync_required');
                current();
                return work(copy(data));
            });
        }
        async function save(data) {
            current();
            await storage.write(scope, data);
            current();
        }
        const envelope = { schema: 1, generation, consentEpoch };
        function verifyEnvelope(response) {
            need(response?.schema === 1 && response.generation === generation &&
                response.consentEpoch === consentEpoch, 'resync_required');
        }
        function verifyChange(change, after) {
            need(fields(change, 'cursor', 'deckId', 'revision', 'deleted', 'deck', 'rowTombstones') &&
                revision(change.cursor) && BigInt(change.cursor) > BigInt(after) &&
                id(change.deckId) && revision(change.revision) && change.revision !== '0' &&
                typeof change.deleted === 'boolean' && Array.isArray(change.rowTombstones) &&
                change.rowTombstones.every(id) && new Set(change.rowTombstones).size === change.rowTombstones.length);
            if (change.deleted) need(change.deck === null);
            else {
                const deck = validateDeck(change.deck);
                const deleted = new Set(change.rowTombstones);
                need(deck.id === change.deckId && !deck.rows.some(row => deleted.has(row.id)));
            }
        }
        function reconcile(entry, remote) {
            if (BigInt(remote.revision) <= BigInt(entry.revision) ||
                (entry.conflict && BigInt(remote.revision) <= BigInt(entry.conflict.remote.revision))) return;
            if (entry.awaitingRevision && BigInt(remote.revision) < BigInt(entry.awaitingRevision)) return;
            delete entry.awaitingRevision;
            const ambiguousLink = entry.revision === '0';
            const result = entry.conflict || ambiguousLink ? null : merge(entry.base, entry.local, remote.deck);
            const removedRows = new Set(remote.rowTombstones);
            if (!result || result.deck?.rows.some(row => removedRows.has(row.id))) {
                entry.conflict = { base: entry.base, local: entry.local, remote, ambiguousLink };
                return;
            }
            entry.base = remote.deck;
            entry.local = result.deck;
            entry.revision = remote.revision;
            entry.rowTombstones = remote.rowTombstones;
        }
        return {
            snapshot: () => transact(data => data),
            stage: deck => {
                const local = copy(validateDeck(deck));
                return transact(async data => {
                    const entry = data.entries[local.id];
                    need(!data.available[local.id], 'unlinked_remote');
                    need(entry?.local !== null && !entry?.conflict, 'resolve_conflict');
                    const tombstones = new Set(entry?.rowTombstones);
                    need(!local.rows.some(row => tombstones.has(row.id)), 'tombstoned_identity');
                    data.entries[local.id] = { base: null, revision: '0', ...entry, local };
                    await save(data);
                });
            },
            selectRemote: deckId => transact(async data => {
                const remote = data.available[deckId];
                need(id(deckId) && remote && !remote.deleted && !data.entries[deckId], 'unlinked_remote');
                data.entries[deckId] = { base: remote.deck, local: remote.deck, revision: remote.revision,
                    rowTombstones: remote.rowTombstones };
                delete data.available[deckId];
                await save(data);
            }),
            deleteRemote: deckId => transact(async data => {
                const entry = data.entries[deckId];
                need(id(deckId) && entry?.local && !entry.conflict, 'resolve_conflict');
                entry.local = null;
                await save(data);
            }),
            resolve: (deckId, choice) => transact(async data => {
                const entry = data.entries[deckId];
                need(id(deckId) && entry?.conflict && ['local', 'remote'].includes(choice), 'resolve_conflict');
                const { local, remote, ambiguousLink } = entry.conflict;
                need(choice === 'remote' || !ambiguousLink, 'unlinked_remote');
                const selected = choice === 'local' ? local : remote.deck;
                const removedRows = new Set(remote.rowTombstones);
                need(choice === 'remote' || (!remote.deleted && !selected?.rows.some(row => removedRows.has(row.id))),
                    'tombstoned_identity');
                (entry.resolved ??= []).push(entry.conflict);
                entry.base = remote.deck;
                entry.revision = remote.revision;
                entry.rowTombstones = remote.rowTombstones;
                entry.local = selected;
                delete entry.conflict;
                await save(data);
            }),
            push: deckId => transact(async data => {
                const entry = data.entries[deckId];
                need(id(deckId) && entry && !entry.conflict, 'resolve_conflict');
                need(!entry.awaitingRevision, 'pull_required');
                if (!entry.pending) {
                    const changes = diff(entry.base, entry.local);
                    if (!changes.length) return 'current';
                    const opId = newId();
                    need(id(opId));
                    const request = { ...envelope, opId, deckId, expectedRevision: entry.revision, changes };
                    need(size(request) <= 512 * 1024, 'deck_limit');
                    entry.pending = { request, target: entry.local };
                    await save(data);
                }
                const { request, target } = entry.pending;
                let receipt;
                try { receipt = await rpc('deck_sync_v1_commit', copy(request)); }
                catch (error) {
                    current();
                    if (error.code === 'revision_conflict') {
                        need(revision(error.revision) && BigInt(error.revision) > BigInt(entry.revision));
                        // The server guarantees that this op was not applied.
                        // Pull its snapshot before rebasing or asking for a choice.
                        delete entry.pending;
                        entry.awaitingRevision = error.revision;
                        await save(data);
                        return 'pull_required';
                    }
                    throw error;
                }
                current();
                verifyEnvelope(receipt);
                need(receipt.status === 'committed' && receipt.opId === request.opId && receipt.deckId === deckId &&
                    revision(receipt.revision) && BigInt(receipt.revision) === BigInt(request.expectedRevision) + 1n &&
                    revision(receipt.cursor) && receipt.cursor !== '0');
                const removed = request.changes.filter(change => change.type === 'removeRow').map(change => change.rowId);
                entry.rowTombstones = [...new Set([...(entry.rowTombstones ?? []), ...removed])];
                entry.base = target;
                entry.revision = receipt.revision;
                delete entry.pending;
                await save(data);
                return 'committed';
            }),
            pull: () => transact(async data => {
                // Resolve uncertain commits via their original opId before pulling.
                need(!Object.values(data.entries).some(entry => entry.pending), 'retry_pending');
                const response = await rpc('deck_sync_v1_pull', { ...envelope, cursor: data.cursor, limit: 50 });
                current();
                verifyEnvelope(response);
                need(revision(response.nextCursor) && typeof response.hasMore === 'boolean' &&
                    Array.isArray(response.changes) && response.changes.length <= 50 &&
                    (!response.hasMore || response.changes.length > 0));
                let cursor = data.cursor;
                for (const change of response.changes) {
                    verifyChange(change, cursor);
                    cursor = change.cursor;
                    const entry = data.entries[change.deckId];
                    if (entry) reconcile(entry, change);
                    else data.available[change.deckId] = change;
                }
                need(response.nextCursor === cursor);
                need(Object.values(data.available).filter(item => !item.deleted).length +
                    Object.values(data.entries).filter(item => item.base).length <= 100, 'deck_limit');
                data.cursor = cursor;
                await save(data);
                return response.hasMore;
            }),
        };
    }

    // The host calls this only after explicit consent and reconciliation.
    // The RPC adapter receives the current access token outside the JSON.
    async function connect({ session, generation, consentEpoch, storage, rpc }) {
        const account = await session.credential();
        need(account?.isCurrent(), 'signed_out');
        return createJournal({
            account: account.owner, generation, consentEpoch, storage, isCurrent: account.isCurrent,
            async rpc(name, body) {
                need(account.isCurrent(), 'session_changed');
                const active = await session.credential();
                need(active?.owner === account.owner && active.isCurrent() && account.isCurrent(), 'session_changed');
                try {
                    const response = await rpc(name, body, active.token);
                    need(active.isCurrent() && account.isCurrent(), 'session_changed');
                    return response;
                } catch (error) {
                    if (active.isCurrent() && account.isCurrent() &&
                        (error?.status === 401 || error?.status === 403 ||
                            ['unauthorized', 'forbidden', 'session_revoked', 'consent_revoked'].includes(error?.code))) {
                        await session.revoke();
                    }
                    throw error;
                }
            },
        });
    }

    return { connect, createJournal, identifyLocal, projectLocal, validatePortable, isId: id, sameDeck, diff };
})();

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

// SPDX-License-Identifier: GPL-3.0-only
const DeckEditorSync = (() => {
    const error = code => Object.assign(new Error(code), { code });
    const requireSync = (value, code = 'invalid_journal') => { if (!value) throw error(code); };
    const json = value => JSON.stringify(value);
    const latest = (left, right) => BigInt(left) > BigInt(right);
    const empty = () => ({ schema: 2, selected: null, scopes: {} });
    const scope = (state, key = state?.selected) => state?.scopes[key];
    const bySyncId = (decks, id) => decks.find(deck => deck.syncId === id);
    function selectedOwner(state) {
        try {
            const key = state?.selected, active = scope(state, key);
            if (!key || !active?.bootstrap?.consentEnabled) return null;
            const tuple = JSON.parse(key);
            return Array.isArray(tuple) && tuple.length === 3 && typeof tuple[0] === 'string' && tuple[0] &&
                tuple[1] === active.bootstrap.generation && tuple[2] === active.bootstrap.consentEpoch ? tuple[0] : null;
        } catch { return null; }
    }
    const identify = (deck, previous) => {
        if (!previous || !DeckSync.isId(previous.syncId)) deck.syncId = crypto.randomUUID();
        else deck.syncId = previous.syncId;
        const existing = new Set((previous && DeckSync.isId(previous.syncId) ? previous.cards : []).map(row => row.syncId).filter(DeckSync.isId));
        for (const row of deck.cards) {
            if (!existing.delete(row.syncId)) row.syncId = crypto.randomUUID();
        }
    };

    // The editor snapshot is the durable source for the newest local edit.
    // Dirty markers and editor rows are committed together. Once an RPC is
    // prepared, its request and target are immutable until a receipt or CAS error.
    function capture(state, decks, before) {
        const active = scope(state);
        for (const deck of decks) {
            if (!DeckSync.isId(deck.syncId)) continue;
            const original = bySyncId(before, deck.syncId);
            // An edit outside the consenting scope cannot later become part
            // of that account's full-deck draft. Keep the old journal and
            // make this local deck private, requiring fresh consent/identity.
            const elsewhere = Object.values(state.scopes).some(space =>
                space !== active && !!space.entries[deck.syncId]);
            if (original?.id === deck.id && elsewhere && !active?.entries[deck.syncId] &&
                json(deck) !== json(original)) {
                delete deck.syncId;
                for (const row of deck.cards) delete row.syncId;
                continue;
            }
            identify(deck, original?.id === deck.id ? original : null);
        }
        for (const [id, entry] of Object.entries(active?.entries ?? {})) {
            if (entry.paused || entry.detached || entry.deleted) continue;
            const original = bySyncId(before, id);
            const deck = bySyncId(decks, id);
            if (!deck) {
                if (original) {
                    entry.dirty = entry.deleted = true;
                    entry.draft = null;
                }
                continue;
            }
            if (json(deck) !== json(original)) {
                entry.dirty = true;
                entry.draft = structuredClone(deck);
            }
        }
    }

    function replaceLibrary(state) {
        for (const active of Object.values(state.scopes)) {
            for (const entry of Object.values(active.entries)) entry.detached = true;
        }
    }

    const rpcPaths = new Set(['deck_sync_bootstrap', 'deck_sync_consent', 'deck_sync_v2_commit', 'deck_sync_v2_pull']);
    const responseLimit = 32 * 1024 * 1024;
    function strictJSON(text) {
        // Scan decoded JSON string tokens, so escaped copies of a key compare
        // equal. JSON.parse below remains responsible for grammar and types.
        const containers = [];
        const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:]/g;
        let token;
        while ((token = tokens.exec(text))) {
            const value = token[0];
            if (value === '{' || value === '[') containers.push(value === '{' ? new Set() : null);
            else if (value === '}' || value === ']') containers.pop();
            else if (value[0] === '"') {
                let after = tokens.lastIndex;
                while (' \n\r\t'.includes(text[after] ?? '\0')) after++;
                if (text[after] !== ':') continue;
                const keys = containers.at(-1);
                const key = JSON.parse(value);
                requireSync(keys && !keys.has(key), 'rpc_response');
                keys.add(key);
            }
        }
        return JSON.parse(text);
    }

    function transport({ issuer, publishableKey, request = fetch }) {
        requireSync(new URL(issuer).protocol === 'https:' && new URL(issuer).origin === issuer &&
            typeof publishableKey === 'string' && publishableKey, 'rpc_config');
        return async (name, body, token) => {
            requireSync(rpcPaths.has(name), 'rpc_config');
            let response;
            try {
                response = await request(new URL('/rest/v1/rpc/' + name, issuer), {
                    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
                    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
                    headers: { authorization: 'Bearer ' + token, apikey: publishableKey,
                        'content-type': 'application/json', accept: 'application/json' }, body: json(body),
                });
            } catch { throw error('offline'); }
            if (response.status === 401 || response.status === 403) throw error('session_revoked');
            if (response.status === 429 || response.status >= 500) throw error('offline');
            requireSync(response.ok || response.status === 409, 'rpc_rejected');
            requireSync(response.body && Number(response.headers.get('content-length')) <= responseLimit, 'rpc_response');
            const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
            let text = '', size = 0;
            try {
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    requireSync(size <= responseLimit, 'rpc_response');
                    text += decoder.decode(value, { stream: true });
                }
                text += decoder.decode();
            } catch {
                await reader.cancel().catch(() => {});
                throw error('rpc_response');
            } finally { reader.releaseLock(); }
            let result;
            try { result = strictJSON(text); } catch { throw error('rpc_response'); }
            if (response.status === 409) throw DeckSyncV2.conflictError(response.status, result);
            return result;
        };
    }

    function create({ editor, account, rpc, project, materialize }) {
        let busy = false;
        const revoked = new Set();
        const exclusive = async work => {
            requireSync(!busy, 'sync_busy');
            busy = true;
            try { return await work(); }
            finally { busy = false; }
        };
        const guard = lease => requireSync(lease.isCurrent(), 'session_changed');
        const clearSelection = async () => {
            await editor.saveQueue;
            if (editor.syncState?.selected != null) await editor.syncChange(state => { state.selected = null; });
        };
        async function checkedIdentity(read) {
            let identity;
            try { identity = await read(); }
            catch (failure) {
                if (['oauth_identity', 'oauth_rejected', 'session_clear_failed', 'session_remove_failed'].includes(failure.code)) {
                    await clearSelection();
                }
                throw failure;
            }
            if (!identity || (editor.syncState?.selected != null && selectedOwner(editor.syncState) !== identity.owner)) {
                await clearSelection();
            }
            return identity;
        }
        const send = async (lease, name, body) => {
            guard(lease);
            try {
                const result = await rpc(name, body, lease.token);
                guard(lease);
                return result;
            } catch (failure) {
                if (lease.isCurrent() && failure.code === 'session_revoked') {
                    const results = await Promise.allSettled([account.revoke(), clearSelection()]);
                    for (const result of results) if (result.status === 'rejected') throw result.reason;
                }
                throw failure;
            }
        };
        async function bind(enable = false) {
            const lease = await checkedIdentity(account.credential);
            requireSync(lease?.isCurrent(), 'signed_out');
            let bootstrap = DeckSyncV2.validateBootstrap(await send(lease, 'deck_sync_bootstrap', DeckSyncV2.bootstrapRequest()));
            if (enable && !bootstrap.consentEnabled) {
                const result = await send(lease, 'deck_sync_consent', DeckSyncV2.consentRequest(bootstrap, true, true));
                bootstrap = DeckSyncV2.validateConsentResponse(bootstrap, true, result);
            }
            const key = bootstrap.consentEnabled ? json([lease.owner, bootstrap.generation, bootstrap.consentEpoch]) : null;
            if (editor.syncState?.selected !== key || (key && !scope(editor.syncState, key))) {
                await editor.syncChange(state => {
                    guard(lease);
                    state.selected = key;
                    if (key) state.scopes[key] ??= { bootstrap, cursor: '0', entries: {}, seen: {} };
                });
            }
            return { lease, key, bootstrap };
        }
        function withScope(context, work) {
            return editor.syncChange((state, decks) => {
                guard(context.lease);
                requireSync(context.key && state.selected === context.key && scope(state), 'consent_required');
                return work(scope(state), decks, state);
            });
        }

        async function push(context, id) {
            const active = scope(editor.syncState, context.key);
            const entry = active.entries[id];
            if (revoked.has(id) || entry.paused || entry.detached || entry.awaiting || (!entry.pending && !entry.dirty)) return;
            if (!entry.pending && latest(active.seen[id]?.revision ?? '0', entry.revision)) return;
            if (!entry.pending) {
                const local = entry.draft;
                // A draft is captured under the account that consented to it.
                // A later account or signed-out edit cannot alter the request.
                requireSync(local?.syncId === id || (local === null && entry.deleted), 'invalid_journal');
                const target = local ? await project(local) : null;
                await withScope(context, space => {
                    const record = space.entries[id];
                    requireSync(json(record.draft) === json(local), 'editor_changed');
                    requireSync(!revoked.has(id) && !record.paused, 'consent_required');
                    const changes = DeckSync.diff(record.base, target);
                    record.dirty = false;
                    if (changes.length) {
                        const request = DeckSyncV2.commitRequest(space.bootstrap, {
                            opId: crypto.randomUUID(), deckId: id, expectedRevision: record.revision, changes,
                        });
                        record.pending = { request, target };
                    } else delete record.draft;
                });
            }
            const pending = scope(editor.syncState, context.key).entries[id].pending;
            if (!pending || revoked.has(id)) return;
            let receipt;
            try {
                receipt = await send(context.lease, 'deck_sync_v2_commit', pending.request);
            } catch (failure) {
                if (failure.code !== 'revision_conflict') throw failure;
                requireSync(latest(failure.actualRevision, pending.request.expectedRevision), 'rpc_response');
                await withScope(context, space => {
                    const record = space.entries[id];
                    delete record.pending;
                    record.dirty = true;
                    record.awaiting = failure.actualRevision;
                });
                return;
            }
            DeckSyncV2.validateCommitReceipt(context.bootstrap, pending.request, receipt);
            await withScope(context, space => {
                const record = space.entries[id];
                record.revision = receipt.revision;
                record.base = pending.target;
                delete record.pending;
                if (!record.dirty) delete record.draft;
            });
        }

        async function pull(context) {
            const active = scope(editor.syncState, context.key);
            const request = DeckSyncV2.pullRequest(context.bootstrap, active.cursor);
            const page = DeckSyncV2.validatePullPage(context.bootstrap, request,
                await send(context.lease, 'deck_sync_v2_pull', request), Object.values(active.seen));
            await withScope(context, space => {
                for (const change of page.changes) {
                    space.seen[change.deckId] = change;
                    const record = space.entries[change.deckId];
                    if (record?.awaiting && !latest(record.awaiting, change.revision)) delete record.awaiting;
                }
                space.cursor = page.nextCursor;
            });
            return page.hasMore;
        }

        function overview() {
            const active = scope(editor.syncState);
            const entries = active?.entries ?? {};
            const remote = active?.seen ?? {};
            const deckName = (id, entry) => bySyncId(editor.syncSavedDecks, id)?.name ??
                entry.base?.name ?? remote[id]?.deck?.name ?? 'Deck excluído';
            return {
                entries: Object.entries(entries).map(([id, entry]) => ({
                    id, name: deckName(id, entry), paused: !!entry.paused || !!entry.detached,
                    pending: !!entry.dirty || !!entry.pending || !!entry.awaiting,
                    conflict: latest(remote[id]?.revision ?? '0', entry.revision) ? remote[id] : null,
                })),
                available: Object.values(remote).filter(change => !change.deleted && !entries[change.deckId]),
            };
        }

        return {
            overview,
            status: () => checkedIdentity(account.status),
            async signIn() {
                // Freeze the old owner's journal before allowing the credential
                // store to switch identities. A failed snapshot prohibits login.
                await clearSelection();
                return account.signIn();
            },
            async signOut() {
                // Invalidate the lease immediately, and enqueue scope clearing
                // before waiting for revocation network I/O.
                const ending = account.signOut();
                const results = await Promise.allSettled([ending, clearSelection()]);
                for (const result of results) if (result.status === 'rejected') throw result.reason;
                return results[0].value;
            },
            enroll: (localId, confirmed) => exclusive(async () => {
                requireSync(confirmed === true && editor.syncSavedDecks.some(deck => deck.id === localId), 'confirmation_required');
                const context = await bind(true);
                await withScope(context, (space, decks, state) => {
                    const deck = decks.find(item => item.id === localId);
                    requireSync(deck, 'editor_changed');
                    // Explicit enrollment in another account/generation
                    // gets a new incarnation; never reuse the other scope ID.
                    const elsewhere = Object.values(state.scopes).some(other =>
                        other !== space && !!other.entries[deck.syncId]);
                    identify(deck, elsewhere && !space.entries[deck.syncId] ? null : deck);
                    const previous = space.entries[deck.syncId];
                    requireSync(!previous?.detached && !previous?.deleted, 'retired_identity');
                    requireSync(previous || !space.seen[deck.syncId], 'unlinked_remote');
                    revoked.delete(deck.syncId);
                    space.entries[deck.syncId] = { revision: '0', base: null, ...previous, paused: false, dirty: true,
                        draft: structuredClone(deck) };
                });
            }),
            pause: async (id, confirmed) => {
                requireSync(confirmed === true, 'confirmation_required');
                // Local revocation works offline. Keep an uncertain request
                // frozen for reconciliation if the user explicitly re-enrolls.
                const key = editor.syncState?.selected;
                requireSync(scope(editor.syncState, key)?.entries[id], 'consent_required');
                revoked.add(id);
                await editor.syncChange(state => {
                    const entry = scope(state, key)?.entries[id];
                    requireSync(entry, 'consent_required');
                    entry.paused = true;
                });
            },
            sync: () => exclusive(async () => {
                await editor.saveQueue;
                const context = await bind();
                if (!context.key) return { entries: [], available: [] };
                const entries = scope(editor.syncState).entries;
                // Reconcile uncertain sends before consuming the change log.
                for (const [id, entry] of Object.entries(entries)) if (entry.pending) await push(context, id);
                for (let page = 0; page < 20; page++) {
                    if (!await pull(context)) break;
                    if (page === 19) throw error('more_pages');
                }
                for (const id of Object.keys(entries)) await push(context, id);
                await pull(context);
                return overview();
            }),
            choose: (id, revision, choice, confirmed) => exclusive(async () => {
                requireSync(confirmed === true && ['local', 'remote'].includes(choice), 'confirmation_required');
                const context = await bind();
                const observed = scope(editor.syncState, context.key)?.seen[id];
                const linked = scope(editor.syncState, context.key)?.entries[id];
                const local = json(bySyncId(editor.syncSavedDecks, id));
                requireSync(observed?.revision === revision && latest(revision, linked?.revision ?? '0') &&
                    !linked?.paused && !linked?.detached && !linked?.pending, 'editor_changed');
                requireSync(choice === 'remote' || linked, 'unlinked_remote');
                const projected = choice === 'remote' && !observed.deleted ? await materialize(observed.deck) : null;
                await withScope(context, (space, decks) => {
                    const current = space.entries[id], live = bySyncId(decks, id);
                    requireSync(space.seen[id]?.revision === revision && current?.revision === linked?.revision &&
                        json(live) === local, 'editor_changed');
                    if (choice === 'local' && observed.deleted) {
                        requireSync(live, 'editor_changed');
                        identify(live);
                        space.entries[live.syncId] = { revision: '0', base: null, dirty: true, draft: structuredClone(live) };
                    } else if (choice === 'local') {
                        if (live) {
                            for (const row of live.cards) {
                                if (observed.rowTombstones.includes(row.syncId)) row.syncId = crypto.randomUUID();
                            }
                        }
                    } else if (projected) {
                        requireSync(current || !live, 'unlinked_remote');
                        if (live) {
                            if (current?.dirty) {
                                const backup = structuredClone(live);
                                backup.id = crypto.randomUUID();
                                backup.name = backup.name.slice(0, 230) + ' (cópia local)';
                                delete backup.syncId;
                                for (const row of backup.cards) delete row.syncId;
                                decks.push(backup);
                            }
                            live.name = projected.name;
                            live.cards = projected.cards;
                        } else decks.push(projected);
                    } else if (live) {
                        // Keep the local deck as a private copy. Its prior
                        // account identity is permanently retired.
                        identify(live);
                    }
                    const dirty = choice === 'local' && !observed.deleted;
                    space.entries[id] = { revision, base: observed.deck, dirty,
                        deleted: observed.deleted || (dirty && !live),
                        ...(dirty ? { draft: live ? structuredClone(live) : null } : {}) };
                });
            }),
        };
    }

    return { empty, capture, replaceLibrary, create, transport, selectedOwner };
})();

// SPDX-License-Identifier: GPL-3.0-only
const MiauAccount = (() => {
    'use strict';
    // Registration, redirect and RPC gates live in the release build.
    // There is no user-configurable issuer or server URL.
    const release = null;
    const failure = code => Object.assign(new Error(code), { code });
    const sessionKey = 'miau-decks-account-v1';
    const memory = () => {
        let value;
        return { read: () => value, write: record => { value = record; } };
    };

    function obsidianStorage(secretStorage) {
        if (!secretStorage?.getSecret || !secretStorage?.setSecret) return memory();
        return {
            read: () => JSON.parse(secretStorage.getSecret(sessionKey) || 'null'),
            write: record => secretStorage.setSecret(sessionKey, record === null ? '' : JSON.stringify(record)),
        };
    }

    async function localOwner(storage) {
        // Local ownership proof only: no OAuth refresh/network and never
        // expose or serialize the credential in an editor snapshot.
        try {
            const saved = await storage.read();
            return saved?.signedOut !== true && typeof saved?.owner === 'string' && saved.owner &&
                typeof saved.refresh === 'string' && saved.refresh && typeof saved.clientId === 'string' &&
                saved.clientId ? saved.owner : null;
        } catch { return null; }
    }
    function base64url(bytes) {
        return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function create({ issuer, clientId, redirect, publishableKey, launch, storage, request = fetch, now = Date.now }) {
        const origin = new URL(issuer);
        const callback = new URL(redirect);
        if (origin.protocol !== 'https:' || origin.origin !== issuer || !clientId || !publishableKey ||
            !['https:', 'obsidian:'].includes(callback.protocol) || callback.search || callback.hash ||
            callback.username || callback.password || !callback.hostname) throw failure('oauth_config');

        let queue = Promise.resolve();
        let lifecycle = 0;
        let credentialEpoch = 0;
        let signedOut = false;
        let access = null;
        let loginAbort = null;
        const serialize = work => {
            const job = queue.then(work);
            queue = job.catch(() => {});
            return job;
        };
        function check(expected) {
            if (lifecycle !== expected) throw failure('session_changed');
        }
        async function api(path, options = {}) {
            let response;
            try {
                response = await request(new URL('/auth/v1/' + path, origin), {
                    ...options, headers: { ...options.headers, apikey: publishableKey },
                    redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
                    signal: AbortSignal.timeout(20000),
                });
            } catch {
                throw failure('offline');
            }
            if (!response.ok) throw failure(response.status === 429 || response.status >= 500 ? 'offline' : 'oauth_rejected');
            if (response.status === 204 || path.startsWith('logout?')) return null;
            try { return await response.json(); }
            catch { throw failure('oauth_response'); }
        }
        async function exchange(form, expected, previous) {
            const tokens = await api('oauth/token', {
                method: 'POST', body: new URLSearchParams({ ...form, client_id: clientId }),
            });
            const token = tokens?.access_token;
            const refresh = tokens?.refresh_token ?? previous?.refresh;
            if (typeof token !== 'string' || !token || typeof refresh !== 'string' || !refresh ||
                tokens.token_type?.toLowerCase?.() !== 'bearer' ||
                !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw failure('oauth_response');
            check(expected);
            let user;
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    user = await api('oauth/userinfo', { headers: { Authorization: 'Bearer ' + token } });
                    break;
                } catch (error) {
                    check(expected);
                    if (error.code !== 'offline' || attempt === 2) throw error;
                }
            }
            check(expected);
            if (typeof user?.sub !== 'string' || !user.sub || typeof user.email !== 'string' ||
                !user.email || user.email_verified !== true || (previous && previous.owner !== user.sub)) {
                throw failure('oauth_identity');
            }
            await storage.write({ owner: user.sub, refresh, clientId });
            check(expected);
            access = { owner: user.sub, email: user.email, token, expires: now() + 1000 * tokens.expires_in };
            return access;
        }
        function invalidate() {
            lifecycle++;
            credentialEpoch++;
            signedOut = true;
            loginAbort?.abort();
            access = null;
        }
        async function clearSession() {
            // Replace the refresh credential before attempting removal. If
            // removal is denied, the durable value can only restore signed-out.
            let marked = false;
            try {
                await storage.write({ signedOut: true });
                marked = true;
            } catch {
                // Still attempt removal if the store refused replacement.
            }
            try { await storage.write(null); }
            catch { throw failure(marked ? 'session_remove_failed' : 'session_clear_failed'); }
        }
        const restorable = saved => saved && saved.signedOut !== true && saved.clientId === clientId &&
            typeof saved.owner === 'string' && saved.owner && typeof saved.refresh === 'string' && saved.refresh;
        function credential() {
            const expected = lifecycle;
            return serialize(async () => {
                check(expected);
                if (signedOut) return null;
                if (!access || access.expires <= now() + 30000) {
                    // Existing leases stop authorizing work as soon as a
                    // refresh starts, including failed and slow rotations.
                    credentialEpoch++;
                    access = null;
                    const saved = await storage.read();
                    check(expected);
                    if (!restorable(saved)) return null;
                    try {
                        await exchange({ grant_type: 'refresh_token', refresh_token: saved.refresh }, expected, saved);
                    } catch (error) {
                        check(expected);
                        if (['oauth_identity', 'oauth_rejected'].includes(error.code)) {
                            invalidate();
                            await clearSession();
                        }
                        throw error;
                    }
                }
                check(expected);
                const issued = credentialEpoch;
                return { ...access, isCurrent: () => lifecycle === expected && credentialEpoch === issued };
            });
        }
        return {
            async status() {
                const active = await credential();
                return active?.isCurrent() ? { owner: active.owner, email: active.email } : null;
            },
            credential,
            signIn() {
                const expected = lifecycle;
                return serialize(async () => {
                    check(expected);
                    if (access || (!signedOut && restorable(await storage.read()))) throw failure('already_signed_in');
                    check(expected);
                    const abort = new AbortController();
                    loginAbort = abort;
                    let timer;
                    try {
                        const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
                        const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
                        const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',
                            new TextEncoder().encode(verifier))));
                        const url = new URL('/auth/v1/oauth/authorize', origin);
                        url.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect,
                            state, code_challenge: challenge, code_challenge_method: 'S256', scope: 'email' });
                        const started = now();
                        const cancelled = new Promise((_, reject) => {
                            abort.signal.addEventListener('abort', () => reject(failure('oauth_cancelled')), { once: true });
                            timer = setTimeout(() => abort.abort(), 600000);
                        });
                        if (abort.signal.aborted) throw failure('oauth_cancelled');
                        const returned = await Promise.race([cancelled, launch(url.href, abort.signal)]);
                        check(expected);
                        const result = new URL(returned);
                        const params = result.searchParams;
                        const codes = params.getAll('code');
                        const states = params.getAll('state');
                        const fragment = result.href.includes('#');
                        result.search = '';
                        if (fragment || result.href !== callback.href || now() < started || now() - started > 600000 ||
                            states.length !== 1 || states[0] !== state || codes.length !== 1 || !codes[0] ||
                            params.has('error')) throw failure('oauth_callback');
                        const active = await exchange({ grant_type: 'authorization_code', redirect_uri: redirect,
                            code: codes[0], code_verifier: verifier }, expected);
                        check(expected);
                        signedOut = false;
                        return { owner: active.owner, email: active.email };
                    } finally {
                        clearTimeout(timer);
                        abort.abort();
                        loginAbort = null;
                    }
                });
            },
            revoke() {
                invalidate();
                return serialize(clearSession);
            },
            signOut() {
                const previous = access;
                invalidate();
                return serialize(async () => {
                    // Try server revocation even if local cleanup reports a
                    // failure. The result never makes this session current.
                    const cleanupError = await clearSession().then(() => null, error => error);
                    let revoked = false;
                    if (previous && previous.expires > now()) {
                        try {
                            await api('logout?scope=local', {
                                method: 'POST', headers: { Authorization: 'Bearer ' + previous.token },
                            });
                            revoked = true;
                        } catch {
                            // Local logout already took effect.
                        }
                    }
                    if (cleanupError) throw cleanupError;
                    return { revoked };
                });
            },
        };
    }

    function settings(root, platformStorage, platform, editor) {
        root.createEl('h3', { text: 'Conta Miau' });
        const status = root.createEl('p', { attr: { role: 'status' } });
        // A release configuration can only be added after server-side
        // rejection of PKCE plain has been verified at the authorize endpoint.
        const config = release?.pkceS256Enforced === true ? release[platform] : null;
        if (!config) {
            status.textContent = 'A Conta Miau está indisponível nesta versão. Seus decks continuam disponíveis neste dispositivo.';
            return;
        }
        const account = editor.deckAccount ??= create({ ...config, storage: platformStorage() });
        const sync = editor.enableDeckSync(account, DeckEditorSync.transport(config));
        const login = root.createEl('button', { text: 'Entrar na Conta Miau', attr: { type: 'button' } });
        const logout = root.createEl('button', { text: 'Sair da conta', attr: { type: 'button' } });
        const controls = root.createDiv();
        const messages = {
            offline: 'Sem conexão. Seus decks e as alterações pendentes estão salvos neste dispositivo.',
            unverified_catalog: 'Não foi possível confirmar uma impressão ou arte. O deck local foi preservado.',
            unverified_art: 'Não foi possível carregar a arte da nuvem. O deck local foi preservado.',
            unrepresentable_deck: 'Este editor não consegue abrir todas as cartas da versão da nuvem.',
            more_pages: 'O histórico foi salvo até aqui. Clique em Sincronizar agora para continuar.',
            editor_changed: 'O deck mudou durante a ação. Confira as alterações e tente novamente.',
        };
        let busy = false;
        function button(parent, text, work) {
            const control = parent.createEl('button', { text, attr: { type: 'button' } });
            control.onclick = () => update(work);
        }
        function confirmed(prompt, work) {
            return async () => {
                if (root.ownerDocument.defaultView.confirm(prompt)) await work();
            };
        }
        function render() {
            controls.empty();
            const { entries, available } = sync.overview();
            button(controls, 'Sincronizar agora', sync.sync);
            for (const deck of editor.decks) {
                const entry = entries.find(item => item.id === deck.syncId);
                if (entry && !entry.paused) continue;
                button(controls, 'Sincronizar ' + deck.name, confirmed(
                    'Enviar as alterações de “' + deck.name + '” para esta Conta Miau?',
                    () => sync.enroll(deck.id, true)));
            }
            for (const entry of entries) {
                if (entry.paused) continue;
                const row = controls.createDiv();
                if (entry.conflict) {
                    const remote = entry.conflict;
                    const description = remote.deleted ? 'Deck excluído na nuvem' : 'Versão diferente na nuvem';
                    row.createEl('p', { text: entry.name + ' · ' + description });
                    button(row, remote.deleted ? 'Manter como novo deck sincronizado' : 'Manter minha versão',
                        confirmed('Usar a versão deste dispositivo nesta Conta Miau?',
                            () => sync.choose(entry.id, remote.revision, 'local', true)));
                    button(row, remote.deleted ? 'Parar de sincronizar esta cópia' : 'Usar versão da nuvem',
                        confirmed(remote.deleted ? 'Manter uma cópia neste dispositivo?' : 'Substituir o deck local pela versão da nuvem?',
                            () => sync.choose(entry.id, remote.revision, 'remote', true)));
                } else if (entry.pending) row.createEl('p', { text: entry.name + ' · Salvo neste dispositivo, sincronização pendente' });
                button(row, 'Pausar sincronização de ' + entry.name, () => sync.pause(entry.id, true));
            }
            for (const remote of available) {
                button(controls, 'Adicionar ' + remote.deck.name + ' da nuvem', confirmed(
                    'Adicionar este deck da nuvem e sincronizar suas próximas edições?',
                    () => sync.choose(remote.deckId, remote.revision, 'remote', true)));
            }
        }
        async function update(action) {
            if (busy) return;
            busy = true;
            login.disabled = logout.disabled = true;
            controls.setAttribute('inert', '');
            status.textContent = 'Aguarde…';
            let message = '';
            try { await action(); }
            catch (error) { message = messages[error.code] ?? 'Não foi possível concluir a ação. Seus decks locais estão disponíveis.'; }
            try {
                const session = await sync.status();
                status.textContent = message || session?.email || 'Você pode usar seus decks sem entrar.';
                login.hidden = !!session;
                logout.hidden = !session;
                controls.hidden = !session;
                if (session) render();
            } catch {
                status.textContent = message || 'Sem acesso à Conta Miau. Você ainda pode editar seus decks locais.';
                login.hidden = true;
                logout.hidden = false;
                controls.hidden = true;
            } finally {
                busy = false;
                login.disabled = logout.disabled = false;
                controls.removeAttribute('inert');
            }
        }
        login.onclick = () => update(sync.signIn);
        logout.onclick = () => update(sync.signOut);
        void update(async () => {});
    }

    return {
        create, settings, localOwner,
        obsidianStorage,
    };
})();

"use strict";
// SPDX-License-Identifier: GPL-3.0-only
// Copyright Clara Cavalcante. Applies to the original plugin code only.
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const obsidian_1 = require("obsidian");
const VIEW_TYPE = 'miau-decks-view';
const API = 'https://api.scryfall.com';
const PTAX_API='https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/1?formato=json';
const DEFAULT_SETTINGS = {
    ligaSearchUrl: 'https://www.ligamagic.com.br/?view=cards/search&search={name}',
    mypSearchUrl: 'https://mypcards.com/magic',
    mypSecret: '',
    reefSecret: '',
    maxSimilar: 6,
    splitRatio: 52,
    openInNewWindow: true,
};
const SCRY_HEADERS = { Accept: 'application/json', 'User-Agent': 'MiauDecks/0.3.17' };
const S = obsidian_1;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const artDomains=['cards.scryfall.io','c1.scryfall.com'];
function artImage(v){const u=safeUrl(v,artDomains);return u&&!new URL(u).port?u:'';}
function artworkPng(url,doc){
    return new Promise((resolve,reject)=>{
        const image=doc.createElement('img');
        const host=doc.defaultView;
        let settled=false;
        const finish=(error,blob)=>{
            if(settled)return;
            settled=true;host.clearTimeout(timer);image.onload=null;image.onerror=null;
            if(error)reject(error);else resolve(blob);
        };
        const timer=host.setTimeout(()=>{finish(new Error('Tempo limite da imagem.'));image.removeAttribute('src');},15000);
        image.crossOrigin='anonymous';image.referrerPolicy='no-referrer';
        image.onerror=()=>finish(new Error('Imagem inacessível.'));
        image.onload=()=>{
            if(settled)return;
            try{
                const w=image.naturalWidth,h=image.naturalHeight;
                if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>4096||h>4096||w*h>8388608)throw new Error('Dimensões da imagem inválidas.');
                const canvas=doc.createElement('canvas');canvas.width=w;canvas.height=h;
                const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Imagem indisponível.');
                ctx.drawImage(image,0,0);
                canvas.toBlob(blob=>finish(blob?null:new Error('PNG indisponível.'),blob),'image/png');
            }catch(error){finish(error);}
        };
        image.src=url;
    });
}
async function copyArtwork(url,doc,{clipboard=doc?.defaultView?.navigator?.clipboard,ClipboardItemType=doc?.defaultView?.ClipboardItem,loadPng=artworkPng}={}){
    const trusted=artImage(url);
    if(!trusted||!clipboard?.write||typeof ClipboardItemType!=='function')throw new Error('Cópia de imagem indisponível.');
    const png=Promise.resolve().then(()=>loadPng(trusted,doc)).then(blob=>{
        if(!blob||blob.type!=='image/png'||!blob.size)throw new Error('PNG inválido.');
        return blob;
    });
    // Keep write inside the explicit click, before asynchronously obtaining the PNG.
    png.catch(()=>{});
    await Promise.all([clipboard.write([new ClipboardItemType({'image/png':png})]),png]);
}
async function copyDisplayedArtwork(image,url){
    try{await copyArtwork(url,image.ownerDocument);new S.Notice('Imagem da carta copiada.');}
    catch(_){new S.Notice('Não foi possível copiar a imagem da carta neste dispositivo.');}
}
function attachArtworkCopy(image,url){
    if(!S.Menu||!artImage(url))return;
    let timer=null,start=null,suppressUntil=0,openedAt=0;
    const host=image.ownerDocument.defaultView;
    const cancel=()=>{if(timer!==null)host.clearTimeout(timer);timer=null;start=null;};
    const show=e=>{
        if(!image.isConnected)return;
        openedAt=Date.now();
        const menu=new S.Menu();
        menu.addItem(item=>{item.setTitle('Copiar imagem da carta');item.setIcon?.('copy');item.onClick(()=>copyDisplayedArtwork(image,url));});
        menu.showAtMouseEvent(e);
    };
    image.addEventListener('contextmenu',e=>{
        e.preventDefault();e.stopPropagation();if(start||e.pointerType==='touch')suppressUntil=Date.now()+1500;cancel();
        if(Date.now()-openedAt>1000)show(e);
    });
    image.addEventListener('pointerdown',e=>{
        cancel();if(e.pointerType!=='touch'||!e.isPrimary)return;
        start={id:e.pointerId,x:e.clientX,y:e.clientY};
        timer=host.setTimeout(()=>{
            timer=null;if(!start||!image.isConnected){start=null;return;}
            suppressUntil=Date.now()+1500;
            image.dispatchEvent(new host.MouseEvent('contextmenu',{clientX:start.x,clientY:start.y,bubbles:true,cancelable:true}));
            start=null;
        },550);
    });
    image.addEventListener('pointermove',e=>{if(start&&e.pointerId===start.id&&Math.hypot(e.clientX-start.x,e.clientY-start.y)>10)cancel();});
    for(const event of ['pointerup','pointercancel','pointerleave','lostpointercapture'])image.addEventListener(event,cancel);
    image.addEventListener('click',e=>{if(Date.now()<suppressUntil){e.preventDefault();e.stopImmediatePropagation();suppressUntil=0;}},true);
}

function artPreference(card,oracle){
    if(card?.object!=='card'||!uuid(oracle)||card.oracle_id!==oracle||!uuid(card.id))return null;
    const faces=card.image_uris?[card]:Array.isArray(card.card_faces)?card.card_faces.slice(0,2):[];
    const images=faces.map(f=>({name:String(f.name||card.name||'').slice(0,200),normal:artImage(f.image_uris?.normal)||artImage(f.image_uris?.large)||artImage(f.image_uris?.small),small:artImage(f.image_uris?.small),large:artImage(f.image_uris?.large)}));
    if(!images.length||images.some(f=>!f.normal))return null;
    return {oracleId:oracle,printingId:card.id,edition:String(card.set_name||card.set||'').slice(0,120),collector:String(card.collector_number||'').slice(0,30),images};
}
function visualFaces(row,c,size='normal'){
    const pref=row?.preferredArt;
    if(pref&&uuid(pref.oracleId)&&uuid(pref.printingId)&&pref.oracleId===c?.oracle_id&&cardAliases(c).includes(canon(row.name))&&Array.isArray(pref.images)&&pref.images.length>0&&pref.images.length<=2){
        const images=pref.images.map(f=>({name:String(f?.name||c.name).slice(0,200),url:artImage(f?.[size])||artImage(f?.normal)}));
        if(images.every(f=>f.url))return images;
    }
    return (c?.image_uris?[c]:Array.isArray(c?.card_faces)?c.card_faces.slice(0,2):[]).map(f=>({name:f.name||c.name,url:artImage(f.image_uris?.[size])||artImage(f.image_uris?.normal)})).filter(f=>f.url);
}
function confirmedPrintSearch(card){
    if(!uuid(card?.oracle_id)||card.object!=='card')return false;
    // Scryfall supplies prints_search_uri on a card object. Do not follow
    // arbitrary URLs, even from an API response; construct the bounded query.
    if(!card.prints_search_uri)return true;
    try{const u=new URL(card.prints_search_uri);return u.origin===API&&u.pathname==='/cards/search'&&!u.username&&!u.password&&!u.hash&&u.searchParams.getAll('q').length===1&&u.searchParams.get('q')==='oracleid:'+card.oracle_id&&u.searchParams.get('unique')==='prints';}catch(_){return false;}
}
function printSearchUrl(oracle,page){
    if(!uuid(oracle)||!Number.isInteger(page)||page<1||page>5)throw Error('Invalid print query');
    return API+'/cards/search?q='+encodeURIComponent('oracleid:'+oracle)+'&unique=prints&order=released&dir=desc&page='+page;
}
const quoteKey=(provider,c)=>`${provider}|${c.id||[canon(c.name),canon(c.set),String(c.collector_number||'')].join('|')}`;
function cleanQuote(entry){if(!entry||typeof entry!=='object'||!Number.isFinite(entry.at)||entry.at<0||typeof entry.value!=='string'||entry.value.length>90)return null;const url=mypProductUrl(entry.url)||undefined,proof=url?mypLinkProof(entry.urlProof):null;return {at:entry.at,value:entry.value,label:typeof entry.label==='string'?entry.label.slice(0,200):'',url,...(proof?{urlProof:proof}:{})};}
const canon = v => typeof v === 'string' ? v.normalize('NFC').trim().toLowerCase() : '';
const PRESENTATION_MODE_KEY='miau-decks-list-presentation';
const PILE_DENSITY_KEY='miau-decks-pile-density';
const PILE_DENSITIES=[['compact','Compacta'],['comfort','Confortável'],['wide','Ampla']];
function readListPresentation(storage){
    let mode='grid',density='comfort';
    try{if(storage.getItem(PRESENTATION_MODE_KEY)==='pile')mode='pile';const saved=storage.getItem(PILE_DENSITY_KEY);if(PILE_DENSITIES.some(([id])=>id===saved))density=saved;}catch(_){}
    return {mode,density};
}
function saveListPresentation(storage,presentation){
    try{storage.setItem(PRESENTATION_MODE_KEY,presentation.mode);storage.setItem(PILE_DENSITY_KEY,presentation.density);}catch(_){}
}
const clampSplit = n => Math.round(Math.min(75,Math.max(25,Number.isFinite(Number(n))?Number(n):52)));
const COLOR_GROUPS=[['W','Branco'],['U','Azul'],['B','Preto'],['R','Vermelho'],['G','Verde'],['M','Multicolorida'],['C','Incolor'],['L','Terrenos'],['?','Sem dados']];
const COLOR_NAMES=Object.fromEntries(COLOR_GROUPS);
const isLand=c=>/\bland\b/i.test((c?.type_line||'').split('—')[0]);
const colorGroup=c=>{if(!c)return '?';if(isLand(c))return 'L';if(!Array.isArray(c.color_identity))return '?';const a=[...new Set(c.color_identity.filter(v=>['W','U','B','R','G'].includes(v)))];return a.length>1?'M':a[0]||'C';};
const ROLE_DEFS=[['ramp','Ramp'],['draw','Compra de cartas'],['counter','Counterspell'],['removal','Remoção pontual'],['wipe','Limpeza de mesa'],['tutor','Tutor'],['protect','Proteção'],['recursion','Recursão'],['gravehate','Interação com cemitério'],['discard','Descarte'],['tokens','Fichas'],['burn','Dano direto'],['lifegain','Ganho de vida'],['wheel','Wheel / troca de mãos'],['cost','Redução de custo'],['stax','Stax / restrição'],['win','Vitória / finalização']];
// Only legacy ROLE_DEFS are persisted in v1. Inferred roles may be calculated from Oracle data without changing backups.
const AUTO_ONLY_ROLE_DEFS=[['evasion','Evasão'],['combat_control','Controle de combate'],['pump','Fortalecimento'],['copy','Cópia e duplicação'],['opponent_access','Jogar cartas adversárias'],['selection','Seleção']];
const AUTO_ONLY_ROLE_KEYS=new Set(AUTO_ONLY_ROLE_DEFS.map(([key])=>key));
const ROLE_NAMES=Object.fromEntries([...ROLE_DEFS,...AUTO_ONLY_ROLE_DEFS]);
const ROLE_KEYS=new Set(ROLE_DEFS.map(([key])=>key));
const ROLE_GROUPS=[...ROLE_DEFS,...AUTO_ONLY_ROLE_DEFS,['land','Terrenos'],['other','Outras'],['unknown','Sem dados']];
const ROLE_GUIDE={
ramp:['Gera mana, busca terrenos para o campo ou permite jogar terrenos extras.','Sol Ring'],
draw:['Compra cartas para sua mão.','Divination'],
counter:['Anula uma mágica.','Counterspell'],
removal:['Remove alvos individuais por destruição, exílio, devolução ou sacrifício.','Swords to Plowshares'],
wipe:['Remove ou causa dano a muitas criaturas/permanentes da mesa.','Blasphemous Act'],
tutor:['Procura cartas no grimório; terrenos para o campo contam como ramp.','Demonic Tutor'],
protect:['Protege cartas ou criaturas contra remoção e dano.','Heroic Intervention'],
recursion:['Recupera ou permite reutilizar cartas do cemitério.','Reanimate'],
gravehate:['Restringe ou remove cartas dos cemitérios.','Rest in Peace'],
discard:['Faz jogadores descartarem cartas.','Thoughtseize'],
tokens:['Cria fichas.','Raise the Alarm'],
burn:['Causa dano direto ou perda de vida aos jogadores.','Lightning Bolt'],
lifegain:['Ganha vida.','Healing Salve'],
wheel:['Troca ou renova as mãos dos jogadores.','Wheel of Fortune'],
cost:['Reduz o custo de outras mágicas ou habilidades. Desconto só na própria carta não conta.','Goblin Electromancer'],
stax:['Limita ações ou recursos dos jogadores; depende do deck (manual).','Rule of Law'],
win:['Vitória explícita, inclusive condicionada, no texto Oracle; outras peças de combo dependem do deck (manual).','—'],
evasion:['Evasão reconhecida pelo texto Oracle. Categoria automática nesta versão.','—'],
combat_control:['Limita ataques, bloqueios ou o desvirar de criaturas. Categoria automática nesta versão.','—'],
pump:['Fortalece criaturas com bônus ou marcadores positivos. Categoria automática nesta versão.','—'],
copy:['Copia mágicas, permanentes ou habilidades e duplica disparos. Categoria automática nesta versão.','—'],
opponent_access:['Permite jogar cartas adversárias identificadas. Categoria automática nesta versão.','—'],
selection:['Seleciona cartas pelo scry ou surveil; não é compra de cartas. Categoria automática nesta versão.','—'],
land:['Tipo de carta reconhecido pelo Scryfall.','Island'],
other:['Nenhuma função reconhecida ou funções removidas manualmente.','—'],
unknown:['Dados da carta ainda indisponíveis.','—']
};
const sanitizeRoles=a=>Array.isArray(a)?[...new Set(a.filter(v=>ROLE_KEYS.has(v)))]:[];
function autoRoles(c){
    if(!c||isLand(c))return [];
    const t=(typeof c.oracle_text==='string'?c.oracle_text:(c.card_faces||[]).map(f=>f.oracle_text||'').join('\n')).toLowerCase().replace(/[’]/g,"'").replace(/−/g,'-');
    // New predicates ignore parenthesized reminder text and negative references.
    const rules=t.replace(/\([^()]*\)/g,'').split(/[.\n]+/).map(part=>part.trim()).filter(Boolean);
    const rule=match=>rules.some(match);
    const keyword='flying|shadow|menace|fear|intimidate|skulk|horsemanship|landwalk|islandwalk|swampwalk|mountainwalk|forestwalk|plainswalk';
    const evasive=new RegExp('^(?:'+keyword+')(?:\\s*,|\\s*$)|\\b(?:gains?|has|have) (?:'+keyword+')\\b');

    // An actual resolving effect is different from damage mentioned in its condition.
    const effect=part=>{
        const trimmed=part.replace(/^\{[^}]+\}(?:[^:]{0,100}):\s*/,'').trim();
        if(/^(?:when|whenever|if|at)\b/.test(trimmed)){const comma=trimmed.indexOf(',');return comma<0?'':trimmed.slice(comma+1).trim();}
        return trimmed;
    };
    const damageTo=target=>rule(part=>{
        const action=effect(part);
        if(!action||/\b(?:prevent|would|can't|cannot|don't|doesn't|instead of)\b[^,;]{0,160}\bdeals?\b/.test(action))return false;
        return new RegExp('\\bdeals?\\s+(?:[^.\\n]{1,90}\\s+damage|damage equal to [^.\\n]{1,180})\\s+to (?:'+target+')\\b').test(action);
    });
    const topChoice=rule(part=>/\b(?:look at|reveal) the top (?:\d+|one|two|three|four|five|x|that many) cards? of your library\b/.test(effect(part)))&&rule(part=>/\b(?:you may |you can )?(?:choose (?:one|two|a card) (?:of them|from among them)|put (?:one|two|a card|any number) of them (?:into|in) your hand|put (?:any number|the rest|the others) of them on the bottom of your library)\b/.test(effect(part)));
    const tags=[];const add=(k,match)=>{if(match)tags.push(k);};
    add('ramp',/\badd\s+(?:\{[^}]+\}|(?:one|two|three|four|five|six|an amount of|x) mana|one mana of any color|mana of any color|an additional \{)/.test(t)||/search your library for[^.\n]*(?:land|forest|island|mountain|swamp|plains)[^.\n]*(?:onto|to) the battlefield/.test(t)||/play an additional land|untap (?:all|up to (?:two|three|four)|two|three|four) (?:target )?lands|create[^.\n]*treasure token/.test(t));
    add('draw',/\bdraws? (?:a|one|two|three|four|five|six|seven|eight|nine|x|that many|a number of) cards?\b|\bdraws? cards? equal to\b/.test(t)&&!/^(?:target opponent|each opponent) draws?[^.]*\.?$/.test(t));
    add('counter',/\bcounter\s+(?:target|up to (?:one|two|three|x) target|that|the)\s+(?:[^.\n]{0,55}\s+)?spell\b/.test(t));
    add('removal',/\b(?:destroy|exile|return|bounce)\s+(?:up to (?:one|two|three|x) )?target\s+[^.\n]{0,65}\b(?:creature|artifact|enchantment|planeswalker|battle|permanent|land)s?\b/.test(t)&&!/(?:return|exile) target [^.\n]+ you control[^.\n]*(?:to its owner's hand|return)|(?:return|exile) target [^.\n]+ card[^.\n]*from[^.\n]*graveyard/.test(t)||/\btarget (?:creature|planeswalker)[^.\n]*gets -\d+\/-\d+/.test(t)||/\b(?:target (?:opponent|player)|each player|each opponent) sacrifices (?:a|one|two) (?:creature|permanent|artifact|enchantment|planeswalker)/.test(t)||damageTo('any target|target (?:creature|planeswalker)|up to (?:one|two|three) target (?:creatures?|planeswalkers?)'));
    add('wipe',/\b(?:destroy|exile|return) (?:all|each|every) [^.\n]{0,50}\b(?:creatures?|artifacts?|enchantments?|permanents?|planeswalkers?|lands?)\b/.test(t)||/all creatures[^.\n]*get -\d+\/-\d+|deals? [^.\n]+ damage to (?:each|all) creatures?\b|each player sacrifices (?:all|each|every) [^.\n]*permanents/.test(t));
    add('tutor',/search your library for/.test(t)&&!(/search your library for[^.\n]*(?:land|forest|island|mountain|swamp|plains)[^.\n]*(?:onto|to) the battlefield/.test(t)&&!/search your library for[^.\n]*(?:nonland|creature|artifact|enchantment|planeswalker)/.test(t)));
    add('protect',/\b(?:hexproof|shroud|indestructible|ward)\b/.test(t)||/protection from|phase out|prevent all damage that would be dealt to/.test(t)||rule(part=>/\bregenerate (?:target |this |that )?(?:creature|permanent|it|[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,5})\b/.test(part)&&! /\b(?:can't|cannot|don't|doesn't) regenerate\b/.test(part)));
    add('recursion',/\breturn[^.\n]*from (?:your|a) graveyard[^.\n]*(?:to (?:your|its owner's) hand|to the battlefield)|cast[^.\n]*from your graveyard|escape|flashback|unearth|reanimate/.test(t));
    add('gravehate',/exile (?:all|target|up to (?:one|two|x) target|any number of target)[^.\n]*cards? (?:from|in) [^.\n]*graveyard|exile (?:target player's|all) graveyards?|cards in graveyards? can't/.test(t)||rule(part=>/\b(?:card|cards) (?:would be|that would be) put into (?:an|any|each|your) opponent'?s?'? graveyard\b[^.\n]*\b(?:exile (?:it|them) instead|instead exile (?:it|them))\b/.test(part)));
    add('discard',/\b(?:target opponent|each opponent|all opponents|each player|target player) discards? (?:a|one|two|three|their|x)\b/.test(t));
    add('tokens',/\bcreate(?:s)?\s+[^.\n]{0,100}\btoken(?:s)?\b/.test(t));
    add('burn',damageTo('any target|target player|target opponent|each opponent|each player')||rule(part=>/\b(?:target opponent|each opponent) loses? [^.\n]* life/.test(effect(part))));
    add('lifegain',/\b(?:you gain|gain) (?:\d+|x|that much|life equal to)[^.\n]*life|\blifelink\b/.test(t));
    add('wheel',/\b(?:each player|all players|target player|each opponent)[^.\n]*discard[^.\n]*(?:hand|hands)[^.\n]*draw|discard[^.\n]*hand[^.\n]*then draw|shuffle[^.\n]*hand[^.\n]*into[^.\n]*library[^.\n]*draw/.test(t));
    add('cost',t.split(/[.\n]+/).some(part=>!/\bthis (?:spell|ability)\b[^.]*\bcosts?\b/.test(part)&&/(?:spells?[^.]*costs?\s+[^.]*less to cast|abilities[^.]*cost[^.]*less to activate)/.test(part)));
    add('evasion',rule(part=>!/\b(?:opponents? controls?|target opponent|lose[sn]?|without)\b/.test(part)&&(evasive.test(part)||/\b(?:this creature|[\w'-]+ creature|creatures you control|target creature|it) (?:can't|cannot) be blocked\b/.test(part))));
    add('combat_control',rule(part=>!/\b(?:untap|you control)\b/.test(part)&&/\btap (?:up to (?:one|two|three|x) )?target (?:creature|permanent)\b/.test(part)||/\b(?:doesn't|don't) untap during (?:its|their|that player's) (?:controller's )?(?:next )?untap step\b|\b(?:target creature|creatures? (?:your )?opponents? control|that creature|it) (?:can't|cannot) (?:attack|block)\b/.test(part)));
    add('pump',rule(part=>!/\b(?:remove|removed|opponents? control|target opponent|loses?)\b/.test(part)&&/\b(?:gets?|gain[sn]?) \+(?:\d+|x)\/\+(?:\d+|x)\b|\bput (?:a|one|two|three|x|that many) \+1\/\+1 counters? on\b/.test(part))||rule(part=>/^(?:exalted|prowess)(?:\s*,|\s*$)|^(?:[a-z]+,\s*){1,5}(?:exalted|prowess)(?:\s*,|\s*$)/.test(part)));
    add('copy',rule(part=>!/\b(?:can't|cannot|don't|doesn't) copy\b/.test(part)&&/\bcopy (?:target |that |this |the )?(?:spell|ability|permanent|creature|artifact|enchantment|token|instant|sorcery)\b|\bcopy (?:it|that spell)\b|\b(?:token|tokens) (?:that's|that are|that is) a cop(?:y|ies) of\b|\b(?:triggers?|triggered) (?:an|one) additional time\b/.test(part)));
    const cast=rule(part=>/\b(?:you may|you can) (?:play|cast)\b/.test(part)&&!/\b(?:can't|cannot|don't) (?:play|cast)\b/.test(part));
    const opponentSource=rule(part=>/\b(?:exile|exiles?)\b[^.\n]{0,180}\b(?:opponent's|opponents'|each opponent|an opponent|target opponent)\b[^.\n]{0,100}\b(?:library|hand|graveyard|card)\b|\b(?:card|cards) (?:an|each|target) opponent owns\b[^.\n]{0,120}\bexile\b|\bexiled (?:card|cards) (?:an|each|target) opponent owns\b/.test(part));
    const opponentCast=rule(part=>/\b(?:you may|you can) (?:play|cast)\b[^.\n]{0,150}\b(?:opponent's|opponents'|an opponent|target opponent)\b[^.\n]{0,120}\b(?:library|hand|graveyard|card)\b/.test(part));
    add('opponent_access',opponentCast||(cast&&opponentSource&&rule(part=>/\b(?:exiled (?:with|by|card|cards)|(?:that|those) (?:card|cards)|cards? exiled)\b/.test(part))));
    add('selection',rule(part=>!/\b(?:whenever|if|can't|cannot|don't|opponent)\b[^.\n]{0,60}\b(?:scry|surveil)\b/.test(part)&&/(?:^|[:;,]\s*|\b(?:then|you may|you)\s+)(?:scry|surveil) (?:\d+|x|that many)\b/.test(part))||topChoice);
    add('win',rule(part=>/\byou win the game\b/.test(part)&&!/\b(?:would|can't|cannot|don't|doesn't) (?:cause |let )?you win the game\b/.test(part)));
    // Stax and other combo conditions remain manual.
    return tags;
}
function renderSuggestionRoles(root,c){const keys=isLand(c)?['land']:autoRoles(c);const labels=keys.length?keys.map(k=>ROLE_NAMES[k]||'Terreno'):['Função não identificada'];const box=root.createDiv({cls:'miau-decks-role-tags miau-decks-suggestion-tags',attr:{title:'Funções sugeridas pelo texto Oracle, não classificação definitiva','aria-label':'Funções sugeridas: '+labels.join(', ')}});for(const label of labels)box.createSpan({text:label});return box;}
function assignedRoles(row,c){if(Array.isArray(row.functions))return sanitizeRoles(row.functions);return autoRoles(c);}
function moveRole(row,card,from,to){if(!row||isLand(card)||!ROLE_KEYS.has(to)||from===to||AUTO_ONLY_ROLE_KEYS.has(from))return null;const roles=assignedRoles(row,card);if(roles.some(k=>AUTO_ONLY_ROLE_KEYS.has(k)))return null;if(ROLE_KEYS.has(from)&&!roles.includes(from))return null;if(!ROLE_KEYS.has(from)&&(!['other','unknown'].includes(from)||roles.length))return null;return sanitizeRoles([...roles.filter(k=>k!==from),to]);}
function roleStats(rows,cache){const groups=Object.fromEntries(ROLE_GROUPS.map(([k])=>[k,{count:0,cards:[]}]));let manual=0;for(const row of rows){if(['Sideboard','Considering'].includes(row.board)||!Number.isSafeInteger(row.count)||row.count<1)continue;const card=cache.get(canon(row.name));const tags=assignedRoles(row,card);const overridden=Array.isArray(row.functions);if(overridden)manual+=row.count;const actual=[...tags];if(isLand(card))actual.push('land');else if(!actual.length)actual.push(!card&&!overridden?'unknown':'other');for(const k of new Set(actual)){groups[k].count+=row.count;groups[k].cards.push({name:row.name,key:rowKey(row),count:row.count,manual:overridden});}}return {groups,manual};}
function deckStats(rows,cache){const colors=Object.fromEntries(COLOR_GROUPS.map(([k])=>[k,0])),curve=Array.from({length:8},()=>({total:0,groups:{}}));let total=0,land=0,unknown=0,curveUnknown=0,manaSum=0,manaCount=0,have=0;for(const row of rows){if(['Sideboard','Considering'].includes(row.board)||!Number.isSafeInteger(row.count)||row.count<1)continue;const n=row.count,c=cache.get(canon(row.name)),group=colorGroup(c);total+=n;have+=owned(row);colors[group]+=n;if(!c){unknown+=n;continue;}if(isLand(c)){land+=n;continue;}if(typeof c.cmc!=='number'||!Number.isFinite(c.cmc)||c.cmc<0){curveUnknown+=n;continue;}const bin=Math.min(7,Math.floor(c.cmc));curve[bin].total+=n;curve[bin].groups[group]=(curve[bin].groups[group]||0)+n;manaSum+=c.cmc*n;manaCount+=n;}return {total,land,unknown,curveUnknown,have,colors,curve,manaCount,manaAvg:manaCount?manaSum/manaCount:null,roles:roleStats(rows,cache)};}
function inPopout(leaf,ws){try{const box=leaf?.getContainer?.();if(S.WorkspaceWindow&&box instanceof S.WorkspaceWindow)return true;return !!box&&!!ws?.rootSplit&&box!==ws.rootSplit&&box!==ws.rootSplit.getContainer?.();}catch(_){return false;}}
const rowKey = r => `${r.board || 'Main'}|${canon(r.name)}`;
const owned = r => Math.max(0, Math.min(r.count, Number.isSafeInteger(r.owned) ? r.owned : 0));
const cardType = c => ['creature','planeswalker','battle','artifact','enchantment','instant','sorcery','land'].find(t => new RegExp(`\\b${t}\\b`, 'i').test((c.type_line || '').split('—')[0])) || '';
const artUrl = (c, size) => c?.image_uris?.[size] || c?.image_uris?.normal || c?.card_faces?.[0]?.image_uris?.[size] || c?.card_faces?.[0]?.image_uris?.normal || '';
const safeUrl = (v, domains) => { try {const u = new URL(v);return u.protocol === 'https:' && domains.includes(u.hostname) && !u.username && !u.password ? u.href : ''; } catch (_) {return '';}};
const valueBRL = v => (typeof v === 'number' || (typeof v === 'string' && /^\d+(?:\.\d{1,2})?$/.test(v))) && Number.isFinite(Number(v)) && Number(v)>0 ? new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v)) : null;
// Verified public MYP product path. The product ID is supplied by the
// matching API row; never manufacture it from a TCGplayer ID or card slug.
function mypProductUrl(value){
    if(typeof value!=='string'||value.length>512||!value)return '';
    // Exact grammar: no credentials, ports, query, fragments, percent-escapes,
    // traversal, protocol-relative URLs or arbitrary hosts can match.
    const match=/^(https:\/\/(?:www\.)?mypcards\.com)?(\/(?:magic|outros)\/produto\/[1-9]\d{0,15}\/[a-z0-9]+(?:[-_][a-z0-9]+)*)$/.exec(value);
    return match&&match[0]===value?(match[1]||'https://mypcards.com')+match[2]:'';
}
function mypLinkProof(value){
    if(!value||typeof value!=='object'||typeof value.name!=='string'||!value.name||value.name.length>300||/[\u0000-\u001f\u007f-\u009f]/.test(value.name)||typeof value.edition!=='string'||!/^[a-z0-9_-]{1,24}$/i.test(value.edition)||!Number.isSafeInteger(value.tcgId)||value.tcgId<1)return null;
    return {name:canon(value.name),edition:canon(value.edition),tcgId:value.tcgId};
}
function mypQuoteProduct(quote,card){
    const proof=mypLinkProof(quote?.urlProof);
    if(!proof||proof.name!==canon(card?.name)||typeof quote?.label!=='string')return '';
    if(quote.label.startsWith('Mínimo da edição · ')){
        if(proof.tcgId!==card.tcgplayer_id||proof.edition!==canon(card.set))return '';
    }else if(!quote.label.startsWith('Menor entre edições · '))return '';
    return mypProductUrl(quote.url);
}
function providerLink(provider,card,quote){
    const name=typeof card?.name==='string'?card.name.trim():'';
    if(!name||name.length>300||/[\u0000-\u001f\u007f-\u009f]/.test(name))return null;
    if(provider==='myp'){
        const product=mypQuoteProduct(quote,card);
        if(product)return {name,href:product,kind:'product',action:quote.label.startsWith('Mínimo da edição')?'Abrir carta da edição consultada':'Abrir carta na edição da cotação'};
        return {name,href:'https://mypcards.com/magic',kind:'catalog',action:'Abrir catálogo'};
    }
    if(provider==='liga'){
        const href='https://www.ligamagic.com.br/?view=cards/card&show=1&'+new URLSearchParams({card:name}).toString();
        return {name,href,kind:'card',action:'Abrir carta na LigaMagic'};
    }
    return null;
}
function removeIcon(button){const icon=button.createSpan({cls:'miau-decks-remove-icon',attr:{'aria-hidden':'true'}});S.setIcon?.(icon,'trash');}
function renderLigaCardLink(root,card){
    const destination=providerLink('liga',card);
    if(!destination)return null;
    return root.createEl('a',{cls:'miau-decks-liga-card-link',text:'Ver na LigaMagic',href:destination.href,attr:{target:'_blank',rel:'noopener noreferrer',title:'Abrir carta na LigaMagic · '+destination.name,'aria-label':'Ver na LigaMagic · '+destination.name}});
}
function openCardZoom(app,card,row,trigger,onViewDetails=null,onArts=null,showRules=false){
    if(!card?.name)return;
    const modal=new CardZoomModal(app,card,row,trigger,onViewDetails,onArts,showRules);modal.open();return modal;
}
function quoteMyp(data,c) {
    const matches = (Array.isArray(data?.cards) ? data.cards : []).filter(p => p.id_marca === 1 && [p.name_en,p.name_pt].some(n=>canon(n)===canon(c.name)));
    const exact = matches.filter(p => Number.isSafeInteger(c.tcgplayer_id) && p.tcg_productId === c.tcgplayer_id && canon(p.edition_code) === canon(c.set));
    const qualifying = exact.length === 1 ? exact : matches;
    const priced = qualifying.filter(p => valueBRL(p.min_price)).sort((a,b)=>Number(a.min_price)-Number(b.min_price));
    if (!priced.length) return {value:'Sem oferta',label:'MYP Cards'};
    const p=priced[0];
    const rowIdentity=Number.isSafeInteger(p.tcg_productId)&&p.tcg_productId>0&&typeof p.edition_code==='string'&&/^[a-z0-9_-]{1,24}$/i.test(p.edition_code)&&matches.filter(other=>other.tcg_productId===p.tcg_productId&&canon(other.edition_code)===canon(p.edition_code)).length===1;
    const url=rowIdentity?mypProductUrl(p.link):'';
    return {value:valueBRL(p.min_price),label:exact.length===1 ? 'Mínimo da edição · '+(p.min_price_condition||'') : 'Menor entre edições · '+(p.edition_code||'')+' '+(p.min_price_condition||''),url,...(url?{urlProof:{name:canon(c.name),edition:canon(p.edition_code),tcgId:p.tcg_productId}}:{})};
}
function quoteLiga(data,c) {
    if(data?.ok !== true || !Array.isArray(data.data?.editions)) throw Error('resposta inválida');
    const card=data.data.card;
    if(![card?.name,card?.name_en].some(n=>canon(n)===canon(c.name))) return {value:'Sem correspondência',label:'LigaMagic'};
    const candidates=data.data.editions.filter(p=>canon(p.edition_code)===canon(c.set)&&canon(String(p.number))===canon(String(c.collector_number)));
    const rows=candidates.length===1 && Array.isArray(candidates[0].price_guide) ? candidates[0].price_guide.filter(r=>canon(r.finish)==='normal'):[];
    if (rows.length!==1 || !valueBRL(rows[0].min_brl)) return {value:'Sem cotação',label:'Edição não confirmada ou sem preço'};
    return {value:valueBRL(rows[0].min_brl),label:'Mínimo · normal · '+String(c.set).toUpperCase()};
}
function similarQuery(c, commanderColors, narrow=true) {
    const t=cardType(c);
    const identity=(commanderColors || c.color_identity || []).filter(x=>['W','U','B','R','G'].includes(x)).join('') || 'C';
    const terms=[`id<=${identity}`,t?`t:${t}`:'',commanderColors?'legal:commander':'','game:paper','-is:funny'];
    const keywords=(c.keywords||[]).filter(k=>typeof k==='string' && /^[a-zA-Z -]+$/.test(k)).slice(0,2);
    if(narrow && keywords.length) terms.push('('+keywords.map(k=>`keyword:"${k}"`).join(' OR ')+')');
    return terms.filter(Boolean).join(' ');
}
function rankSimilar(cards,c,limit) {
    const kws=new Set((c.keywords||[]).map(canon));
    const words=new Set(canon(c.oracle_text).match(/\b[a-z]{4,}\b/g)||[]);
    const score=p=> (p.keywords||[]).filter(k=>kws.has(canon(k))).length*12 + (canon(p.oracle_text).match(/\b[a-z]{4,}\b/g)||[]).filter(w=>words.has(w)).length + (Number.isFinite(c.cmc)&&Number.isFinite(p.cmc)?Math.max(0,5-Math.abs(c.cmc-p.cmc)):0);
    const seen=new Set();return cards.filter(p=>p?.name && artUrl(p,'normal') && canon(p.name)!==canon(c.name) && (!c.oracle_id||p.oracle_id!==c.oracle_id)).sort((a,b)=>score(b)-score(a)).filter(p=>{const k=p.oracle_id||canon(p.name);if(seen.has(k))return false;seen.add(k);return true;}).slice(0,limit);
}
// Recommender intentionally separate from Similar: no deck edits, no price
// requests, no community score. Query one bounded page, then check locally.
const IMPROVEMENT_ROLES={
    ramp:'(o:"add" OR o:"onto the battlefield" OR o:"additional land")',
    draw:'o:"draw"', removal:'(o:"destroy target" OR o:"exile target" OR o:"return target" OR o:"sacrifices")',
    wipe:'(o:"all creatures" OR o:"all permanents" OR o:"each creature")',
    protect:'(o:"hexproof" OR o:"indestructible" OR o:"protection from" OR o:"ward")',
    recursion:'o:"graveyard"', tokens:'o:"token"', lifegain:'(o:"gain" OR o:"lifelink")',
    counter:'o:"counter target"', gravehate:'o:"graveyard"', cost:'o:"less to cast"',
    wheel:'((o:"discard" o:"draw") OR (o:"shuffle" o:"draw"))',
    tutor:'o:"search your library for"',discard:'o:"discard"',
    burn:'(o:"damage" OR o:"loses" OR o:"lose")',win:'o:"you win the game"',
    evasion:'(o:"flying" OR o:"shadow" OR o:"menace" OR o:"fear" OR o:"intimidate" OR o:"skulk" OR o:"horsemanship" OR o:"landwalk" OR o:"islandwalk" OR o:"swampwalk" OR o:"mountainwalk" OR o:"forestwalk" OR o:"plainswalk" OR o:"be blocked")',
    combat_control:'(o:"tap target" OR o:"untap step" OR o:"attack" OR o:"block")',
    pump:'(o:"gets" OR o:"get" OR o:"counter" OR o:"prowess" OR o:"exalted")',
    copy:'(o:"copy" OR o:"copies" OR o:"additional time")',
    opponent_access:'(o:"opponent" (o:"cast" OR o:"play"))',
    selection:'(o:"scry" OR o:"surveil" OR o:"top" OR o:"reveal")',
};
const oracleText=c=>typeof c?.oracle_text==='string'?c.oracle_text:(Array.isArray(c?.card_faces)?c.card_faces.map(f=>f.oracle_text||'').join('\n'):'');
const cardAliases=c=>[c?.name,c?.printed_name,c?.flavor_name,...(Array.isArray(c?.card_faces)?c.card_faces.flatMap(f=>[f?.name,f?.printed_name,f?.flavor_name]):[])].map(canon).filter(Boolean);
// Index only names explicitly requested, never associate a fuzzy guess with a deck row.
// A reskinned printing can share an Oracle name with another result in the same batch.
function catalogMatch(name, cards){
    const key=canon(name);
    const matches=cards.filter(c=>c?.object==='card'&&cardAliases(c).includes(key));
    if(!matches.length)return null;
    if(matches.length===1)return matches[0];
    const identity=matches[0].oracle_id||matches[0].id;
    if(!identity||matches.some(c=>(c.oracle_id||c.id)!==identity))return null;
    return matches.find(c=>canon(c.name)===key&&!c.flavor_name)||matches[0];
}
const NAMED_ENRICHMENT_LIMIT=12;
const validIdentity=c=>Array.isArray(c?.color_identity)&&c.color_identity.every(v=>['W','U','B','R','G'].includes(v));
const paperCommanderLegal=c=>c?.object==='card'&&c.legalities?.commander==='legal'&&Array.isArray(c.games)&&c.games.includes('paper')&&validIdentity(c)&&typeof c.oracle_id==='string'&&!!c.oracle_id&&typeof c.name==='string'&&!!c.name.trim();
const leaderFace=c=>Array.isArray(c?.card_faces)&&c.card_faces.length?c.card_faces[0]:c;
const leaderKeywords=c=>Array.isArray(c?.keywords)?c.keywords.map(canon):[];
const legendaryCreature=c=>/\blegendary\b/i.test((leaderFace(c)?.type_line||'').split('—')[0])&&/\bcreature\b/i.test((leaderFace(c)?.type_line||'').split('—')[0]);
const background=c=>/\blegendary enchantment\b/i.test(leaderFace(c)?.type_line||'')&&/\bbackground\b/i.test((leaderFace(c)?.type_line||'').split('—')[1]||'');
const commanderEligible=c=>paperCommanderLegal(c)&&(legendaryCreature(c)||/\bcan be your commander\b/i.test(leaderFace(c)?.oracle_text||''));
function validCommanderPair(a,b){
    if(!paperCommanderLegal(a)||!paperCommanderLegal(b)||a.oracle_id===b.oracle_id)return false;
    if(commanderEligible(a)&&commanderEligible(b)){
        const namesWith=c=>(leaderFace(c)?.oracle_text||'').split('\n').map(line=>line.match(/^Partner with (.+?)(?: \(|$)/i)?.[1]).filter(Boolean).map(canon);
        const plainPartner=c=>leaderKeywords(c).includes('partner')&&!namesWith(c).length&&/^Partner(?: \(|$)/im.test(leaderFace(c)?.oracle_text||'');
        const friends=c=>leaderKeywords(c).includes('friends forever')&&/^Friends forever(?: \(|$)/im.test(leaderFace(c)?.oracle_text||'');
        if(plainPartner(a)&&plainPartner(b)||friends(a)&&friends(b))return true;
        if(namesWith(a).includes(canon(leaderFace(b)?.name))&&namesWith(b).includes(canon(leaderFace(a)?.name)))return true;
    }
    const chooseBackground=c=>leaderKeywords(c).includes('choose a background')&&/^Choose a Background(?: \(|$)/im.test(leaderFace(c)?.oracle_text||'');
    return (commanderEligible(a)&&chooseBackground(a)&&background(b))||(commanderEligible(b)&&chooseBackground(b)&&background(a));
}
function exactCard(row,cache){
    const c=cache.get(canon(row?.name));
    return c?.object==='card'&&typeof c.oracle_id==='string'&&!!c.oracle_id&&cardAliases(c).includes(canon(row.name))?c:null;
}
function commanderChoices(rows,cache){
    return rows.filter(r=>(r.board==='Main'||r.board==='Commander'||!r.board)&&r.count===1&&paperCommanderLegal(exactCard(r,cache))&&(commanderEligible(exactCard(r,cache))||background(exactCard(r,cache))));
}
function planCommanderChange(rows,cache,keys,allowEmpty=false){
    if((!keys.length&&!allowEmpty)||keys.length>2||new Set(keys).size!==keys.length)return {error:'Escolha um ou dois comandantes distintos.'};
    const selected=[];
    for(const key of keys){const hits=rows.filter(r=>rowKey(r)===key&&(r.board==='Main'||r.board==='Commander'||!r.board));if(hits.length!==1||hits[0].count!==1)return {error:'Carta ausente, ambígua ou com mais de uma cópia.'};selected.push(hits[0]);}
    const cards=selected.map(r=>exactCard(r,cache));
    if(cards.length&&(cards.length===1?!commanderEligible(cards[0]):!validCommanderPair(...cards)))return {error:'Comandante ou combinação não confirmada como legal.'};
    const moved=rows.filter(r=>selected.includes(r)||r.board==='Commander');
    const relevant=rows.filter(r=>!['Sideboard','Considering'].includes(r.board));
    // A board move must not silently merge identities, even across aliases.
    if(relevant.some(r=>!exactCard(r,cache)))return {error:'Metadados exatos ausentes no deck. Reabra o deck antes de alterar o comandante.'};
    for(const row of moved){
        if(row.count!==1)return {error:'Um comandante anterior tem mais de uma cópia. Revise a lista primeiro.'};
        if(relevant.some(other=>other!==row&&(canon(other.name)===canon(row.name)||exactCard(other,cache).oracle_id===exactCard(row,cache).oracle_id)))return {error:'Há outra ficha da mesma carta no deck. Nenhuma ficha será mesclada.'};
    }
    const changes=moved.map(row=>({row,before:row.board,after:selected.includes(row)?'Commander':'Main'})).filter(x=>x.before!==x.after);
    return {selected,cards,changes};
}
function commanderConfirmation(view,deck,rows,keys,allowEmpty,plan){
    const returned=plan.changes.filter(x=>x.after==='Main').map(x=>x.row.name);
    const message=(plan.selected.length?'Salvar comandante(s): '+plan.selected.map(r=>r.name).join(' + ')+'?':'Remover marcação de comandante?')+(returned.length?'\nRetornam ao deck principal: '+returned.join(', ')+'.':'')+'\nNenhuma carta ou anotação será apagada.';
    return {view,deck,rows,keys:Object.freeze([...keys]),allowEmpty,plan,refs:[...rows],snapshot:JSON.stringify(rows),message,used:false};
}
// Inline in the already-open editor: never uses the platform's native
// confirmation dialog, which can activate/minimize another Electron window.
function renderCommanderConfirmation(root,confirmation,onCancel,onConfirm,busy){
    const box=root.createDiv({cls:'miau-decks-commander-confirmation',attr:{role:'group','aria-label':'Confirmar alteração de comandante'}});
    box.createEl('strong',{text:'Confirme a alteração'});
    for(const line of confirmation.message.split('\n'))box.createEl('p',{text:line});
    const actions=box.createDiv({cls:'miau-decks-commander-actions'});
    const cancel=actions.createEl('button',{text:'Cancelar'});cancel.disabled=busy;cancel.onclick=onCancel;
    const save=actions.createEl('button',{text:busy?'Salvando…':'Confirmar alteração'});save.disabled=busy;save.onclick=onConfirm;
}
function commanderFunctions(c){
    const text=oracleText(c),labels=autoRoles(c).map(k=>ROLE_NAMES[k]);
    if(/\b(?:each player|each opponent|that player|you) draws? (?:an |one )?additional cards?\b/i.test(text))labels.push('Compra adicional');
    if(/whenever (?:an opponent|a player|each opponent) draws? (?:a|one or more) cards?[^.\n]*(?:deals?[^.\n]*damage|loses?[^.\n]*life)/i.test(text))labels.push('Dano ou perda de vida por compra');
    return [...new Set(labels)];
}
const drawPunisher=c=>commanderFunctions(c).includes('Dano ou perda de vida por compra');
const opponentDraw=c=>/\b(?:each|every|all|target|that) (?:other )?(?:player|opponent)s? (?:draws?\b|[^.\n]{0,90}\bthen draws\b)/i.test(oracleText(c));
const edhrecCommanderUrl=c=>safeUrl(c?.related_uris?.edhrec,['edhrec.com','www.edhrec.com']);
// Descriptive local evidence only. Counts are copies in the main deck,
// excluding the selected commander(s) and Sideboard. No universal target or
// synergy score is inferred; automatic tags never replace manual overrides.
function improvementRecommendations(known,selected){
    const keys=Object.keys(IMPROVEMENT_ROLES),counts=Object.fromEntries(keys.map(k=>[k,0]));
    const main=known.filter(({row})=>!selected.includes(row)&&(row.board||'Main')==='Main');
    const oracleKnown=c=>typeof c?.oracle_text==='string'||Array.isArray(c?.card_faces)&&c.card_faces.length>0&&c.card_faces.every(f=>typeof f?.oracle_text==='string');
    const validCount=row=>Number.isSafeInteger(row.count)&&row.count>0;
    const complete=main.every(({row,c})=>validCount(row)&&(isLand(c)||Array.isArray(row.functions)||oracleKnown(c)));
    let evidence=0;
    for(const {row,c} of main){
        if(!validCount(row)||isLand(c)||!Array.isArray(row.functions)&&!oracleKnown(c))continue;
        evidence+=row.count;
        for(const key of new Set(assignedRoles(row,c)))if(Object.prototype.hasOwnProperty.call(counts,key))counts[key]+=row.count;
    }
    const counted=Number.isSafeInteger(evidence)&&Object.values(counts).every(Number.isSafeInteger),reliable=complete&&counted&&evidence>0;
    const leaderRoles=new Map();
    let drawSynergy=false;
    for(const row of selected){
        const c=known.find(item=>item.row===row)?.c;if(!c)continue;
        const tags=assignedRoles(row,c).filter(key=>Object.prototype.hasOwnProperty.call(counts,key));
        for(const key of tags){const record=leaderRoles.get(key)||{manual:false,automatic:false};if(Array.isArray(row.functions))record.manual=true;else record.automatic=true;leaderRoles.set(key,record);}
        // Oracle evidence of the specific draw-punisher interaction. An
        // explicit manual override still determines what is recommended.
        if(drawPunisher(c)&&(!Array.isArray(row.functions)||tags.includes('draw')||tags.includes('wheel')))drawSynergy=true;
    }
    const items=[],seen=new Set(),append=(key,kind,reason)=>{
        if(!Object.prototype.hasOwnProperty.call(counts,key)||seen.has(key)||items.length>=3)return;
        seen.add(key);items.push({key,kind,reason,count:counted?counts[key]:null});
    };
    const countText=key=>counted?counts[key]+' cópia(s) identificada(s) no deck principal'+(!complete?' (dados parciais)':''):'Contagem indisponível';
    if(drawSynergy)for(const key of ['wheel','draw'])append(key,'draw-trigger','Texto Oracle do comandante reage a compras dos oponentes. '+countText(key)+'.');
    const ordered=[...leaderRoles.keys()].sort((a,b)=>(counted?counts[a]-counts[b]:0)||keys.indexOf(a)-keys.indexOf(b));
    const fromLeader=key=>{
        const role=leaderRoles.get(key);
        append(key,'commander',(role.manual?'Função marcada manualmente no comandante.':'Função identificada no texto Oracle do comandante.')+' '+countText(key)+'.');
    };
    for(const key of ordered.slice(0,2))fromLeader(key);
    // Zero is a factual gap to review, not a required quota. Do not infer
    // gaps if some cards lack role information or the deck is empty.
    if(reliable)for(const key of ['ramp','draw','removal','protect','wipe','recursion'])if(counts[key]===0)append(key,'gap','Nenhuma cópia identificada no deck principal para esta função. Vale revisar; não é uma meta obrigatória.');
    for(const key of ordered)fromLeader(key);
    if(counted&&evidence>0)for(const key of keys.filter(k=>counts[k]>0).sort((a,b)=>counts[a]-counts[b]||keys.indexOf(a)-keys.indexOf(b)))append(key,'present','Função já presente no deck. '+countText(key)+'. Alternativa para ampliar esta linha.');
    return {items,counts,complete:reliable};
}
function improvementContext(rows,cache,selection=[]){
    const known=[],unresolved=[];
    for(const row of rows){
        if(row.board==='Considering')continue;
        const c=cache.get(canon(row.name));
        if(c?.object!=='card'||typeof c.oracle_id!=='string'||!c.oracle_id||!cardAliases(c).includes(canon(row.name)))unresolved.push(row.name);
        else known.push({row,c});
    }
    const declared=rows.filter(r=>r.board==='Commander');
    const selected=declared.length?declared:selection.map(k=>rows.find(r=>rowKey(r)===k&&!['Sideboard','Considering'].includes(r.board))).filter(Boolean);
    if(!selected.length)return {error:'Selecione explicitamente um ou dois comandantes.',needsSelection:!declared.length};
    if(selected.length>2||selected.some(r=>r.count!==1)||new Set(selected).size!==selected.length)return {error:'Selecione um ou dois comandantes distintos, com uma cópia de cada.'};
    const leaders=selected.map(row=>known.find(k=>k.row===row)?.c);
    if(leaders.length===1?!commanderEligible(leaders[0]):!validCommanderPair(...leaders))return {error:'Comandante ou combinação não confirmada como legal. Confira as cartas e seus metadados.'};
    if(unresolved.length)return {error:'Faltam identidades exatas para '+unresolved.length+' registro(s). Reabra o deck para carregar os metadados antes de sugerir cartas.'};
    const colors=['W','U','B','R','G'].filter(color=>leaders.some(c=>c.color_identity.includes(color)));
    const ids=new Set(known.map(({c})=>c.oracle_id)),names=new Set(known.flatMap(({row,c})=>[canon(row.name),...cardAliases(c)]));
    const punishDraw=leaders.some(drawPunisher);
    const strategy=[...new Set([...(punishDraw?['wheel','draw']:[]),...leaders.flatMap(autoRoles)])].filter(k=>IMPROVEMENT_ROLES[k]);
    return {leaders,colors,ids,names,strategy,punishDraw,recommendations:improvementRecommendations(known,selected)};
}
function improvementRoleKeys(ctx,category){
    if(ctx?.error)return [];
    if(category==='strategy')return ctx.strategy.slice(0,3);
    if(category==='recommended')return (ctx.recommendations?.items||[]).map(item=>item.key);
    if(category==='all')return Object.keys(IMPROVEMENT_ROLES);
    return Object.prototype.hasOwnProperty.call(IMPROVEMENT_ROLES,category)?[category]:[];
}
function improvementQuery(ctx,category){
    const roles=improvementRoleKeys(ctx,category);
    if(!roles.length)return null;
    const base=['legal:commander','game:paper','-is:funny','id<='+(ctx.colors.join('')||'C')];
    // All categories uses one bounded catalog page. Local role matching
    // still verifies candidates; never fan out one query per role.
    if(category==='all')return base.join(' ');
    const queryRoles=category==='recommended'?[...roles].sort():roles;
    return [...base,'('+queryRoles.map(k=>IMPROVEMENT_ROLES[k]).join(' OR ')+')'].join(' ');
}
const improvementNumber=value=>/^\d+(?:[.,]\d+)?$/.test(String(value??'').trim())&&Number.isFinite(Number(String(value).replace(',','.')))?Number(String(value).replace(',','.')):null;
function localDay(date=new Date()){return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');}
function ptaxDate(value){
    const m=typeof value==='string'&&value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(!m)return null;
    const d=new Date(Number(m[3]),Number(m[2])-1,Number(m[1]));
    if(d.getFullYear()!==Number(m[3])||d.getMonth()!==Number(m[2])-1||d.getDate()!==Number(m[1])||localDay(d)>localDay())return null;
    return localDay(d);
}
function cleanPtax(quote){
    const value=improvementNumber(quote?.value),date=ptaxDate(quote?.date);
    if(value===null||value<0.1||value>1000||!date||!(/^\d{4}-\d{2}-\d{2}$/.test(quote?.fetchedDay||''))||quote.fetchedDay>localDay()||quote.fetchedDay<date)return null;
    const fetched=new Date(quote.fetchedDay+'T12:00:00'),official=new Date(date+'T12:00:00');
    if(!Number.isFinite(fetched.getTime())||localDay(fetched)!==quote.fetchedDay||fetched-official>30*86400000)return null;
    return {value,date:quote.date,fetchedDay:quote.fetchedDay};
}
function parsePtaxResponse(data,day=localDay()){
    if(!Array.isArray(data)||data.length!==1||!data[0]||typeof data[0].data!=='string'||typeof data[0].valor!=='string')return null;
    return cleanPtax({value:data[0].valor,date:data[0].data,fetchedDay:day});
}
const validManualRate=value=>{const parsed=improvementNumber(value);return parsed!==null&&parsed>0?parsed:null;};
function normalUsd(card){const value=card?.prices?.usd;return (typeof value==='string'||typeof value==='number')?improvementNumber(value):null;}
function improvementBudget(settings,quote=null){
    const active=!!settings.enabled,manual=validManualRate(settings.rate),official=cleanPtax(quote);
    const validRate=active&&settings.currency==='BRL'?(manual??(official?.fetchedDay===localDay()?official.value:null)):null;
    const max=improvementNumber(settings.max);
    let error=active&&(max===null||max<0)?'Informe um teto válido.':active&&settings.currency==='BRL'&&!validRate?'A cotação não está disponível. Informe uma taxa manual para estimar o teto.':'';
    const maxUsd=!active||error?null:settings.currency==='BRL'?max/validRate:max;
    if(active&&!error&&!Number.isFinite(maxUsd))error='Teto ou cotação fora do intervalo válido.';
    return {active,maxUsd:error?null:maxUsd,rate:validRate,error,rateSource:validRate===null?null:manual!==null?'manual':'official',officialDate:official?.date||null};
}
function improvementPriceLabel(card,rate){
    const usd=normalUsd(card);if(usd===null)return 'Scryfall: sem preço normal informado';
    const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(usd);
    const brl=rate&&Number.isFinite(usd*rate)?' · ≈ '+new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(usd*rate):'';
    return 'Scryfall: '+amount+brl+' · preço indicativo internacional (normal)';
}
function rankImprovements(cards,ctx,category,budget=null,report=null){
    const related=improvementRoleKeys(ctx,category),seen=new Set(),seenNames=new Set(),result=[];
    if(!related.length)return result;
    const recommended=category==='recommended'?ctx.recommendations.items:[];
    const restrictDraw=key=>category==='strategy'&&ctx.punishDraw&&['draw','wheel'].includes(key)||recommended.some(item=>item.key===key&&item.kind==='draw-trigger');
    for(const c of cards){
        if(!paperCommanderLegal(c)||c.color_identity.some(x=>!ctx.colors.includes(x))||ctx.ids.has(c.oracle_id)||cardAliases(c).some(n=>ctx.names.has(n)||seenNames.has(n))||seen.has(c.oracle_id))continue;
        const tags=autoRoles(c);
        if(restrictDraw('draw')&&opponentDraw(c)&&!tags.includes('draw'))tags.push('draw');
        const matching=tags.filter(k=>related.includes(k)&&(!restrictDraw(k)||opponentDraw(c)));
        if(!matching.length)continue;
        seen.add(c.oracle_id);
        for(const name of cardAliases(c))seenNames.add(name);
        if(budget?.active){
            const usd=normalUsd(c);
            if(usd===null){if(report)report.unknown++;continue;}
            if(budget.error||usd>budget.maxUsd){if(report)report.expensive++;continue;}
        }
        const sentence=oracleText(c).split(/[.!?]\s+|\n+/).find(t=>autoRoles({...c,oracle_text:t}).some(k=>matching.includes(k)));
        const drawSynergy=matching.some(restrictDraw);
        const matchedRecommendations=recommended.filter(item=>matching.includes(item.key));
        const localReason=matchedRecommendations.map(item=>ROLE_NAMES[item.key]+': '+item.reason).join(' ');
        const reason=drawSynergy?'Pode gerar compras de oponentes, que acionam a habilidade de dano/perda de vida por compra do comandante.'+(localReason?' '+localReason:''):localReason||(category==='strategy'?'Função também identificada no comandante: ':'Função identificada no texto Oracle: ')+matching.map(k=>ROLE_NAMES[k]).join(', ')+'.';
        result.push({card:c,reason,evidence:sentence?sentence.slice(0,140)+(sentence.length>140?'…':''):'',matches:matching.length,...(category==='recommended'?{priority:Math.min(...matching.map(k=>related.indexOf(k)))}:{})});
    }
    const popularity=c=>Number.isInteger(c.edhrec_rank)&&c.edhrec_rank>0?c.edhrec_rank:Number.MAX_SAFE_INTEGER;return result.sort((a,b)=>(category==='recommended'?a.priority-b.priority:0)||b.matches-a.matches||popularity(a.card)-popularity(b.card)||a.card.name.localeCompare(b.card.name));
}
function improvementDeckText(rows,leaders=[]){
    return rows.filter(r=>r.board!=='Commander'&&!['Sideboard','Considering'].includes(r.board)&&Number.isSafeInteger(r.count)&&r.count>0&&!leaders.some(c=>cardAliases(c).includes(canon(r.name)))).map(r=>r.count+' '+String(r.name).replace(/[\r\n]/g,' ')).join('\n');
}
function planSuggestionAddition(rows,cache,card,removeKey=null,forceSwap=false){
    if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.name!=='string'||!r.name.trim()||!Number.isSafeInteger(r.count)||r.count<1||!['Main','Commander','Sideboard','Considering'].includes(r.board||'Main')))return {error:'O deck contém contagens ou categorias inválidas.'};
    const total=rows.filter(r=>!['Sideboard','Considering'].includes(r.board)).reduce((n,r)=>n+r.count,0);
    if(!Number.isSafeInteger(total)||total>100)return {error:'O deck já ultrapassa 100 cartas. Ajuste a lista antes de adicionar.'};
    if(!rows.some(r=>r.board==='Commander'))return {error:'Salve o(s) comandante(s) antes de adicionar uma sugestão.'};
    const ctx=improvementContext(rows,cache);
    if(ctx.error)return {error:ctx.error};
    if(!paperCommanderLegal(card)||card.color_identity.some(c=>!ctx.colors.includes(c)))return {error:'A carta não está confirmada como legal para a identidade do comandante.'};
    if(ctx.ids.has(card.oracle_id)||cardAliases(card).some(name=>ctx.names.has(name)))return {error:'Esta carta já consta no deck ou sideboard (inclusive outra edição).'};
    const candidates=rows.filter(r=>r.board==='Considering'&&(cardAliases(card).includes(canon(r.name))||exactCard(r,cache)?.oracle_id===card.oracle_id));
    if(candidates.length>1)return {error:'Há mais de uma ficha desta carta em avaliação.'};
    const candidate=candidates[0]||null;
    if(total<100&&!forceSwap)return removeKey===null?{total,card,remove:null,candidate}:{error:'O deck tem espaço. Revise a inclusão sem retirar uma carta.'};
    const roles=new Set(autoRoles(card));
    const choices=rows.filter(r=>r.board!=='Commander'&&!['Sideboard','Considering'].includes(r.board)).map(row=>{
        const tags=assignedRoles(row,exactCard(row,cache)),shared=tags.filter(k=>roles.has(k));
        return {row,key:rowKey(row),tags,shared};
    }).filter(choice=>rows.filter(r=>rowKey(r)===choice.key).length===1).sort((a,b)=>b.shared.length-a.shared.length||a.row.name.localeCompare(b.row.name));
    if(!choices.length)return {error:'Nenhuma carta do deck principal pode ser selecionada com segurança.'};
    if(removeKey===null)return {total,card,choices,needsSwap:true};
    const selected=choices.find(c=>c.key===removeKey);
    if(!selected)return {error:'Escolha uma carta única do deck principal; comandante e sideboard não podem sair.'};
    return {total,card,remove:selected.row,choices,candidate};
}
function directRemovalRows(rows,row,amount){
    if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.name!=='string')||!row||!rows.includes(row)||rows.filter(r=>rowKey(r)===rowKey(row)).length!==1)return null;
    if(row.board==='Commander'||!['Main','Sideboard','Considering'].includes(row.board||'Main')||!Number.isSafeInteger(row.count)||row.count<1||(amount!==1&&amount!==row.count))return null;
    const next=rows.slice(),index=next.indexOf(row);
    if(amount===row.count)next.splice(index,1);
    else next[index]={...row,count:row.count-amount,...(Object.prototype.hasOwnProperty.call(row,'owned')?{owned:Math.min(owned(row),row.count-amount)}:{})};
    return next;
}
// Batch removal uses the same row-level primitive as individual removal.
// Only the main deck can enter the batch; reserves and commanders stay intact.
function bulkRemovalRows(rows,selected,mode){
    if(!Array.isArray(rows)||!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||!['one','all'].includes(mode))return null;
    let next=rows,removed=0;
    for(const row of selected){
        if(!row||!rows.includes(row)||(row.board||'Main')!=='Main')return null;
        const amount=mode==='one'?1:row.count;
        next=directRemovalRows(next,row,amount);
        if(!next)return null;
        removed+=amount;if(!Number.isSafeInteger(removed))return null;
    }
    return {next,removed};
}
function suggestionAdditionRows(rows,plan){
    const result=rows.slice(),removed=plan.remove;
    if(removed){
        const i=result.indexOf(removed);
        if(i<0)throw Error('Carta selecionada ausente');
        if(removed.count===1)result.splice(i,1);
        else result[i]={...removed,count:removed.count-1,...(Object.prototype.hasOwnProperty.call(removed,'owned')?{owned:Math.min(owned(removed),removed.count-1)}:{})};
    }
    const candidate=plan.candidate;
    if(candidate){
        const i=result.indexOf(candidate);
        if(i<0)throw Error('Carta em avaliação ausente');
        const have=owned(candidate);
        if(candidate.count===1)result.splice(i,1);
        else result[i]={...candidate,count:candidate.count-1,owned:Math.max(0,have-1)};
        result.push({...candidate,name:plan.card.name,count:1,board:'Main',owned:Math.min(1,have)});
    }else result.push({name:plan.card.name,count:1,board:'Main',owned:0});
    return result;
}
function snapshotRows(rows){return JSON.stringify(rows,(key,value)=>key==='syncId'?undefined:value);}
function preserveImportedRows(parsed,oldRows){
    const oldLeaders=oldRows.filter(r=>r.board==='Commander');
    const preserve=oldLeaders.length>0&&oldLeaders.length<=2&&!parsed.some(r=>r.board==='Commander')&&oldLeaders.every(old=>old.count===1&&parsed.filter(r=>canon(r.name)===canon(old.name)).length===1&&parsed.some(r=>r.board==='Main'&&r.count===1&&canon(r.name)===canon(old.name)));
    return parsed.map(r=>{
        const source=oldRows.filter(old=>rowKey(old)===rowKey(r));
        const byName=oldRows.filter(old=>canon(old.name)===canon(r.name));
        const existing=source.length===1?source[0]:byName.length===1&&parsed.filter(other=>canon(other.name)===canon(r.name)).length===1?byName[0]:null;
        const next=preserve&&oldLeaders.some(old=>canon(old.name)===canon(r.name))?{...r,board:'Commander'}:{...r};
        return existing?{...next,owned:Math.min(r.count,owned(existing)),note:existing.note||'',...(Array.isArray(existing.functions)?{functions:sanitizeRoles(existing.functions)}:{}),...(existing.preferredArt?{preferredArt:existing.preferredArt}:{}),...Object.fromEntries(['syncId','oracleId','printingId','printingRef','artPrintingId'].filter(key=>existing[key]!==undefined).map(key=>[key,existing[key]]))}:next;
    });
}
async function jsonRequest(args){ const r=await S.requestUrl({...args,throw:false});if(r.status && (r.status<200||r.status>=300)){const e=Error('HTTP '+r.status);e.status=r.status;throw e;}return r.json ?? JSON.parse(r.text); }
function requestScry(args) {return jsonRequest({...args,headers:{...SCRY_HEADERS,...args.headers}});}
function makeId() { return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
const DECK_TXT_LIMIT=1024*1024;
async function readDeckTxt(file){
    if(!file||typeof file.name!=='string'||!/\.txt$/i.test(file.name)||!Number.isSafeInteger(file.size)||file.size<1||file.size>DECK_TXT_LIMIT)throw Error('Use um arquivo .txt de até 1 MiB.');
    const data=await file.arrayBuffer();
    if(!data.byteLength||data.byteLength>DECK_TXT_LIMIT||data.byteLength!==file.size)throw Error('Arquivo TXT inválido.');
    const text=new TextDecoder('utf-8',{fatal:true}).decode(data);
    if(!text.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))throw Error('O arquivo precisa conter texto UTF-8.');
    if(!parseDeckText(text,true).length)throw Error('A lista TXT está vazia ou inválida.');
    return text;
}
class ImportModal extends obsidian_1.Modal {
    constructor(app,onImport,requireDeckName=false){super(app);this.onImport=onImport;this.requireDeckName=requireDeckName;this.fileEpoch=0;this.closed=false;}
    onOpen(){
        const root=this.contentEl;root.empty();
        root.createEl('h2',{text:this.requireDeckName?'Importar deck TXT':'Importar deck'});
        root.createEl('p',{text:this.requireDeckName?'Crie um deck novo a partir de uma lista TXT. Notas, artes, coleção e outros decks não são incluídos.':'Cole a lista original ou um link HTTPS de deck público do Moxfield, ou anexe um TXT para criar outro deck.'});
        const label=root.createEl('label',{cls:'miau-decks-import-name',text:'Nome do novo deck'});
        const name=label.createEl('input',{type:'text',attr:{'aria-label':'Nome do novo deck',maxlength:'120'}});
        label.hidden=!this.requireDeckName;
        const ta=root.createEl('textarea',{cls:'miau-decks-import',attr:{placeholder:'4 Steam Vents\n4 Lightning Bolt\n...\n\nCommander\n1 Líder\n\nSideboard\n2 Blood Moon','aria-label':'Lista do deck'}});
        const fileLabel=root.createEl('label',{cls:'miau-decks-import-file',text:'Anexar arquivo TXT (até 1 MiB)'});
        const file=fileLabel.createEl('input',{type:'file',attr:{accept:'.txt,text/plain','aria-label':'Anexar arquivo TXT'}});
        const status=root.createEl('p',{attr:{role:'status'}});
        file.onchange=async()=>{
            const selected=file.files?.[0],epoch=++this.fileEpoch;file.value='';if(!selected)return;
            try{const text=await readDeckTxt(selected);if(this.closed||epoch!==this.fileEpoch)return;
                ta.value=text;this.requireDeckName=true;label.hidden=false;
                if(!name.value.trim())name.value=selected.name.replace(/\.txt$/i,'').slice(0,120);
                status.setText('Lista carregada. Confira o nome e confirme para criar um novo deck.');
            }catch(_){if(!this.closed&&epoch===this.fileEpoch)status.setText('Não foi possível ler a lista TXT. Nenhum deck foi alterado.');}
        };
        ta.focus();
        new obsidian_1.Setting(root).addButton(b=>b.setButtonText('Importar').setCta().onClick(async()=>{
            if(this.saving)return;const text=ta.value.trim(),deckName=this.requireDeckName?name.value.trim():null;
            if(!text||this.requireDeckName&&!deckName){status.setText('Preencha a lista e o nome do novo deck.');return;}
            this.saving=true;try{if(await this.onImport(text,deckName))this.close();}finally{this.saving=false;}
        }));
    }
    onClose(){this.closed=true;this.fileEpoch++;this.contentEl.empty();}
}
class TextPromptModal extends obsidian_1.Modal {
    constructor(app, titleText, initial, onDone) {
        super(app);
        this.titleText = titleText;
        this.initial = initial;
        this.onDone = onDone;
    }
    onOpen() {
        const root = this.contentEl;
        root.empty();
        root.createEl('h2', { text: this.titleText });
        const input = root.createEl('input', { type: 'text' });
        input.value = this.initial;
        input.focus();
        input.select();
        new obsidian_1.Setting(root)
            .addButton(b => b.setButtonText('Cancelar').onClick(() => this.close()))
            .addButton(b => b.setButtonText('Salvar').setCta().onClick(async () => {
            const value = input.value.trim();
            if (!value)
                return;
            await this.onDone(value);
            this.close();
        }));
        input.addEventListener('keydown', async (e) => { if (e.key === 'Enter') {
            const value = input.value.trim();
            if (!value)
                return;
            await this.onDone(value);
            this.close();
        } });
    }
    onClose() { this.contentEl.empty(); }
}

// Standalone catalogue lookup: the input is a bounded name, not Scryfall
// advanced syntax. Responses are snapshots for display/quotes only.
function looseCardQuery(value){
    if(typeof value!=='string')return null;
    const name=value.normalize('NFC').trim().replace(/\s+/g,' ');
    if(name.length<2||name.length>100||/[\x00-\x1f\x7f"\\]/.test(value))return null;
    return name;
}
function looseCardSnapshot(card){
    if(card?.object!=='card'||!uuid(card.id)||typeof card.name!=='string'||!card.name.trim()||card.name.length>200)return null;
    const text=(v,limit=200)=>typeof v==='string'?v.slice(0,limit):'';
    const images=v=>v&&typeof v==='object'?Object.fromEntries(['small','normal','large'].map(k=>[k,artImage(v[k])])):undefined;
    const faces=Array.isArray(card.card_faces)?card.card_faces.filter(f=>f&&typeof f==='object').slice(0,2).map(f=>({name:text(f.name),printed_name:text(f.printed_name),flavor_name:text(f.flavor_name),type_line:text(f.type_line,240),mana_cost:text(f.mana_cost),oracle_text:text(f.oracle_text,4000),image_uris:images(f.image_uris)})):undefined;
    return {object:'card',id:card.id,oracle_id:uuid(card.oracle_id)?card.oracle_id:undefined,
        name:card.name,printed_name:text(card.printed_name),flavor_name:text(card.flavor_name),mana_cost:text(card.mana_cost),miauTokenParts:sourceTokenParts(card),
        type_line:text(card.type_line,240),oracle_text:typeof card.oracle_text==='string'?text(card.oracle_text,4000):undefined,
        image_uris:images(card.image_uris),card_faces:faces,set:text(card.set,20),set_name:text(card.set_name,120),
        collector_number:text(card.collector_number,30),tcgplayer_id:Number.isSafeInteger(card.tcgplayer_id)?card.tcgplayer_id:undefined,
        scryfall_uri:safeUrl(card.scryfall_uri,['scryfall.com']),
        color_identity:Array.isArray(card.color_identity)&&card.color_identity.length<=5&&card.color_identity.every(v=>['W','U','B','R','G'].includes(v))?[...card.color_identity]:undefined,
        legalities:['legal','not_legal','banned','restricted'].includes(card.legalities?.commander)?{commander:card.legalities.commander}:undefined,
        games:Array.isArray(card.games)&&card.games.length<=4&&card.games.every(v=>['paper','arena','mtgo','astral'].includes(v))?[...card.games]:undefined,
        keywords:Array.isArray(card.keywords)?card.keywords.filter(v=>typeof v==='string'&&v.length<=100).slice(0,30):[],
        cmc:typeof card.cmc==='number'&&Number.isFinite(card.cmc)&&card.cmc>=0&&card.cmc<=100?card.cmc:undefined};
}
class LooseCardSearchModal extends S.Modal {
    constructor(app,view,trigger){super(app);this.view=view;this.trigger=trigger;this.epoch=0;this.closed=false;}
    onOpen(){
        const root=this.contentEl;root.empty();root.addClass('miau-decks-loose-search');
        (this.modalEl??root.closest('.modal'))?.addClass('miau-decks-loose-shell');
        root.createEl('h2',{text:'Procurar cartas avulsas'});
        root.createEl('p',{cls:'miau-decks-loose-note',text:'Consulte cartas por nome. Só adicione ou troque uma carta após confirmar o deck ativo.'});
        const controls=root.createDiv({cls:'miau-decks-loose-controls'});
        this.input=controls.createEl('input',{type:'text',attr:{'aria-label':'Nome da carta avulsa',placeholder:'Nome da carta',maxlength:'100'}});
        this.searchButton=controls.createEl('button',{text:'Pesquisar',attr:{type:'button'}});
        controls.createEl('button',{text:'Fechar busca',attr:{type:'button'}}).onclick=()=>this.close();
        this.status=root.createDiv({cls:'miau-decks-loose-note',attr:{role:'status','aria-live':'polite'}});
        const area=root.createDiv({cls:'miau-decks-loose-area'});
        this.results=area.createDiv({cls:'miau-decks-loose-results'});
        this.detail=area.createDiv({cls:'miau-decks-view miau-decks-loose-detail',attr:{tabindex:'-1'}});
        this.input.oninput=()=>{this.closeArtPreview();this.epoch++;this.results.empty();this.detail.empty();this.status.setText('Clique em Pesquisar ou pressione Enter.');this.searchButton.disabled=false;};
        this.input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(!this.searchButton.disabled)this.search();}};
        this.searchButton.onclick=()=>this.search();
        this.status.setText('Clique em Pesquisar ou pressione Enter.');
        this.input.focus();
    }
    current(epoch){return !this.closed&&this.epoch===epoch&&this.contentEl.isConnected!==false&&
        (typeof this.modalEl?.open!=='boolean'||this.modalEl.open);}
    closeArtPreview(){if(this.view.artPicker?.previewOwner===this)this.view.closeArtPicker();}
    async search(){
        if(this.closed)return;
        this.closeArtPreview();
        const name=looseCardQuery(this.input.value),epoch=++this.epoch;
        this.results.empty();this.detail.empty();
        if(!name){this.status.setText('Digite um nome de 2 a 100 caracteres, sem aspas ou controles.');return;}
        this.searchButton.disabled=true;this.status.setText('Buscando no Scryfall…');
        try{
            const result=await this.view.looseCards(name);
            if(!this.current(epoch))return;
            this.status.setText(result.cards.length
                ? result.cards.length+' carta(s). Escolha uma para ver a ficha.'+(result.more?' Mais resultados disponíveis; refine o nome.':'')
                : 'Nenhuma carta encontrada.');
            for(const card of result.cards){
                const button=this.results.createEl('button',{cls:'miau-decks-loose-result',attr:{type:'button','aria-pressed':'false'}});
                const img=visualFaces(null,card,'small')[0];if(img)button.createEl('img',{attr:{src:img.url,alt:'',loading:'lazy'}});
                const labels=button.createDiv();labels.createEl('strong',{text:card.name});
                if(card.printed_name&&card.printed_name!==card.name)labels.createEl('small',{text:card.printed_name});
                labels.createEl('small',{text:card.type_line});
                if(card.set_name||card.set)labels.createEl('small',{text:[card.set_name||card.set,card.collector_number].filter(Boolean).join(' · #')});
                button.onclick=()=>{
                    if(!this.current(epoch))return;
                    this.closeArtPreview();
                    for(const item of this.results.querySelectorAll('button'))item.setAttribute('aria-pressed',String(item===button));
                    this.detail.empty();
                    this.view.renderCardFace(this.detail,card,null,{previewOwner:this,previewCurrent:()=>this.current(epoch)&&this.view.looseSearchModal===this&&button.getAttribute('aria-pressed')==='true'});
                    this.renderAdditionActions(card,epoch);
                    this.detail.focus?.();
                };
            }
        }catch(error){
            if(this.current(epoch))this.status.setText(error?.status===429||error?.status===403?'Limite temporário do Scryfall. Aguarde antes de pesquisar novamente.':error?.busy?'Aguarde a consulta anterior terminar.':'Não foi possível buscar cartas. Tente novamente.');
        }finally{if(this.current(epoch))this.searchButton.disabled=false;}
    }
    renderAdditionActions(card,epoch){
        const deck=this.view.plugin.getActiveDeck(),box=this.detail.createDiv({cls:'miau-decks-loose-add-controls'});
        box.createEl('p',{text:deck?'Deck ativo: '+deck.name:'Crie ou selecione um deck antes de adicionar.'});
        for(const [label,forceSwap] of [['Adicionar ao deck',false],['Trocar por outra carta',true]]){
            const button=box.createEl('button',{text:label,attr:{type:'button'}});
            const plan=deck&&deck.cards===this.view.deck?planSuggestionAddition(deck.cards,this.view.cache,card,null,forceSwap):{error:'Nenhum deck ativo.'};
            button.disabled=!!plan.error;
            if(plan.error)button.title=plan.error;
            button.onclick=()=>{
                if(!this.current(epoch)||this.additionModal||this.view.plugin.getActiveDeck()!==deck||deck.cards!==this.view.deck){new S.Notice('O deck ou a busca mudou. Escolha novamente.');return;}
                const child=new LooseCardAdditionModal(this.app,this,epoch,deck,card,forceSwap,button);this.additionModal=child;child.open();
            };
        }
        const consider=box.createEl('button',{text:'Guardar para avaliar',attr:{type:'button'}});
        consider.disabled=!deck||deck.cards!==this.view.deck||deck.cards.some(r=>cardAliases(card).includes(canon(r.name))||exactCard(r,this.view.cache)?.oracle_id===card.oracle_id);
        consider.onclick=async()=>{if(!this.current(epoch)||this.view.plugin.getActiveDeck()!==deck)return;consider.disabled=true;if(await this.view.addConsidering(deck,card)&&this.current(epoch)){box.remove();this.renderAdditionActions(card,epoch);}else if(consider.isConnected)consider.disabled=false;};
        if(deck){const plan=planSuggestionAddition(deck.cards,this.view.cache,card);if(plan.error)box.createEl('small',{text:plan.error});}
    }
    onClose(){
        this.closed=true;this.epoch++;this.closeArtPreview();this.additionModal?.close();this.contentEl.empty();
        if(this.view.looseSearchModal===this)this.view.looseSearchModal=null;
        if(this.trigger?.isConnected)this.trigger.focus?.();else this.view.contentEl.querySelector('.miau-decks-loose-trigger')?.focus?.();
    }
}
// Derived tokens are catalogue metadata, never deck rows or backup entries.
const TOKEN_CACHE_KEY='miau-decks-token-catalog-v1', TOKEN_SOURCE_LIMIT=600, TOKEN_CARD_LIMIT=300, TOKEN_BATCH_LIMIT=150, TOKEN_CACHE_MAX=1000000;
const tokenSourceKey=card=>uuid(card?.oracle_id)&&uuid(card?.id)?card.oracle_id.toLowerCase()+'|'+card.id.toLowerCase():null;
const validTokenSourceKey=key=>typeof key==='string'&&key.split('|').length===2&&key.split('|').every(uuid);
function tokenAttemptAllowed(attempts,signature,manual=false){
    const seen=attempts.has(signature);if(seen)attempts.delete(signature);
    attempts.add(signature);while(attempts.size>48)attempts.delete(attempts.values().next().value);
    return manual||!seen;
}
const tokenText=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value)?value:'';
function cleanTokenParts(value){
    if(!Array.isArray(value)||value.length>64)return null;
    const parts=new Map();
    for(const part of value){
        if(!part||!uuid(part.id)||!tokenText(part.name,200)||!tokenText(part.type_line,240))return null;
        const id=part.id.toLowerCase();
        parts.set(id,{id,name:part.name,type_line:part.type_line});
    }
    return [...parts.values()];
}
function sourceTokenParts(card){
    if(card?.object!=='card'||!uuid(card.id)||!uuid(card.oracle_id))return null;
    if(Object.hasOwn(card,'miauTokenParts'))return cleanTokenParts(card.miauTokenParts);
    if(typeof card.type_line!=='string'||!(typeof card.oracle_text==='string'||Array.isArray(card.card_faces)))return null;
    // Scryfall omits the optional all_parts field on unrelated full cards.
    if(!Object.hasOwn(card,'all_parts'))return [];
    if(!Array.isArray(card.all_parts)||card.all_parts.length>128||card.all_parts.some(p=>!p||typeof p.component!=='string'))return null;
    return cleanTokenParts(card.all_parts.filter(p=>p.component==='token'));
}
function tokenCardSnapshot(card){
    if(card?.object!=='card'||!uuid(card.id)||!tokenText(card.name,200)||!tokenText(card.type_line,240))return null;
    const images=value=>Object.fromEntries(['small','normal','large'].map(k=>[k,artImage(value?.[k])]));
    const oracle=value=>typeof value==='string'?value.slice(0,4000):'';
    const faces=Array.isArray(card.card_faces)?card.card_faces.slice(0,2).map(f=>({name:tokenText(f?.name,200),type_line:tokenText(f?.type_line,240),oracle_text:oracle(f?.oracle_text),image_uris:images(f?.image_uris)})):[];
    return {object:'card',id:card.id.toLowerCase(),name:card.name,type_line:card.type_line,oracle_text:oracle(card.oracle_text),image_uris:images(card.image_uris),card_faces:faces};
}
function readTokenCache(storage){
    const result={sources:new Map(),cards:new Map()};
    try{
        const raw=storage.getItem(TOKEN_CACHE_KEY);if(!raw||raw.length>TOKEN_CACHE_MAX)return result;
        const payload=JSON.parse(raw);
        for(const item of (Array.isArray(payload.sources)?payload.sources:[]).slice(-TOKEN_SOURCE_LIMIT)){
            if(!Array.isArray(item)||item.length!==2||!validTokenSourceKey(item[0]))continue;
            const parts=cleanTokenParts(item[1]);if(parts!==null)result.sources.set(item[0],parts);
        }
        for(const item of (Array.isArray(payload.cards)?payload.cards:[]).slice(-TOKEN_CARD_LIMIT)){
            const value=tokenCardSnapshot(item);if(value)result.cards.set(value.id,value);
        }
    }catch(_){}
    return result;
}
function writeTokenCache(storage,cache){
    while(cache.sources.size>TOKEN_SOURCE_LIMIT)cache.sources.delete(cache.sources.keys().next().value);
    while(cache.cards.size>TOKEN_CARD_LIMIT)cache.cards.delete(cache.cards.keys().next().value);
    try{
        const encode=()=>JSON.stringify({sources:[...cache.sources],cards:[...cache.cards.values()]});
        let raw=encode();
        while(raw.length>TOKEN_CACHE_MAX&&cache.cards.size){cache.cards.delete(cache.cards.keys().next().value);raw=encode();}
        while(raw.length>TOKEN_CACHE_MAX&&cache.sources.size){cache.sources.delete(cache.sources.keys().next().value);raw=encode();}
        storage.setItem(TOKEN_CACHE_KEY,raw);
    }catch(_){}
}
function derivedTokens(rows,catalog,metadata){
    const result=new Map(),unknown=new Set();let changed=false;
    for(const row of rows){
        if(!['Main','Commander'].includes(row.board||'Main')||!Number.isSafeInteger(row.count)||row.count<1)continue;
        const name=canon(row.name);if(!name||name.length>200)continue;
        const source=exactCard(row,catalog),key=tokenSourceKey(source),parts=source?sourceTokenParts(source):null;
        // Name is not a durable identity. Even if an earlier catalogue response
        // was cached, a missing/unrelated/incomplete current source stays unknown.
        // The previously proven token snapshots are reusable only after this
        // source's exact Oracle+printing and its current related parts are proven.
        if(!key||parts===null){unknown.add(row.name);continue;}
        if(JSON.stringify(metadata.sources.get(key))!==JSON.stringify(parts)){
            metadata.sources.delete(key);metadata.sources.set(key,parts);changed=true;
        }
        const known=metadata.sources.get(key);
        for(const part of known){
            if(!result.has(part.id))result.set(part.id,{...part,sources:new Set()});
            result.get(part.id).sources.add(row.name);
        }
    }
    return {tokens:[...result.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id)),unknown:[...unknown],changed};
}

class MiauDecksView extends obsidian_1.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.deck = [];
        this.selected = null;
        this.selectedName = '';
        this.cache = new Map();
        
        this.activeCategory = 'Todos';
        this.collectionFilter = 'Todos';
        this.listPresentation=readListPresentation(window.localStorage);
        this.selectedRow = null; this.comparison=null; this.selectionEpoch=0; this.similarCache=new Map(); this.improvementCache=new Map(); this.pendingCards=new Map();this.pendingPrices=new Map();this.savingCommanders=false;this.savingSuggestion=false;this.suggestionUndo=null;this.printCache=new Map();this.printPending=new Map();this.savingArt=false;this.artPicker=null;
        this.plugin = plugin;
        this.looseCache=new Map();this.loosePending=new Map();this.looseSearchModal=null;this.namedEnrichmentAttempts=new Set();
        this.bulkSelection=null;this.bulkRemovalModal=null;
        this.tokenMetadata=readTokenCache(window.localStorage);this.tokenBusy=false;this.tokenAttemptSignatures=new Set();this.tokenModal=null;this.tokenClosed=false;
    }
    getViewType() { return VIEW_TYPE; }
    getDisplayText() { return 'Miau Decks'; }
    async onOpen() { this.plugin.editorViews?.add(this);this.tokenClosed=false;this.deck=this.plugin.getActiveDeck()?.cards || []; this.render(); await this.enrichCurrent(); }
    async onClose() { this.plugin.editorViews?.delete(this);this.tokenClosed=true;this.selectionEpoch++; this.closeArtPicker(); this.looseSearchModal?.close(); this.bulkRemovalModal?.close();this.bulkSelection=null;this.tokenModal?.close();this.contentEl.empty(); }
    render({preserveScroll=true}={}) {
        if(this.artPicker&&!this.artPicker.selectionCurrent())this.closeArtPicker();
        if(this.tokenModal&&(this.tokenModal.tokenDeck!==this.deck||!this.tokensForDeck().tokens.some(t=>t.id===this.tokenModal.tokenId)))this.tokenModal.close();
        if(this.bulkSelection&&!this.bulkCurrent())this.bulkSelection=null;
        const previous = preserveScroll ? this.contentEl.querySelector('.miau-decks-list')?.scrollTop || 0 : 0;
        const previousX=preserveScroll ? this.contentEl.querySelector('.miau-decks-list')?.scrollLeft || 0 : 0;
        const detailScroll=preserveScroll ? this.contentEl.querySelector('.miau-decks-detail')?.scrollTop || 0 : 0;
        const root = this.contentEl;
        root.empty();
        root.addClass('miau-decks-view');
        const app = root.createDiv({ cls: 'miau-decks-app' });
        const toolbar = app.createDiv({ cls: 'miau-decks-toolbar' });
        toolbar.createSpan({ cls: 'miau-decks-title', text: 'Miau Decks' });
        const looseBtn=toolbar.createEl('button',{cls:'miau-decks-loose-trigger',text:'Procurar cartas avulsas',attr:{type:'button'}});
        looseBtn.onclick=()=>{if(this.looseSearchModal)return;const modal=new LooseCardSearchModal(this.app,this,looseBtn);this.looseSearchModal=modal;modal.open();};
        const selector = toolbar.createEl('select', { cls: 'miau-decks-deck-selector' });
        const active = this.plugin.getActiveDeck();
        for (const deck of this.plugin.decks) {
            const opt = selector.createEl('option', { text: deck.name, value: deck.id });
            if (deck.id === (active === null || active === void 0 ? void 0 : active.id))
                opt.selected = true;
        }
        selector.onchange = async () => { await this.switchDeck(selector.value); };
        const newBtn = toolbar.createEl('button', { text: 'Novo deck' });
        newBtn.onclick = () => this.createDeck();
        const renameBtn = toolbar.createEl('button', { text: 'Renomear' });
        renameBtn.disabled = !active;
        renameBtn.onclick = () => this.renameDeck();
        const deleteBtn = toolbar.createEl('button', { text: 'Excluir' });
        deleteBtn.disabled = !active || this.plugin.decks.length <= 1;
        deleteBtn.onclick = () => this.deleteDeck();
        const undoBtn=toolbar.createEl('button',{cls:'miau-decks-undo-change',text:'Desfazer última alteração',attr:{type:'button'}});
        undoBtn.hidden=!this.canUndoSuggestion(active);undoBtn.onclick=()=>{const deck=this.plugin.getActiveDeck();if(deck)this.undoSuggestion(deck);};
        const importBtn = toolbar.createEl('button', { text: 'Importar deck' });
        importBtn.onclick = () => {
            const modal = new ImportModal(this.app,(text,name)=>this.importText(text,{newDeckName:name,strictTxt:name!==null}));
            modal.open();
        };
        const popout=inPopout(this.leaf,this.app.workspace);
        const popoutBtn=toolbar.createEl('button',{text:popout?'Integrar ao Obsidian':'Abrir em janela'});
        popoutBtn.title=popout?'Voltar à janela principal':'Abrir o Miau Decks em uma janela separada';
        popoutBtn.onclick=()=>popout?this.integrate():this.openPopout();
        const analysisBtn=toolbar.createEl('button',{text:'Análise do deck'});S.setIcon?.(analysisBtn.createSpan({cls:'miau-decks-analysis-icon',attr:{'aria-hidden':'true'}}),'chart-no-axes-column');analysisBtn.onclick=()=>{const deck=this.plugin.getActiveDeck();if(!deck)return;new DeckAnalysisModal(this.app,()=>deckStats(deck.cards,this.cache),key=>{if(this.plugin.getActiveDeck()!==deck||this.deck!==deck.cards)return null;const row=deck.cards.find(r=>rowKey(r)===key);return row?{row,card:this.cache.get(canon(row.name))}:null;},async (key,value)=>{if(this.plugin.getActiveDeck()!==deck||this.deck!==deck.cards)throw Error('Deck alterado');const row=deck.cards.find(r=>rowKey(r)===key);if(!row)throw Error('Carta ausente');const previous=row.functions;if(value===null)delete row.functions;else row.functions=sanitizeRoles(value);try{await this.plugin.persistDecks();}catch(e){if(previous===undefined)delete row.functions;else row.functions=previous;throw e;}this.render();},()=>this.plugin.getActiveDeck()===deck&&this.deck===deck.cards?{rows:deck.cards,cache:this.cache,request:args=>this.scry(args),results:this.improvementCache,previewArts:(...args)=>this.previewArts(...args),prepareCommanders:keys=>this.prepareCommanderSelection(deck,keys),saveCommanders:confirmation=>this.saveCommanderSelection(confirmation),openCommanders:onSaved=>this.openCommanderSelection(null,deck,onSaved),prepareAddition:(card,removeKey,forceSwap=false)=>this.prepareSuggestionAddition(deck,card,removeKey,forceSwap),saveAddition:confirmation=>this.saveSuggestionAddition(confirmation),addConsidering:card=>this.addConsidering(deck,card),canUndoSuggestion:()=>this.canUndoSuggestion(deck),undoSuggestion:()=>this.undoSuggestion(deck),exchangeStatus:()=>this.plugin.exchangeStatus(),refreshExchange:()=>this.plugin.refreshExchange()}:null).open();};
        const total=this.deck.filter(r=>r.board!=='Considering').reduce((n,r)=>n+r.count,0), have=this.deck.filter(r=>r.board!=='Considering').reduce((n,r)=>n+owned(r),0);
        toolbar.createSpan({cls:'miau-decks-collection-total',text:`${have}/${total} na coleção · ${total-have} faltam`});
        const filter=toolbar.createEl('select',{cls:'miau-decks-filter',attr:{'aria-label':'Filtrar pela coleção'}});
        for(const label of ['Todos','Tenho','Faltam']) {const o=filter.createEl('option',{text:label,value:label});o.selected=this.collectionFilter===label;}
        filter.onchange=()=>{this.collectionFilter=filter.value;this.render({preserveScroll:false});};
        const presentation=toolbar.createDiv({cls:'miau-decks-list-presentation',attr:{role:'group','aria-label':'Visualização das cartas'}});
        const gridMode=presentation.createEl('button',{text:'Grade',attr:{type:'button'}});
        const pileMode=presentation.createEl('button',{text:'Pilha',attr:{type:'button'}});
        const density=presentation.createEl('select',{cls:'miau-decks-pile-density',attr:{'aria-label':'Densidade da pilha'}});
        for(const [id,label] of PILE_DENSITIES){const option=density.createEl('option',{text:label,value:id});option.selected=id===this.listPresentation.density;}
        const update=()=>{gridMode.setAttribute('aria-pressed',String(this.listPresentation.mode==='grid'));pileMode.setAttribute('aria-pressed',String(this.listPresentation.mode==='pile'));density.hidden=this.listPresentation.mode!=='pile';};
        const change=mode=>{if(mode===this.listPresentation.mode)return;this.listPresentation.mode=mode;saveListPresentation(window.localStorage,this.listPresentation);update();this.refreshListPresentation();};
        gridMode.onclick=()=>change('grid');pileMode.onclick=()=>change('pile');
        density.onchange=()=>{if(!PILE_DENSITIES.some(([id])=>id===density.value)||density.value===this.listPresentation.density)return;this.listPresentation.density=density.value;saveListPresentation(window.localStorage,this.listPresentation);this.refreshListPresentation();};
        update();
        const bulk=toolbar.createDiv({cls:'miau-decks-bulk-controls',attr:{role:'group','aria-label':'Seleção de cartas'}});
        const selectBulk=bulk.createEl('button',{cls:'miau-decks-bulk-toggle',text:'Selecionar cartas',attr:{type:'button','aria-pressed':'false'}});
        selectBulk.onclick=()=>{if(this.bulkSelection)this.bulkSelection=null;else this.beginBulkSelection();this.updateBulkSelectionUI();};
        const clearBulk=bulk.createEl('button',{cls:'miau-decks-bulk-clear',text:'Limpar seleção',attr:{type:'button'}});
        clearBulk.onclick=()=>{if(this.bulkCurrent()){this.bulkSelection.selected.clear();this.updateBulkSelectionUI();}};
        const removeBulk=bulk.createEl('button',{cls:'miau-decks-bulk-remove miau-decks-danger',text:'Remover selecionadas',attr:{type:'button'}});removeIcon(removeBulk);
        removeBulk.onclick=()=>this.openBulkRemoval(removeBulk);
        bulk.createSpan({cls:'miau-decks-bulk-status',attr:{role:'status','aria-live':'polite'}});
        const main = app.createDiv({ cls: 'miau-decks-main' });
        const list = main.createDiv({ cls: 'miau-decks-list' });
        const divider=main.createDiv({cls:'miau-decks-splitter',attr:{role:'separator',tabindex:'0','aria-orientation':'vertical','aria-label':'Redimensionar as duas áreas','aria-valuemin':'25','aria-valuemax':'75',title:'Arraste para ajustar a largura. Duplo clique restaura.'}});
        this.setupSplitter(main,divider);
        const detail = main.createDiv({ cls: 'miau-decks-detail' });
        this.renderList(list);
        this.renderDetail(detail); list.scrollTop=previous;list.scrollLeft=previousX;detail.scrollTop=detailScroll;
        this.updateBulkSelectionUI();
        void this.refreshTokens(false);
    }
    setupSplitter(main,divider){
        let ratio=clampSplit(this.plugin.settings.splitRatio),drag=null;
        const apply=v=>{ratio=clampSplit(v);main.style.setProperty('--miau-split',ratio+'%');divider.setAttribute('aria-valuenow',String(ratio));};
        const store=()=>{this.plugin.settings.splitRatio=ratio;this.plugin.saveSettings().catch(()=>new S.Notice('Não foi possível salvar a largura.'));};
        apply(ratio);
        divider.onpointerdown=e=>{if(e.button!==0||drag!==null)return;drag=e.pointerId;divider.setPointerCapture?.(e.pointerId);main.addClass('is-resizing');e.preventDefault();};
        divider.onpointermove=e=>{if(drag!==e.pointerId)return;const r=main.getBoundingClientRect();if(r.width>30)apply((e.clientX-r.left)/r.width*100);};
        const finish=e=>{if(drag!==e.pointerId)return;drag=null;main.removeClass?.('is-resizing');main.classList.remove('is-resizing');try{divider.releasePointerCapture?.(e.pointerId);}catch(_){}store();};
        divider.onpointerup=finish;divider.onpointercancel=finish;divider.onlostpointercapture=finish;
        divider.ondblclick=()=>{apply(52);store();};
        divider.onkeydown=e=>{const values={ArrowLeft:ratio-3,ArrowRight:ratio+3,Home:25,End:75};if(!(e.key in values))return;e.preventDefault();apply(values[e.key]);store();};
    }
    async enrichCurrent(){const deck=this.deck;await this.enrichCategories();if(this.deck===deck&&this.contentEl.isConnected!==false)this.render();}
    resetSelection(){this.selectionEpoch++;this.closeArtPicker();this.selected=null;this.selectedName='';this.selectedRow=null;this.comparison=null;this.bulkSelection=null;}
    showDetail(card,row){this.comparison=null;this.selected=card;this.selectedName=row?.name||card.name;this.selectedRow=row||null;const d=this.contentEl.querySelector('.miau-decks-detail');if(!d)return;d.empty();d.scrollTop=0;this.renderDetail(d);for(const t of this.contentEl.querySelectorAll('.miau-decks-card-tile'))t.toggleClass('is-selected',!!row&&t.dataset.rowKey===rowKey(row));}
    async selectRow(row){
        const epoch=++this.selectionEpoch;this.closeArtPicker();const deck=this.deck,wasKnown=this.cache.has(canon(row.name));const card=await this.fetchCard(row.name);
        if(card&&epoch===this.selectionEpoch&&deck===this.deck&&deck.includes(row)){
            if(!wasKnown){this.refreshListPresentation();void this.refreshTokens(false);}
            this.showDetail(card,row);
        }
    }
    async saveRow(row){if(!this.deck.includes(row))return;await this.plugin.persistDecks();this.render();}
    commanderColors(){const rows=this.deck.filter(r=>r.board==='Commander');if(!rows.length)return null;const cards=rows.map(r=>this.cache.get(canon(r.name)));return cards.every(c=>Array.isArray(c?.color_identity))?[...new Set(cards.flatMap(c=>c.color_identity))]:null;}
    openCommanderSelection(row,deck=this.plugin.getActiveDeck(),onSaved=()=>{}){
        if(!deck||this.deck!==deck.cards||this.plugin.getActiveDeck()!==deck)return;
        new CommanderSelectionModal(this.app,deck.cards,this.cache,row,(keys,allowEmpty=false)=>this.prepareCommanderSelection(deck,keys,allowEmpty),async confirmation=>{const saved=await this.saveCommanderSelection(confirmation);if(saved)onSaved();return saved;}).open();
    }
    prepareCommanderSelection(deck,keys,allowEmpty=false){
        if(this.savingCommanders||this.savingSuggestion||this.plugin.getActiveDeck()!==deck||this.deck!==deck.cards)return {error:'O deck mudou. Abra novamente o editor.'};
        const plan=planCommanderChange(deck.cards,this.cache,keys,allowEmpty);
        if(plan.error)return plan;
        return commanderConfirmation(this,deck,deck.cards,keys,allowEmpty,plan);
    }
    async saveCommanderSelection(confirmation){
        if(!confirmation||confirmation.view!==this||confirmation.used||this.savingCommanders||this.savingSuggestion)return false;
        confirmation.used=true;
        const {deck,rows,keys,allowEmpty,plan,refs,snapshot}=confirmation;
        if(this.plugin.getActiveDeck()!==deck||this.deck!==rows||deck.cards!==rows||rows.length!==refs.length||rows.some((r,i)=>r!==refs[i])||JSON.stringify(rows)!==snapshot){new S.Notice('O deck mudou. Revise a alteração novamente.');return false;}
        const live=planCommanderChange(deck.cards,this.cache,keys,allowEmpty);
        if(live.error||live.cards.length!==plan.cards.length||live.cards.some((c,i)=>c.oracle_id!==plan.cards[i].oracle_id)||live.changes.length!==plan.changes.length||live.changes.some((x,i)=>x.row!==plan.changes[i].row||x.before!==plan.changes[i].before||x.after!==plan.changes[i].after)){new S.Notice(live.error||'A seleção mudou. Revise novamente.');return false;}
        if(!live.changes.length)return true;
        this.savingCommanders=true;
        try{
            for(const x of live.changes)x.row.board=x.after;
            await this.plugin.persistDecks();
        }catch(_){
            for(const x of live.changes){if(x.before===undefined)delete x.row.board;else x.row.board=x.before;}
            new S.Notice('Não foi possível salvar os comandantes. A lista anterior foi preservada.');return false;
        }finally{this.savingCommanders=false;}
        if(this.plugin.getActiveDeck()===deck&&this.deck===deck.cards){this.resetSelection();try{window.localStorage.setItem('miau-decks-collapse-Comandante','open');}catch(_){}this.render();}
        new S.Notice('Comandante(s) salvo(s) no deck.');return true;
    }
    prepareSuggestionAddition(deck,card,removeKey=null,forceSwap=false){
        if(this.savingCommanders||this.savingSuggestion||this.plugin.getActiveDeck()!==deck||this.deck!==deck.cards)return {error:'O deck mudou. Reabra a análise.'};
        const rows=deck.cards,plan=planSuggestionAddition(rows,this.cache,card,removeKey,forceSwap);
        if(plan.error||plan.needsSwap)return plan;
        return {view:this,deck,deckName:deck.name,rows,refs:[...rows],snapshot:snapshotRows(rows),card,cardSnapshot:JSON.stringify(card),removeKey,forceSwap,plan,used:false};
    }
    bulkCurrent(){
        const state=this.bulkSelection;
        return !!state&&this.plugin.getActiveDeck()===state.deck&&state.deck.name===state.deckName&&this.deck===state.rows&&state.deck.cards===state.rows&&state.rows.length===state.refs.length&&state.rows.every((row,i)=>row===state.refs[i])&&snapshotRows(state.rows)===state.snapshot;
    }
    bulkEligible(row,rows=this.deck){
        return !!row&&(row.board||'Main')==='Main'&&rows.includes(row)&&Number.isSafeInteger(row.count)&&row.count>0&&rows.filter(r=>rowKey(r)===rowKey(row)).length===1;
    }
    beginBulkSelection(){
        const deck=this.plugin.getActiveDeck(),rows=this.deck;
        if(!deck||deck.cards!==rows||this.savingSuggestion||this.savingCommanders||this.savingArt||!rows.some(row=>this.bulkEligible(row,rows)))return false;
        this.bulkSelection={deck,deckName:deck.name,rows,refs:[...rows],snapshot:snapshotRows(rows),selected:new Set()};
        return true;
    }
    toggleBulkRow(row){
        if(!this.bulkSelection&&!this.beginBulkSelection())return;
        if(!this.bulkCurrent()){this.bulkSelection=null;this.updateBulkSelectionUI();return;}
        if(!this.bulkEligible(row))return;
        const selected=this.bulkSelection.selected;
        if(selected.has(row))selected.delete(row);else selected.add(row);
        this.updateBulkSelectionUI();
    }
    updateBulkSelectionUI(){
        if(this.bulkSelection&&!this.bulkCurrent())this.bulkSelection=null;
        const state=this.bulkSelection,active=!!state,selected=state?[...state.selected]:[];
        const toggle=this.contentEl.querySelector('.miau-decks-bulk-toggle'),clear=this.contentEl.querySelector('.miau-decks-bulk-clear'),remove=this.contentEl.querySelector('.miau-decks-bulk-remove'),status=this.contentEl.querySelector('.miau-decks-bulk-status');
        if(toggle){toggle.setAttribute('aria-pressed',String(active));toggle.setText(active?'Sair da seleção':'Selecionar cartas');toggle.disabled=!active&&!this.deck.some(row=>this.bulkEligible(row));}
        if(clear){clear.hidden=!active;clear.disabled=!selected.length;}
        if(remove){remove.hidden=!active;remove.disabled=!selected.length||this.savingSuggestion;}
        if(status){status.hidden=!active;status.setText(active?selected.length+' carta(s) · '+selected.reduce((n,row)=>n+row.count,0)+' cópia(s) selecionadas no deck principal. Comandantes e Sideboard protegidos.':'');}
        const selectedKeys=new Set(selected.map(rowKey));
        for(const tile of this.contentEl.querySelectorAll('.miau-decks-card-tile')){
            const eligible=tile.dataset.bulkEligible==='true',marked=active&&eligible&&selectedKeys.has(tile.dataset.rowKey);
            tile.toggleClass('is-bulk-mode',active);tile.toggleClass('is-bulk-selected',marked);
            tile.disabled=active&&!eligible;
            if(active&&eligible){tile.setAttribute('aria-label','Selecionar '+tile.dataset.bulkName);tile.setAttribute('aria-pressed',String(marked));}
            else{tile.setAttribute('aria-label',tile.dataset.normalLabel);tile.removeAttribute('aria-pressed');}
            const mark=tile.querySelector('.miau-decks-bulk-mark');if(mark){mark.hidden=!active||!eligible;mark.setText(marked?'✓':'');}
        }
    }
    openBulkRemoval(trigger){
        if(!this.bulkCurrent()||!this.bulkSelection.selected.size||this.bulkRemovalModal||this.savingSuggestion||this.savingCommanders||this.savingArt)return;
        const state=this.bulkSelection,selected=[...state.selected];
        if(!bulkRemovalRows(state.rows,selected,'all')){new S.Notice('A seleção ou o deck mudou. Escolha novamente.');return;}
        const confirmation={deck:state.deck,deckName:state.deckName,rows:state.rows,refs:state.refs,snapshot:state.snapshot,selection:state,selected,used:false};
        const modal=new BulkRemoveModal(this.app,state.deckName,selected,mode=>this.saveBulkRemoval(confirmation,mode),()=>{if(this.bulkRemovalModal===modal)this.bulkRemovalModal=null;const target=trigger?.isConnected&&!trigger.hidden&&!trigger.disabled?trigger:this.contentEl.querySelector('.miau-decks-bulk-toggle');target?.focus?.();});
        this.bulkRemovalModal=modal;modal.open();
    }
    openRemoveCard(row,trigger){
        const deck=this.plugin.getActiveDeck(),rows=this.deck;
        if(row?.board==='Commander'){new S.Notice('Desmarque a carta como comandante antes de removê-la.');return;}
        if(!deck||deck.cards!==rows||this.savingSuggestion||this.savingCommanders||this.savingArt||!directRemovalRows(rows,row,1)){new S.Notice('A carta ou o deck mudou. Abra novamente.');return;}
        const confirmation={deck,deckName:deck.name,rows,refs:[...rows],snapshot:snapshotRows(rows),row,used:false};
        new RemoveCardModal(this.app,deck.name,row,amount=>this.saveDirectRemoval(confirmation,amount),trigger,()=>{const tile=Array.from(this.contentEl.querySelectorAll('.miau-decks-card-tile')).find(t=>t.dataset.rowKey===rowKey(row));(tile||this.contentEl.querySelector('.miau-decks-undo-change'))?.focus?.();}).open();
    }
    async saveDirectRemoval(confirmation,amount){return this.saveRemoval(confirmation,amount);}
    async saveBulkRemoval(confirmation,mode){return this.saveRemoval(confirmation,mode);}
    async saveRemoval(confirmation,amount){
        if(!confirmation||confirmation.used||this.savingSuggestion||this.savingCommanders||this.savingArt)return false;
        confirmation.used=true;
        const {deck,deckName,rows,refs,snapshot,row,selected,selection}=confirmation;
        if(this.plugin.getActiveDeck()!==deck||deck.name!==deckName||this.deck!==rows||deck.cards!==rows||rows.length!==refs.length||rows.some((r,i)=>r!==refs[i])||snapshotRows(rows)!==snapshot){new S.Notice('O deck ou a carta mudou. Abra novamente.');return false;}
        const batch=Array.isArray(selected);
        if(batch&&(!this.bulkCurrent()||this.bulkSelection!==selection||selection.selected.size!==selected.length||selected.some(r=>!selection.selected.has(r)))){new S.Notice('A seleção mudou. Escolha novamente.');return false;}
        const plan=batch?bulkRemovalRows(rows,selected,amount):{next:directRemovalRows(rows,row,amount),removed:amount};
        if(!plan?.next){new S.Notice('Não foi possível remover esta carta com segurança.');return false;}
        const {next,removed}=plan,previousUndo=this.suggestionUndo,nextSnapshot=snapshotRows(next),nextRefs=[...next];
        this.savingSuggestion=true;
        try{deck.cards=next;this.deck=next;await this.plugin.persistDecks();this.suggestionUndo={deck,before:rows,after:next,afterRefs:nextRefs,afterSnapshot:nextSnapshot,beforeSnapshot:snapshot};}
        catch(_){if(deck.cards===next)deck.cards=rows;if(this.deck===next)this.deck=rows;this.suggestionUndo=previousUndo;new S.Notice('Não foi possível salvar. A lista anterior foi preservada.');return false;}
        finally{this.savingSuggestion=false;}
        if(this.plugin.getActiveDeck()===deck&&this.deck===deck.cards){
            this.bulkSelection=null;
            if(this.selectedRow&&rows.includes(this.selectedRow)&&!next.includes(this.selectedRow)){
                const remaining=next.find(r=>rowKey(r)===rowKey(this.selectedRow));
                if(remaining){this.selectedRow=remaining;const host=this.contentEl.querySelector('.miau-decks-comparison-host');if(host)this.renderComparison(host);}
                else{this.resetSelection();const detail=this.contentEl.querySelector('.miau-decks-detail');if(detail){detail.empty();this.renderDetail(detail);}}
            }
            this.refreshListPresentation();
            const total=next.filter(r=>r.board!=='Considering').reduce((n,r)=>n+r.count,0),have=next.filter(r=>r.board!=='Considering').reduce((n,r)=>n+owned(r),0);
            this.contentEl.querySelector('.miau-decks-collection-total')?.setText(have+'/'+total+' na coleção · '+(total-have)+' faltam');
            const undo=this.contentEl.querySelector('.miau-decks-undo-change');if(undo)undo.hidden=!this.canUndoSuggestion(deck);
        }
        new S.Notice(removed+' carta(s) removida(s) do deck.');return true;
    }
    async addConsidering(deck,card){
        const rows=this.deck;
        if(!deck||this.plugin.getActiveDeck()!==deck||deck.cards!==rows||this.savingSuggestion||this.savingCommanders||this.savingArt||!exactCard({name:card?.name},new Map([[canon(card?.name),card]])))return false;
        if(rows.some(r=>cardAliases(card).includes(canon(r.name))||exactCard(r,this.cache)?.oracle_id===card.oracle_id)){new S.Notice('Esta carta já consta no deck, Sideboard ou nas cartas em avaliação.');return false;}
        const next=[...rows,{name:card.name,count:1,board:'Considering',owned:0}],key=canon(card.name),oldCache=this.cache.get(key),beforeUndo=this.suggestionUndo;
        this.savingSuggestion=true;
        try{
            this.cache.set(key,card);deck.cards=next;this.deck=next;await this.plugin.persistDecks();
            this.suggestionUndo={deck,before:rows,after:next,afterRefs:[...next],afterSnapshot:snapshotRows(next),beforeSnapshot:snapshotRows(rows)};
        }catch(_){
            if(deck.cards===next)deck.cards=rows;if(this.deck===next)this.deck=rows;
            if(oldCache===undefined)this.cache.delete(key);else this.cache.set(key,oldCache);
            this.suggestionUndo=beforeUndo;new S.Notice('Não foi possível salvar a carta em avaliação.');return false;
        }finally{this.savingSuggestion=false;}
        if(this.plugin.getActiveDeck()===deck&&this.deck===deck.cards)this.render();
        new S.Notice('Carta guardada para avaliar.');return true;
    }
    openConsideringPromotion(card,row,trigger){
        const deck=this.plugin.getActiveDeck();
        if(!deck||!deck.cards.includes(row)||row.board!=='Considering'||this.deck!==deck.cards)return;
        const parent={view:this,current:()=>true,detail:{querySelector:()=>null,focus:()=>{}},renderAdditionActions:()=>{},additionModal:null};
        const modal=new LooseCardAdditionModal(this.app,parent,0,deck,card,false,trigger);
        parent.additionModal=modal;modal.open();
    }
    async saveSuggestionAddition(confirmation){
        if(!confirmation||confirmation.view!==this||confirmation.used||this.savingCommanders||this.savingSuggestion)return false;
        confirmation.used=true;
        const {deck,deckName,rows,refs,snapshot,card,cardSnapshot,removeKey,forceSwap,plan}=confirmation;
        if(this.plugin.getActiveDeck()!==deck||deck.name!==deckName||this.deck!==rows||deck.cards!==rows||rows.length!==refs.length||rows.some((r,i)=>r!==refs[i])||snapshotRows(rows)!==snapshot||JSON.stringify(card)!==cardSnapshot){new S.Notice('O deck ou a carta mudou. Escolha novamente.');return false;}
        const live=planSuggestionAddition(rows,this.cache,card,removeKey,forceSwap);
        if(live.error||live.needsSwap||live.total!==plan.total||live.remove!==plan.remove||live.candidate!==plan.candidate){new S.Notice(live.error||'A seleção mudou. Revise novamente.');return false;}
        const next=suggestionAdditionRows(rows,live),nextSnapshot=snapshotRows(next),nextRefs=[...next],beforeUndo=this.suggestionUndo,cacheKey=canon(card.name),oldCache=this.cache.get(cacheKey);
        this.savingSuggestion=true;
        try{
            this.cache.set(cacheKey,card);deck.cards=next;this.deck=next;
            await this.plugin.persistDecks();
            // One-step undo retains all old row objects, including removed
            // annotations and ownership, in memory only until the next edit.
            this.suggestionUndo={deck,before:rows,after:next,afterRefs:nextRefs,afterSnapshot:nextSnapshot,beforeSnapshot:snapshot};
        }catch(_){
            if(deck.cards===next)deck.cards=rows;if(this.deck===next)this.deck=rows;
            if(oldCache===undefined)this.cache.delete(cacheKey);else this.cache.set(cacheKey,oldCache);
            this.suggestionUndo=beforeUndo;new S.Notice('Não foi possível salvar. A lista anterior foi preservada.');return false;
        }finally{this.savingSuggestion=false;}
        if(this.plugin.getActiveDeck()===deck&&this.deck===deck.cards){this.resetSelection();this.render();}
        new S.Notice(live.remove?'Troca salva.':'Carta adicionada ao deck.');return true;
    }
    canUndoSuggestion(deck){
        const u=this.suggestionUndo;
        return !this.savingSuggestion&&!this.savingCommanders&&!!u&&u.deck===deck&&this.plugin.getActiveDeck()===deck&&deck.cards===u.after&&this.deck===u.after&&u.after.length===u.afterRefs.length&&u.after.every((r,i)=>r===u.afterRefs[i])&&snapshotRows(u.after)===u.afterSnapshot&&snapshotRows(u.before)===u.beforeSnapshot;
    }
    async undoSuggestion(deck){
        if(!this.canUndoSuggestion(deck)){new S.Notice('A lista mudou. Não é possível desfazer com segurança.');return false;}
        const u=this.suggestionUndo;this.savingSuggestion=true;
        try{deck.cards=u.before;this.deck=u.before;await this.plugin.persistDecks();this.suggestionUndo=null;}
        catch(_){if(deck.cards===u.before)deck.cards=u.after;if(this.deck===u.before)this.deck=u.after;new S.Notice('Não foi possível desfazer. A lista atual foi preservada.');return false;}
        finally{this.savingSuggestion=false;}
        if(this.plugin.getActiveDeck()===deck&&this.deck===deck.cards){this.resetSelection();this.render();}
        new S.Notice('Última alteração desfeita.');return true;
    }

    async switchDeck(id) {
        const deck = this.plugin.decks.find(d => d.id === id);
        if (!deck)
            return;
        await this.plugin.setActiveDeck(id);
        this.deck = deck.cards;
        this.resetSelection();this.render({preserveScroll:false});await this.enrichCurrent();
    }
    createDeck() {
        new TextPromptModal(this.app, 'Novo deck', '', async (name) => {
            const deck = { id: makeId(), name, cards: [] };
            this.plugin.decks.push(deck);
            await this.plugin.persistDecks(deck.id);
            this.deck = [];
            this.resetSelection();
            this.render({preserveScroll:false});
        }).open();
    }
    renameDeck() {
        const deck = this.plugin.getActiveDeck();
        if (!deck)
            return;
        new TextPromptModal(this.app, 'Renomear deck', deck.name, async (name) => { deck.name = name; await this.plugin.persistDecks(); this.render(); }).open();
    }
    async deleteDeck() {
        const deck = this.plugin.getActiveDeck();
        if (!deck || this.plugin.decks.length <= 1)
            return;
        // A linked deletion may happen immediately after restart, before
        // opening settings constructs the controller. Warn from the durable
        // scope, rather than assuming the deck is private at that point.
        const syncState = this.plugin.syncState;
        const entry = syncState?.scopes?.[syncState.selected]?.entries?.[deck.syncId];
        const linked = entry && !entry.paused && !entry.detached && !entry.deleted;
        const confirmed = window.confirm(linked
            ? `Excluir o deck “${deck.name}” neste dispositivo e na próxima sincronização?`
            : `Excluir o deck “${deck.name}”?`);
        if (!confirmed)
            return;
        const index = this.plugin.decks.findIndex(d => d.id === deck.id);
        this.plugin.decks.splice(index, 1);
        const next = this.plugin.decks[Math.max(0, index - 1)];
        this.plugin.activeDeckId = next.id;
        await this.plugin.persistDecks();
        this.deck = next.cards;
        this.resetSelection();this.render({preserveScroll:false});await this.enrichCurrent();
    }
    async openPopout(){
        const workspace=this.app.workspace;if(inPopout(this.leaf,workspace))return;
        try {if(S.Platform?.isMobile||typeof workspace.moveLeafToPopout!=='function')throw Error('unavailable');workspace.moveLeafToPopout(this.leaf,{width:1200,height:800});this.render();}catch(_){new S.Notice('Janela separada disponível apenas no Obsidian desktop.');}
    }
    async integrate(){
        const ws=this.app.workspace;if(!inPopout(this.leaf,ws))return;
        const priorScroll=this.contentEl.querySelector('.miau-decks-list')?.scrollTop||0;
        let leaf;
        try{await this.plugin.saveQueue;leaf=ws.getLeaf('tab');if(!leaf||leaf===this.leaf||inPopout(leaf,ws))throw Error('main tab unavailable');await leaf.setViewState({type:VIEW_TYPE,active:true});if(!(leaf.view instanceof MiauDecksView))throw Error('view unavailable');const next=leaf.view;next.deck=this.deck;next.cache=this.cache;next.similarCache=this.similarCache;next.selected=this.selected;next.selectedRow=this.selectedRow;next.selectedName=this.selectedName;next.comparison=this.comparison;next.collectionFilter=this.collectionFilter;next.render();const list=next.contentEl.querySelector('.miau-decks-list');if(list)list.scrollTop=priorScroll;ws.revealLeaf(leaf);this.leaf.detach();}catch(_){if(leaf&&leaf!==this.leaf&&leaf.view instanceof MiauDecksView)leaf.detach?.();new S.Notice('Não foi possível integrar à janela principal. A janela atual foi preservada.');}
    }
    refreshListPresentation(){
        const list=this.contentEl.querySelector('.miau-decks-list');if(!list)return;
        const offset=list.scrollTop||0,offsetX=list.scrollLeft||0,bounds=list.getBoundingClientRect?.();
        const anchor=bounds?Array.from(list.querySelectorAll('.miau-decks-card-tile')).find(tile=>{const rect=tile.getBoundingClientRect?.();return rect&&rect.bottom>bounds.top&&rect.top<bounds.bottom&&rect.right>bounds.left&&rect.left<bounds.right;}):null;
        const key=anchor?.dataset.rowKey,relative=anchor&&bounds?anchor.getBoundingClientRect().top-bounds.top:null,relativeX=anchor&&bounds?anchor.getBoundingClientRect().left-bounds.left:null;
        list.empty();this.renderList(list);list.scrollTop=offset;list.scrollLeft=offsetX;
        if(key&&relative!==null){const target=Array.from(list.querySelectorAll('.miau-decks-card-tile')).find(tile=>tile.dataset.rowKey===key);const rect=target?.getBoundingClientRect?.(),now=list.getBoundingClientRect?.();if(rect&&now){list.scrollTop+=rect.top-now.top-relative;if(this.listPresentation.mode==='pile'&&relativeX!==null)list.scrollLeft+=rect.left-now.left-relativeX;}}
        this.updateBulkSelectionUI();
    }
    renderList(root) {
        root.addClass('miau-decks-browser');
        const content = root.createDiv({ cls: 'miau-decks-category-content' });
        const pile=this.listPresentation.mode==='pile';root.dataset.presentation=this.listPresentation.mode;root.dataset.pileDensity=this.listPresentation.density;
        const categories = pile
            ? ['Comandante','Artefatos','Criaturas','Encantamentos','Mágicas instantâneas','Terrenos','Planeswalkers','Feitiços','Batalhas','Outros','Sideboard','Considering']
            : ['Comandante', 'Criaturas', 'Planeswalkers', 'Batalhas', 'Artefatos', 'Encantamentos', 'Mágicas instantâneas', 'Feitiços', 'Terrenos', 'Outros', 'Sideboard', 'Considering'];
        const groups = new Map(categories.map(c => [c, []])),keys=new Map();
        for(const row of this.deck){const key=rowKey(row);keys.set(key,(keys.get(key)||0)+1);}
        const eligible=row=>(row.board||'Main')==='Main'&&Number.isSafeInteger(row.count)&&row.count>0&&keys.get(rowKey(row))===1;
        for (const card of this.deck) {
            if(this.collectionFilter==='Tenho' && !owned(card))continue;
            if(this.collectionFilter==='Faltam' && owned(card)>=card.count)continue;
            const cat = this.displayCategory(card);
            (groups.get(cat)||groups.get('Outros')).push(card);
        }
        // The pane width, rather than the window width, sets card size.
        // A minimum card width keeps the type columns readable; more types
        // can still overflow horizontally without splitting a category.
        if(pile)root.style.setProperty('--miau-pile-columns',String(Math.max(1,[...groups.values()].filter(cards=>cards.length).length+(!groups.get('Considering').length?1:0)+1)));
        else root.style.removeProperty('--miau-pile-columns');
        for (const [label, cards] of groups) {
            if (!cards.length&&label!=='Considering') continue;
            cards.sort((a, b) => a.name.localeCompare(b.name));
            const section = content.createDiv({ cls: 'miau-decks-section',attr:{'data-category':label} });
            const key = `miau-decks-collapse-${label}`;
            const stored = window.localStorage.getItem(key);
            const open = stored !== 'closed';
            const header = pile?section.createEl('button',{cls:'miau-decks-section-header',attr:{type:'button','aria-expanded':String(open)}}):section.createDiv({ cls: 'miau-decks-section-header' });
            const caret = header.createSpan({ cls: 'miau-decks-section-caret', text: open ? '▾' : '▸' });
            header.createSpan({ cls: 'miau-decks-section-title', text: `${label==='Considering'?'Em avaliação':label} (${cards.reduce((n, c) => n + c.count, 0)})` });
            const body = section.createDiv({ cls: 'miau-decks-section-body' });
            body.toggleClass('is-collapsed', !open);
            if(label==='Considering'&&!cards.length)body.createDiv({cls:'miau-decks-empty',text:'Guarde aqui cartas que está pensando em incluir.'});
            header.onclick = () => {
                const next = body.hasClass('is-collapsed');
                body.toggleClass('is-collapsed', !next);
                caret.setText(next ? '▾' : '▸');
                if(pile)header.setAttribute('aria-expanded',String(next));
                window.localStorage.setItem(key, next ? 'open' : 'closed');
            };
            if(pile){
                const stack=body.createDiv({cls:'miau-decks-card-pile'});
                for(const card of cards)this.renderCardTile(stack,card,true,eligible(card));
            }else{
                const grid=body.createDiv({cls:'miau-decks-card-grid'});
                for(const card of cards)this.renderCardTile(grid,card,false,eligible(card));
            }
        }
        this.renderTokens(content);
        if (!this.deck.length) content.createDiv({ cls: 'miau-decks-empty', text: 'Importe um deck para começar.' });
        else if (![...groups.values()].some(x=>x.length)) content.createDiv({cls:'miau-decks-empty',text:'Nenhuma carta neste filtro.'});
    }
    tokensForDeck(){
        const inventory=derivedTokens(this.deck,this.cache,this.tokenMetadata);
        if(inventory.changed)writeTokenCache(window.localStorage,this.tokenMetadata);
        return inventory;
    }
    renderTokens(root){
        const {tokens,unknown}=this.tokensForDeck();
        const section=root.createDiv({cls:'miau-decks-section miau-decks-token-section',attr:{'data-category':'Tokens'}});
        const header=section.createEl('button',{cls:'miau-decks-section-header',attr:{type:'button','aria-expanded':String(window.localStorage.getItem('miau-decks-collapse-Tokens')!=='closed')}});
        const open=window.localStorage.getItem('miau-decks-collapse-Tokens')!=='closed';
        const caret=header.createSpan({cls:'miau-decks-section-caret',text:open?'▾':'▸'});
        header.createSpan({cls:'miau-decks-section-title',text:'Tokens ('+tokens.length+')'});
        const body=section.createDiv({cls:'miau-decks-section-body'});
        body.toggleClass('is-collapsed',!open);
        header.onclick=()=>{const next=body.hasClass('is-collapsed');body.toggleClass('is-collapsed',!next);caret.setText(next?'▾':'▸');header.setAttribute('aria-expanded',String(next));window.localStorage.setItem('miau-decks-collapse-Tokens',next?'open':'closed');};
        body.createEl('small',{text:'Derivados das cartas do deck ativo. Não contam como cartas do deck nem indicam quantidades produzidas.'});
        const missing=tokens.filter(t=>!this.tokenMetadata.cards.has(t.id)).length;
        if(unknown.length||missing)body.createDiv({cls:'miau-decks-token-status',text:[unknown.length?unknown.length+' carta(s) ainda não verificadas.':'',missing?missing+' ficha(s) de token ainda não carregadas.':''].filter(Boolean).join(' ')});
        if(!tokens.length&&!unknown.length)body.createDiv({cls:'miau-decks-empty',text:'Nenhum token relacionado encontrado no catálogo.'});
        const refresh=body.createEl('button',{cls:'miau-decks-token-refresh',text:'Atualizar tokens',attr:{type:'button'}});refresh.disabled=this.tokenBusy||!this.deck.length;refresh.onclick=()=>{void this.refreshTokens(true);};
        const grid=body.createDiv({cls:'miau-decks-card-grid miau-decks-token-grid'});
        for(const item of tokens){
            const snapshot=this.tokenMetadata.cards.get(item.id);
            const tile=grid.createEl('button',{cls:'miau-decks-token-tile',attr:{type:'button','aria-label':'Detalhes do token '+item.name}});
            const image=snapshot?.image_uris?.small||snapshot?.card_faces?.[0]?.image_uris?.small;
            if(image)tile.createEl('img',{attr:{src:image,alt:item.name,loading:'lazy',referrerpolicy:'no-referrer'}});
            tile.createSpan({text:item.name});tile.createEl('small',{text:'Gerado por: '+[...item.sources].join(', ')});
            tile.onclick=()=>this.openTokenDetails(item.id);
        }
    }
    openTokenDetails(id){
        const item=this.tokensForDeck().tokens.find(t=>t.id===id);if(!item)return;
        this.tokenModal?.close();const modal=new S.Modal(this.app);this.tokenModal=modal;modal.tokenDeck=this.deck;modal.tokenId=id;
        modal.onOpen=()=>{
            modal.contentEl.empty();modal.contentEl.createEl('h2',{text:item.name});
            const card=this.tokenMetadata.cards.get(id);
            if(card){
                const faces=card.card_faces?.length?card.card_faces:[card];
                for(const face of faces){
                    const image=face.image_uris?.normal||face.image_uris?.small;
                    if(image)modal.contentEl.createEl('img',{cls:'miau-decks-token-detail-art',attr:{src:image,alt:face.name||item.name,referrerpolicy:'no-referrer'}});
                    modal.contentEl.createEl('p',{text:face.type_line||item.type_line});
                    if(face.oracle_text)modal.contentEl.createEl('p',{cls:'miau-decks-oracle',text:face.oracle_text});
                }
            }else modal.contentEl.createEl('p',{text:item.type_line+' · Ficha ainda não carregada.'});
            modal.contentEl.createEl('p',{text:'Gerado por: '+[...item.sources].join(', ')});
            modal.contentEl.createEl('button',{text:'Fechar',attr:{type:'button'}}).onclick=()=>modal.close();
        };
        modal.onClose=()=>{modal.contentEl.empty();if(this.tokenModal===modal)this.tokenModal=null;};
        modal.open();
    }
    async refreshTokens(manual=false){
        if(this.tokenClosed||this.tokenBusy||!this.deck.length)return;
        const deck=this.deck,inventory=this.tokensForDeck(),ids=inventory.tokens.map(t=>t.id);
        const signature=JSON.stringify([deck.filter(r=>['Main','Commander'].includes(r.board||'Main')).map(r=>canon(r.name)).sort(),ids]);
        if(!tokenAttemptAllowed(this.tokenAttemptSignatures,signature,manual))return;
        const missing=ids.filter(id=>!this.tokenMetadata.cards.has(id));
        if(!manual&&!missing.length)return;
        this.tokenBusy=true;
        const refresh=this.contentEl.querySelector('.miau-decks-token-refresh');if(refresh)refresh.disabled=true;
        try{
            // Only explicit refresh queries missing producing cards; regular
            // enrichment already supplies full cards via the existing catalog.
            if(manual){
                const activeNames=deck.filter(r=>['Main','Commander'].includes(r.board||'Main')).map(r=>r.name);
                const names=[...new Set([...inventory.unknown,...activeNames])].slice(0,TOKEN_BATCH_LIMIT);
                for(let i=0;i<names.length&&this.deck===deck;i+=75){
                    const batch=names.slice(i,i+75),data=await this.scry({url:API+'/cards/collection',method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifiers:batch.map(name=>({name}))})});
                    if(this.deck!==deck)break;
                    for(const c of Array.isArray(data?.data)?data.data:[]){
                        for(const name of batch)if(cardAliases(c).includes(canon(name))&&sourceTokenParts(c)!==null)this.cache.set(canon(name),c);
                    }
                }
            }
            if(this.deck!==deck)return;
            const wanted=this.tokensForDeck().tokens.map(t=>t.id).filter(id=>!this.tokenMetadata.cards.has(id)).slice(0,TOKEN_BATCH_LIMIT);
            for(let i=0;i<wanted.length&&this.deck===deck;i+=75){
                const batch=wanted.slice(i,i+75),data=await this.scry({url:API+'/cards/collection',method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifiers:batch.map(id=>({id}))})});
                if(this.deck!==deck)break;
                for(const c of Array.isArray(data?.data)?data.data:[]){
                    const card=tokenCardSnapshot(c);if(card&&batch.includes(card.id))this.tokenMetadata.cards.set(card.id,card);
                }
                writeTokenCache(window.localStorage,this.tokenMetadata);
            }
        }catch(_){/* Keep proven links and show missing state; no retry loop. */}
        finally{
            this.tokenBusy=false;
            if(!this.tokenClosed&&this.deck===deck&&this.contentEl.isConnected!==false){
                const now=this.tokensForDeck();tokenAttemptAllowed(this.tokenAttemptSignatures,JSON.stringify([deck.filter(r=>['Main','Commander'].includes(r.board||'Main')).map(r=>canon(r.name)).sort(),now.tokens.map(t=>t.id)]),true);
                this.refreshListPresentation();
            }else if(!this.tokenClosed&&this.contentEl.isConnected!==false)void this.refreshTokens(false);
        }
    }
    displayCategory(card) {
        if (card.board === 'Considering') return 'Considering';
        if (card.board === 'Sideboard') return 'Sideboard';
        if (card.board === 'Commander') return 'Comandante';
        const cached = this.cache.get(canon(card.name));
        const t = (cached?.type_line || '').toLowerCase();
        if (t.includes('creature')) return 'Criaturas';
        if (t.includes('planeswalker')) return 'Planeswalkers';
        if (t.includes('battle')) return 'Batalhas';
        if (t.includes('artifact')) return 'Artefatos';
        if (t.includes('enchantment')) return 'Encantamentos';
        if (t.includes('instant')) return 'Mágicas instantâneas';
        if (t.includes('sorcery')) return 'Feitiços';
        if (t.includes('land')) return 'Terrenos';
        return 'Outros';
    }
    setPileArtwork(tile,img,url){
        const missing=()=>{img.hidden=true;tile.addClass('is-art-missing');};
        img.onload=()=>{if(img.getAttribute('src')){img.hidden=false;tile.classList.remove('is-art-missing');}};
        img.onerror=missing;
        if(!url){img.removeAttribute('src');missing();return;}
        // Keep a cached image in place when its URL has not changed.
        if(img.getAttribute('src')===url)return;
        img.hidden=false;tile.classList.remove('is-art-missing');img.src=url;
    }
    renderCardTile(root, card, pile=false,bulkEligible=this.bulkEligible(card)) {
        const tile = root.createEl('button', { cls: 'miau-decks-card-tile'+(pile?' miau-decks-stack-card':''),attr:{type:'button','aria-label':card.name} });
        tile.dataset.rowKey=rowKey(card);
        tile.dataset.bulkEligible=String(bulkEligible);tile.dataset.bulkName=card.name;tile.dataset.normalLabel=card.name;
        if (this.selectedRow && rowKey(card)===rowKey(this.selectedRow)) tile.addClass('is-selected');
        const img = tile.createEl('img', { cls: 'miau-decks-grid-art', attr: { alt: card.name, loading: 'lazy' } });
        const cached=this.cache.get(canon(card.name));const url=visualFaces(card,cached,'small')[0]?.url||'';
        if(pile)this.setPileArtwork(tile,img,url);
        else{
            const missing=()=>{img.onerror=null;img.removeAttribute('src');img.hidden=true;if(!tile.querySelector('.miau-decks-fallback-name'))tile.createSpan({cls:'miau-decks-fallback-name',text:card.name});};
            if(url){img.onerror=missing;img.src=url;}else missing();
        }
        tile.title=`${card.count}× ${card.name} · Tenho ${owned(card)}/${card.count}${card.note?' · Comentário':''}`;
        if(card.count>1)tile.createSpan({cls:'miau-decks-grid-qty',text:`×${card.count}`});
        if(owned(card)>0)tile.createSpan({cls:'miau-decks-owned-badge',text:owned(card)===card.count?'✓':`${owned(card)}/${card.count}`});
        if(card.note) { const note=tile.createSpan({cls:'miau-decks-note-badge',attr:{title:'Tem comentário'}});S.setIcon?.(note,'message-circle'); }
        if(pile){
            const meta=card.count+'× · Tenho '+owned(card)+'/'+card.count+(card.note?' · Comentário':'');
            tile.setAttribute('aria-description',meta);
            const heading=tile.createSpan({cls:'miau-decks-stack-heading',attr:{'aria-hidden':'true'}});
            heading.createSpan({cls:'miau-decks-stack-title',text:card.name});
            heading.createSpan({cls:'miau-decks-stack-meta',text:meta});
            // The visual copy rises over the pile, not its hit area. The
            // original button remains under the next exposed strip.
            let hover=null;
            const leave=()=>{hover?.remove();hover=null;};
            tile.onpointerenter=e=>{
                if(e.pointerType!=='mouse'||this.bulkSelection||!img.complete||!img.naturalWidth||img.hidden||!img.getAttribute('src'))return;
                leave();
                hover=root.createEl('img',{cls:'miau-decks-stack-hover',attr:{src:img.currentSrc||img.getAttribute('src'),alt:'','aria-hidden':'true'}});
                hover.style.top=tile.offsetTop+'px';
            };
            tile.onpointerleave=leave;tile.onpointercancel=leave;
        }
        tile.onclick=()=>this.selectRow(card);
        const activate=tile.onclick;tile.createSpan({cls:'miau-decks-bulk-mark',attr:{'aria-hidden':'true',hidden:''}});
        tile.onclick=e=>{if(this.bulkSelection||e?.ctrlKey||e?.metaKey){if(this.bulkEligible(card)){e?.preventDefault?.();this.toggleBulkRow(card);}return;}return activate();};
        tile.oncontextmenu=e=>{if(this.bulkSelection){e.preventDefault();return;}if(!S.Menu)return;e.preventDefault();const menu=new S.Menu();if(!['Sideboard','Considering'].includes(card.board))menu.addItem(item=>{item.setTitle(card.board==='Commander'?'Alterar comandantes':'Definir como comandante');item.setIcon?.('crown');item.onClick(()=>this.openCommanderSelection(card));});menu.addItem(item=>{item.setTitle(card.board==='Commander'?'Remover do deck (desmarque comandante primeiro)':card.board==='Considering'?'Remover da avaliação':'Remover do deck');item.setIcon?.('trash');item.onClick(()=>this.openRemoveCard(card,tile));});menu.showAtMouseEvent(e);};
    }
    renderDetail(root) {
        if(!this.selected){root.createDiv({cls:'miau-decks-empty',text:'Clique em uma carta para abrir a ficha.'});return;}
        const c=this.selected;
        const wrap=root.createDiv({cls:'miau-decks-detail-card'});
        const comparisonHost=wrap.createDiv({cls:'miau-decks-comparison-host'});
        this.renderComparison(comparisonHost);
        this.renderSimilar(wrap,c);
    }
    renderComparison(host){
        host.empty();host.toggleClass('is-comparing',!!this.comparison);
        if(!this.comparison){this.renderCardFace(host,this.selected,this.selectedRow);return;}
        const original=host.createDiv({cls:'miau-decks-compare-pane'});
        original.createDiv({cls:'miau-decks-compare-label',text:'Carta do deck'});
        this.renderCardFace(original,this.selected,this.selectedRow);
        const suggestion=host.createDiv({cls:'miau-decks-compare-pane'});
        const header=suggestion.createDiv({cls:'miau-decks-compare-header'});
        header.createDiv({cls:'miau-decks-compare-label',text:'Sugestão'});
        const close=header.createEl('button',{text:'Voltar à original',attr:{'aria-label':'Voltar à carta original'}});
        close.onclick=()=>{this.comparison=null;this.renderComparison(host);this.highlightComparison();};
        this.renderCardFace(suggestion,this.comparison,null);
        const deck=this.plugin.getActiveDeck(),card=this.comparison;
        const consider=suggestion.createEl('button',{text:'Guardar para avaliar',attr:{type:'button'}});
        consider.disabled=!deck||deck.cards.some(r=>cardAliases(card).includes(canon(r.name))||exactCard(r,this.cache)?.oracle_id===card.oracle_id);
        consider.onclick=async()=>{if(this.comparison!==card||this.plugin.getActiveDeck()!==deck)return;consider.disabled=true;if(!await this.addConsidering(deck,card)&&consider.isConnected)consider.disabled=false;};
    }
    highlightComparison(){for(const el of this.contentEl.querySelectorAll('.miau-decks-similar-grid button'))el.toggleClass('is-selected',!!this.comparison&&el.dataset.cardKey===(this.comparison.oracle_id||canon(this.comparison.name)));}
    selectSimilar(card){const host=this.contentEl.querySelector('.miau-decks-comparison-host');if(!host||!this.selected)return;this.comparison=card;this.renderComparison(host);this.highlightComparison();}
    renderCardFace(root,c,row,{previewOwner=null,previewCurrent=null}={}){
        const top=root.createDiv({cls:'miau-decks-detail-top'});
        const left=top.createDiv({cls:'miau-decks-detail-artbox'});
        const faces=visualFaces(row,c);if(faces.length){const zoom=left.createEl('button',{cls:'miau-decks-zoom-card',attr:{type:'button',title:'Clique para ampliar','aria-label':'Ampliar '+c.name}});const image=zoom.createEl('img',{cls:'miau-decks-art',attr:{alt:faces[0].name,src:faces[0].url}});attachArtworkCopy(image,faces[0].url);zoom.onclick=()=>openCardZoom(this.app,c,row,zoom,null,(...args)=>this.previewArts(...args));}
        if(row&&confirmedPrintSearch(c)&&cardAliases(c).includes(canon(row.name))){const select=left.createEl('button',{cls:'miau-decks-art-trigger',text:'Outras artes',attr:{type:'button'}});select.onclick=()=>this.openArtPicker(root,left,select,c,row);if(row.preferredArt?.oracleId===c.oracle_id)left.createDiv({cls:'miau-decks-art-label',text:'Arte preferida · '+row.preferredArt.edition+' #'+row.preferredArt.collector+' (visual apenas)'});}
        else if(!row&&previewOwner&&typeof previewCurrent==='function'&&confirmedPrintSearch(c)){
            const select=left.createEl('button',{cls:'miau-decks-art-trigger',text:'Outras artes',attr:{type:'button'}});
            select.onclick=()=>this.openArtPicker(root,left,select,c,null,{previewOwner,previewCurrent});
        }
        const right=top.createDiv({cls:'miau-decks-detail-info'});
        right.createEl('h2',{cls:'miau-decks-name',text:c.name});
        if(c.mana_cost)right.createDiv({cls:'miau-decks-mana',text:c.mana_cost});
        right.createDiv({cls:'miau-decks-type',text:c.type_line||''});
        right.createDiv({cls:'miau-decks-oracle',text:c.oracle_text||c.card_faces?.map(f=>f.oracle_text||'').join('\n\n')||''});
        if(row){
            const actions=right.createDiv({cls:'miau-decks-actions'});
            const own=actions.createEl('button',{cls:'miau-decks-own',text:owned(row)===row.count?'✓ Tenho a carta':'Marcar que tenho',attr:{'aria-pressed':String(owned(row)===row.count)}});
            own.onclick=async()=>{row.owned=owned(row)===row.count?0:row.count;await this.saveRow(row);};
            if(row.count>1){const label=actions.createEl('label',{cls:'miau-decks-owned-count',text:'Tenho '});const n=label.createEl('input',{type:'number',attr:{min:'0',max:String(row.count),step:'1','aria-label':'Quantidade que tenho'}});n.value=String(owned(row));n.onchange=async()=>{row.owned=Math.max(0,Math.min(row.count,Math.trunc(Number(n.value)||0)));await this.saveRow(row);};label.createSpan({text:` / ${row.count}`});}
            const note=actions.createEl('button',{cls:'miau-decks-comment-button',attr:{type:'button',title:'Comentar carta','aria-label':'Comentar carta'}});S.setIcon?.(note.createSpan({cls:'miau-decks-comment-icon',attr:{'aria-hidden':'true'}}),'message-circle');
            note.onclick=()=>new CardNoteModal(this.app,row,async value=>{row.note=value;await this.saveRow(row);}).open();
            const rolesBtn=actions.createEl('button',{text:'Funções',attr:{title:'Editar funções desta carta no deck','aria-label':'Editar funções da carta'}});rolesBtn.onclick=()=>new CardRolesModal(this.app,row,c,async value=>{if(value===null)delete row.functions;else row.functions=sanitizeRoles(value);await this.saveRow(row);}).open();
            if(!['Sideboard','Considering'].includes(row.board)&&(row.board==='Commander'||commanderEligible(c)||background(c))){const commanderBtn=actions.createEl('button',{text:row.board==='Commander'?'Alterar comandantes':'Definir comandante'});commanderBtn.onclick=()=>this.openCommanderSelection(row);}
            if(row.board==='Considering'){
                const promote=actions.createEl('button',{text:'Mover para o deck',attr:{type:'button'}});
                promote.onclick=()=>this.openConsideringPromotion(c,row,promote);
            }
            const remove=actions.createEl('button',{cls:'miau-decks-danger',text:row.board==='Considering'?'Remover da avaliação':'Remover do deck',attr:{type:'button',title:row.board==='Commander'?'Desmarque como comandante primeiro':'Remover cópias com confirmação'}});removeIcon(remove);
            remove.disabled=row.board==='Commander';remove.onclick=()=>this.openRemoveCard(row,remove);
            if(row.board==='Commander')actions.createEl('small',{text:'Para remover, desmarque a carta como comandante primeiro.'});
            const tags=assignedRoles(row,c);if(tags.length){const tagBox=right.createDiv({cls:'miau-decks-role-tags',attr:{title:Array.isArray(row.functions)?'Funções personalizadas':'Sugestões automáticas; clique em Funções para ajustar'}});for(const k of tags)tagBox.createSpan({text:ROLE_NAMES[k]});}
            if(row.note)right.createDiv({cls:'miau-decks-note-preview',text:row.note});
        }else renderSuggestionRoles(right,c);
        const quoteArea=right.createDiv({cls:'miau-decks-quote-area'});
        if(row?.preferredArt?.oracleId===c.oracle_id)quoteArea.createDiv({cls:'miau-decks-art-label',text:'Preços e links da carta original, não da arte escolhida.'});
        const prices=quoteArea.createDiv({cls:'miau-decks-prices'});this.renderPrice(prices,c,'myp','MYP Cards');this.renderPrice(prices,c,'liga','LigaMagic');
        const links=quoteArea.createDiv({cls:'miau-decks-links'});
        const sf=safeUrl(c.scryfall_uri,['scryfall.com']);if(sf)links.createEl('a',{text:'Scryfall',href:sf,attr:{target:'_blank',rel:'noopener noreferrer'}});renderLigaCardLink(links,c);

    }
    async printPage(oracle,page){
        const key=oracle+'|'+page,now=Date.now(),cached=this.printCache.get(key);
        if(cached&&now-cached.at<900000)return cached.result;
        if(this.printPending.has(key))return this.printPending.get(key);
        const work=(async()=>{
            const response=await this.scry({url:printSearchUrl(oracle,page)});
            if(!Array.isArray(response?.data)||response.data.length>175)throw Error('Invalid print page');
            const seen=new Set(),cards=[];
            for(const card of response.data){const pref=artPreference(card,oracle);if(pref&&!seen.has(pref.printingId)){seen.add(pref.printingId);cards.push(pref);}}
            const result={cards,more:response.has_more===true};
            if(this.printCache.size>=50)this.printCache.delete(this.printCache.keys().next().value);
            this.printCache.set(key,{at:Date.now(),result});return result;
        })().finally(()=>this.printPending.delete(key));this.printPending.set(key,work);return work;
    }
    closeArtPicker(){this.artPicker?.close();}
    previewArts(card,trigger,owner,current){
        return this.openArtPicker(owner.contentEl,owner.contentEl,trigger,card,null,{previewOwner:owner,previewCurrent:current});
    }
    openArtPicker(root,left,trigger,c,row,{previewOwner=null,previewCurrent=null}={}){
        if(this.artPicker||this.savingArt||!confirmedPrintSearch(c))return;
        const readOnly=!row&&!!previewOwner&&typeof previewCurrent==='function';
        const deck=this.plugin.getActiveDeck(),rows=this.deck,epoch=this.selectionEpoch,oracle=c.oracle_id;
        if(!readOnly&&(!row||!deck||deck.cards!==rows||!rows.includes(row)||rows.filter(r=>rowKey(r)===rowKey(row)).length!==1))return;
        const selectionCurrent=readOnly
            ?()=>trigger.isConnected&&previewCurrent()
            :()=>this.plugin.getActiveDeck()===deck&&this.deck===rows&&deck.cards===rows&&rows.includes(row)&&rows.filter(r=>rowKey(r)===rowKey(row)).length===1&&this.selectionEpoch===epoch&&this.selectedRow===row&&this.selected?.oracle_id===oracle;
        if(readOnly&&!selectionCurrent())return;
        const baseline=JSON.stringify(row?.preferredArt??null);
        const modal=new S.Modal(this.app);
        this.artPicker=modal;
        modal.selectionCurrent=selectionCurrent;modal.previewOwner=readOnly?previewOwner:null;
        let closed=false,saving=false,busy=false,source=0,more=false,loaded=false,visible=48,comparison=null;
        const picker=modal.contentEl;
        const original={printingId:c.id,pref:null,label:'Arte original',images:visualFaces(null,c,'large'),thumbs:visualFaces(null,c,'small')};
        const results=[original];let initialPrintingId=original.printingId;
        const stored=row?.preferredArt;
        if(stored?.oracleId===oracle&&uuid(stored.printingId)&&stored.printingId!==c.id&&Array.isArray(stored.images)&&stored.images.length>0&&stored.images.length<=2){
            const images=stored.images.map(f=>({name:String(f?.name||c.name).slice(0,200),normal:artImage(f?.normal),small:artImage(f?.small),large:artImage(f?.large)}));
            if(images.every(f=>f.normal)){
                const pref={oracleId:oracle,printingId:stored.printingId,edition:String(stored.edition||'').slice(0,120),collector:String(stored.collector||'').slice(0,30),images};
                results.push({printingId:pref.printingId,pref,label:pref.edition+' #'+pref.collector,images:pref.images.map(f=>({name:f.name,url:f.large||f.normal})),thumbs:pref.images.map(f=>({name:f.name,url:f.small||f.normal}))});initialPrintingId=pref.printingId;
            }
        }
        const current=()=>!closed&&this.artPicker===modal&&picker.isConnected&&selectionCurrent();
        const restoreFocus=()=>{if(trigger.isConnected)trigger.focus?.();else if(selectionCurrent())this.contentEl.querySelector('.miau-decks-comparison-host .miau-decks-art-trigger')?.focus?.();};
        const hostClose=modal.close.bind(modal);
        const closeComparison=()=>{
            if(!comparison)return;
            const child=comparison;comparison=null;child.hostClose();
        };
        modal.close=()=>{if(closed||saving)return;closed=true;closeComparison();if(this.artPicker===modal)this.artPicker=null;hostClose();};
        modal.onClose=()=>{closed=true;closeComparison();if(this.artPicker===modal)this.artPicker=null;picker.empty();restoreFocus();};
        let grid,status,loadMore,reset,cancel;
        const unchanged=()=>readOnly||JSON.stringify(row.preferredArt??null)===baseline;
        const activeItem=()=>results.find(item=>item.printingId===initialPrintingId)||original;
        const focusTile=id=>Array.from(grid.querySelectorAll('button')).find(b=>b.dataset.printingId===id)?.focus?.();
        const setCloseState=(m,locked)=>{
            const shell=m.modalEl??m.contentEl.closest('.modal');
            for(const b of shell?.querySelectorAll?.('.browser-modal-close,.modal-close-button')||[])b.setAttribute('aria-disabled',String(locked));
        };
        const render=()=>{
            if(!current())return;
            const focused=picker.ownerDocument.activeElement?.dataset?.printingId;
            grid.empty();
            for(const item of results.slice(0,visible)){
                const chosen=item.printingId===activeItem().printingId;
                const tile=grid.createEl('button',{cls:'miau-decks-art-tile',attr:{type:'button','aria-label':'Comparar '+item.label+(chosen?(readOnly?' (original)':' (em uso)'):''),'aria-pressed':String(chosen)}});
                tile.dataset.printingId=item.printingId;
                const thumbs=tile.createDiv({cls:'miau-decks-art-thumbs'});
                for(const face of item.thumbs)thumbs.createEl('img',{attr:{src:face.url,alt:face.name,loading:'lazy',decoding:'async'}});
                tile.createEl('span',{text:item.label});
                if(chosen)tile.createEl('small',{text:readOnly?'Original':'Em uso'});
                tile.disabled=saving||busy||!unchanged();
                tile.onclick=()=>openComparison(item);
            }
            loadMore.hidden=visible>=results.length&&(!more||source>=5);
            loadMore.disabled=saving||busy;
            if(reset)reset.disabled=saving||!unchanged();
            cancel.disabled=saving;
            setCloseState(modal,saving);
            if(comparison){
                if(comparison.use)comparison.use.disabled=saving||busy||!loaded||!unchanged();
                if(comparison.reset)comparison.reset.disabled=saving||!unchanged();
                comparison.cancel.disabled=saving;
                setCloseState(comparison.modal,saving);
            }else if(focused)focusTile(focused);
        };
        const repaint=()=>{
            if(readOnly||!selectionCurrent())return;
            const host=this.contentEl.querySelector('.miau-decks-comparison-host');if(host){this.renderComparison(host);host.querySelector('.miau-decks-art-trigger')?.focus?.();}
            for(const tile of this.contentEl.querySelectorAll('.miau-decks-card-tile'))if(tile.dataset.rowKey===rowKey(row)){const image=tile.querySelector('img');const f=visualFaces(row,c,'small')[0];if(image&&tile.classList.contains('miau-decks-stack-card'))this.setPileArtwork(tile,image,f?.url||'');else if(image&&f){image.src=f.url;tile.querySelector('.miau-decks-fallback-name')?.remove();}else if(image){image.removeAttribute('src');if(!tile.querySelector('.miau-decks-fallback-name'))tile.createSpan({cls:'miau-decks-fallback-name',text:row.name});}}
        };
        const save=async pref=>{
            if(readOnly||!current()||saving||this.savingArt||this.savingSuggestion||this.savingCommanders)return;
            if(JSON.stringify(row.preferredArt??null)!==baseline){status.setText('A arte mudou. Feche e abra novamente.');comparison?.status.setText('A arte mudou. Feche e abra novamente.');return;}
            if(pref&&pref.printingId===c.id)pref=null;
            const old=row.preferredArt;
            if(JSON.stringify(old??null)===JSON.stringify(pref)){modal.close();return;}
            this.savingArt=true;saving=true;status.setText('Salvando arte…');comparison?.status.setText('Salvando arte…');render();
            if(pref)row.preferredArt=pref;else delete row.preferredArt;
            try{await this.plugin.persistDecks();}
            catch(_){
                if((pref&&row.preferredArt===pref)||(!pref&&row.preferredArt===undefined)){
                    if(old===undefined)delete row.preferredArt;else row.preferredArt=old;
                }
                if(current()){status.setText('Não foi possível salvar. A arte anterior foi mantida.');comparison?.status.setText('Não foi possível salvar. A arte anterior foi mantida.');}
                return;
            }finally{saving=false;this.savingArt=false;if(current())render();}
            if(!closed)modal.close();repaint();
        };
        const openComparison=item=>{
            if(!current()||saving||busy||comparison||!unchanged())return;
            const child=new S.Modal(this.app),hostClose=child.close.bind(child),panel=child.contentEl;
            const state={modal:child,hostClose,item};comparison=state;
            child.close=()=>{if(saving)return;closeComparison();focusTile(item.printingId);};
            child.onClose=()=>{if(comparison===state)comparison=null;panel.empty();if(current()&&!comparison)focusTile(item.printingId);};
            child.onOpen=()=>{
                panel.empty();panel.addClass('miau-decks-art-picker');
                (child.modalEl??panel.closest('.modal'))?.addClass('miau-decks-art-compare-shell');
                panel.createEl('h2',{text:'Comparar artes · '+c.name});
                const columns=panel.createDiv({cls:'miau-decks-art-compare'});
                for(const [heading,entry] of [[readOnly?'Arte original':'Arte em uso',activeItem()],['Arte candidata',item]]){
                    const column=columns.createDiv({cls:'miau-decks-art-column'});
                    column.createEl('h3',{text:heading});
                    column.createEl('p',{text:entry.label});
                    const imageBox=column.createDiv({cls:'miau-decks-art-preview'});
                    for(const face of entry.images){const image=imageBox.createEl('img',{attr:{src:face.url,alt:face.name}});attachArtworkCopy(image,face.url);}
                    if(!entry.images.length)imageBox.createEl('p',{text:'Sem imagem disponível.'});
                }
                renderLigaCardLink(panel,c);
                state.status=panel.createDiv({cls:'miau-decks-art-status',attr:{role:'status'}});
                const actions=panel.createDiv({cls:'miau-decks-art-actions'});
                if(!readOnly){
                    state.use=actions.createEl('button',{cls:'mod-cta',text:'Usar esta arte',attr:{type:'button'}});state.use.onclick=()=>save(item.pref);
                    state.reset=actions.createEl('button',{text:'Voltar à arte original',attr:{type:'button'}});state.reset.onclick=()=>save(null);
                }
                state.cancel=actions.createEl('button',{text:readOnly?'Voltar às artes':'Cancelar',attr:{type:'button'}});state.cancel.onclick=()=>child.close();
                panel.onkeydown=e=>{if(e.key==='Escape'&&saving){e.preventDefault();e.stopPropagation?.();}};
                child.modalEl?.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
                render();state.cancel.focus?.();
            };
            child.open();
        };
        const load=async page=>{
            if(busy||saving||!current()||comparison)return;
            busy=true;status.setText('Buscando artes no Scryfall…');render();
            try{
                const data=await this.printPage(oracle,page);if(!current())return;
                const seen=new Set(results.map(x=>x.printingId));
                for(const pref of data.cards)if(!seen.has(pref.printingId)){
                    seen.add(pref.printingId);
                    results.push({printingId:pref.printingId,pref,label:pref.edition+' #'+pref.collector,images:pref.images.map(f=>({name:f.name,url:f.large||f.normal})),thumbs:pref.images.map(f=>({name:f.name,url:f.small||f.normal}))});
                }
                source=page;more=data.more;loaded=true;
                status.setText(more&&source>=5?'Limite de 5 páginas consultadas.':results.length===1?'Nenhuma outra arte disponível.':'Artes disponíveis: '+results.length);
            }catch(e){
                if(current()){more=false;status.setText(e.status===429?'Limite temporário do Scryfall. Tente mais tarde.':'Não foi possível buscar artes. Arte atual mantida.');}
            }finally{busy=false;if(current())render();}
        };
        modal.onOpen=()=>{
            picker.empty();picker.addClass('miau-decks-art-picker');
            (modal.modalEl??picker.closest('.modal'))?.addClass('miau-decks-art-shell');
            picker.createEl('h2',{text:'Outras artes · '+c.name});
            picker.createEl('p',{text:readOnly?'Escolha uma miniatura para comparar. Visualização temporária: não altera o deck, a edição da carta ou os preços.':'Escolha uma miniatura para comparar. Carta, edição, quantidade, funções e preços do deck permanecem os mesmos.'});
            grid=picker.createDiv({cls:'miau-decks-art-grid',attr:{'aria-label':'Impressões disponíveis'}});
            status=picker.createDiv({cls:'miau-decks-art-status',attr:{role:'status'}});
            loadMore=picker.createEl('button',{text:'Mostrar mais artes',attr:{type:'button'}});
            loadMore.onclick=()=>{if(!current()||busy||saving||comparison)return;if(visible<results.length){visible=Math.min(visible+48,results.length);render();return;}if(more&&source<5){visible+=48;return load(source+1);}};
            const actions=picker.createDiv({cls:'miau-decks-art-actions'});
            if(!readOnly){reset=actions.createEl('button',{text:'Voltar à arte original',attr:{type:'button'}});reset.onclick=()=>save(null);}
            cancel=actions.createEl('button',{text:readOnly?'Fechar artes':'Cancelar',attr:{type:'button'}});cancel.onclick=()=>modal.close();
            picker.onkeydown=e=>{if(e.key==='Escape'&&saving){e.preventDefault();e.stopPropagation?.();}};
            modal.modalEl?.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
            render();cancel.focus?.();load(1);
        };
        modal.open();return modal;
    }
    renderPrice(root,c,provider,title){
        const box=root.createDiv({cls:'miau-decks-price'}),key=quoteKey(provider,c);
        const label=box.createDiv({cls:'miau-decks-price-label'});
        const destinationAction=box.createDiv({cls:'miau-decks-price-caption miau-decks-provider-action'});
        let destination;
        const linkFor=quote=>{
            destination=providerLink(provider,c,quote);label.empty();destinationAction.empty();if(copy)copy.hidden=destination?.kind!=='catalog';
            if(!destination){label.setText(title);return;}
            label.createEl('a',{cls:'miau-decks-provider-link',text:title,href:destination.href,attr:{target:'_blank',rel:'noopener noreferrer',title:destination.action+' · '+destination.name,'aria-label':title+' · '+destination.action+' · '+destination.name}});
            destinationAction.setText(destination.kind==='catalog'?'Abrir catálogo e buscar pelo nome':destination.action);
        };
        const val=box.createDiv({cls:'miau-decks-price-value',text:'—'}), sub=box.createDiv({cls:'miau-decks-price-caption miau-decks-price-detail'}), date=box.createDiv({cls:'miau-decks-price-caption miau-decks-price-date'}), notice=box.createDiv({cls:'miau-decks-price-caption miau-decks-price-notice',attr:{'aria-live':'polite'}});
        let copy=null;
        if(provider==='myp'){
            copy=box.createEl('button',{cls:'miau-decks-provider-copy',text:'Copiar nome',attr:{type:'button','aria-label':'Copiar nome da carta para buscar no MYP Cards'}});
            copy.hidden=true;
            copy.onclick=async()=>{const name=destination?.kind==='catalog'?destination.name:'';if(!name)return;try{const clipboard=box.ownerDocument.defaultView?.navigator?.clipboard;if(!clipboard?.writeText)throw Error('clipboard unavailable');await clipboard.writeText(name);notice.setText('Nome copiado. Cole na busca do MYP Cards.');}catch(_){notice.setText('Busque por: '+name);}};
        }
        linkFor(this.plugin.priceQuotes[key]);
        const btn=box.createEl('button',{text:'Consultar',attr:{title:provider==='liga'?'A consulta usa 4 créditos ReefAPI':'Consulta gratuita da API MYP Cards'}});
        const set=p=>{linkFor(p);val.setText(p.value);sub.setText(p.label||'');const when=new Date(p.at);date.setText('Consulta: '+when.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})+' · '+when.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}));date.title=when.toLocaleString('pt-BR');btn.setText('Atualizar');};
        const last=this.plugin.priceQuotes[key];if(last)set(last);
        box.createDiv({cls:'miau-decks-price-caption miau-decks-price-cost',text:provider==='liga'?'4 créditos por consulta':'Consulta gratuita'});
        btn.onclick=async()=>{if(provider==='liga'&&!this.plugin.getSecret('reef')){notice.setText('Configure a chave ReefAPI nos ajustes.');return;}btn.disabled=true;notice.setText('Consultando…');try{const p=await this.fetchPrice(provider,c,key);set(p);notice.setText('');}catch(e){const old=this.plugin.priceQuotes[key];if(old){set(old);notice.setText((e.status===429?'Limite atingido.':'Consulta indisponível.')+' Último preço mantido.');}else{val.setText('—');notice.setText(e.status===429?'Limite atingido. Tente mais tarde.':'Consulta indisponível. Tente mais tarde.');}}finally{btn.disabled=false;}};
    }
    async fetchPrice(provider,c,key){
        if(this.plugin.pendingPrices.has(key))return this.plugin.pendingPrices.get(key);
        const job=this.fetchPriceUncached(provider,c,key).finally(()=>this.plugin.pendingPrices.delete(key));this.plugin.pendingPrices.set(key,job);return job;
    }
    async fetchPriceUncached(provider,c,key){
        const secret=this.plugin.getSecret(provider==='liga'?'reef':'myp');let data;
        if(provider==='myp'){
            const headers={Accept:'application/json'};if(secret)headers['X-Api-Token']=secret;
            data=quoteMyp(await jsonRequest({url:`https://mypcards.com/api/v1/magic/carta/${encodeURIComponent(c.name)}`,headers}),c);
        }else{
            if(!secret)throw Error('chave ausente');
            data=quoteLiga(await jsonRequest({url:'https://api.reefapi.com/ligamagic/v1/card',method:'POST',headers:{'x-api-key':secret,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({game:'magic',card:c.name,offers_limit:0})}),c);
        }
        const entry=cleanQuote({...data,at:Date.now()});if(!entry)throw Error('cotação inválida');const previous=this.plugin.priceQuotes[key];this.plugin.priceQuotes[key]=entry;
        try{await this.plugin.persistDecks();}catch(e){if(previous)this.plugin.priceQuotes[key]=previous;else delete this.plugin.priceQuotes[key];throw e;}
        return entry;
    }
    async renderSimilar(root,c){
        const wrap=root.createDiv({cls:'miau-decks-similar'}), title='Parecidas com '+c.name;
        const heading=wrap.createEl('h3',{text:title+' (0)',attr:{'aria-live':'polite','aria-atomic':'true'}});
        const status=wrap.createDiv({cls:'miau-decks-similar-status',text:'Buscando cartas com características parecidas…'}),grid=wrap.createDiv({cls:'miau-decks-similar-grid'});
        const colors=this.commanderColors(),max=this.plugin.settings.maxSimilar,epoch=this.selectionEpoch,key=`${c.oracle_id||canon(c.name)}|${colors?.join('')||'card'}|${max}`;
        const current=()=>wrap.isConnected&&this.selectionEpoch===epoch&&this.selected===c;
        const updateCount=()=>heading.setText(title+' ('+grid.children.length+')');
        const load=async()=>{if(this.similarCache.has(key))return this.similarCache.get(key);let cards=[];
            try{const result=await this.scry({url:`${API}/cards/search?q=${encodeURIComponent(similarQuery(c,colors,true))}&unique=cards&order=edhrec`});cards=rankSimilar(result.data||[],c,max);}catch(e){if(e.status!==404)throw e;}
            if(!cards.length){const broad=similarQuery(c,colors,false);if(broad!==similarQuery(c,colors,true)){try{const r=await this.scry({url:`${API}/cards/search?q=${encodeURIComponent(broad)}&unique=cards&order=edhrec`});cards=rankSimilar(r.data||[],c,max);}catch(e){if(e.status!==404)throw e;}}}
            this.similarCache.set(key,cards);return cards;};
        const display=async()=>{if(!current())return;status.setText('Buscando…');grid.empty();updateCount();try{const cards=await load();if(!current())return;status.setText(cards.length?'Sugestões por tipo, cores e habilidades; confira as regras.':'Nenhuma sugestão encontrada.');for(const card of cards){const tile=grid.createDiv({cls:'miau-decks-similar-tile'});const b=tile.createEl('button',{attr:{title:card.name,'aria-label':'Comparar '+card.name}});b.dataset.cardKey=card.oracle_id||canon(card.name);b.toggleClass('is-selected',!!this.comparison&&b.dataset.cardKey===(this.comparison.oracle_id||canon(this.comparison.name)));b.createEl('img',{attr:{alt:card.name,src:artUrl(card,'normal'),loading:'lazy'}});b.onclick=()=>{if(current())this.selectSimilar(card);};renderSuggestionRoles(tile,card);}updateCount();}catch(e){if(!current())return;grid.empty();updateCount();status.setText(e.status===429?'Limite temporário do Scryfall. Tente mais tarde.':'Não foi possível buscar similares.');const retry=status.createEl('button',{text:'Tentar novamente'});retry.onclick=()=>display();}};
        await display();
    }
    async looseCards(input){
        const name=looseCardQuery(input);if(!name)throw Error('Nome inválido');
        const key=canon(name),now=Date.now(),cached=this.looseCache.get(key);
        if(cached&&now>=cached.at&&now-cached.at<900000){this.looseCache.delete(key);this.looseCache.set(key,cached);return cached.result;}
        if(this.loosePending.has(key))return this.loosePending.get(key);
        if(this.loosePending.size){const error=Error('Consulta em andamento');error.busy=true;throw error;}
        const work=(async()=>{
            let response;
            try{response=await this.scry({url:API+'/cards/search?q='+encodeURIComponent('name:"'+name+'"')+'&unique=cards&order=name&page=1'});}
            catch(error){if(error?.status!==404)throw error;response={object:'list',data:[],has_more:false};}
            if(response?.object!=='list'||!Array.isArray(response.data)||response.data.length>175)throw Error('Resposta inválida');
            const seen=new Set(),cards=[];
            for(const row of response.data){const card=looseCardSnapshot(row),id=card?.oracle_id||card?.id;if(!card||seen.has(id))continue;seen.add(id);cards.push(card);}
            const result={cards:cards.slice(0,24),more:response.has_more===true||cards.length>24};
            this.looseCache.delete(key);this.looseCache.set(key,{at:Date.now(),result});while(this.looseCache.size>12)this.looseCache.delete(this.looseCache.keys().next().value);
            return result;
        })().finally(()=>this.loosePending.delete(key));
        this.loosePending.set(key,work);return work;
    }
    async scry(args){return this.plugin.scry(args);}
    async loadNamedCard(name){
        const key=canon(name);if(this.cache.has(key))return this.cache.get(key);if(this.pendingCards.has(key))return this.pendingCards.get(key);
        const task=Promise.resolve().then(async()=>{
            const c=await this.scry({url:`${API}/cards/named?fuzzy=${encodeURIComponent(name)}`});
            if(!catalogMatch(name,[c]))return null;
            if(!this.cache.has(key))this.cache.set(key,c);
            return this.cache.get(key);
        }).finally(()=>this.pendingCards.delete(key));
        this.pendingCards.set(key,task);return task;
    }
    async fetchCard(name){
        try{const card=await this.loadNamedCard(name);if(!card)new S.Notice('Nome sem correspondência exata: '+name);return card;}
        catch(e){new S.Notice(e.status===429||e.status===403?'Limite temporário do Scryfall.':'Carta indisponível: '+name);return null;}
    }
    categoryOf(name) { var _a, _b; const cached = this.cache.get(canon(name)); const t = (_b = (_a = cached === null || cached === void 0 ? void 0 : cached.type_line) === null || _a === void 0 ? void 0 : _a.toLowerCase()) !== null && _b !== void 0 ? _b : ''; if (t.includes('creature'))
        return 'Creature'; if (t.includes('planeswalker'))
        return 'Planeswalker'; if (t.includes('battle'))
        return 'Battle'; if (t.includes('artifact'))
        return 'Artifact'; if (t.includes('enchantment'))
        return 'Enchantment'; if (t.includes('instant'))
        return 'Instant'; if (t.includes('sorcery'))
        return 'Sorcery'; if (t.includes('land'))
        return 'Land'; return 'Other'; }
    async importText(text,{newDeckName=null,strictTxt=false}={}) {
        let parsed = [];
        if(strictTxt){
            try{if(typeof text!=='string'||new TextEncoder().encode(text).byteLength>DECK_TXT_LIMIT||looksLikeDeckUrl(text))throw Error('TXT inválido');parsed=parseDeckText(text,true);}catch(_){new S.Notice('Lista TXT inválida. Nenhum deck foi alterado.');return false;}
            const name=typeof newDeckName==='string'?newDeckName.trim():'';
            if(!name||name.length>120||/[\u0000-\u001f\u007f]/.test(name)||this.plugin.decks.some(d=>canon(d.name)===canon(name))||!parsed.length){new S.Notice('Informe um nome de deck novo e uma lista válida.');return false;}
            if(this.savingSuggestion||this.savingCommanders||this.savingArt)return false;
            const previous=this.plugin.decks,previousActive=this.plugin.activeDeckId,deck={id:makeId(),name,cards:parsed},next=[...previous,deck];
            this.plugin.decks=next;
            try{await this.plugin.persistDecks(deck.id);}catch(_){if(this.plugin.decks===next)this.plugin.decks=previous;if(this.plugin.activeDeckId===deck.id)this.plugin.activeDeckId=previousActive;new S.Notice('Não foi possível criar o deck. A lista anterior foi preservada.');return false;}
            if(this.plugin.getActiveDeck()===deck){this.deck=deck.cards;this.resetSelection();this.activeCategory='Todos';this.render({preserveScroll:false});await this.enrichCurrent();}
            new S.Notice('Novo deck importado.');return true;
        }
        if (looksLikeDeckUrl(text)) {
            if(!moxfieldDeckId(text)){
                new obsidian_1.Notice('Link não permitido. Cole a lista original de cartas; nenhum site foi consultado.');
                return false;
            }
            const active=this.plugin.getActiveDeck(),rows=active?.cards,snapshot=JSON.stringify(rows);
            parsed = await importDeckUrl(text);
            if (!parsed.length) {
                new obsidian_1.Notice('Não foi possível importar o deck público do Moxfield. Cole a lista original de cartas.');
                return false;
            }
            if(this.plugin.getActiveDeck()!==active||active?.cards!==rows||JSON.stringify(rows)!==snapshot){
                new obsidian_1.Notice('O deck mudou durante a consulta. Importe novamente para confirmar a lista.');
                return false;
            }
        }
        else
            parsed = parseDeckText(text);
        if (!parsed.length) {
            new obsidian_1.Notice('Nenhuma carta reconhecida.');
            return false;
        }
        let deck = this.plugin.getActiveDeck();
        if (!deck) {
            deck = { id: makeId(), name: 'Novo deck', cards: [] };
            this.plugin.decks.push(deck);
            this.plugin.activeDeckId = deck.id;
        }
        const textName = this.plugin.deckNameFromImport(text);
        if (textName)
            deck.name = textName;
        const next=preserveImportedRows(parsed,deck.cards);
        if(!parsed.some(r=>r.board==='Considering')&&!/^(considering|maybeboard)[:]?\s*$/im.test(text)){
            next.push(...deck.cards.filter(r=>r.board==='Considering'&&!next.some(n=>canon(n.name)===canon(r.name))));
        }
        deck.cards=next;
        this.deck=deck.cards;this.resetSelection();
        this.activeCategory = 'Todos';
        await this.plugin.persistDecks();
        this.render({preserveScroll:false});
        await this.enrichCurrent();
        new obsidian_1.Notice(`${parsed.reduce((s, c) => s + c.count, 0)} cartas importadas.`);
        return true;
    }
    async enrichCategories() {
        const deck=this.deck,unique=[...new Map(deck.map(c=>[canon(c.name),c.name])).values()].filter(n=>!this.cache.has(canon(n))),unresolved=[];
        for(let i=0;i<unique.length&&this.deck===deck;i+=75){
            const batch=unique.slice(i,i+75);
            try{
                const data=await this.scry({url:`${API}/cards/collection`,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifiers:batch.map(name=>({name}))})});
                if(!Array.isArray(data?.data))continue;
                for(const name of batch){
                    const key=canon(name);if(this.cache.has(key))continue;
                    const c=catalogMatch(name,data.data);if(c)this.cache.set(key,c);else unresolved.push(name);
                }
            }catch(e){if(e.status===429||e.status===403)return;}
        }
        // A small batch fallback handles exact face/flavor aliases missed by collection.
        // No network on render, no repeated background fuzzy lookup in this view.
        let attempts=0;
        for(const name of unresolved){
            if(this.deck!==deck||this.tokenClosed||attempts>=NAMED_ENRICHMENT_LIMIT)return;
            const key=canon(name);if(this.cache.has(key)||this.namedEnrichmentAttempts.has(key))continue;
            this.namedEnrichmentAttempts.add(key);attempts++;
            try{await this.loadNamedCard(name);}catch(e){if(e.status===429||e.status===403)return;}
        }
    }
}
function parseDeckText(text,strict=false) {
    const rows = [];
    let board = 'Main';
    for (const raw of text.replace(/\r/g, '').split('\n')) {
        const line = raw.trim();
        if (!line)
            continue;
        if (/^(main|deck)[:]?$/i.test(line)) {board='Main';continue;}
        if (/^(considering|maybeboard)[:]?$/i.test(line)){board='Considering';continue;}
        if (/^(sideboard|sb)[:]?$/i.test(line)) {
            board = 'Sideboard';
            continue;
        }
        if (/^(commander|command zone)[:]?$/i.test(line)) {
            board = 'Commander';
            continue;
        }
        const m = line.match(/^(\d+)\s*[x×]?\s+(.+?)(?:\s+\([A-Z0-9]+\)(?:\s+\d+[a-z]?)?)?$/i);
        if (m) {
            const number=Number(m[1]);if(strict&&(!Number.isSafeInteger(number)||number<1))throw Error('Quantidade inválida');const count=Math.max(1,number);
            const name = m[2].replace(/\s+\[.*?\]$/, '').trim();
            if(name.length>=2&&(!strict||name.length<=200&&!/[\u0000-\u001f\u007f]/.test(name)))rows.push({ name, count, board });
            else if(strict)throw Error('Nome inválido');
        }else if(strict)throw Error('Linha TXT inválida');
    }
    const merged = new Map();
    for (const r of rows) {
        const k = `${r.board}|${r.name.toLowerCase()}`;
        const e = merged.get(k);
        if (e){e.count += r.count;if(strict&&!Number.isSafeInteger(e.count))throw Error('Quantidade inválida');}
        else
            merged.set(k, { ...r });
    }
    return [...merged.values()];
}
function serializeDeckTxt(rows){
    if(!Array.isArray(rows)||!rows.length)throw Error('Selecione um deck com cartas.');
    const lines=[],expected=[];
    for(const board of ['Main','Commander','Sideboard','Considering']){
        const group=rows.filter(row=>(row?.board||'Main')===board);if(!group.length)continue;
        if(board!=='Main')lines.push('',board);
        for(const row of group){
            if(typeof row.name!=='string'||row.name.trim()!==row.name||row.name.length<2||row.name.length>200||/[\u0000-\u001f\u007f]/.test(row.name)||!Number.isSafeInteger(row.count)||row.count<1)throw Error('Lista inválida.');
            lines.push(row.count+' '+row.name);expected.push({name:row.name,count:row.count,board});
        }
    }
    const text=lines.join('\n')+'\n';
    if(expected.length!==rows.length||new TextEncoder().encode(text).byteLength>DECK_TXT_LIMIT||JSON.stringify(parseDeckText(text,true))!==JSON.stringify(expected))throw Error('TXT não preserva esta lista. Exporte JSON.');
    return text;
}
function looksLikeDeckUrl(text){return /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|www\.|moxfield\.com(?:\/|$)|(?:file|data|javascript|mailto):)/i.test(String(text??'').trim());}
function moxfieldDeckId(text){
    // Raw allowlist before URL normalization: no alternate ports, credentials,
    // escaped paths, query/fragment, subdomains or path traversal.
    const match=/^https:\/\/(?:www\.)?moxfield\.com\/decks\/([A-Za-z0-9_-]{22})\/?$/.exec(String(text??'').trim());
    return match?match[1]:null;
}
async function importDeckUrl(url){
    const id=moxfieldDeckId(url);if(!id)return [];
    try{
        // Never request the caller's URL. Only send the already-validated
        // public deck ID to the fixed API2 endpoint using Obsidian's API.
        // requestUrl does not expose redirect policy; no HTML/URL fallback.
        const r=await S.requestUrl({url:'https://api2.moxfield.com/v2/decks/all/'+id,method:'GET',headers:{'User-Agent':'MiauDecks/0.3.17',Accept:'application/json'},throw:false});
        if(r.status!==200)return [];
        const data=r.json??JSON.parse(r.text),rows=[];
        if(!data||typeof data!=='object'||Array.isArray(data)||!data.mainboard||typeof data.mainboard!=='object'||Array.isArray(data.mainboard))return [];
        for(const [key,board] of [['commanders','Commander'],['mainboard','Main'],['sideboard','Sideboard']]){
            const entries=data[key];if(entries==null)continue;
            if(typeof entries!=='object'||Array.isArray(entries))return [];
            for(const value of Object.values(entries)){
                if(!value||typeof value!=='object'||Array.isArray(value))return [];
                const name=value.card?.name??value.name,rawCount=value.quantity??value.count;
                const count=typeof rawCount==='number'||(typeof rawCount==='string'&&/^\d+$/.test(rawCount))?Number(rawCount):NaN;
                if(typeof name!=='string'||!name.trim()||name.length>256||/[\r\n]/.test(name)||!Number.isSafeInteger(count)||count<1)return [];
                rows.push({name:name.trim(),count,board});
            }
        }
        if(!rows.length)return [];
        const merged=mergeDeckRows(rows);
        return merged.every(row=>Number.isSafeInteger(row.count)&&row.count>0)?merged:[];
    }catch(_){return [];}
}
function mergeDeckRows(rows) { const map = new Map(); for (const r of rows) {
    const k = `${r.board}|${r.name.toLowerCase()}`;
    const old = map.get(k);
    if (old)
        old.count += r.count;
    else
        map.set(k, { ...r });
} return [...map.values()]; }
class DeckAnalysisModal extends S.Modal {
    constructor(app,getStats,getCard,saveRoles,getImprovementData){super(app);this.getStats=getStats;this.getCard=getCard;this.saveRoles=saveRoles;this.getImprovementData=getImprovementData;this.improvementSelection=['',''];this.improvementCategory='recommended';this.improvementPage=0;this.improvementResults=null;this.improvementStatus='';this.improvementBusy=false;this.improvementEpoch=0;this.improvementConfirmation=null;this.improvementConfirmBusy=false;this.improvementDetail=null;this.improvementBudget={enabled:false,currency:'USD',max:'',rate:''};this.detailed=false;this.section="overview";this.roleKey=null;this.rolePage=0;this.guidePage=0;this.drag=null;this.saving=false;this.closed=false;}
    onOpen(){this.configureDismissal?.({label:'Fechar análise',canDismiss:()=>!this.saving&&!this.drag&&!this.improvementConfirmBusy&&!this.improvementConfirmation&&!this.additionBusy&&!this.additionState&&!this.improvementDetail});this.render();}
    render(){const root=this.contentEl,controlsScroll=root.querySelector('.miau-decks-improvements-controls')?.scrollTop||0;root.empty();root.addClass('miau-decks-analysis');(this.modalEl??root.closest('.modal'))?.addClass('miau-decks-analysis-shell');const d=this.getStats();root.createEl('h2',{text:'Análise do deck'});root.createEl('p',{cls:'miau-decks-analysis-note',text:'Inclui deck principal e comandante; não inclui sideboard nem cartas em avaliação. Contagem por cópias.'});const tabs=root.createDiv({cls:'miau-decks-analysis-tabs'});for(const [id,label] of [['overview','Visão geral'],['roles','Funções'],['guide','Regras'],['improvements','Melhorias']]){const b=tabs.createEl('button',{text:label,attr:{'aria-pressed':String(this.section===id)}});b.onclick=()=>{if(this.section==='improvements'&&id!==this.section)this.clearImprovements();this.section=id;this.render();};}if(this.section==='improvements'){this.renderImprovements(root,d);const controls=root.querySelector('.miau-decks-improvements-controls');if(controls&&!this.improvementConfirmation)controls.scrollTop=controlsScroll;return;}if(this.section==='roles'){this.renderRoles(root,d);return;}if(this.section==='guide'){this.renderGuide(root);return;}const metrics=root.createDiv({cls:'miau-decks-analysis-summary'});
        for(const [label,value] of [['Cartas',d.total],['Terrenos',d.land],['Mana média',d.manaAvg===null?'—':d.manaAvg.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})],['Tenho',`${d.have}/${d.total}`]]){const box=metrics.createDiv({cls:'miau-decks-analysis-metric'});box.createSpan({text:label});box.createEl('strong',{text:String(value)});}
        if(d.unknown||d.curveUnknown)root.createDiv({cls:'miau-decks-analysis-note',text:`Metadados ausentes de ${d.unknown} cartas; custo de mana ausente em ${d.curveUnknown} conhecidas. Dados faltantes não contam como mana zero.`});
        const overview=root.createDiv({cls:'miau-decks-analysis-panels'});const colorPanel=overview.createDiv({cls:'miau-decks-analysis-panel'}),manaPanel=overview.createDiv({cls:'miau-decks-analysis-panel'});colorPanel.createEl('h3',{text:'Distribuição de cores'});colorPanel.createEl('p',{cls:'miau-decks-analysis-note',text:'Identidade de cor: cartas multicoloridas formam um único grupo. Terrenos são separados.'});const bars=colorPanel.createDiv({cls:'miau-decks-color-bars'});const max=Math.max(1,...Object.values(d.colors));for(const [k,label] of COLOR_GROUPS){if(!d.colors[k])continue;const row=bars.createDiv({cls:'miau-decks-color-row'});row.createDiv({text:label});const track=row.createDiv({cls:'miau-decks-color-track'});const bar=track.createDiv({cls:'miau-decks-color-fill',attr:{'data-color':k}});bar.style.width=(d.colors[k]/max*100)+'%';row.createDiv({cls:'miau-decks-color-count',text:`${d.colors[k]} · ${Math.round(d.colors[k]/Math.max(1,d.total)*100)}%`});}
        const heading=manaPanel.createDiv({cls:'miau-decks-curve-title'});heading.createEl('h3',{text:'Curva de mana'});const toggle=heading.createEl('button',{text:this.detailed?'Ver total':'Detalhar por cor',attr:{'aria-pressed':String(this.detailed)}});toggle.onclick=()=>{this.detailed=!this.detailed;this.render();};manaPanel.createEl('p',{cls:'miau-decks-analysis-note',text:'Terrenos excluídos. Quantidades por valor de mana, a partir de zero; 7+ agrupa custos maiores.'});
        if(!d.manaCount){manaPanel.createDiv({cls:'miau-decks-empty',text:'Nenhum custo de mana conhecido ainda.'});return;}
        const chart=manaPanel.createDiv({cls:'miau-decks-mana-chart',attr:{role:'img','aria-label':d.curve.map((v,i)=>`${i===7?'7+':i}: ${v.total} cartas`).join('; ')}});const peak=Math.max(1,...d.curve.map(v=>v.total));for(const [i,v] of d.curve.entries()){const col=chart.createDiv({cls:'miau-decks-mana-col'});const graph=col.createDiv({cls:'miau-decks-mana-track'});const tot=graph.createDiv({cls:'miau-decks-mana-stack'});tot.style.height=(v.total/peak*100)+'%';tot.createSpan({cls:'miau-decks-mana-number',text:String(v.total)});if(this.detailed){for(const [k,label] of COLOR_GROUPS){const n=v.groups[k]||0;if(!n)continue;const seg=tot.createDiv({cls:'miau-decks-mana-segment',attr:{'data-color':k,title:`${label}: ${n}`}});seg.style.height=n/v.total*100+'%';if(n>=2)seg.createSpan({text:String(n)});}}else if(v.total){const seg=tot.createDiv({cls:'miau-decks-mana-segment',attr:{'data-color':'total'}});seg.style.height='100%';}col.createDiv({cls:'miau-decks-mana-label',text:i===7?'7+':String(i)});}
        if(this.detailed){const legend=manaPanel.createDiv({cls:'miau-decks-analysis-legend'});for(const [k,label] of COLOR_GROUPS)if(d.curve.some(v=>v.groups[k])){const box=legend.createDiv();box.createSpan({cls:'miau-decks-color-key',attr:{'data-color':k}});box.createSpan({text:label});}}
    }
    renderRoles(root,d){
        root.createEl('p',{cls:'miau-decks-analysis-note',text:'Clique na função para ver as cartas. Arraste uma carta sobre outra função para mover e salvar neste deck; as demais funções permanecem.'});
        const groups=d.roles?.groups||{};const max=Math.max(1,...Object.values(groups).map(v=>v.count));
        if(!this.roleKey||!groups[this.roleKey])this.roleKey=ROLE_GROUPS.find(([k])=>groups[k]?.count)?.[0]||ROLE_GROUPS[0][0];
        const layout=root.createDiv({cls:'miau-decks-role-layout'});
        const panel=layout.createDiv({cls:'miau-decks-analysis-panel'});panel.createEl('h3',{text:'Funções das cartas'});const bars=panel.createDiv({cls:'miau-decks-role-bar-grid'});
        for(const [k,label] of ROLE_GROUPS){const group=groups[k];if(!group)continue;const b=bars.createEl('button',{cls:'miau-decks-role-bar-button',attr:{type:'button','aria-pressed':String(this.roleKey===k),'aria-label':`${label}: ${group.count} cartas`}});b.createSpan({cls:'miau-decks-role-title',text:label});const track=b.createSpan({cls:'miau-decks-role-track'});const bar=track.createSpan({cls:'miau-decks-role-fill'});bar.style.width=(group.count/max*100)+'%';b.createSpan({cls:'miau-decks-role-count',text:String(group.count)});b.onclick=()=>{this.roleKey=k;this.rolePage=0;this.render();};
            if(ROLE_KEYS.has(k)){b.ondragover=e=>{if(this.drag&&this.drag.from!==k&&!this.saving){e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';b.classList.add('miau-decks-role-drop');}};b.ondragleave=()=>b.classList.remove('miau-decks-role-drop');b.ondrop=async e=>{e.preventDefault();b.classList.remove('miau-decks-role-drop');const item=this.drag;this.drag=null;if(!item||this.saving)return;const info=this.getCard(item.key);if(!info)return;const next=moveRole(info.row,info.card,item.from,k);if(next!==null)await this.commitRole(item.key,next,k);};}
        }
        const detail=layout.createDiv({cls:'miau-decks-analysis-panel miau-decks-role-detail'});const selected=groups[this.roleKey]||{count:0,cards:[]};const label=ROLE_GROUPS.find(([k])=>k===this.roleKey)?.[1]||'';detail.createEl('h3',{text:`${label} · ${selected.count} cópias`});if(AUTO_ONLY_ROLE_KEYS.has(this.roleKey))detail.createEl('p',{cls:'miau-decks-analysis-note',text:'Categoria automática. Edição e arraste indisponíveis nesta versão.'});
        const cards=[...selected.cards].sort((a,b)=>a.name.localeCompare(b.name)),pageSize=12,pages=Math.max(1,Math.ceil(cards.length/pageSize));this.rolePage=Math.max(0,Math.min(this.rolePage,pages-1));const page=detail.createDiv({cls:'miau-decks-role-page'});
        if(!cards.length)page.createDiv({cls:'miau-decks-analysis-note',text:'Nenhuma carta identificada nesta função.'});
        else {const list=page.createEl('ul',{cls:'miau-decks-role-list'});for(const c of cards.slice(this.rolePage*pageSize,(this.rolePage+1)*pageSize)){const li=list.createEl('li');const nameButton=li.createEl('button',{cls:'miau-decks-role-card',text:`${c.count}× ${c.name}`,attr:{type:'button','aria-label':'Ver carta '+c.name}});nameButton.onclick=()=>{if(this.closed||this.drag||this.saving||this.roleZoom&&!this.roleZoom.closed)return;const live=this.getCard(c.key);if(!live)return;this.roleZoom=openCardZoom(this.app,live.card||{name:live.row.name},live.row,nameButton,null,null,true);};if(c.manual)li.createSpan({cls:'miau-decks-role-manual',text:'Manual'});if(this.roleKey!=='land'&&!AUTO_ONLY_ROLE_KEYS.has(this.roleKey)){const info=this.getCard(c.key);const manualCompatible=info&&!assignedRoles(info.row,info.card).some(k=>AUTO_ONLY_ROLE_KEYS.has(k));if(manualCompatible){li.setAttribute('draggable','true');li.setAttribute('title','Arraste para mover a carta a outra função');li.ondragstart=e=>{if(this.saving){e.preventDefault();return;}this.drag={key:c.key,from:this.roleKey};if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',c.name);}};li.ondragend=()=>{this.drag=null;for(const el of root.querySelectorAll('.miau-decks-role-drop'))el.classList.remove('miau-decks-role-drop');};}else li.setAttribute('title','Arrastar indisponível enquanto houver funções exclusivamente automáticas');const edit=li.createEl('button',{cls:'miau-decks-role-edit',text:'Editar',attr:{'aria-label':'Editar funções de '+c.name}});edit.onclick=()=>{const info=this.getCard(c.key);if(info&&!this.saving)new CardRolesModal(this.app,info.row,info.card,value=>this.commitRole(c.key,value,this.roleKey)).open();};}}}
        if(pages>1){const nav=detail.createDiv({cls:'miau-decks-role-pagination'});const prev=nav.createEl('button',{text:'Anterior'});prev.disabled=this.rolePage===0;prev.onclick=()=>{this.rolePage--;this.render();};nav.createSpan({text:`Página ${this.rolePage+1} / ${pages}`});const next=nav.createEl('button',{text:'Próxima'});next.disabled=this.rolePage===pages-1;next.onclick=()=>{this.rolePage++;this.render();};}
        if(d.roles?.manual)root.createEl('p',{cls:'miau-decks-analysis-note',text:`Funções personalizadas de ${d.roles.manual} cópias.`});
    }
    async commitRole(key,value,focus){if(this.saving||this.closed)return;this.saving=true;try{await this.saveRoles(key,value);this.roleKey=focus;this.rolePage=0;new S.Notice('Funções salvas neste deck.');}catch(e){new S.Notice('Não foi possível salvar as funções.');}finally{this.saving=false;if(!this.closed)this.render();}}
    renderGuide(root){
        root.createEl('p',{cls:'miau-decks-analysis-note',text:'Regras locais do Miau Decks sobre o texto Oracle do Scryfall. São sugestões, não tags de uma comunidade. Corrija as exceções em Funções.'});
        const size=10,pages=Math.ceil(ROLE_GROUPS.length/size);this.guidePage=Math.max(0,Math.min(this.guidePage,pages-1));
        const grid=root.createDiv({cls:'miau-decks-rule-guide'});
        for(const [key,label] of ROLE_GROUPS.slice(this.guidePage*size,(this.guidePage+1)*size)){const box=grid.createDiv({cls:'miau-decks-analysis-panel'});box.createEl('h3',{text:label});const [rule,example]=ROLE_GUIDE[key];box.createDiv({text:rule});if(example!=='—')box.createEl('small',{text:'Ex.: '+example});}
        const nav=root.createDiv({cls:'miau-decks-role-pagination'});const prev=nav.createEl('button',{text:'Anterior'});prev.disabled=!this.guidePage;prev.onclick=()=>{this.guidePage--;this.render();};nav.createSpan({text:'Página '+(this.guidePage+1)+' / '+pages});const next=nav.createEl('button',{text:'Próxima'});next.disabled=this.guidePage>=pages-1;next.onclick=()=>{this.guidePage++;this.render();};
    }
    clearImprovements(){this.improvementEpoch++;this.improvementBusy=false;this.improvementResults=null;this.improvementStatus='';this.improvementPage=0;this.improvementSourcePage=0;this.improvementHasMore=false;this.improvementQueryKey='';this.improvementDetail=null;this.cancelAddition();if(this.improvementConfirmation)this.improvementConfirmation.used=true;this.improvementConfirmation=null;}
    renderImprovements(root,d){
        const data=this.getImprovementData?.();
        if(!data){root.createEl('p',{text:'O deck mudou. Reabra a análise.'});return;}
        const ctx=improvementContext(data.rows,data.cache,this.improvementSelection.filter(Boolean));
        const liveQuery=!ctx.error&&improvementQuery(ctx,this.improvementCategory);
        if(this.improvementQueryKey&&this.improvementQueryKey!==liveQuery)this.clearImprovements();
        const layout=root.createDiv({cls:'miau-decks-improvements-layout'});
        const controls=layout.createDiv({cls:'miau-decks-analysis-panel miau-decks-improvements-controls',attr:{role:'region','aria-label':'Comandante e lacunas',tabindex:'0'}});
        const results=layout.createDiv({cls:'miau-decks-analysis-panel'});
        controls.createEl('h3',{text:'Comandante e lacunas'});
        if(data.canUndoSuggestion?.()){const undo=controls.createEl('button',{text:'Desfazer última alteração'});undo.onclick=async()=>{undo.disabled=true;try{await data.undoSuggestion();}finally{if(!this.closed)this.render();}};controls.createEl('small',{text:'Desfazer restaura a lista anterior nesta sessão, inclusive notas e coleção.'});}
        if(this.improvementConfirmation){
            renderCommanderConfirmation(controls,this.improvementConfirmation,()=>{if(this.improvementConfirmBusy)return;this.improvementConfirmation.used=true;this.improvementConfirmation=null;this.render();},async()=>{if(this.improvementConfirmBusy||!this.improvementConfirmation)return;const confirmation=this.improvementConfirmation;this.improvementConfirmBusy=true;this.render();let saved=false;try{saved=await data.saveCommanders(confirmation);}catch(_){}finally{this.improvementConfirmBusy=false;}this.improvementConfirmation=null;if(saved){this.improvementSelection=['',''];this.clearImprovements();}if(!this.closed)this.render();},this.improvementConfirmBusy);
            results.createEl('p',{text:'Confira a alteração de comandante antes de continuar.'});return;
        }
        const declared=data.rows.filter(r=>r.board==='Commander');
        if(!declared.length){
            controls.createEl('p',{cls:'miau-decks-analysis-note',text:'Nenhum comandante marcado. Escolha explicitamente e salve para separar na lista.'});
            const eligible=commanderChoices(data.rows,data.cache);
            for(let i=0;i<2;i++){
                const select=controls.createEl('select',{attr:{'aria-label':i?'Segundo comandante (opcional)':'Comandante'}});
                select.createEl('option',{text:i?'Sem segundo comandante':'Escolher comandante',value:''}).selected=!this.improvementSelection[i];
                for(const row of eligible)select.createEl('option',{text:row.name,value:rowKey(row)}).selected=this.improvementSelection[i]===rowKey(row);
                select.onchange=()=>{this.improvementSelection[i]=select.value;this.clearImprovements();this.render();};
            }
            if(data.prepareCommanders&&data.saveCommanders){const save=controls.createEl('button',{text:'Salvar comandante(s)'});const keys=this.improvementSelection.filter(Boolean);save.disabled=!!planCommanderChange(data.rows,data.cache,keys).error;save.onclick=()=>{const confirmation=data.prepareCommanders(keys);if(confirmation.error){new S.Notice(confirmation.error);return;}this.improvementConfirmation=confirmation;this.render();};}
        }else if(data.openCommanders){
            const edit=controls.createEl('button',{text:'Alterar comandantes'});edit.onclick=()=>data.openCommanders(()=>{this.clearImprovements();this.render();});
        }
        controls.createEl('p',{cls:'miau-decks-analysis-note',text:ctx.error||ctx.leaders.map(c=>c.name).join(' + ')+' · Identidade: '+(ctx.colors.map(k=>COLOR_NAMES[k]).join(', ')||'Incolor')});
        for(const row of (declared.length?declared:data.rows.filter(r=>this.improvementSelection.includes(rowKey(r))))){
            const c=exactCard(row,data.cache);if(!c)continue;
            const box=controls.createDiv({cls:'miau-decks-leader-functions'});box.createEl('strong',{text:c.name+' · funções automáticas'});
            const tags=commanderFunctions(c);box.createEl('small',{text:tags.length?tags.join(' · '):'Nenhuma função reconhecida no texto Oracle.'});
            const href=edhrecCommanderUrl(c);box.createEl('a',{text:href?'Ver no EDHREC':'Abrir EDHREC Recs',href:href||'https://edhrec.com/recs',attr:{target:'_blank',rel:'noopener noreferrer'}});
        }
        const counts=controls.createDiv({cls:'miau-decks-improvements-counts'});
        for(const key of ['ramp','draw','removal','wipe','protect','recursion']){
            const n=d.roles.groups[key].count;counts.createEl('div',{text:ROLE_NAMES[key]+': '+n+(n===0?' (nenhuma identificada)':'')});
        }
        if(d.unknown)controls.createEl('small',{text:'Metadados ausentes: '+d.unknown+' cópia(s).'});
        controls.createEl('p',{cls:'miau-decks-analysis-note',text:'Contagem das funções reconhecidas (inclui ajustes manuais). Zero é um sinal para revisar, não uma meta obrigatória.'});
        const category=controls.createEl('select',{attr:{'aria-label':'Categoria de melhoria'}});
        for(const [k,label] of [['recommended','Recomendadas para este deck'],['all','Todas as categorias'],['strategy','Funções do comandante'],...Object.keys(IMPROVEMENT_ROLES).map(k=>[k,ROLE_NAMES[k]])])category.createEl('option',{text:label,value:k}).selected=this.improvementCategory===k;
        category.onchange=()=>{this.improvementCategory=category.value;this.clearImprovements();this.render();};
        if(this.improvementCategory==='recommended'){
            const items=ctx.recommendations?.items||[];
            if(items.length){const summary=controls.createEl('ul',{cls:'miau-decks-analysis-note miau-decks-improvement-recommendations'});for(const item of items)summary.createEl('li',{text:ROLE_NAMES[item.key]+' · '+item.reason});controls.createEl('small',{text:'Até três funções para orientar esta busca; a ordem prioriza a mecânica ou funções do comandante, depois lacunas e funções presentes. Não é uma análise de sinergia definitiva.'});}
            else controls.createEl('small',{text:'Sem evidência suficiente para recomendar funções específicas. Escolha Todas as categorias ou uma função individual; confirme o comandante para buscar.'});
        }else if(this.improvementCategory==='all')controls.createEl('small',{text:'Uma página do catálogo por consulta, com funções identificadas no texto Oracle. Stax e categorias sem identificação automática continuam para classificação manual.'});
        const budgetBox=controls.createDiv({cls:'miau-decks-improvements-budget'});
        const budgetLabel=budgetBox.createEl('label');const toggle=budgetLabel.createEl('input',{type:'checkbox',attr:{'aria-label':'Limitar preço das sugestões'}});toggle.checked=this.improvementBudget.enabled;budgetLabel.createSpan({text:'Limitar preço'});
        toggle.onchange=()=>{this.improvementBudget.enabled=toggle.checked;this.improvementDetail=null;this.render();if(this.improvementBudget.enabled)this.maybeLoadExchange(data);};
        const exchange=this.improvementBudget.enabled?(data.exchangeStatus?.()||{}):{};
        if(this.improvementBudget.enabled){
        const fields=budgetBox.createDiv({cls:'miau-decks-improvements-budget-fields'});
        const currencyLabel=fields.createEl('label');currencyLabel.createSpan({text:'Moeda'});const currency=currencyLabel.createEl('select',{attr:{'aria-label':'Moeda do teto'}});
        for(const [k,label] of [['USD','USD'],['BRL','R$ estimado']])currency.createEl('option',{text:label,value:k}).selected=this.improvementBudget.currency===k;
        currency.disabled=!this.improvementBudget.enabled;currency.onchange=()=>{this.improvementBudget.currency=currency.value;this.improvementDetail=null;this.render();this.maybeLoadExchange(data);};
        const maxLabel=fields.createEl('label');maxLabel.createSpan({text:'Até'});const max=maxLabel.createEl('input',{type:'text',attr:{'aria-label':'Teto de preço',inputmode:'decimal',placeholder:'Valor máximo'}});max.value=this.improvementBudget.max;max.disabled=!this.improvementBudget.enabled;max.onchange=()=>{this.improvementBudget.max=max.value;this.improvementDetail=null;this.render();};
        if(this.improvementBudget.currency==='BRL'){const rateLabel=fields.createEl('label',{cls:'miau-decks-budget-rate'});rateLabel.createSpan({text:'Cotação: R$ por US$ 1 (manual opcional)'});const rate=rateLabel.createEl('input',{type:'text',attr:{'aria-label':'Cotação R$/US$',inputmode:'decimal',placeholder:'Automática pelo BCB'}});rate.value=this.improvementBudget.rate;rate.onchange=()=>{this.improvementBudget.rate=rate.value;this.improvementDetail=null;this.render();this.maybeLoadExchange(data);};rateLabel.createEl('small',{text:'Se desejar, informe uma taxa manual.'});}
        }
        const budget=improvementBudget(this.improvementBudget,exchange.quote);
        if(this.improvementBudget.currency==='BRL'&&this.improvementBudget.enabled){
            const source=budget.rateSource==='manual'?'Cotação manual: R$ '+budget.rate.toLocaleString('pt-BR',{maximumFractionDigits:4})+' por US$ 1.':budget.rateSource==='official'?'PTAX venda • '+budget.officialDate+' • R$ '+budget.rate.toLocaleString('pt-BR',{maximumFractionDigits:4})+' por US$ 1.':exchange.pending?'Consultando PTAX do Banco Central…':exchange.attemptedToday?'PTAX indisponível hoje. '+(exchange.quote?'Última armazenada: '+exchange.quote.date+' (não usada). ':'')+'Informe uma taxa manual.':exchange.quote?'Última PTAX armazenada: '+exchange.quote.date+' (não usada até atualizar).':'Cotação automática do Banco Central, uma consulta por dia.';
            budgetBox.createEl('small',{cls:'miau-decks-ptax-status',text:source});
        }
        if(this.improvementBudget.enabled)budgetBox.createEl('small',{text:budget.error&&!exchange.pending?budget.error:'Preço normal internacional do Scryfall. R$ é estimativa de câmbio, não preço de lojas brasileiras.'});
        const query=liveQuery;
        const search=controls.createEl('button',{cls:'mod-cta miau-decks-improvements-search',text:this.improvementBusy?'Buscando…':'Buscar melhorias',attr:{type:'button'}});
        search.disabled=!!ctx.error||!query||this.improvementBusy||!!budget.error;
        search.onclick=()=>this.searchImprovements(data,ctx,query);
        if(!ctx.error&&!query)controls.createEl('small',{text:'Nenhuma função confirmada para esta seleção. Escolha Todas as categorias ou uma função específica.'});
        const external=controls.createDiv({cls:'miau-decks-improvements-external'});
        const copy=external.createEl('button',{text:'Copiar lista para EDHREC'});
        copy.disabled=!!ctx.error;
        copy.onclick=async()=>{const live=this.getImprovementData?.();if(!live||live.rows!==data.rows)return;const now=improvementContext(live.rows,live.cache,this.improvementSelection.filter(Boolean));if(now.error)return;const value=improvementDeckText(live.rows,now.leaders);try{await navigator.clipboard.writeText(value);new S.Notice('Lista principal copiada. Informe o comandante no EDHREC.');}catch(_){new S.Notice('Não foi possível copiar. Use a lista original do deck.');}};
        external.createEl('a',{text:'Abrir EDHREC Recs',href:'https://edhrec.com/recs',attr:{target:'_blank',rel:'noopener noreferrer'}});
        external.createEl('a',{text:'Comparar no Moxfield',href:'https://moxfield.com/',attr:{target:'_blank',rel:'noopener noreferrer'}});
        controls.createEl('small',{text:'Você informa o comandante e cola a lista principal manualmente no EDHREC. No Moxfield, compare decks públicos e listas por comandante. Nenhum deck é enviado por estes links.'});
        results.createEl('h3',{text:'Sugestões'});
        results.createEl('p',{cls:'miau-decks-analysis-note',text:'Fonte: Scryfall, funções locais e popularidade geral. Não é um índice de sinergia específico do comandante. Confira o texto da carta.'});
        if(ctx.error){results.createEl('p',{text:ctx.error});return;}
        if(budget.error){results.createEl('p',{text:budget.error});return;}
        if(!this.improvementResults){results.createEl('p',{text:this.improvementStatus||'Escolha uma categoria e clique em Buscar melhorias.'});return;}
        const report={unknown:0,expensive:0};const found=rankImprovements(this.improvementResults,ctx,this.improvementCategory,budget,report),size=6,pages=Math.max(1,Math.ceil(found.length/size));
        this.improvementPage=Math.min(this.improvementPage,pages-1);
        results.createEl('p',{cls:'miau-decks-analysis-note',text:found.length?found.length+' alternativas em '+this.improvementSourcePage+' página(s) consultada(s). Nenhuma carta será incluída automaticamente.':'Nenhuma alternativa confirmada nas páginas consultadas.'});
        if(budget.active)results.createEl('small',{cls:'miau-decks-improvements-budget-report',text:report.expensive+' acima do teto · '+report.unknown+' sem preço normal excluída(s) nas páginas consultadas.'});
        if(this.improvementStatus)results.createEl('p',{text:this.improvementStatus});
        const grid=results.createDiv({cls:'miau-decks-improvements-grid'});
        for(const {card,reason,evidence} of found.slice(this.improvementPage*size,(this.improvementPage+1)*size)){
            const tile=grid.createDiv({cls:'miau-decks-improvements-card'});
            const src=safeUrl(artUrl(card,'small')||artUrl(card,'normal'),['cards.scryfall.io','c1.scryfall.com']);
            const open=tile.createEl('button',{cls:'miau-decks-improvements-open',attr:{type:'button','aria-label':'Ver detalhes de '+card.name}});if(src)open.createEl('img',{attr:{src,alt:card.name,loading:'lazy'}});else open.createSpan({text:'Ver carta'});open.onclick=()=>{this.cancelAddition();this.improvementDetail=card;this.render();};
            const info=tile.createDiv();const title=info.createEl('button',{cls:'miau-decks-improvements-name',text:card.name});title.onclick=open.onclick;renderSuggestionRoles(info,card);info.createEl('small',{text:reason});if(evidence)info.createEl('small',{text:'Oracle: '+evidence});info.createEl('small',{text:improvementPriceLabel(card,budget.rate)});
            const sf=safeUrl(card.scryfall_uri,['scryfall.com']);if(sf)info.createEl('a',{text:'Conferir no Scryfall',href:sf,attr:{target:'_blank',rel:'noopener noreferrer'}});renderLigaCardLink(info,card);
        }
        if(pages>1){const nav=results.createDiv({cls:'miau-decks-role-pagination'});const prev=nav.createEl('button',{text:'Anterior'});prev.disabled=!this.improvementPage;prev.onclick=()=>{this.improvementPage--;this.render();};nav.createSpan({text:'Página '+(this.improvementPage+1)+' / '+pages});const next=nav.createEl('button',{text:'Próxima'});next.disabled=this.improvementPage===pages-1;next.onclick=()=>{this.improvementPage++;this.render();};}
        if(this.improvementHasMore&&this.improvementSourcePage<5){const more=results.createEl('button',{text:this.improvementBusy?'Carregando…':'Carregar mais sugestões'});more.disabled=this.improvementBusy;more.onclick=()=>this.searchImprovements(data,ctx,query,true);}
        else if(this.improvementHasMore)results.createEl('small',{text:'Limite de 5 páginas por busca atingido. Escolha outra função para uma nova busca.'});
        if(this.improvementDetail&&found.some(x=>x.card.oracle_id===this.improvementDetail.oracle_id))this.renderImprovementDetail(root,this.improvementDetail,budget.rate);
    }
    renderImprovementDetail(root,card,rate){
        for(const child of Array.from(root.children))child.setAttribute('inert','');
        const overlay=root.createDiv({cls:'miau-decks-improvements-detail-overlay'});
        const dialog=overlay.createDiv({cls:'miau-decks-improvements-detail-popup',attr:{role:'dialog','aria-modal':'true','aria-label':'Detalhes de '+card.name}});
        const close=dialog.createEl('button',{text:'Fechar detalhes'});close.disabled=!!this.additionBusy;const done=()=>{if(this.additionBusy)return;this.cancelAddition();this.improvementDetail=null;this.render();};close.onclick=done;dialog.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();done();}};
        dialog.createEl('h3',{text:card.name});
        const body=dialog.createDiv({cls:'miau-decks-improvements-detail-body'});
        const image=visualFaces(null,card,'large')[0];if(image){const preview=body.createEl('button',{cls:'miau-decks-improvements-image-zoom',attr:{type:'button','aria-label':'Ampliar '+card.name}});preview.createEl('img',{attr:{src:image.url,alt:image.name}});preview.onclick=()=>openCardZoom(this.app,card,null,preview,null,this.getImprovementData?.()?.previewArts);}
        const info=body.createDiv();info.createEl('p',{text:card.type_line||''});renderSuggestionRoles(info,card);info.createEl('p',{cls:'miau-decks-oracle',text:oracleText(card)||'Texto Oracle indisponível.'});info.createEl('p',{text:improvementPriceLabel(card,rate)});
        const sf=safeUrl(card.scryfall_uri,['scryfall.com']);if(sf)info.createEl('a',{text:'Conferir no Scryfall',href:sf,attr:{target:'_blank',rel:'noopener noreferrer'}});renderLigaCardLink(info,card);
        this.renderSuggestionAddition(dialog,card);
        close.focus?.();
    }
    cancelAddition(){if(this.additionState?.confirmation)this.additionState.confirmation.used=true;this.additionState=null;}
    cancelSuggestionFlow(){this.cancelAddition();this.render();}
    beginSuggestionAddition(card){
        const live=this.getImprovementData?.();if(!live)return false;
        const forceSwap=this.forceSwap===true,fresh=planSuggestionAddition(live.rows,live.cache,card,null,forceSwap);
        if(fresh.error){new S.Notice(fresh.error);return false;}
        this.additionState={rows:live.rows,snapshot:snapshotRows(live.rows),card,query:'',page:0,removeKey:null,confirmation:null};
        if(!fresh.needsSwap){const prepared=live.prepareAddition(card,null,forceSwap);if(prepared.error||prepared.needsSwap){this.cancelAddition();new S.Notice(prepared.error||'Revise a seleção.');return false;}this.additionState.confirmation=prepared;}
        return true;
    }
    renderSuggestionAddition(dialog,card){
        const data=this.getImprovementData?.();if(!data?.prepareAddition||!data.saveAddition)return;
        const box=dialog.createDiv({cls:'miau-decks-suggestion-addition'});
        const forceSwap=this.forceSwap===true,initial=planSuggestionAddition(data.rows,data.cache,card,null,forceSwap);
        if(!this.additionState){
            const add=box.createEl('button',{text:forceSwap?'Trocar por outra carta':'Adicionar ao deck'});add.disabled=!!initial.error;
            if(initial.error)box.createEl('p',{text:initial.error});
            else box.createEl('p',{text:initial.needsSwap?initial.total+'/100 cartas. Escolha uma carta do deck principal para trocar.':initial.total+'/100 cartas. A inclusão exige confirmação.'});
            add.onclick=()=>{if(this.beginSuggestionAddition(card))this.render();};
            if(data.addConsidering){const consider=box.createEl('button',{text:'Guardar para avaliar',attr:{type:'button'}});
                consider.disabled=data.rows.some(r=>cardAliases(card).includes(canon(r.name))||exactCard(r,data.cache)?.oracle_id===card.oracle_id);
                consider.onclick=async()=>{consider.disabled=true;if(await data.addConsidering(card)){if(!this.closed)this.render();}else if(consider.isConnected)consider.disabled=false;};}
            return;
        }
        const state=this.additionState;
        if(state.card!==card||state.rows!==data.rows||snapshotRows(data.rows)!==state.snapshot){box.createEl('p',{text:'A lista mudou. Cancele e escolha novamente.'});box.createEl('button',{text:'Cancelar inclusão/troca'}).onclick=()=>{this.cancelSuggestionFlow();};return;}
        if(state.confirmation){
            const plan=state.confirmation.plan;
            box.createEl('strong',{text:plan.remove?'Confirmar troca de uma carta':'Confirmar inclusão de uma carta'});
            if(plan.remove)box.createEl('p',{text:'Sai: 1× '+plan.remove.name+(plan.remove.count>1?' (restam '+(plan.remove.count-1)+')':'' )});
            box.createEl('p',{text:'Entra: 1× '+card.name+' · não marcada como possuída'});
            const cancel=box.createEl('button',{text:'Cancelar inclusão/troca'});cancel.disabled=!!this.additionBusy;cancel.onclick=()=>{if(this.additionBusy)return;this.cancelSuggestionFlow();};
            const confirm=box.createEl('button',{text:this.additionBusy?'Salvando…':plan.remove?'Confirmar troca':'Confirmar inclusão'});confirm.disabled=!!this.additionBusy;
            confirm.onclick=async()=>{if(this.additionBusy||state.confirmation.used)return;this.additionBusy=true;this.render();let success=false;try{success=await data.saveAddition(state.confirmation);}catch(_){}finally{this.additionBusy=false;}this.cancelAddition();if(success){this.improvementDetail=null;this.onAdditionSaved?.();}if(!this.closed)this.render();};return;
        }
        if(initial.error||!initial.needsSwap){box.createEl('p',{text:initial.error||'A quantidade mudou. Reabra a inclusão.'});box.createEl('button',{text:'Cancelar inclusão/troca'}).onclick=()=>{this.cancelSuggestionFlow();};return;}
        box.createEl('strong',{text:'Qual carta sai?'});box.createEl('small',{text:'Primeiro aparecem as cartas com função semelhante. Nenhuma é escolhida automaticamente.'});
        const input=box.createEl('input',{type:'search',attr:{'aria-label':'Pesquisar carta para retirar',placeholder:'Pesquisar no deck principal'}});input.value=state.query;
        const list=box.createDiv({cls:'miau-decks-suggestion-swap-list'});
        const renderChoices=()=>{
            list.empty();const filtered=initial.choices.filter(x=>canon(x.row.name).includes(canon(state.query))),size=6,pages=Math.max(1,Math.ceil(filtered.length/size));state.page=Math.min(state.page,pages-1);
            for(const item of filtered.slice(state.page*size,(state.page+1)*size)){
                const b=list.createEl('div',{cls:'miau-decks-swap-card'}),cached=data.cache.get(canon(item.row.name)),faces=visualFaces(item.row,cached,'small').filter(f=>artImage(f.url));
                const choose=b.createEl('button',{cls:'miau-decks-suggestion-swap-choice',text:item.row.name+' · '+item.row.count+'× · '+(cached?.type_line||'Deck principal')+(item.shared.length?' · mesma função: '+item.shared.map(k=>ROLE_NAMES[k]).join(', '):''),attr:{'aria-pressed':String(state.removeKey===item.key)}});choose.dataset.swapKey=item.key;choose.onclick=()=>{state.removeKey=item.key;renderChoices();for(const button of list.querySelectorAll('.miau-decks-suggestion-swap-choice'))if(button.dataset.swapKey===item.key)button.focus?.();};
                const view=b.createEl('button',{cls:'miau-decks-swap-preview',attr:{'aria-label':'Ampliar '+item.row.name}});
                if(faces[0]?.url)view.createEl('img',{attr:{src:faces[0].url,alt:item.row.name,loading:'lazy'}});else view.setText('Sem imagem');
                view.onclick=()=>openCardZoom(this.app,cached||{name:item.row.name},item.row,view,null,data.previewArts);
            }
            if(!filtered.length)list.createEl('p',{text:'Nenhuma carta corresponde à pesquisa.'});
            if(pages>1){const nav=list.createDiv({cls:'miau-decks-role-pagination'});const prev=nav.createEl('button',{text:'Anterior'});prev.disabled=!state.page;prev.onclick=()=>{state.page--;renderChoices();};nav.createSpan({text:'Página '+(state.page+1)+' / '+pages});const next=nav.createEl('button',{text:'Próxima'});next.disabled=state.page>=pages-1;next.onclick=()=>{state.page++;renderChoices();};}
            const selected=initial.choices.find(x=>x.key===state.removeKey);if(selected)list.createEl('p',{text:'Prévia: sai 1× '+selected.row.name+' · entra 1× '+card.name});
            const review=list.createEl('button',{text:'Revisar troca'});review.disabled=!selected;review.onclick=()=>{const live=this.getImprovementData?.();if(!live||live.rows!==state.rows||snapshotRows(live.rows)!==state.snapshot){new S.Notice('O deck mudou. Escolha novamente.');return;}const prepared=live.prepareAddition(card,state.removeKey,forceSwap);if(prepared.error||prepared.needsSwap){new S.Notice(prepared.error||'Escolha uma carta.');return;}state.confirmation=prepared;this.render();};
        };
        input.oninput=()=>{state.query=input.value;state.page=0;renderChoices();};renderChoices();
        box.createEl('button',{text:'Cancelar inclusão/troca'}).onclick=()=>{this.cancelSuggestionFlow();};
    }
    async maybeLoadExchange(data){
        if(this.closed||this.improvementBudget.currency!=='BRL'||!this.improvementBudget.enabled||validManualRate(this.improvementBudget.rate)!==null||!data.refreshExchange)return;
        const pending=data.refreshExchange();if(!this.closed)this.render();try{await pending;}catch(_){}if(!this.closed&&this.section==='improvements'&&this.improvementBudget.enabled&&this.improvementBudget.currency==='BRL')this.render();
    }
    async searchImprovements(data,ctx,query,more=false){
        if(!query||query!==improvementQuery(ctx,this.improvementCategory)||ctx.error||this.improvementBusy||this.closed)return;
        if(more&&(!this.improvementHasMore||this.improvementSourcePage>=5||this.improvementQueryKey!==query))return;
        const page=more?this.improvementSourcePage+1:1,key=query+'|'+page;
        const epoch=++this.improvementEpoch;this.improvementBusy=true;this.improvementStatus=more?'Carregando mais…':'Buscando…';
        if(!more){this.improvementResults=null;this.improvementPage=0;this.improvementSourcePage=0;this.improvementHasMore=false;this.improvementQueryKey=query;}this.render();
        try{
            const cached=data.results.get(key);let cards,hasMore=false;
            if(cached&&Date.now()-cached.at<15*60*1000){cards=cached.cards;hasMore=cached.hasMore===true;}
            else{
                try{const response=await data.request({url:API+'/cards/search?q='+encodeURIComponent(query)+'&unique=cards&order=edhrec&page='+page});if(!Array.isArray(response?.data))throw Error('Resposta inválida');cards=response.data.slice(0,175);hasMore=response.has_more===true;}
                catch(e){if(e.status!==404)throw e;cards=[];}
                data.results.delete(key);data.results.set(key,{at:Date.now(),cards,hasMore});while(data.results.size>12)data.results.delete(data.results.keys().next().value);
            }
            const live=this.getImprovementData?.();
            if(this.closed||epoch!==this.improvementEpoch||!live)return;
            const now=improvementContext(live.rows,live.cache,this.improvementSelection.filter(Boolean));
            if(now.error||improvementQuery(now,this.improvementCategory)!==query){this.clearImprovements();if(!this.closed)this.render();return;}
            ctx=now;
            const budget=improvementBudget(this.improvementBudget,live.exchangeStatus?.()?.quote),previous=new Set(more?rankImprovements(this.improvementResults||[],ctx,this.improvementCategory,budget).map(x=>x.card.oracle_id):[]);
            this.improvementResults=more?[...(this.improvementResults||[]),...cards]:cards;this.improvementSourcePage=page;this.improvementHasMore=hasMore;this.improvementStatus=more?'Mais uma página consultada.':'';
            if(more){const ranked=rankImprovements(this.improvementResults,ctx,this.improvementCategory,budget),firstNew=ranked.findIndex(x=>!previous.has(x.card.oracle_id));if(firstNew>=0){this.improvementPage=Math.floor(firstNew/6);this.improvementStatus=ranked.filter(x=>!previous.has(x.card.oracle_id)).length+' novas alternativas nesta página consultada.';}else this.improvementStatus='Página adicional consultada; nenhuma nova alternativa passou pelos filtros.';}
        }catch(e){if(!this.closed&&epoch===this.improvementEpoch)this.improvementStatus=e.status===429||e.status===403?'Limite temporário do Scryfall. Aguarde e tente novamente.':'Não foi possível buscar melhorias. Tente novamente.';}
        finally{if(!this.closed&&epoch===this.improvementEpoch){this.improvementBusy=false;this.render();}}
    }
    onClose(){this.closed=true;if(this.roleZoom&&!this.roleZoom.closed)this.roleZoom.close();this.clearImprovements();this.drag=null;this.contentEl.empty();}
}
class LooseCardAdditionModal extends DeckAnalysisModal {
    constructor(app,parent,epoch,deck,card,forceSwap,trigger){
        const view=parent.view,rows=deck.cards,deckName=deck.name;
        const current=()=>parent.current(epoch)&&view.plugin.getActiveDeck()===deck&&deck.name===deckName&&view.deck===rows&&deck.cards===rows;
        super(app,()=>({}),()=>null,async()=>{},()=>current()?{rows,cache:view.cache,prepareAddition:(candidate,removeKey,swap)=>current()?view.prepareSuggestionAddition(deck,candidate,removeKey,swap):{error:'O deck ou a busca mudou.'},saveAddition:confirmation=>current()?view.saveSuggestionAddition(confirmation):false,previewArts:(...args)=>view.previewArts(...args)}:null);
        this.parent=parent;this.searchEpoch=epoch;this.deckName=deckName;this.card=card;this.forceSwap=forceSwap;this.trigger=trigger;this.contextCurrent=current;
    }
    onOpen(){
        const hostClose=this.close.bind(this);this.close=()=>{if(!this.additionBusy)hostClose();};
        this.contentEl.onkeydown=e=>{if(e.key==='Escape'&&this.additionBusy){e.preventDefault();e.stopPropagation?.();}};
        this.modalEl?.addEventListener('cancel',e=>{if(this.additionBusy)e.preventDefault();});
        this.beginSuggestionAddition(this.card);this.render();
    }
    render(){
        if(this.closed)return;
        const root=this.contentEl;root.empty();root.addClass('miau-decks-analysis');root.addClass('miau-decks-loose-addition');(this.modalEl??root.closest('.modal'))?.addClass('miau-decks-loose-addition-shell');
        root.createEl('h2',{text:this.forceSwap?'Trocar por outra carta':'Adicionar ao deck'});
        root.createEl('p',{text:this.card.name+' · Deck ativo: '+this.deckName});
        renderLigaCardLink(root,this.card);
        const close=root.createEl('button',{text:'Cancelar',attr:{type:'button'}});close.disabled=!!this.additionBusy;close.onclick=()=>this.close();
        if(!this.contextCurrent()){root.createEl('p',{text:'O deck ou a busca mudou. Volte e escolha novamente.'});return;}
        this.renderSuggestionAddition(root,this.card);
    }
    cancelSuggestionFlow(){this.cancelAddition();this.close();}
    onAdditionSaved(){if(this.parent.current(this.searchEpoch)){this.parent.detail.querySelector('.miau-decks-loose-add-controls')?.remove();this.parent.renderAdditionActions(this.card,this.searchEpoch);}this.close();}
    onClose(){super.onClose();if(this.parent.additionModal===this)this.parent.additionModal=null;if(this.trigger?.isConnected)this.trigger.focus?.();else if(this.parent.current(this.searchEpoch))this.parent.detail.focus?.();}
}

class CommanderSelectionModal extends S.Modal {
    constructor(app,rows,cache,row,prepare,onSave){super(app);this.rows=rows;this.cache=cache;this.prepare=prepare;this.onSave=onSave;const declared=rows.filter(r=>r.board==='Commander').map(rowKey);this.keys=row&&row.board!=='Commander'?[rowKey(row),'']: [declared[0]||'',declared[1]||''];this.busy=false;this.confirmation=null;this.closed=false;this.error='';}
    onOpen(){this.render();}
    render(){
        const root=this.contentEl;root.empty();root.addClass('miau-decks-commander-editor');
        root.createEl('h2',{text:'Definir comandante(s)'});
        if(this.confirmation){
            renderCommanderConfirmation(root,this.confirmation,()=>{if(this.busy)return;this.confirmation.used=true;this.confirmation=null;this.render();},()=>this.commit(),this.busy);return;
        }
        root.createEl('p',{text:'Escolha uma ou duas cartas legais. Comandantes substituídos voltam para o deck principal, sem apagar suas anotações.'});
        if(this.error)root.createEl('p',{text:this.error});
        const choices=commanderChoices(this.rows,this.cache);
        for(let i=0;i<2;i++){
            const select=root.createEl('select',{attr:{'aria-label':i?'Segundo comandante (opcional)':'Comandante'}});
            select.createEl('option',{text:i?'Sem segundo comandante':'Escolher comandante',value:''}).selected=!this.keys[i];
            for(const row of choices)select.createEl('option',{text:row.name,value:rowKey(row)}).selected=this.keys[i]===rowKey(row);
            select.onchange=()=>{this.keys[i]=select.value;this.render();};
        }
        const plan=planCommanderChange(this.rows,this.cache,this.keys.filter(Boolean));
        root.createEl('p',{cls:'miau-decks-analysis-note',text:plan.error||'Comandante(s): '+plan.selected.map(r=>r.name).join(' + ')});
        const actions=root.createDiv({cls:'miau-decks-commander-actions'});
        actions.createEl('button',{text:'Cancelar'}).onclick=()=>this.close();
        if(this.rows.some(r=>r.board==='Commander')){const clear=actions.createEl('button',{text:'Remover marcação'});clear.onclick=()=>this.stage([],true);}
        const save=actions.createEl('button',{text:'Salvar comandante(s)'});save.disabled=!!plan.error||this.busy;
        save.onclick=()=>this.stage(this.keys.filter(Boolean));
    }
    stage(keys,allowEmpty=false){if(this.busy||this.closed)return;const result=this.prepare(keys,allowEmpty);this.error=result.error||'';if(!result.error)this.confirmation=result;this.render();}
    async commit(){if(this.busy||this.closed||!this.confirmation)return;this.busy=true;this.render();const confirmation=this.confirmation;try{if(await this.onSave(confirmation)){if(!this.closed)this.close();return;}}catch(_){}finally{this.busy=false;}if(!this.closed){this.confirmation=null;this.error='A alteração não foi salva. Revise a seleção.';this.render();}}
    onClose(){this.closed=true;if(this.confirmation)this.confirmation.used=true;this.contentEl.empty();}
}
class CardRolesModal extends S.Modal {
    constructor(app,row,card,onSave){super(app);this.row=row;this.card=card;this.onSave=onSave;}
    onOpen(){const root=this.contentEl;root.empty();root.addClass('miau-decks-role-editor');root.createEl('h2',{text:'Funções · '+this.row.name});root.createEl('p',{cls:'miau-decks-analysis-note',text:'Marque todas as funções que esta carta cumpre no seu deck. As sugestões automáticas podem estar incompletas.'});const inferred=assignedRoles(this.row,this.card);if(inferred.some(k=>AUTO_ONLY_ROLE_KEYS.has(k))){root.createEl('p',{cls:'miau-decks-analysis-note',text:'Evasão, controle de combate, fortalecimento, cópia, cartas adversárias e seleção são categorias automáticas por enquanto. Para preservar essas funções, mantenha o modo automático. A seleção manual substitui todas as sugestões.'});}const set=new Set(inferred.filter(k=>ROLE_KEYS.has(k)));const choices=root.createDiv({cls:'miau-decks-role-choices'});for(const [key,label] of ROLE_DEFS){const lab=choices.createEl('label');const box=lab.createEl('input',{type:'checkbox',attr:{'aria-label':label}});box.checked=set.has(key);box.onchange=()=>box.checked?set.add(key):set.delete(key);lab.createSpan({text:label});}new S.Setting(root).addButton(b=>b.setButtonText('Usar automático').onClick(async()=>{await this.onSave(null);this.close();})).addButton(b=>b.setButtonText('Cancelar').onClick(()=>this.close())).addButton(b=>b.setButtonText('Salvar').setCta().onClick(async()=>{await this.onSave([...set]);this.close();}));}
    onClose(){this.contentEl.empty();}
}
class CardZoomModal extends S.Modal {
    constructor(app,card,row=null,trigger=null,onViewDetails=null,onArts=null,showRules=false){super(app);this.showRules=showRules;this.card=card;this.row=row;this.trigger=trigger;this.onViewDetails=onViewDetails;this.onArts=onArts;this.closed=false;this.artsModal=null;}
    onOpen(){
        const root=this.contentEl;root.empty();root.addClass('miau-decks-zoom-modal');root.createEl('h2',{text:this.card.name});if(this.showRules)this.configureDismissal?.({label:'Fechar visualização',canDismiss:()=>true});
        if(this.row&&this.trigger?.classList?.contains('miau-decks-stack-card'))root.createEl('p',{cls:'miau-decks-stack-zoom-meta',text:this.row.count+'× · Tenho '+owned(this.row)+'/'+this.row.count+(this.row.note?' · Comentário disponível na ficha':'')});
        const faces=visualFaces(this.row,this.card,'large'),images=[];
        for(const f of faces){const image=root.createEl('img',{attr:{alt:f.name,src:f.url}});attachArtworkCopy(image,f.url);images.push({image,face:f});}
        if(!faces.length)root.createEl('p',{text:'Imagem indisponível.'});
        if(this.showRules){const rules=root.createDiv({cls:'miau-decks-zoom-rules'});const parts=Array.isArray(this.card.card_faces)&&this.card.card_faces.length?this.card.card_faces:[this.card];for(const part of parts){if(parts.length>1&&part.name)rules.createEl('h3',{text:part.name});const type=[part.mana_cost,part.type_line].filter(Boolean).join(' · ');if(type)rules.createEl('p',{text:type});rules.createEl('p',{cls:'miau-decks-zoom-oracle',text:part.oracle_text||'Texto da carta indisponível.'});}}
        const links=root.createDiv({cls:'miau-decks-zoom-links',attr:{role:'group','aria-label':'Ações da carta'}});
        for(const [i,{image,face}] of images.entries()){const copy=links.createEl('button',{text:images.length>1?(i?'Copiar verso':'Copiar frente'):'Copiar imagem',attr:{type:'button','aria-label':'Copiar imagem de '+face.name}});copy.onclick=()=>copyDisplayedArtwork(image,face.url);}
        if(typeof this.onArts==='function'&&confirmedPrintSearch(this.card)){
            const arts=links.createEl('button',{text:'Outras artes',attr:{type:'button'}});
            arts.onclick=()=>{if(this.closed||!arts.isConnected)return;const gallery=this.onArts(this.card,arts,this,()=>!this.closed&&root.isConnected&&(typeof this.modalEl?.open!=='boolean'||this.modalEl.open));if(gallery)this.artsModal=gallery;};
        }
        if(this.onViewDetails)links.createEl('button',{text:'Ver ficha',attr:{type:'button'}}).onclick=()=>{const action=this.onViewDetails;this.close();action();};
        links.createEl('button',{text:'Fechar visualização',attr:{type:'button'}}).onclick=()=>this.close();
        renderLigaCardLink(links,this.card);
    }
    onClose(){this.closed=true;this.artsModal?.close();this.artsModal=null;this.contentEl.empty();if(this.trigger?.isConnected)this.trigger.focus?.();}
}
class RemoveCardModal extends S.Modal {
    constructor(app,deckName,row,onConfirm,trigger,restoreFocus=null){super(app);this.deckName=deckName;this.row=row;this.onConfirm=onConfirm;this.trigger=trigger;this.restoreFocus=restoreFocus;this.count=row.count;this.saving=false;}
    onOpen(){
        const root=this.contentEl;root.empty();root.addClass('miau-decks-remove-card');root.createEl('h2',{text:this.row.board==='Considering'?'Remover da avaliação':'Remover do deck'});
        root.createEl('p',{text:this.row.name+' · '+this.deckName+' · '+(this.row.board==='Considering'?'Em avaliação':this.row.board==='Sideboard'?'Sideboard':'Deck principal')+' · '+this.count+' cópia(s)'});
        let amount=1;
        if(this.count>1){
            const label=root.createEl('label',{text:'Quantidade a remover'});
            const select=label.createEl('select',{attr:{'aria-label':'Quantidade a remover'}});
            select.createEl('option',{text:'Uma cópia',value:'1'});select.createEl('option',{text:'Todas as '+this.count+' cópias',value:String(this.count)});
            select.onchange=()=>{amount=Number(select.value);message.setText('Confirme a remoção de '+amount+' cópia(s).');};
        }
        const message=root.createEl('p',{text:'Confirme a remoção de 1 cópia.',attr:{role:'status'}});
        const actions=root.createDiv({cls:'miau-decks-art-actions'});
        const cancel=actions.createEl('button',{text:'Cancelar',attr:{type:'button'}}),confirm=actions.createEl('button',{cls:'miau-decks-danger',text:'Confirmar remoção',attr:{type:'button'}});removeIcon(confirm);
        const hostClose=this.close.bind(this);
        this.close=()=>{if(!this.saving)hostClose();};
        root.onkeydown=e=>{if(e.key==='Escape'&&this.saving){e.preventDefault();e.stopPropagation?.();}};
        this.modalEl?.addEventListener('cancel',e=>{if(this.saving)e.preventDefault();});
        cancel.onclick=()=>this.close();
        confirm.onclick=async()=>{if(this.saving)return;this.saving=true;confirm.disabled=true;cancel.disabled=true;for(const select of root.querySelectorAll('select'))select.disabled=true;let ok=false;try{ok=await this.onConfirm(amount);}catch(_){ok=false;}finally{this.saving=false;}if(ok)this.close();else{message.setText('Remoção não efetuada. Feche e abra novamente.');cancel.disabled=false;}};
        cancel.focus?.();
    }
    onClose(){this.contentEl.empty();if(this.trigger?.isConnected)this.trigger.focus?.();else this.restoreFocus?.();}
}
class BulkRemoveModal extends S.Modal {
    constructor(app,deckName,selected,onConfirm,onDone){super(app);this.deckName=deckName;this.selected=selected;this.onConfirm=onConfirm;this.onDone=onDone;this.saving=false;}
    onOpen(){
        const root=this.contentEl;root.empty();root.addClass('miau-decks-remove-card');root.addClass('miau-decks-bulk-remove-modal');
        root.createEl('h2',{text:'Remover cartas selecionadas'});
        root.createEl('p',{text:'Deck: '+this.deckName+' · Deck principal. Comandantes e Sideboard não serão alterados.'});
        const label=root.createEl('label',{text:'Quantidade por carta'}),select=label.createEl('select',{attr:{'aria-label':'Quantidade por carta'}});
        select.createEl('option',{text:'Todas as cópias selecionadas',value:'all'});
        select.createEl('option',{text:'Uma cópia de cada carta',value:'one'});
        let mode='all';
        const list=root.createEl('ul',{cls:'miau-decks-bulk-removal-list'}),message=root.createEl('p',{attr:{role:'status'}});
        const update=()=>{list.empty();let count=0;for(const row of this.selected){const amount=mode==='one'?1:row.count;count+=amount;list.createEl('li',{text:row.name+' · '+amount+' de '+row.count+' cópia(s)'});}message.setText('Remover '+count+' cópia(s) de '+this.selected.length+' carta(s).');};
        select.onchange=()=>{mode=select.value==='one'?'one':'all';update();};update();
        const actions=root.createDiv({cls:'miau-decks-art-actions'}),cancel=actions.createEl('button',{text:'Cancelar',attr:{type:'button'}}),confirm=actions.createEl('button',{cls:'miau-decks-danger',text:'Confirmar remoção em lote',attr:{type:'button'}});removeIcon(confirm);
        const hostClose=this.close.bind(this);this.close=()=>{if(!this.saving)hostClose();};
        root.onkeydown=e=>{if(e.key==='Escape'&&this.saving){e.preventDefault();e.stopPropagation?.();}};
        this.modalEl?.addEventListener('cancel',e=>{if(this.saving)e.preventDefault();});
        cancel.onclick=()=>this.close();
        confirm.onclick=async()=>{if(this.saving)return;this.saving=true;confirm.disabled=true;cancel.disabled=true;select.disabled=true;let ok=false;try{ok=await this.onConfirm(mode);}catch(_){}finally{this.saving=false;}if(ok)this.close();else{message.setText('Remoção não efetuada. Feche e abra novamente.');cancel.disabled=false;}};
        cancel.focus?.();
    }
    onClose(){this.contentEl.empty();this.onDone?.();}
}
class CardNoteModal extends S.Modal {
    constructor(app,row,onSave){super(app);this.row=row;this.onSave=onSave;}
    onOpen(){const root=this.contentEl;root.empty();root.createEl('h2',{text:'Comentário · '+this.row.name});const ta=root.createEl('textarea',{cls:'miau-decks-note-editor',attr:{placeholder:'Por que escolhi esta carta, possíveis substituições…',maxlength:'4000'}});ta.value=this.row.note||'';ta.focus();new S.Setting(root).addButton(b=>b.setButtonText('Cancelar').onClick(()=>this.close())).addButton(b=>b.setButtonText('Salvar').setCta().onClick(async()=>{await this.onSave(ta.value.trim());this.close();}));}
    onClose(){this.contentEl.empty();}
}
class MiauDecksSettingTab extends obsidian_1.PluginSettingTab {
    constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
    display() {
        const root = this.containerEl;
        root.empty();
        root.createEl('h2', { text: 'Miau Decks' });
        root.createEl('p',{text:'Preços consultados apenas ao clicar em Consultar. Os tokens não são salvos no arquivo do deck.'});
        const config=(provider,title,desc)=>{const field=provider+'Secret';const st=new S.Setting(root).setName(title).setDesc(desc);
            if(S.SecretComponent&&this.app.secretStorage){st.addComponent(el=>new S.SecretComponent(this.app,el).setValue(this.plugin.settings[field]||'').onChange(async v=>{this.plugin.settings[field]=v;this.plugin.secretEpoch++;await this.plugin.saveSettings();}));}
            else {st.addText(t=>{t.inputEl.type='password';t.setPlaceholder('Token desta sessão').onChange(v=>{this.plugin.sessionSecrets[provider]=v.trim();this.plugin.secretEpoch++;});});root.createEl('p',{text:'Obsidian anterior a 1.11.4: o token fica apenas nesta sessão. Atualize para usar o armazenamento de segredos.'});}
        };
        config('myp','Token MYP Cards','Opcional. Sem token, a API permite até 10 consultas por minuto.');
        root.createEl('a',{text:'Solicitar ou gerenciar acesso MYP Cards',href:'https://mypcards.com/acesso-api',attr:{target:'_blank',rel:'noopener noreferrer'}});
        config('reef','Chave ReefAPI (LigaMagic)','Necessária para cotar LigaMagic; cada consulta usa quatro créditos.');
        root.createEl('a',{text:'Gerenciar chave ReefAPI',href:'https://reefapi.com/docs',attr:{target:'_blank',rel:'noopener noreferrer'}});
        new S.Setting(root).setName('Abrir em nova janela por padrão').setDesc('No desktop, abrir Miau Decks separado da janela principal.').addToggle(t=>t.setValue(this.plugin.settings.openInNewWindow).onChange(async v=>{this.plugin.settings.openInNewWindow=v;await this.plugin.saveSettings();}));
        MiauAccount.settings(root, () => MiauAccount.obsidianStorage(this.app.secretStorage), 'obsidian', this.plugin);
        new obsidian_1.Setting(root).setName('Cartas parecidas').addSlider(s => s.setLimits(3, 12, 1).setValue(this.plugin.settings.maxSimilar).setDynamicTooltip().onChange(async (v) => { this.plugin.settings.maxSimilar = v; await this.plugin.saveSettings(); }));
    }
}
class MiauDecksPlugin extends obsidian_1.Plugin {
    constructor() {
        super(...arguments);
        this.settings = {...DEFAULT_SETTINGS};
        this.exchangeQuote=null;this.exchangeAttemptDay='';this.exchangePending=null;
        this.sessionSecrets={};this.secretEpoch=0;this.priceQuotes=Object.create(null);this.pendingPrices=new Map();this.saveQueue=Promise.resolve();this.scryQueue=Promise.resolve();this.scryLast=0;this.scryBlockedUntil=0;
        this.decks = [];
        this.activeDeckId = null;
        this.editorViews = new Set();
    }
    getSecret(provider){const ref=this.settings[provider+'Secret'];return (ref&&this.app.secretStorage?.getSecret(ref))||this.sessionSecrets[provider]||'';}
    scry(args){const run=async()=>{if(Date.now()<this.scryBlockedUntil){const e=Error('Limite temporário');e.status=429;throw e;}const wait=Math.max(0,120-(Date.now()-this.scryLast));if(wait)await new Promise(r=>setTimeout(r,wait));this.scryLast=Date.now();try{return await requestScry(args);}catch(e){if(e.status===429||e.status===403)this.scryBlockedUntil=Date.now()+60000;throw e;}};const task=this.scryQueue.then(run);this.scryQueue=task.catch(()=>{});return task;}
    exchangeStatus(){return {quote:this.exchangeQuote?{...this.exchangeQuote}:null,pending:!!this.exchangePending,attemptedToday:this.exchangeAttemptDay===localDay()};}
    refreshExchange(){
        const day=localDay();
        if(this.exchangePending)return this.exchangePending;
        if(this.exchangeQuote?.fetchedDay===day)return Promise.resolve(this.exchangeQuote);
        if(this.exchangeAttemptDay===day)return Promise.resolve(null);
        this.exchangeAttemptDay=day;
        const task=(async()=>{
            // Persist the daily attempt before connecting. No deck details,
            // credentials or caller-supplied URL are passed to this endpoint.
            try{await this.persistDecks();}catch(_){return null;}
            try{
                let timer;
                const response=await Promise.race([S.requestUrl({url:PTAX_API,method:'GET',headers:{Accept:'application/json'},throw:false}),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),12000);})]).finally(()=>clearTimeout(timer));
                if(response?.status!==200)return null;
                const quote=parsePtaxResponse(response.json??JSON.parse(response.text),day);
                if(!quote)return null;
                this.exchangeQuote=quote;
                try{await this.persistDecks();}catch(_){/* attempt was already saved; quote remains valid this session */}
                return quote;
            }catch(_){return null;}
        })();
        this.exchangePending=task;task.finally(()=>{if(this.exchangePending===task)this.exchangePending=null;});return task;
    }
    async onload() {
        await this.loadSettings();
        this.registerView(VIEW_TYPE, leaf => new MiauDecksView(leaf, this));
        this.addRibbonIcon('layers', 'Miau Decks', () => this.activateView());
        this.addCommand({ id: 'open-miau-decks', name: 'Abrir Miau Decks', callback: () => this.activateView() });
        this.addCommand({ id: 'open-miau-decks-popout', name: 'Abrir Miau Decks em nova janela', callback: () => this.activateView(true) });
        this.addSettingTab(new MiauDecksSettingTab(this.app, this));
    }
    getActiveDeck() { var _a, _b; return (_b = (_a = this.decks.find(d => d.id === this.activeDeckId)) !== null && _a !== void 0 ? _a : this.decks[0]) !== null && _b !== void 0 ? _b : null; }
    deckNameFromImport(text) { return moxfieldDeckId(text)||''; }
    async activateView(popout=this.settings.openInNewWindow){
        const ws=this.app.workspace,wantPopout=!!popout&&!S.Platform?.isMobile;let leaf=ws.getLeavesOfType(VIEW_TYPE)[0]||null;
        if(leaf){if(wantPopout&&!inPopout(leaf,ws)&&typeof ws.moveLeafToPopout==='function'){try{ws.moveLeafToPopout(leaf,{width:1200,height:800});leaf.view?.render?.();}catch(_){new S.Notice('Não foi possível abrir nova janela.');}}ws.revealLeaf(leaf);return;}
        if(wantPopout&&typeof ws.openPopoutLeaf==='function'){try{leaf=ws.openPopoutLeaf({width:1200,height:800});}catch(_){leaf=null;}}
        if(!leaf)leaf=ws.getLeaf('tab');await leaf.setViewState({type:VIEW_TYPE,active:true});ws.revealLeaf(leaf);
    }
    async loadSettings() {
        var _a, _b, _c, _d, _e;
        const raw = (_a = await this.loadData()) !== null && _a !== void 0 ? _a : {};
        this.exchangeQuote=cleanPtax(raw.exchange?.quote);
        this.exchangeAttemptDay=typeof raw.exchange?.attemptedDay==='string'&&raw.exchange.attemptedDay<=localDay()&&/^\d{4}-\d{2}-\d{2}$/.test(raw.exchange.attemptedDay)?raw.exchange.attemptedDay:'';
        this.settings={...DEFAULT_SETTINGS};const settings=raw.settings||{};for(const key of ['mypSecret','reefSecret','maxSimilar','splitRatio','openInNewWindow'])if(Object.prototype.hasOwnProperty.call(settings,key))this.settings[key]=settings[key];this.settings.maxSimilar=Math.max(3,Math.min(12,Math.trunc(Number(this.settings.maxSimilar)||6)));this.settings.splitRatio=clampSplit(this.settings.splitRatio);this.settings.openInNewWindow=this.settings.openInNewWindow!==false;
        this.priceQuotes=Object.create(null);if(raw.priceQuotes&&typeof raw.priceQuotes==='object')for(const [k,v] of Object.entries(raw.priceQuotes)){if(!/^(myp|liga)\|/.test(k)||k.length>350)continue;const entry=cleanQuote(v);if(entry)this.priceQuotes[k]=entry;}for(const key of ['mypSearchUrl','ligaSearchUrl'])if(typeof settings[key]==='string')this.settings[key]=settings[key];
        this.decks = (_c = raw.decks) !== null && _c !== void 0 ? _c : [];
        if (!this.decks.length && ((_d = raw.deck) === null || _d === void 0 ? void 0 : _d.length)) {
            this.decks = [{ id: makeId(), name: 'Meu deck', cards: raw.deck }];
        }
        if (!this.decks.length)
            this.decks = [{ id: makeId(), name: 'Meu deck', cards: [] }];
        if (raw.editorSync !== undefined) {
            if (raw.editorSync?.schema !== 2 || !raw.editorSync.scopes) throw Error('Diário de decks inválido');
            this.syncState = raw.editorSync;
            this.syncSavedDecks = JSON.parse(JSON.stringify(this.decks));
        }
        this.activeDeckId = (_e = raw.activeDeckId) !== null && _e !== void 0 ? _e : this.decks[0].id;
        if (!this.decks.some(d => d.id === this.activeDeckId))
            this.activeDeckId = this.decks[0].id;
    }
    editorData() {
        return { settings:this.settings, decks:this.decks, activeDeckId:this.activeDeckId, priceQuotes:this.priceQuotes,
            exchange:{quote:this.exchangeQuote,attemptedDay:this.exchangeAttemptDay} };
    }
    queueEditorWrite(work) {
        const job = this.saveQueue.then(work);
        this.saveQueue = job.catch(() => {});
        return job;
    }
    async writeEditor(data, state) {
        if (this.syncWriteFailed) throw Error('Recarregue o armazenamento local');
        if (!state) {
            if (!this.syncController) return this.saveData(data);
            const snapshot = JSON.parse(JSON.stringify(data));
            await this.saveData(snapshot);
            this.syncSavedDecks = snapshot.decks;
            return;
        }
        const snapshot = JSON.parse(JSON.stringify({ ...data, editorSync: state }));
        try {
            await this.saveSyncData(snapshot);
        } catch (error) {
            this.syncWriteFailed = true;
            throw error;
        }
        this.syncState = state;
        this.syncSavedDecks = snapshot.decks;
    }
    localSyncOwner() {
        return MiauAccount.localOwner(MiauAccount.obsidianStorage(this.app.secretStorage));
    }
    async persistDecks(activeId = this.activeDeckId) {
        this.activeDeckId = activeId ?? this.activeDeckId;
        return this.queueEditorWrite(async () => {
            const state = this.syncState && structuredClone(this.syncState);
            if (state) {
                // The persistent journal is active even before the settings
                // panel constructs a controller. No network access is needed.
                // Without matching durable local session ownership, freeze
                // old scopes; edits remain private and require consent again.
                if (state.selected != null) {
                    const owner = await this.localSyncOwner();
                    if (!owner || owner !== DeckEditorSync.selectedOwner(state)) state.selected = null;
                }
                DeckEditorSync.capture(state, this.decks, this.syncSavedDecks);
            }
            return this.writeEditor(this.editorData(), state);
        });
    }
    syncChange(change) {
        return this.queueEditorWrite(async () => {
            if (this.replacing || this.syncWriteFailed ||
                JSON.stringify(this.decks) !== JSON.stringify(this.syncSavedDecks)) {
                throw Object.assign(new Error('editor_changed'), { code: 'editor_changed' });
            }
            const state = structuredClone(this.syncState ?? DeckEditorSync.empty());
            const before = this.syncSavedDecks;
            const decks = structuredClone(before);
            change(state, decks);
            // Apply changes synchronously. Later edits see these objects and
            // enter the same save queue, including while storage is pending.
            const changed = JSON.stringify(decks) !== JSON.stringify(before);
            if (changed) this.applySyncDecks(decks);
            try {
                await this.writeEditor({ ...this.editorData(), decks }, state);
            } catch (error) {
                if (changed && JSON.stringify(this.decks) === JSON.stringify(decks)) this.applySyncDecks(before);
                throw error;
            }
            // The view subscribes only while open. Changes to identity alone
            // leave selection and scroll intact.
            if (changed && snapshotRows(before) !== snapshotRows(decks)) {
                for (const view of this.editorViews) {
                    view.deck = this.getActiveDeck()?.cards ?? [];
                    if (view.selectedRow && !view.deck.includes(view.selectedRow)) view.resetSelection();
                    view.render();
                }
            }
        });
    }
    applySyncDecks(decks) {
        const liveById = new Map(this.decks.map(deck => [deck.id, deck]));
        this.decks = decks.map(next => {
            const live = liveById.get(next.id);
            if (!live) return structuredClone(next);
            if (JSON.stringify(live) === JSON.stringify(next)) return live;
            if (snapshotRows(live.cards) === snapshotRows(next.cards)) {
                // Assign identities without invalidating existing row refs.
                live.cards.forEach((row, index) => {
                    const id = next.cards[index].syncId;
                    if (id === undefined) delete row.syncId;
                    else row.syncId = id;
                });
            } else live.cards.splice(0, live.cards.length, ...structuredClone(next.cards));
            live.name = next.name;
            if (next.syncId === undefined) delete live.syncId;
            else live.syncId = next.syncId;
            return live;
        });
    }
    enableDeckSync(account, rpc) {
        if (this.syncController) return this.syncController;
        this.syncSavedDecks ??= JSON.parse(JSON.stringify(this.decks));
        this.syncController = DeckEditorSync.create({ editor: this, account, rpc,
            project: deck => this.projectSyncDeck(deck),
            materialize: deck => this.materializeSyncDeck(deck) });
        return this.syncController;
    }
    async syncCatalog(name, printingId, ref) {
        const url = printingId ? API + '/cards/' + encodeURIComponent(printingId) :
            API + '/cards/' + [ref.set, ref.number, ref.lang].map(encodeURIComponent).join('/');
        let card;
        try { card = await this.scry({url}); }
        catch (failure) {
            if (!failure.status || failure.status === 429 || failure.status >= 500) {
                throw Object.assign(new Error('offline'), { code: 'offline' });
            }
        }
        if (!confirmedPrintSearch(card) || (printingId && card.id !== printingId) ||
            (ref && (card.set !== ref.set || card.collector_number !== ref.number || card.lang !== ref.lang)) ||
            !cardAliases(card).includes(canon(name))) {
            throw Object.assign(new Error('unverified_catalog'), { code: 'unverified_catalog' });
        }
        return card;
    }
    async syncProof(row) {
        const { printingId = null, printingRef = null, oracleId = null } = row;
        const artPrintingId = row.preferredArt?.printingId ?? row.artPrintingId ?? null;
        if (!printingId && !printingRef && !oracleId && !artPrintingId) return null;
        const original = printingId || printingRef ? await this.syncCatalog(row.name, printingId, printingRef) : null;
        const art = artPrintingId ? await this.syncCatalog(row.name, artPrintingId) : null;
        const oracle = original?.oracle_id ?? art?.oracle_id;
        if (!oracle || (art && art.oracle_id !== oracle) || (oracleId && oracleId !== oracle) ||
            (row.preferredArt && row.preferredArt.oracleId !== oracle)) {
            throw Object.assign(new Error('unverified_catalog'), { code: 'unverified_catalog' });
        }
        return { proof: { oracleId: oracle, printingId, artPrintingId, printingRef }, art };
    }
    async projectSyncDeck(deck) {
        const proofs = new Map();
        for (const row of deck.cards) proofs.set(row, (await this.syncProof(row))?.proof);
        return DeckSyncV2.projectLocal(deck, row => proofs.get(row));
    }
    async materializeSyncDeck(deck) {
        const local = { id: makeId(), syncId: deck.id, name: deck.name, cards: [] };
        const rows = new Set();
        for (const row of deck.rows) {
            const { id, functions, artPrintingId, ...values } = row;
            const card = { ...values, syncId: id };
            for (const key of ['oracleId', 'printingId', 'printingRef']) if (card[key] === null) delete card[key];
            if (functions !== null) card.functions = functions;
            const proof = await this.syncProof({ ...card, artPrintingId });
            if (artPrintingId) {
                card.preferredArt = artPreference(proof.art, row.oracleId);
                if (!card.preferredArt) throw Object.assign(new Error('unverified_art'), { code: 'unverified_art' });
            }
            if (rows.has(rowKey(card))) throw Object.assign(new Error('unrepresentable_deck'), { code: 'unrepresentable_deck' });
            rows.add(rowKey(card));
            local.cards.push(card);
            if (proof && JSON.stringify(Object.values(proof.proof)) !==
                JSON.stringify([row.oracleId, row.printingId, artPrintingId, row.printingRef])) {
                throw Object.assign(new Error('unverified_catalog'), { code: 'unverified_catalog' });
            }
        }
        return local;
    }
    async saveSyncData(data) {
        const adapter = this.app.vault.adapter;
        const directory = this.manifest.dir ?? this.app.vault.configDir + '/plugins/' + this.manifest.id;
        const path = directory + '/data.json';
        const temporary = path + '.sync-' + crypto.randomUUID();
        try {
            await adapter.write(temporary, JSON.stringify(data));
            await adapter.rename(temporary, path);
        } finally {
            try { if (await adapter.exists(temporary)) await adapter.remove(temporary); } catch { /* original write result prevails */ }
        }
    }
    async setActiveDeck(id) { if (this.decks.some(d => d.id === id)) {
        this.activeDeckId = id;
        await this.persistDecks(id);
    } }
    async saveSettings() { await this.persistDecks(); }
}
exports.default = MiauDecksPlugin;
