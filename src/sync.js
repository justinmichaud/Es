// Offline-first sync with Supabase (REST + Auth over plain fetch; no SDK). localStorage stays the working copy and the
// outbox; Supabase is the system of record. Everything here is silent and best-effort: the app never waits for it.
// See docs/supabase.md and supabase/migrations/20261213000000_pasado_sync.sql. Rules:
//   * identity of an attempt = (user, app, item id, timestamp); uploads are idempotent upserts;
//   * conflict: last write wins by edit time (updated_at); a delete is a tombstone and is final;
//   * local changes queue in store.data.sync.outbox {"id:ts": editedAtMs} and leave it only after the server accepted them;
//   * NOTHING IS EVER LOST: the sync is a union. The first sync of a device (sync.fresh) only INSERTS missing rows (never overwrites),
//     pulls, then pushes the few deliberate edits that are newer than the server. Tombstones are sent only for attempts the learner
//     deleted in the History page (sync.dels), and pulls remove local attempts only for server tombstones. The server keeps the
//     loser of every conflict in attempts_history (migration 20261214...).
//   * pulls are incremental by the server's synced_at cursor (keyset paging, with an overlap, since merging is idempotent).
// Not configured (no url/anonKey) => createSync returns an inert object and nothing touches the network.
import { akey } from './store.js';
import { BUILD } from './version.js';

