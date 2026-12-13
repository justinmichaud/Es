// An in-memory fake of the parts of Supabase that Pasado uses: GoTrue (email+password sign-in, signup with email confirmation on or off, refresh, logout) and PostgREST
// (select with filters/order/paging, upsert on conflict) with Row Level Security and the the sync migration trigger rules emulated.
// Used by the unit tests as a fetch function and by the e2e tests through Playwright route interception.
const MIN_PASSWORD = 8;
const iso = n => new Date(n).toISOString();
const json = (status, body, extra = {}) => ({ status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', ...extra }, body: body === undefined ? '' : JSON.stringify(body) });

function createFake({ url = 'https://fake.supabase.test', anonKey = 'anon-key-fake', expiresIn = 3600, now = Date.now } = {}) {
  const f = { url, anonKey, expiresIn, offline: false, calls: [], users: new Map(), autoconfirm: true, signupsEnabled: true, minPassword: MIN_PASSWORD, bodies: [], sessions: new Map(), refresh: new Map(), attempts: [], settings: [], attemptsHistory: [], settingsHistory: [], clockSkew: 0, maxRows: 1000, legacySettingsBug: false, failNext: [], posted: [] };
  let n = 0, tick = 0, uid = 0;
  const serverNow = () => now() + f.clockSkew + (tick++) / 1000;       // strictly increasing synced_at, like clock_timestamp()
  const issue = user => {
    const access = 'at-' + (++n), refresh = 'rt-' + n;
    f.sessions.set(access, { user, exp: now() + f.expiresIn * 1000 }); f.refresh.set(refresh, user);
    return { access_token: access, refresh_token: refresh, expires_in: f.expiresIn, token_type: 'bearer', user: { id: user.id, email: user.email } };
  };
  f.confirm = email => { f.users.get(email).confirmed = true; };
  f.expireAccessTokens = () => { for (const s of f.sessions.values()) s.exp = 0; };
  f.revokeRefreshTokens = () => f.refresh.clear();
  f.history = (app, userId) => f.attemptsHistory.filter(r => r.app === app && (!userId || r.user_id === userId));
  f.rows = (app, userId) => f.attempts.filter(r => r.app === app && (!userId || r.user_id === userId));

  const SKEW_MS = 5 * 60_000;
  // The sync migrations' guard triggers (20261213 + 20261214): clamp future edit times, tombstones are final, last write wins, and every
  // overwritten OR rejected write is kept in the history tables. `legacySettingsBug` emulates the first migration's shared function, which
  // raised 42703 on every UPDATE of a settings row.
  function guardWrite(table, list, idx, row) {
    const hist = table === 'attempts' ? f.attemptsHistory : f.settingsHistory, vals = r => table === 'attempts' ? [r.result, r.secs, r.deleted].join() : String(r.challenge);
    if (Date.parse(row.updated_at) > serverNow() + SKEW_MS) row = { ...row, updated_at: iso(serverNow() + SKEW_MS) };
    if (idx < 0) { list.push({ ...row, synced_at: iso(serverNow()) }); return null; }
    const old = list[idx];
    if (table === 'settings' && f.legacySettingsBug) return { status: 400, body: { code: '42703', message: 'record "old" has no field "deleted"' } };
    const keep = (r, op) => hist.push({ ...r, op, archived_at: iso(serverNow()) });
    if ((table === 'attempts' && old.deleted) || Date.parse(row.updated_at) < Date.parse(old.updated_at)) {
      if (vals({ ...old, ...row }) !== vals(old)) keep({ ...old, ...row, synced_at: iso(serverNow()) }, table === 'attempts' && old.deleted ? 'rejected_tombstone' : 'rejected_stale');
      return null;
    }
    if (vals({ ...old, ...row }) !== vals(old)) keep(old, 'overwritten');
    list[idx] = { ...old, ...row, synced_at: iso(serverNow()) };
    return null;
  }
  // PostgREST filter subset: eq/gt/gte/lt on columns, plus or=(a,and(b,c)) / and=(...).
  const cmp = (r, k, op, v) => { const x = r[k], num = k === 'synced_at' || k === 'updated_at' ? [Date.parse(x), Date.parse(v)] : k === 'app' || k === 'challenge' ? [String(x), String(v)] : k === 'deleted' ? [String(x), String(v)] : [Number(x), Number(v)];
    return op === 'eq' ? num[0] === num[1] : op === 'gt' ? num[0] > num[1] : op === 'gte' ? num[0] >= num[1] : op === 'lt' ? num[0] < num[1] : false; };
  const split = t => { const out = []; let d = 0, cur = ''; for (const c of t) { if (c === '(') d++; if (c === ')') d--; if (c === ',' && !d) { out.push(cur); cur = ''; } else cur += c; } if (cur) out.push(cur); return out; };
  const evalCond = (r, t) => { const m = t.match(/^(or|and)\((.*)\)$/s); if (m) { const parts = split(m[2]).map(x => evalCond(r, x)); return m[1] === 'or' ? parts.some(Boolean) : parts.every(Boolean); }
    const q = t.match(/^([a-z_]+)\.(eq|gt|gte|lt)\.(.*)$/); if (!q) throw new Error('fake: unsupported filter ' + t); return cmp(r, q[1], q[2], q[3]); };

  f.handle = ({ method, url: u, headers, body }) => {
    const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const U = new URL(u), p = U.pathname;
    f.calls.push({ method, path: p, search: U.search });
    if (method === 'OPTIONS') return json(204);
    if (h.apikey !== f.anonKey) return json(401, { message: 'No API key found in request' });
    const data = body ? JSON.parse(body) : undefined;
    if (p === '/auth/v1/signup') {
      f.bodies.push(data);
      if (!f.signupsEnabled) return json(422, { code: 422, error_code: 'signup_disabled', msg: 'Signups not allowed for this instance' });
      if (!data.email || !/^[^@\s]+@[^@\s]+$/.test(data.email)) return json(400, { code: 400, error_code: 'validation_failed', msg: 'Unable to validate email address: invalid format' });
      if (String(data.password || '').length < f.minPassword) return json(422, { code: 422, error_code: 'weak_password', msg: `Password should be at least ${f.minPassword} characters.` });
      if (f.users.has(data.email) && f.autoconfirm) return json(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
      let user = f.users.get(data.email);
      if (!user) f.users.set(data.email, user = { id: `00000000-0000-4000-8000-${String(++uid).padStart(12, '0')}`, email: data.email, password: data.password, confirmed: f.autoconfirm });
      return json(200, f.autoconfirm ? issue(user) : { id: user.id, email: user.email, confirmation_sent_at: iso(now()) });   // confirm on: a user, no session
    }
    if (p === '/auth/v1/token' && U.searchParams.get('grant_type') === 'password') {
      f.bodies.push(data);
      const user = f.users.get(data.email);
      if (!user || user.password !== data.password) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      if (!user.confirmed) return json(400, { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
      return json(200, issue(user));
    }
    if (p === '/auth/v1/token') {
      const user = f.refresh.get(data && data.refresh_token);
      if (!user) return json(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
      f.refresh.delete(data.refresh_token); return json(200, issue(user));      // rotation: the old refresh token dies
    }
    if (p === '/auth/v1/logout') return json(204);
    const m = p.match(/^\/rest\/v1\/(attempts|settings|attempts_history|settings_history)$/);
    if (!m) return json(404, { message: 'not found' });
    const table = m[1], list = f[table === 'attempts_history' ? 'attemptsHistory' : table === 'settings_history' ? 'settingsHistory' : table];
    const inj = f.failNext.findIndex(x => x.match(method, p, U.search)); if (inj >= 0) { const x = f.failNext.splice(inj, 1)[0]; return json(x.status, x.body || { message: 'injected' }); }
    const session = f.sessions.get((h.authorization || '').replace(/^Bearer /, ''));
    if (!session) return json(401, { code: 'PGRST301', message: h.authorization === 'Bearer ' + f.anonKey ? 'permission denied for table ' + table : 'JWT invalid' });
    if (session.exp <= now()) return json(401, { code: 'PGRST303', message: 'JWT expired' });
    const me = session.user.id;
    if (method === 'GET') {
      let rows = list.filter(r => r.user_id === me);                        // RLS: select using (user_id = auth.uid())
      for (const [k, v] of U.searchParams) {
        if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
        if (k === 'or' || k === 'and') { rows = rows.filter(r => evalCond(r, k + v)); continue; }
        const q = v.match(/^(eq|gt|gte|lt)\.(.*)$/); if (!q) continue;
        rows = rows.filter(r => cmp(r, k, q[1], q[2]));
      }
      const order = (U.searchParams.get('order') || '').split(',').filter(Boolean).map(s => s.split('.')[0]);
      rows.sort((a, b) => { for (const k of order) { const d = k.endsWith('_at') ? Date.parse(a[k]) - Date.parse(b[k]) : a[k] - b[k]; if (d) return d; } return 0; });
      const off = Number(U.searchParams.get('offset') || 0), lim = Math.min(f.maxRows, Number(U.searchParams.get('limit') || f.maxRows));
      const cols = (U.searchParams.get('select') || '*').split(',');
      return json(200, rows.slice(off, off + lim).map(r => cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]]))));
    }
    if (method === 'POST') {
      if (/history$/.test(table)) return json(403, { code: '42501', message: 'permission denied for table ' + table });
      const rows = Array.isArray(data) ? data : [data], pref = h.prefer || '', upsert = /merge-duplicates/.test(pref), ignore = /ignore-duplicates/.test(pref);
      const keys = table === 'attempts' ? ['app', 'item_id', 'ts'] : ['app'];
      for (const r of rows) {
        if (r.user_id !== undefined && r.user_id !== me) return json(403, { code: '42501', message: 'new row violates row-level security policy for table "' + table + '"' });
        if (table === 'attempts' && ![0, 1, 2].includes(r.result)) return json(400, { code: '23514', message: 'check constraint' });
      }
      f.posted.push({ table, rows, prefer: pref });
      const seen = new Set(), inserted = [];
      for (const r of rows) {
        const full = { user_id: me, updated_at: iso(serverNow()), ...(table === 'attempts' ? { secs: 0, deleted: false } : {}), ...r };
        const kk = keys.map(k => full[k]).join('|'); if (upsert && seen.has(kk)) return json(400, { code: '21000', message: 'ON CONFLICT DO UPDATE command cannot affect row a second time' }); seen.add(kk);
        const idx = list.findIndex(x => x.user_id === me && keys.every(k => x[k] === full[k]));
        if (idx >= 0 && ignore) continue;
        if (idx >= 0 && !upsert) return json(409, { code: '23505', message: 'duplicate key' });
        const err = guardWrite(table, list, idx, full); if (err) return json(err.status, err.body);
        if (idx < 0) inserted.push(full);
      }
      if (/return=representation/.test(pref)) { const cols = (U.searchParams.get('select') || '*').split(','); return json(201, inserted.map(r => cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]])))); }
      return json(201);
    }
    return json(405, { message: 'method not allowed' });             // no DELETE policy
  };

  // fetch()-compatible wrapper for unit tests
  f.fetch = async (u, init = {}) => {
    if (f.offline) throw new TypeError('fetch failed');
    const r = f.handle({ method: init.method || 'GET', url: String(u), headers: init.headers, body: init.body });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (!r.body) throw new Error('empty'); return JSON.parse(r.body); } };
  };
  // Playwright page.route() handler for e2e tests
  f.route = async route => {
    const req = route.request();
    if (f.offline) return route.abort('internetdisconnected');
    const r = f.handle({ method: req.method(), url: req.url(), headers: req.headers(), body: req.postData() });
    return route.fulfill({ status: r.status, headers: r.headers, body: r.body });
  };
  return f;
}
module.exports = { createFake, PASSWORD: 'correct horse' };
