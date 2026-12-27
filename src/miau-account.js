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

// @obsidian begin
    function obsidianStorage(secretStorage) {
        if (!secretStorage?.getSecret || !secretStorage?.setSecret) return memory();
        return {
            read: () => JSON.parse(secretStorage.getSecret(sessionKey) || 'null'),
            write: record => secretStorage.setSecret(sessionKey, record === null ? '' : JSON.stringify(record)),
        };
    }

// @obsidian end
// @chromium begin
    function chromiumStorage(storage) {
        if (!storage) return memory();
        return {
            read: async () => (await storage.get(sessionKey))[sessionKey],
            write: record => record === null ? storage.remove(sessionKey) : storage.set({ [sessionKey]: record }),
        };
    }

// @chromium end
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

    function settings(root, platformStorage, platform) {
        root.createEl('h3', { text: 'Conta Miau' });
        const status = root.createEl('p', { attr: { role: 'status' } });
        const config = release?.[platform];
        if (!config) {
            status.textContent = 'A Conta Miau está indisponível nesta versão. Seus decks continuam disponíveis neste dispositivo.';
            return;
        }
        const account = config.account ??= create({ ...config, storage: platformStorage() });
        const login = root.createEl('button', { text: 'Entrar na Conta Miau', attr: { type: 'button' } });
        const logout = root.createEl('button', { text: 'Sair da conta', attr: { type: 'button' } });
        async function update(action) {
            login.disabled = logout.disabled = true;
            let actionFailed = false;
            try { await action(); }
            catch { actionFailed = true; }
            try {
                const session = await account.status();
                status.textContent = actionFailed ? 'Não foi possível concluir a ação. Tente novamente.'
                    : session?.email ?? 'Você pode usar seus decks sem entrar.';
                login.hidden = !!session;
                logout.hidden = !session;
            } catch {
                status.textContent = 'A Conta Miau está indisponível. Você ainda pode sair da conta e usar seus decks locais.';
                login.hidden = true;
                logout.hidden = false;
            } finally {
                login.disabled = logout.disabled = false;
            }
        }
        login.onclick = () => update(account.signIn);
        logout.onclick = () => update(account.signOut);
        void update(async () => {});
    }

    return {
        create, settings,
// @obsidian begin
        obsidianStorage,
// @obsidian end
// @chromium begin
        chromiumStorage,
// @chromium end
    };
})();
