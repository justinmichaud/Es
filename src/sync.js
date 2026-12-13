// Offline-first sync with Supabase (REST + Auth over plain fetch; no SDK). localStorage stays the working copy and the
// outbox; Supabase is the system of record. Everything here is silent and best-effort: the app never waits for it.
// See docs/supabase.md and supabase/migrations/20261213000000_pasado_sync.sql. Rules:
//   * identity of an attempt = (user, app, item id, timestamp); uploads are idempotent upserts;
//   * conflict: last write wins by edit time (updated_at); a delete is a tombstone and is final;
//   * local changes queue in store.data.sync.outbox {"id:ts": editedAtMs} and leave it only after the server accepted them;
//   * pulls are incremental by the server's synced_at cursor (with an overlap, since merging is idempotent).
// Not configured (no url/anonKey) => createSync returns an inert object and nothing touches the network.
import { akey } from './store.js';

export const SESSION_KEY = 'pasado.auth';   // shared by all apps on the origin
const BATCH = 500, PAGE = 1000, OVERLAP = 60_000, SKEW = 60_000;
class SyncError extends Error { constructor(kind, msg) { super(msg || kind); this.kind = kind; } }
const ms = s => Date.parse(String(s).replace(/(\.\d{3})\d+/, '$1'));   // Safari-safe: timestamptz has microseconds
const enc = encodeURIComponent;

const inert = { enabled: false, status: () => ({ enabled: false }), schedule() {}, sync: async () => false, start() {} };

