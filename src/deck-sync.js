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
