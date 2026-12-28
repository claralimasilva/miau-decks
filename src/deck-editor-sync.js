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