export function createSync({ store, storage, config, fetch: fx = globalThis.fetch && globalThis.fetch.bind(globalThis), now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout, onStatus = () => {}, onMerge = () => {} }) {
  const cfg = config || {};
  if (!cfg.url || !cfg.anonKey || !fx || store.locked) return inert;   // a locked store (newer app version's data) must never be synced
  const base = String(cfg.url).replace(/\/+$/, ''), APP = store.key, authKey = cfg.authKey || SESSION_KEY, debounce = cfg.debounceMs ?? 2500;
  // ONE session shared by every app on this origin (root + fr/), stored under authKey (not the per-app progress key). The record in
  // storage is the truth: every use re-reads it, so a sign-in, sign-out or token rotation done by the other app is picked up.
  const parse = raw => { try { const a = JSON.parse(raw); return a && a.refresh_token ? a : null; } catch { return null; } };
  let auth = null, memOnly = false;                                   // memOnly: storage refused a write, so the in-memory copy is all there is
  const cur = () => { if (!memOnly) try { auth = parse(storage.getItem(authKey)); } catch { /* unreadable: keep the in-memory copy */ } return auth; };
  try {                                                              // migrate the old per-app record (<key>.auth) into the shared one
    const old = APP + '.auth', o = parse(storage.getItem(old));
    if (o && !cur()) storage.setItem(authKey, JSON.stringify(o));
    if (o) storage.removeItem(old);
  } catch { /* ignore */ }
  cur();
  let state = 'idle', error = '', lastSync = null, timer = null, retry = 0, refreshing = null, pending = null, chain = Promise.resolve();

  const saveAuth = a => { auth = a; try { a ? storage.setItem(authKey, JSON.stringify(a)) : storage.removeItem(authKey); memOnly = false; } catch { memOnly = !!a; } };
  const status = () => ({ enabled: true, signedIn: !!cur(), email: auth ? auth.email || '' : '', state, error, lastSync, pending: Object.keys(store.data.sync.outbox).length });
  const set = (s, e = '') => { state = s; error = e; onStatus(status()); };
  const tokens = j => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: now() + (j.expires_in || 3600) * 1000,
    uid: (j.user && j.user.id) || (auth && auth.uid), email: (j.user && j.user.email) || (auth && auth.email) });

  async function http(path, { method = 'GET', body, token, prefer } = {}) {
    // New-style publishable keys (sb_publishable_...) are not JWTs: send them only as `apikey`, and a user token only when signed in.
    const headers = { apikey: cfg.anonKey };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const res = await fx(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch { /* empty body */ }
    return { ok: res.ok, status: res.status, json };
  }

  // One refresh at a time per page (Supabase rotates refresh tokens). Before refreshing, re-read the shared record: if the other app
  // already rotated it, adopt that instead of using a stale token. Only an explicit rejection of the refresh token signs out; network
  // errors throw (=> "offline", session kept) and 5xx/429 just fail this attempt.
  function refresh(oldAccess) {
    return refreshing || (refreshing = (async () => {
      try {
        const fresh = () => cur() && auth.access_token !== oldAccess && auth.expires_at - now() >= SKEW;
        if (!cur() || fresh()) return !!auth;
        const sent = auth.refresh_token;
        const r = await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: sent } });
        if (r.ok && r.json && r.json.access_token) { cur(); saveAuth({ ...(auth || {}), ...tokens(r.json) }); return true; }
        if ([400, 401, 403].includes(r.status)) {
          if (cur() && auth.refresh_token !== sent) return fresh() || auth.access_token !== oldAccess;   // the other app rotated it meanwhile: not a rejection
          saveAuth(null);
        }
        return false;
      } finally { refreshing = null; }
    })());
  }

  async function rest(path, opts = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!cur()) throw new SyncError('signin');
      if ((attempt || auth.expires_at - now() < SKEW) && !(await refresh(auth.access_token))) throw new SyncError(cur() ? 'http' : 'signin', 'token refresh failed');
      const r = await http(path, { ...opts, token: auth.access_token });
      if (r.status !== 401) { if (!r.ok) throw new SyncError('http', 'server said ' + r.status); return r; }
    }
    saveAuth(null); throw new SyncError('signin');                  // a freshly refreshed token was still refused
  }

  async function scan(select, filter, each) {                        // every page of the user's rows for this app
    for (let offset = 0; ; offset += PAGE) {
      const { json } = await rest(`/rest/v1/attempts?select=${select}&app=eq.${enc(APP)}${filter}&order=synced_at.asc,item_id.asc,ts.asc&limit=${PAGE}&offset=${offset}`);
      const rows = Array.isArray(json) ? json : [];
      rows.forEach(each);
      if (rows.length < PAGE) return;
    }
  }
  const row = (k, a, at) => { const [item_id, ts] = k.split(':').map(Number);
    return { app: APP, item_id, ts, result: a ? a[2] : 0, secs: a ? Math.max(0, Math.round(a[3] || 0)) : 0, deleted: !a, updated_at: new Date(at).toISOString() }; };
  const upsert = rows => rest('/rest/v1/attempts?on_conflict=user_id,app,item_id,ts', { method: 'POST', body: rows, prefer: 'resolution=merge-duplicates,return=minimal' });

  function prep() {                                                  // first sync on this device, or another account: upload everything
    const sy = store.data.sync;
    if (sy.uid === auth.uid) return;
    sy.uid = auth.uid; sy.since = null; sy.cDirty = store.data.challenge !== null;
    for (const a of store.data.attempts) if (!(akey(a[0], a[1]) in sy.outbox)) sy.outbox[akey(a[0], a[1])] = a[1];   // old edit time: any newer remote edit wins
    store.save();
  }

  async function push() {
    const sy = store.data.sync, att = new Map(store.data.attempts.map(a => [akey(a[0], a[1]), a]));
    const keys = Object.keys(sy.outbox).filter(k => k.split(':').every(n => Number.isInteger(Number(n))));
    for (let i = 0; i < keys.length; i += BATCH) {
      const chunk = keys.slice(i, i + BATCH), sent = chunk.map(k => sy.outbox[k]);
      await upsert(chunk.map((k, j) => row(k, att.get(k), sent[j])));
      chunk.forEach((k, j) => { if (sy.outbox[k] === sent[j]) delete sy.outbox[k]; });   // edited again meanwhile => stays queued
      store.save();
    }
    if (sy.cDirty && store.data.challenge !== null) {
      const at = sy.cAt;
      await rest('/rest/v1/settings?on_conflict=user_id,app', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: { app: APP, challenge: store.data.challenge, updated_at: new Date(at).toISOString() } });
      if (sy.cAt === at) sy.cDirty = false;
      store.save();
    }
  }

  async function pull() {
    const sy = store.data.sync, mine = new Map(store.data.attempts.map(a => [akey(a[0], a[1]), a])), drop = new Set();
    let max = 0, added = false, edited = false;
    await scan('item_id,ts,result,secs,deleted,updated_at,synced_at', sy.since ? `&synced_at=gte.${enc(sy.since)}` : '', r => {
      max = Math.max(max, ms(r.synced_at));
      const k = akey(r.item_id, r.ts), a = mine.get(k), edit = sy.outbox[k];
      if (r.deleted) { if (a) { drop.add(a); mine.delete(k); } delete sy.outbox[k]; return; }   // tombstones are final, even over a pending local edit
      if (![0, 1, 2].includes(r.result) || !Number.isInteger(r.item_id)) return;
      if (a) {
        if (edit !== undefined && edit >= ms(r.updated_at)) return;                           // our pending edit is newer: it will be pushed
        delete sy.outbox[k];
        if (a[2] !== r.result || a[3] !== r.secs) { a[2] = r.result; a[3] = r.secs; edited = true; }   // only slots 2-3: extra slots/unknown fields survive
      } else if (edit === undefined) { const n = [r.item_id, r.ts, r.result, r.secs]; store.data.attempts.push(n); mine.set(k, n); added = true; }
      // else: no local copy and an edit pending = we deleted it locally; the delete will be pushed
    });
    if (drop.size) store.data.attempts = store.data.attempts.filter(a => !drop.has(a));
    if (added) store.data.attempts.sort((a, b) => a[1] - b[1]);                              // keep history chronological (stable)
    if (max) sy.since = new Date(max - OVERLAP).toISOString();
    const { json } = await rest(`/rest/v1/settings?select=challenge,updated_at&app=eq.${enc(APP)}`);
    const c = Array.isArray(json) && json[0];
    if (c && typeof c.challenge === 'string' && !sy.cDirty && ms(c.updated_at) > sy.cAt) { store.data.challenge = c.challenge; sy.cAt = ms(c.updated_at); }
    store.rebuild(); store.save();
    if (added || edited || drop.size) onMerge();
  }

  async function guard(fn) {                                         // never throws; failures become a status and a retry
    set('syncing');
    try { await fn(); lastSync = now(); retry = 0; set('idle'); return true; }
    catch (e) {
      if (e instanceof SyncError && e.kind === 'signin') { set('signin'); return false; }
      set(e instanceof SyncError ? 'error' : 'offline', e.message);
      retry = Math.min(retry ? retry * 2 : 15_000, 300_000); schedule(retry);
      return false;
    }
  }
  const enqueue = fn => (chain = chain.then(fn, fn));                // one sync at a time

  function sync() {                                                  // coalesced: at most one queued run
    if (!cur()) return Promise.resolve(false);
    return pending || (pending = enqueue(() => { pending = null; return cur() ? guard(async () => { prep(); await push(); await pull(); }) : false; }));
  }
  function schedule(delay = debounce) {
    if (!cur()) return;
    clearTimer(timer); timer = setTimer(() => { timer = null; sync(); }, delay);
  }
  store.track = true; store.onChange = () => schedule();

  // Make the cloud match local data exactly (import / reset, after an explicit confirm): tombstone every remote attempt we do not have.
  function replaceRemote() {
    if (!cur()) return Promise.resolve({ ok: false, removed: 0 });
    return enqueue(async () => {
      let removed = 0;
      const ok = await guard(async () => {
        prep(); await push();
        const have = new Set(store.data.attempts.map(a => akey(a[0], a[1])));
        const gone = []; await scan('item_id,ts', '&deleted=eq.false', r => { const k = akey(r.item_id, r.ts); if (!have.has(k)) gone.push(row(k, null, now())); });
        for (let i = 0; i < gone.length; i += BATCH) await upsert(gone.slice(i, i + BATCH));
        removed = gone.length; store.data.sync.since = null; await pull();
      });
      return { ok, removed };
    });
  }

  // Email + password against GoTrue. The password is only ever sent in the request body: never stored, logged or kept in state.
  function authError(r) {
    const j = r.json || {}, code = String(j.error_code || j.code || ''), msg = String(j.msg || j.error_description || j.message || '');
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'Wrong email or password.';
    if (code === 'user_already_exists' || code === 'email_exists' || /already registered/i.test(msg)) return 'That email already has an account. Tap Sign in instead.';
    if (code === 'weak_password' || /password/i.test(msg) && /(least|short|weak|characters)/i.test(msg)) return 'That password is too weak. Use at least 8 characters.';
    if (code === 'signup_disabled' || /signups? (not allowed|(are )?disabled)/i.test(msg)) return 'New accounts are turned off for this project. Sign in with your existing account.';
    if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) return 'Confirm your email first (check your inbox), then sign in.';
    if (code === 'validation_failed' || /valid email|invalid format/i.test(msg)) return 'That does not look like a valid email address.';
    if (r.status === 429 || /rate limit/i.test(code + msg)) return 'Too many attempts. Wait a few minutes and try again.';
    return msg || 'Could not sign in (' + r.status + ').';
  }
  async function credentials(path, email, password) {
    email = String(email).trim(); password = String(password);
    if (!email || !password) throw new Error('Enter your email and password.');
    let r; try { r = await http(path, { method: 'POST', body: { email, password } }); } catch { throw new Error('No connection'); }
    if (!r.ok) throw new Error(authError(r));
    return { r, email };
  }
  function open(j, email) { saveAuth({ ...tokens(j), email }); set('idle'); sync(); }
  async function signIn(email, password) {
    const { r, email: e } = await credentials('/auth/v1/token?grant_type=password', email, password);
    if (!r.json || !r.json.access_token || !r.json.refresh_token) throw new Error('Unexpected reply from the server.');
    open(r.json, e);
  }
  // Resolves { signedIn: true } when the project logs new users in at once, or { signedIn: false, confirm: true } when it wants the email confirmed first.
  async function signUp(email, password) {
    const { r, email: e } = await credentials('/auth/v1/signup', email, password);
    if (r.json && r.json.access_token && r.json.refresh_token) { open(r.json, e); return { signedIn: true }; }
    return { signedIn: false, confirm: true, message: 'Check your email to confirm, then sign in.' };
  }
  async function signOut() {
    const token = cur() && auth.access_token; clearTimer(timer); timer = null; saveAuth(null); set('idle');   // local data and the outbox stay
    if (token) try { await http('/auth/v1/logout', { method: 'POST', token }); } catch { /* best effort */ }
  }

  return { enabled: true, status, sync, schedule, replaceRemote, signIn, signUp, signOut, start: () => { sync(); } };
}