export const SESSION_KEY = 'pasado.auth';   // shared by all apps on the origin
const BATCH = 500, PAGE = 1000, OVERLAP = 60_000, SKEW = 60_000;
class SyncError extends Error { constructor(kind, msg, step = '') { super(msg || kind); this.kind = kind; this.step = step; } }
// Diagnostics must never carry secrets or personal data: strip ids, emails and token-like strings from server messages.
const clean = t => String(t == null ? '' : t).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>').replace(/[^\s@"']+@[^\s@"']+/g, '<email>')
  .replace(/eyJ[\w.-]+/g, '<token>').replace(/[A-Za-z0-9_-]{32,}/g, '<token>').slice(0, 200);
const reason = r => { const j = r.json || {}; return { code: clean(j.code || j.error_code || j.error || ''), msg: clean(j.message || j.msg || j.error_description || '') }; };
const ms = s => Date.parse(String(s).replace(/(\.\d{3})\d+/, '$1'));   // Safari-safe: timestamptz has microseconds
const enc = encodeURIComponent;

const inert = { enabled: false, status: () => ({ enabled: false }), schedule() {}, sync: async () => false, wake: async () => false, flush: async () => false, debugInfo: () => '', start() {} };

export function createSync({ store, storage, config, fetch: fx = globalThis.fetch && globalThis.fetch.bind(globalThis), now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout, onStatus = () => {}, onMerge = () => {}, visible = () => true }) {
  const cfg = config || {};
  if (!cfg.url || !cfg.anonKey || !fx || store.locked) return inert;   // a locked store (newer app version's data) must never be synced
  const base = String(cfg.url).replace(/\/+$/, ''), APP = store.key, authKey = cfg.authKey || SESSION_KEY, debounce = cfg.debounceMs ?? 2500,
    pollMs = cfg.pollMs ?? 180_000, minGap = cfg.minGapMs ?? 30_000, errGap = 5_000;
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
  let lastTry = -Infinity, closing = false, pollTimer = null;
  let state = 'idle', error = '', step = '', warning = '', lastSync = null, timer = null, retry = 0, refreshing = null, pending = null, chain = Promise.resolve();
  const trace = [];                                                  // recent requests for "Copy debug info": no tokens, emails, ids or answers
  const note = e => { trace.push({ t: now(), ...e }); if (trace.length > 40) trace.shift(); };

  // Why the SERVER ended the session (never a manual sign-out): kept across reloads so "Copy debug info" can say what happened.
  const LOST_KEY = authKey + '.lost';
  let lost = null; try { lost = JSON.parse(storage.getItem(LOST_KEY)); } catch { /* none */ }
  const setLost = l => { lost = l; try { l ? storage.setItem(LOST_KEY, JSON.stringify(l)) : storage.removeItem(LOST_KEY); } catch { /* best effort */ } };
  const lose = (st, r) => { const x = r ? reason(r) : {}; setLost({ t: now(), step: st, status: r ? r.status : 0, code: x.code || '', msg: x.msg || '' }); saveAuth(null); };
  const saveAuth = a => { auth = a; try { a ? storage.setItem(authKey, JSON.stringify(a)) : storage.removeItem(authKey); memOnly = false; } catch { memOnly = !!a; } };
  const status = () => ({ enabled: true, signedIn: !!cur(), lost: !cur() && lost ? lost : null, email: auth ? auth.email || '' : '', state, error, step, warning, lastSync, pending: Object.keys(store.data.sync.outbox).length });
  const set = (s, e = '', st = '', w = '') => { state = s; error = e; step = st; warning = w; onStatus(status()); };
  const tokens = j => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: now() + (j.expires_in || 3600) * 1000,
    uid: (j.user && j.user.id) || (auth && auth.uid), email: (j.user && j.user.email) || (auth && auth.email) });

  // `st` names the step (sign-in, sign-up, refresh, push, pull, settings, replace) for the status line and the debug report.
  async function http(path, { method = 'GET', body, token, prefer, st = '' } = {}) {
    // New-style publishable keys (sb_publishable_...) are not JWTs: send them only as `apikey`, and a user token only when signed in.
    const headers = { apikey: cfg.anonKey };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const what = { step: st, op: method + ' ' + path.split('?')[0].replace(/^\/(rest|auth)\/v1\//, '$1/'), n: Array.isArray(body) ? body.length : undefined };
    let res; const text = body === undefined ? undefined : JSON.stringify(body);
    try { res = await fx(base + path, { method, headers, body: text, ...(closing && text && text.length < 60_000 ? { keepalive: true } : {}) }); }   // page closing: let the request outlive it
    catch (e) { note({ ...what, status: 0, msg: clean(e && e.name) + ' ' + clean(e && e.message) }); if (e && typeof e === 'object') e.step = st; throw e; }
    let json = null; try { json = await res.json(); } catch { /* empty body */ }
    const r = { ok: res.ok, status: res.status, json };
    note({ ...what, status: res.status, ...(res.ok ? {} : reason(r)) });
    return r;
  }
  const httpError = (st, r) => { const { code, msg } = reason(r); return new SyncError('http', `${st}: HTTP ${r.status}${code ? ' ' + code : ''}${msg ? ' ' + msg : ''}`, st); };

  // One refresh at a time per page (Supabase rotates refresh tokens). Before refreshing, re-read the shared record: if the other app
  // already rotated it, adopt that instead of using a stale token. Only an explicit rejection of the refresh token signs out; network
  // errors throw (=> "offline", session kept) and 5xx/429 just fail this attempt.
  // Refresh tokens rotate and a reused one revokes the whole session, so two windows (or both apps) must never refresh at the same
  // time: Web Locks serialise them across every tab on this origin (the state is re-read inside the lock). No Web Locks: run directly.
  const withLock = fn => { const L = globalThis.navigator && globalThis.navigator.locks; return L && L.request ? L.request('pasado-auth-refresh', fn) : fn(); };
  function refresh(oldAccess) {
    return refreshing || (refreshing = withLock(async () => {
      try {
        const fresh = () => cur() && auth.access_token !== oldAccess && auth.expires_at - now() >= SKEW;
        if (!cur() || fresh()) return !!auth;
        const sent = auth.refresh_token;
        const r = await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: sent }, st: 'refresh' });
        if (r.ok && r.json && r.json.access_token) { cur(); saveAuth({ ...(auth || {}), ...tokens(r.json) }); return true; }
        if ([400, 401, 403].includes(r.status)) {
          if (cur() && auth.refresh_token !== sent) return fresh() || auth.access_token !== oldAccess;   // the other app rotated it meanwhile: not a rejection
          lose('refresh', r);
        }
        return false;
      } finally { refreshing = null; }
    }));
  }

  async function rest(path, opts = {}) {
    const st = opts.st || '';
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!cur()) throw new SyncError('signin', 'signed out', st);
      if ((attempt || auth.expires_at - now() < SKEW)) {
        const ok = await refresh(auth.access_token);
        if (!ok) { const last = trace[trace.length - 1] || {}; throw cur() ? new SyncError('http', `refresh: token refresh failed${last.status ? ' HTTP ' + last.status : ''}${last.code ? ' ' + last.code : ''}${last.msg ? ' ' + last.msg : ''}`, 'refresh') : new SyncError('signin', 'signed out', 'refresh'); }
      }
      const r = await http(path, { ...opts, token: auth.access_token });
      if (r.status !== 401) { if (!r.ok) throw httpError(st, r); return r; }
    }
    lose(st, { status: 401, json: null }); throw new SyncError('signin', 'token refused after refresh', st);   // a freshly refreshed token was still refused
  }

  // Every row of the user's rows for this app, newest cursor last. KEYSET paging on (synced_at, item_id, ts): the rows change
  // while we read, so offsets could skip rows. Stops on an empty page (a server-side row cap smaller than PAGE must not end it early).
  async function scan(st, select, filter) {
    const out = []; let cursor = '';
    for (;;) {
      const { json } = await rest(`/rest/v1/attempts?select=synced_at,item_id,ts${select ? ',' + select : ''}&app=eq.${enc(APP)}${filter}${cursor}&order=synced_at.asc,item_id.asc,ts.asc&limit=${PAGE}`, { st });
      const rows = Array.isArray(json) ? json : [];
      if (!rows.length) return out;
      out.push(...rows);
      const l = rows[rows.length - 1], s = enc(l.synced_at);
      cursor = `&or=(synced_at.gt.${s},and(synced_at.eq.${s},item_id.gt.${l.item_id}),and(synced_at.eq.${s},item_id.eq.${l.item_id},ts.gt.${l.ts}))`;
    }
  }
  const row = (k, a, at) => { const [item_id, ts] = k.split(':').map(Number);
    return { app: APP, item_id, ts, result: a ? a[2] : 0, secs: a ? Math.max(0, Math.round(a[3] || 0)) : 0, deleted: !a, updated_at: new Date(at).toISOString() }; };
  const upsert = (rows, st) => rest('/rest/v1/attempts?on_conflict=user_id,app,item_id,ts', { method: 'POST', body: rows, prefer: 'resolution=merge-duplicates,return=minimal', st });
  // Insert-only: rows the server already has are left exactly as they are. Answers with the keys of the rows that were really inserted.
  const insertNew = async (rows, st) => { const { json } = await rest('/rest/v1/attempts?on_conflict=user_id,app,item_id,ts&select=item_id,ts', { method: 'POST', body: rows, prefer: 'resolution=ignore-duplicates,return=representation', st });
    return new Set((Array.isArray(json) ? json : []).map(r => akey(r.item_id, r.ts))); };

  function prep() {                                                  // first sync on this device, or another account: upload everything
    const sy = store.data.sync;
    if (sy.uid === auth.uid) return;
    if (sy.uid) sy.dels = {};                                        // deletions made under another account do not apply to this one
    sy.uid = auth.uid; sy.since = null; sy.fresh = true; sy.cDirty = store.data.challenge !== null;
    for (const a of store.data.attempts) if (!(akey(a[0], a[1]) in sy.outbox)) sy.outbox[akey(a[0], a[1])] = a[1];   // old edit time: any newer remote edit wins
    store.save();
  }

  // Upload the outbox. `only` = first sync: insert missing rows and never overwrite what the server has (the leftovers stay queued and
  // are settled by the pull: a deliberate edit newer than the server's copy is then pushed normally). Tombstones go out only for
  // attempts the learner deleted (sy.dels), never as a side effect of anything else.
  async function push(only = false) {
    const sy = store.data.sync, att = new Map(store.data.attempts.map(a => [akey(a[0], a[1]), a]));
    const keys = [];
    for (const k of Object.keys(sy.outbox)) {
      if (!k.split(':').every(n => Number.isInteger(Number(n)))) continue;
      if (att.has(k) || (k in sy.dels && !only)) keys.push(k);
      else if (!(k in sy.dels)) delete sy.outbox[k];                 // not on this device and not deleted by the learner: nothing to say about it
    }
    for (let i = 0; i < keys.length; i += BATCH) {
      const chunk = keys.slice(i, i + BATCH), sent = chunk.map(k => sy.outbox[k]), rows = chunk.map((k, j) => row(k, att.get(k), sent[j]));
      const done = only ? await insertNew(rows, 'push') : (await upsert(rows, 'push'), null);
      chunk.forEach((k, j) => { if ((!done || done.has(k)) && sy.outbox[k] === sent[j]) { delete sy.outbox[k]; delete sy.dels[k]; } });   // edited again meanwhile => stays queued
      store.save();
    }
  }

  async function pushSettings() {
    const sy = store.data.sync;
    if (!sy.cDirty || store.data.challenge === null) return;
    const at = sy.cAt;                                               // cAt 0 = never chosen by the learner: only fill a gap, never overwrite
    await rest('/rest/v1/settings?on_conflict=user_id,app', { method: 'POST', prefer: (at ? 'resolution=merge-duplicates' : 'resolution=ignore-duplicates') + ',return=minimal', st: 'settings',
      body: { app: APP, challenge: store.data.challenge, updated_at: new Date(at).toISOString() } });
    if (sy.cAt === at) sy.cDirty = false;
    store.save();
  }

  async function pull() {
    const sy = store.data.sync, mine = new Map(store.data.attempts.map(a => [akey(a[0], a[1]), a])), drop = new Set();
    let max = 0, added = false, edited = false;
    const rows = await scan('pull', 'result,secs,deleted,updated_at', sy.since ? `&synced_at=gte.${enc(sy.since)}` : '');   // read everything first, then apply: a failed page changes nothing
    for (const r of rows) {
      max = Math.max(max, ms(r.synced_at));
      const k = akey(r.item_id, r.ts), a = mine.get(k), edit = sy.outbox[k];
      if (r.deleted) { if (a) { drop.add(a); mine.delete(k); } delete sy.outbox[k]; delete sy.dels[k]; continue; }   // the ONLY way a pull removes local data
      if (![0, 1, 2].includes(r.result) || !Number.isInteger(r.item_id) || !Number.isFinite(r.ts)) continue;
      if (a) {
        if (edit !== undefined && edit > ms(r.updated_at)) continue;                          // our pending edit is newer: it will be pushed
        delete sy.outbox[k];
        if (a[2] !== r.result || a[3] !== r.secs) { a[2] = r.result; a[3] = r.secs; edited = true; }   // only slots 2-3: extra slots/unknown fields survive
      } else if (!(k in sy.dels)) { const n = [r.item_id, r.ts, r.result, r.secs]; store.data.attempts.push(n); mine.set(k, n); added = true; delete sy.outbox[k]; }
      // else: the learner deleted it here and the tombstone is still to be pushed
    }
    if (drop.size) store.data.attempts = store.data.attempts.filter(a => !drop.has(a));
    if (added) store.data.attempts.sort((a, b) => a[1] - b[1]);                              // keep history chronological (stable)
    if (max) sy.since = new Date(max - OVERLAP).toISOString();
    store.rebuild(); store.save();
    if (added || edited || drop.size) onMerge();
  }

  async function pullSettings() {
    const sy = store.data.sync;
    const { json } = await rest(`/rest/v1/settings?select=challenge,updated_at&app=eq.${enc(APP)}`, { st: 'settings' });
    const c = Array.isArray(json) && json[0];
    if (c && typeof c.challenge === 'string' && !sy.cDirty && ms(c.updated_at) > sy.cAt) { store.data.challenge = c.challenge; sy.cAt = ms(c.updated_at); }
    store.save();
  }
  // The selected challenge is a convenience, not progress: if only that step fails (e.g. the schema fix is not applied yet) the answers
  // still sync, and the problem is reported as a warning instead of blocking everything.
  async function settings() {
    try { await pushSettings(); await pullSettings(); return ''; }
    catch (e) { if (e instanceof SyncError && e.kind === 'signin') throw e; if (!(e instanceof SyncError)) throw e; return e.message; }
  }

  async function cycle() {
    prep();
    const sy = store.data.sync;
    if (sy.fresh) { await push(true); await pull(); sy.fresh = false; store.save(); }   // union first: insert what is missing, take what the server has
    await push(); await pull();                                      // then the deliberate edits (and a catch-up pull for changes made meanwhile)
    return settings();
  }

  async function guard(fn) {                                         // never throws; failures become a status and a retry
    set('syncing');
    try { const w = await fn(); lastSync = now(); retry = 0; set('idle', '', '', w || ''); return true; }
    catch (e) {
      if (e instanceof SyncError && e.kind === 'signin') { set('signin', e.message, e.step); return false; }
      set(e instanceof SyncError ? 'error' : 'offline', e instanceof SyncError ? e.message : (e.step ? e.step + ': ' : '') + clean(e && e.name) + ' ' + clean(e && e.message), e.step || '');
      retry = Math.min(retry ? retry * 2 : 15_000, 300_000); schedule(retry);
      return false;
    }
  }
  const enqueue = fn => (chain = chain.then(fn, fn));                // one sync at a time

  function runNow() { lastTry = now(); return cur() ? guard(cycle) : false; }
  function sync() {                                                  // coalesced: at most one queued run
    if (!cur()) return Promise.resolve(false);
    return pending || (pending = enqueue(() => { pending = null; return runNow(); }));
  }
  function schedule(delay = debounce) {
    if (!cur()) return;
    clearTimer(timer); timer = setTimer(() => { timer = null; sync(); }, delay);
  }
  store.track = true; store.onChange = () => schedule();

  // Automatic triggers (the app wires the DOM events to these). wake() = the app came back (start, foreground, focus, pageshow, online):
  // sync now, but not more than every `minGap` when everything is quiet, nor every `errGap` when something is pending or failing.
  function wake() {
    if (!cur()) return Promise.resolve(false);
    const hot = state === 'error' || state === 'offline' || Object.keys(store.data.sync.outbox).length > 0 || Object.keys(store.data.sync.dels).length > 0;
    if (now() - lastTry < (hot ? errGap : minGap)) return Promise.resolve(false);
    clearTimer(timer); timer = null; return sync();
  }
  // flush() = the page is being hidden or closed: send what is queued right now (keepalive requests), no debounce.
  function flush() {
    const sy = store.data.sync;
    if (!cur() || !(Object.keys(sy.outbox).length || sy.cDirty)) return Promise.resolve(false);
    clearTimer(timer); timer = null; closing = true;
    return sync().finally(() => { closing = false; });
  }
  function poll() {                                                  // while the app stays open and visible, a second device's answers show up by themselves
    clearTimer(pollTimer);
    pollTimer = setTimer(() => { pollTimer = null; if (cur() && visible()) sync(); poll(); }, pollMs);
  }

  // Make the cloud match local data exactly (import / reset, after an explicit typed confirm): tombstone every remote attempt we do not have.
  // The ONLY place besides the History page's Delete where a tombstone is created. Never called by a sync.
  function replaceRemote() {
    if (!cur()) return Promise.resolve({ ok: false, removed: 0 });
    return enqueue(async () => {
      let removed = 0;
      const ok = await guard(async () => {
        prep(); await push();
        const have = new Set(store.data.attempts.map(a => akey(a[0], a[1])));
        const gone = []; for (const r of await scan('replace', '', '&deleted=eq.false')) { const k = akey(r.item_id, r.ts); if (!have.has(k)) gone.push(row(k, null, now())); }
        for (let i = 0; i < gone.length; i += BATCH) await upsert(gone.slice(i, i + BATCH), 'replace');
        removed = gone.length; store.data.sync.since = null; await pull();
      });
      return { ok, removed };
    });
  }

  // A short report for "Copy debug info". NON-SENSITIVE by construction: counts, steps, HTTP statuses and cleaned error codes/messages;
  // no tokens, emails, user ids or answers.
  function debugInfo() {
    const sy = store.data.sync, iso = t => t ? new Date(t).toISOString() : 'never', L = [];
    L.push('Pasado sync debug report', `app: ${APP} build ${BUILD}`, `time: ${iso(now())}`,
      `signed in: ${cur() ? 'yes' : 'no'}`, `session ended by the server: ${lost ? `${iso(lost.t)} at ${lost.step} HTTP ${lost.status}${lost.code ? ' ' + lost.code : ''}${lost.msg ? ' ' + lost.msg : ''}` : 'no'}`, `state: ${state}${step ? ' (step: ' + step + ')' : ''}`, `error: ${error || 'none'}`, `warning: ${warning || 'none'}`, `last sync: ${iso(lastSync)}`,
      `local attempts: ${store.data.attempts.length}`, `outbox: ${Object.keys(sy.outbox).length} (deletions queued: ${Object.keys(sy.dels).length})`,
      `first sync pending: ${sy.fresh ? 'yes' : 'no'}`, `challenge set: ${store.data.challenge !== null ? 'yes' : 'no'} (unsent: ${sy.cDirty ? 'yes' : 'no'})`, `pull cursor: ${sy.since || 'none'}`, `retry in: ${retry ? retry / 1000 + 's' : 'none'}`, '', 'recent requests (oldest first):');
    for (const e of trace) L.push(`${iso(e.t)} ${e.step || '-'} ${e.op} ${e.n !== undefined ? 'n=' + e.n + ' ' : ''}-> ${e.status || 'no response'}${e.code ? ' ' + e.code : ''}${e.msg ? ' ' + e.msg : ''}`);
    if (!trace.length) L.push('(none yet)');
    return L.join('\n');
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
  async function credentials(path, email, password, st) {
    email = String(email).trim(); password = String(password);
    if (!email || !password) throw new Error('Enter your email and password.');
    let r; try { r = await http(path, { method: 'POST', body: { email, password }, st }); } catch { throw new Error('No connection'); }
    if (!r.ok) throw new Error(authError(r));
    return { r, email };
  }
  function open(j, email) { setLost(null); saveAuth({ ...tokens(j), email }); set('idle'); sync(); }
  async function signIn(email, password) {
    const { r, email: e } = await credentials('/auth/v1/token?grant_type=password', email, password, 'sign-in');
    if (!r.json || !r.json.access_token || !r.json.refresh_token) throw new Error('Unexpected reply from the server.');
    open(r.json, e);
  }
  // Resolves { signedIn: true } when the project logs new users in at once, or { signedIn: false, confirm: true } when it wants the email confirmed first.
  async function signUp(email, password) {
    const { r, email: e } = await credentials('/auth/v1/signup', email, password, 'sign-up');
    if (r.json && r.json.access_token && r.json.refresh_token) { open(r.json, e); return { signedIn: true }; }
    return { signedIn: false, confirm: true, message: 'Check your email to confirm, then sign in.' };
  }
  async function signOut() {
    const token = cur() && auth.access_token; clearTimer(timer); timer = null; saveAuth(null); set('idle');   // local data and the outbox stay
    if (token) try { await http('/auth/v1/logout?scope=local', { method: 'POST', token, st: 'sign-out' }); } catch { /* best effort */ }
  }

  return { enabled: true, status, sync, schedule, replaceRemote, signIn, signUp, signOut, debugInfo, wake, flush, start: () => { poll(); return sync(); } };
}
