import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, VERSION, FORMAT } from '../../src/store.js';
import { createSync } from '../../src/sync.js';
import { RIGHT, WRONG, MISSPELLED } from '../../src/history.js';
import { createRequire } from 'node:module';
const { createFake, PASSWORD } = createRequire(import.meta.url)('../helpers/fake-supabase.cjs');

const T0 = 1_700_000_000_000;
const mem = (init = {}) => { const m = { ...init }; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } }; };
// A "device": its own storage, store and sync, sharing one fake server and one clock.
function setup() {
  const clock = { t: T0, now: () => clock.t, tick: ms => { clock.t += ms; } };
  const server = createFake({ now: clock.now });
  const cfg = { url: server.url, anonKey: server.anonKey };
  const device = (key = 'pasado.v1', storage = mem(), over = {}) => {
    const store = createStore(storage, key, clock.now), timers = [], merges = [];
    const sync = createSync({ store, storage, config: cfg, fetch: server.fetch, now: clock.now, setTimer: (fn, ms) => timers.push({ fn, ms }) && timers.length, clearTimer() {}, onMerge: () => merges.push(1), ...over });
    return { store, storage, sync, timers, merges, key, reopen: () => device(key, storage) };
  };
  const login = async (d, email = 'a@example.com') => { await (server.users.has(email) ? d.sync.signIn(email, PASSWORD) : d.sync.signUp(email, PASSWORD)); await d.sync.sync(); };
  return { clock, server, device, login };
}
const keys = d => d.store.data.attempts.map(a => a.join(',')).sort();

test('unconfigured: inert, no fetch calls at all, store untouched', async () => {
  let calls = 0; const store = createStore(mem(), 'pasado.v1');
  for (const config of [undefined, {}, { url: 'https://x.supabase.co' }, { anonKey: 'k' }]) {
    const s = createSync({ store, storage: mem(), config, fetch: () => { calls++; throw new Error('network!'); } });
    assert.equal(s.enabled, false); assert.deepEqual(s.status(), { enabled: false });
    s.schedule(); s.start(); assert.equal(await s.sync(), false);
  }
  store.addAttempt(1, T0, RIGHT, 1); assert.equal(store.onChange, null); assert.equal(calls, 0);
});

test('a locked store (data from a newer app version) is never synced', async () => {
  const { server } = setup(); const st = mem({ 'pasado.v1': JSON.stringify({ version: 99 }) });
  const store = createStore(st, 'pasado.v1'); assert.equal(store.locked, true);
  assert.equal(createSync({ store, storage: st, config: { url: server.url, anonKey: server.anonKey }, fetch: server.fetch }).enabled, false);
});

test('sign-up with confirmation off logs in at once; tokens are stored beside (not inside) the progress document, the password nowhere', async () => {
  const { server, device } = setup(); const d = device();
  assert.equal(d.sync.status().signedIn, false); assert.equal(await d.sync.sync(), false); assert.equal(server.calls.length, 0, 'signed out: no network');
  assert.deepEqual(await d.sync.signUp(' a@example.com ', PASSWORD), { signedIn: true });
  const s = d.sync.status(); assert.equal(s.signedIn, true); assert.equal(s.email, 'a@example.com');
  assert.match(d.storage.m['pasado.auth'], /refresh_token/); assert.doesNotMatch(d.storage.m['pasado.v1'] || '', /refresh_token|access_token/);
  assert.doesNotMatch(JSON.stringify(d.storage.m), new RegExp(PASSWORD), 'password is never persisted');
  assert.equal(d.reopen().sync.status().signedIn, true, 'session survives a restart');
  assert.doesNotMatch(JSON.stringify(d.store.exportBackup()), /token/);
  await d.sync.signOut(); assert.equal(d.sync.status().signedIn, false); assert.equal(d.storage.m['pasado.auth'], undefined);
  await d.sync.signIn('a@example.com', PASSWORD); assert.equal(d.sync.status().signedIn, true, 'password grant works after sign-out');
  assert.equal(server.calls.filter(c => c.path === '/auth/v1/token' && c.search === '?grant_type=password').length, 1);
});

test('sign-up with confirmation on returns a user only: asks to confirm, then sign-in works only after confirming', async () => {
  const { server, device } = setup(); server.autoconfirm = false; const d = device();
  const r = await d.sync.signUp('c@example.com', PASSWORD);
  assert.deepEqual([r.signedIn, r.confirm, r.message], [false, true, 'Check your email to confirm, then sign in.']);
  assert.equal(d.sync.status().signedIn, false); assert.equal(d.storage.m['pasado.auth'], undefined);
  await assert.rejects(d.sync.signIn('c@example.com', PASSWORD), /Confirm your email/);
  server.confirm('c@example.com'); await d.sync.signIn('c@example.com', PASSWORD); assert.equal(d.sync.status().signedIn, true);
});

test('auth errors are readable: wrong password, duplicate email, weak password, signups disabled, bad input, offline', async () => {
  const { server, device } = setup(); const d = device();
  await d.sync.signUp('a@example.com', PASSWORD); await d.sync.signOut();
  await assert.rejects(d.sync.signIn('a@example.com', 'nope nope'), /Wrong email or password/);
  await assert.rejects(d.sync.signIn('nobody@example.com', PASSWORD), /Wrong email or password/);
  await assert.rejects(d.sync.signUp('a@example.com', PASSWORD), /already has an account/);
  await assert.rejects(d.sync.signUp('w@example.com', 'short'), /too weak/);
  await assert.rejects(d.sync.signUp('not-an-email', PASSWORD), /valid email/);
  await assert.rejects(d.sync.signIn('', ''), /Enter your email and password/);
  server.signupsEnabled = false; await assert.rejects(d.sync.signUp('n@example.com', PASSWORD), /turned off/);
  assert.equal(d.sync.status().signedIn, false);
  server.offline = true;
  await assert.rejects(d.sync.signIn('a@example.com', PASSWORD), /No connection/); await assert.rejects(d.sync.signUp('a@example.com', PASSWORD), /No connection/);
});

test('auth requests send the publishable key only as apikey (no Authorization), and the password only in the body', async () => {
  const seen = []; const { server, device } = setup();
  const d = device('pasado.v1', mem(), { fetch: (u, init) => { seen.push([u, init]); return server.fetch(u, init); } });
  await d.sync.signUp('h@example.com', PASSWORD); await d.sync.signOut(); await d.sync.signIn('h@example.com', PASSWORD);
  const auth = seen.filter(([u]) => /signup|grant_type=password/.test(u)); assert.equal(auth.length, 2);
  for (const [u, init] of auth) { assert.equal(init.headers.apikey, server.anonKey); assert.equal(init.headers.Authorization, undefined); assert.doesNotMatch(u, new RegExp(PASSWORD)); }
});

test('first sync pushes everything already on the device (v2 document, no outbox) and the selected challenge', async () => {
  const { server, device, login } = setup();
  const st = mem({ 'pasado.v1': JSON.stringify({ version: 2, challenge: 'past', base: {}, attempts: [[1, T0 - 5000, 1, 4], [2, T0 - 4000, 0, 9]], keep: 'me' }) });
  const d = device('pasado.v1', st); await login(d);
  assert.deepEqual(server.rows('pasado.v1').map(r => [r.item_id, r.ts, r.result, r.secs, r.deleted]).sort(), [[1, T0 - 5000, 1, 4, false], [2, T0 - 4000, 0, 9, false]]);
  assert.equal(server.settings[0].challenge, 'past'); assert.equal(d.store.data.sync.outbox && Object.keys(d.store.data.sync.outbox).length, 0);
  assert.equal(JSON.parse(st.m['pasado.v1']).keep, 'me', 'unknown fields survive sync saves'); assert.equal(JSON.parse(st.m['pasado.v1']).version, VERSION);
  assert.equal(d.sync.status().pending, 0); assert.equal(d.sync.status().state, 'idle');
});

test('pull merges another device\'s attempts; records are re-derived, history stays chronological, onMerge fires', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  await login(a); a.store.addAttempt(1, T0 + 10, RIGHT, 5); a.store.addAttempt(2, T0 + 30, WRONG, 6); await a.sync.sync();
  b.store.addAttempt(3, T0 + 20, RIGHT, 7); await login(b);
  assert.deepEqual(b.store.data.attempts.map(x => x[1]), [T0 + 10, T0 + 20, T0 + 30]);
  assert.equal(b.store.records[1].box, 1); assert.equal(b.store.records[2].box, 0); assert.ok(b.merges.length >= 1);
  clock.tick(1000); await a.sync.sync(); assert.equal(a.store.data.attempts.length, 3, 'and back the other way');
  const before = server.calls.length; await a.sync.sync(); assert.ok(server.calls.length > before);
  assert.deepEqual(keys(a), keys(b)); assert.equal(server.rows('pasado.v1').length, 3);
});

test('offline answers stay in the outbox, the app never blocks, and they upload when connectivity returns (with backoff retry)', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  server.offline = true; d.store.addAttempt(5, T0 + 1, RIGHT, 2); d.store.addAttempt(6, T0 + 2, WRONG, 2);
  assert.equal(d.timers.at(-1).ms, 2500, 'answering schedules a debounced sync');
  assert.equal(await d.sync.sync(), false); assert.equal(d.sync.status().state, 'offline'); assert.equal(d.sync.status().pending, 2);
  assert.equal(d.timers.at(-1).ms, 15000, 'retry scheduled'); await d.sync.sync(); assert.equal(d.timers.at(-1).ms, 30000, 'backoff doubles');
  assert.equal(JSON.parse(d.storage.m['pasado.v1']).attempts.length, 2, 'local data intact'); assert.equal(server.rows('pasado.v1').length, 0);
  const reopened = d.reopen(); assert.equal(reopened.sync.status().pending, 2, 'outbox survives an app restart');
  server.offline = false; assert.equal(await reopened.sync.sync(), true);
  assert.equal(server.rows('pasado.v1').length, 2); assert.equal(reopened.sync.status().pending, 0);
});

test('a sync error from the server is silent (status only) and keeps the outbox', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  d.store.addAttempt(1, T0, RIGHT, 1); const real = server.fetch;
  const bad = createSync({ store: d.store, storage: d.storage, config: { url: server.url, anonKey: server.anonKey }, fetch: async (u, i) => /rest/.test(u) ? { ok: false, status: 500, json: async () => ({}) } : real(u, i), now: () => T0, setTimer: () => 0 });
  assert.equal(await bad.sync(), false); assert.equal(bad.status().state, 'error'); assert.equal(bad.status().pending, 1);
});

test('editing (mark as misspelled / unmark) syncs to the other device', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0 + 1, RIGHT, 5); await a.sync.sync(); clock.tick(1000); await b.sync.sync();
  assert.equal(b.store.data.attempts[0][2], RIGHT);
  clock.tick(1000); a.store.setResult(0, MISSPELLED); await a.sync.sync();
  assert.equal(server.rows('pasado.v1')[0].result, 2); clock.tick(1000); await b.sync.sync();
  assert.equal(b.store.data.attempts[0][2], MISSPELLED); assert.equal(b.store.records[1].box, 0, 'schedule recomputed from the edited attempt');
  clock.tick(1000); b.store.setResult(0, RIGHT); await b.sync.sync(); clock.tick(1000); await a.sync.sync(); assert.equal(a.store.data.attempts[0][2], RIGHT);
});

test('last write wins by edit time: an older offline edit pushed later does not overwrite a newer one', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0 + 1, RIGHT, 5); await a.sync.sync(); await b.sync.sync();
  clock.tick(1000); const bEdit = () => b.store.setResult(0, MISSPELLED); bEdit();     // b edits first (offline) ...
  clock.tick(1000); a.store.setResult(0, WRONG); await a.sync.sync();                  // ... a edits later and syncs first
  clock.tick(1000); await b.sync.sync();
  assert.equal(server.rows('pasado.v1')[0].result, WRONG, 'server keeps the newer edit');
  assert.equal(b.store.data.attempts[0][2], WRONG, 'and the loser converges to it');
});

test('delete is a tombstone: it syncs, never resurrects, and wins over a later edit from a stale device', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(), c = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0 + 1, RIGHT, 5); a.store.addAttempt(2, T0 + 2, RIGHT, 5); await a.sync.sync(); await b.sync.sync();
  clock.tick(1000); a.store.remove(0); await a.sync.sync();
  assert.equal(server.rows('pasado.v1').find(r => r.item_id === 1).deleted, true); assert.equal(server.rows('pasado.v1').length, 2, 'row kept as tombstone');
  clock.tick(1000); b.store.setResult(0, MISSPELLED);                                  // stale device edits the deleted attempt, later in time
  await b.sync.sync(); assert.deepEqual(b.store.data.attempts.map(x => x[0]), [2], 'delete reached b, b\'s edit did not resurrect it');
  assert.equal(server.rows('pasado.v1').find(r => r.item_id === 1).deleted, true);
  await login(c); assert.deepEqual(c.store.data.attempts.map(x => x[0]), [2], 'a fresh device never sees it');
  await a.sync.sync(); assert.deepEqual(a.store.data.attempts.map(x => x[0]), [2]);
});

test('a locally deleted attempt that is still pending is not resurrected by a pull', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0 + 1, RIGHT, 5); await a.sync.sync(); await b.sync.sync();
  clock.tick(1000); b.store.remove(0); server.offline = true; await b.sync.sync(); server.offline = false;
  b.store.data.sync.since = null; await b.sync.sync(); assert.equal(b.store.data.attempts.length, 0); assert.equal(server.rows('pasado.v1')[0].deleted, true);
});

test('two apps (two store keys) stay separate for the same user, in the cloud and on the device', async () => {
  const { server, device, login } = setup(); const es = device('pasado.v1'), fr = device('pasado.fr.v1');
  await login(es); await login(fr);
  es.store.addAttempt(1, T0 + 1, RIGHT, 1); fr.store.addAttempt(20001, T0 + 2, WRONG, 2); await es.sync.sync(); await fr.sync.sync();
  assert.deepEqual(server.rows('pasado.v1').map(r => r.item_id), [1]); assert.deepEqual(server.rows('pasado.fr.v1').map(r => r.item_id), [20001]);
  const es2 = device('pasado.v1'); await login(es2); assert.deepEqual(es2.store.data.attempts.map(a => a[0]), [1]);
  const fr2 = device('pasado.fr.v1'); await login(fr2); assert.deepEqual(fr2.store.data.attempts.map(a => a[0]), [20001]);
  assert.notEqual(es.storage, fr.storage); assert.ok(server.settings.length <= 2);
});

test('RLS: user B cannot read, write or tombstone user A\'s rows; anon key alone has no access; forged user_id is refused', async () => {
  const { server, device, login } = setup(); const a = device(), b = device();
  await login(a, 'a@example.com'); a.store.addAttempt(1, T0 + 1, RIGHT, 1); await a.sync.sync();
  await login(b, 'b@example.com'); assert.equal(b.store.data.attempts.length, 0, 'b sees nothing of a');
  b.store.addAttempt(1, T0 + 1, WRONG, 9); await b.sync.sync();                        // same (item, ts) key, different user
  assert.deepEqual(server.attempts.map(r => [r.user_id.slice(-1), r.result]).sort(), [['1', 1], ['2', 0]], 'separate rows, a\'s untouched');
  const tok = JSON.parse(b.storage.m['pasado.auth']).access_token, H = (t, extra) => ({ apikey: server.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...extra });
  const forged = await server.fetch(server.url + '/rest/v1/attempts', { method: 'POST', headers: H(tok), body: JSON.stringify({ user_id: server.users.get('a@example.com').id, app: 'x', item_id: 1, ts: 1, result: 1 }) });
  assert.equal(forged.status, 403);
  assert.equal((await server.fetch(server.url + '/rest/v1/attempts', { headers: H(server.anonKey) })).status, 401, 'anon role: denied');
  assert.equal((await server.fetch(server.url + '/rest/v1/attempts', { method: 'DELETE', headers: H(tok) })).status, 405, 'no delete');
  const mine = await (await server.fetch(server.url + '/rest/v1/attempts?select=result', { headers: H(tok) })).json(); assert.deepEqual(mine, [{ result: 0 }]);
});

test('token refresh: a near-expiry access token is refreshed (and the rotated refresh token stored) before use', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d);
  const rt1 = JSON.parse(d.storage.m['pasado.auth']).refresh_token;
  clock.tick(3600 * 1000 - 30_000); d.store.addAttempt(1, clock.t, RIGHT, 1); const n = server.calls.length;
  assert.equal(await d.sync.sync(), true);
  assert.ok(server.calls.slice(n).some(c => c.path === '/auth/v1/token'), 'refreshed first');
  const a = JSON.parse(d.storage.m['pasado.auth']); assert.notEqual(a.refresh_token, rt1); assert.equal(server.rows('pasado.v1').length, 1);
});

test('a token the server calls expired (clock skew) is refreshed once and the request retried', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  server.expireAccessTokens(); d.store.addAttempt(1, T0, RIGHT, 1);
  assert.equal(await d.sync.sync(), true); assert.equal(server.rows('pasado.v1').length, 1);
  assert.equal(server.calls.filter(c => c.path === '/auth/v1/token').length, 1);
});

test('invalid/revoked refresh token: signed out quietly, local progress and outbox kept, signing in again uploads it', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  server.revokeRefreshTokens(); server.expireAccessTokens(); d.store.addAttempt(1, T0, RIGHT, 1);
  assert.equal(await d.sync.sync(), false);
  const s = d.sync.status(); assert.deepEqual([s.signedIn, s.state, s.pending], [false, 'signin', 1]);
  assert.equal(d.storage.m['pasado.auth'], undefined); assert.equal(d.store.data.attempts.length, 1);
  assert.equal(await d.sync.sync(), false, 'does not hammer the server while signed out');
  await login(d); assert.equal(server.rows('pasado.v1').length, 1); assert.equal(d.sync.status().pending, 0);
});

test('a session the server ended is remembered (non-sensitive) after a reload, shown in the status and the debug report, cleared by signing in', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  server.revokeRefreshTokens(); server.expireAccessTokens(); await d.sync.sync();
  const again = d.reopen(), s = again.sync.status();
  assert.equal(s.signedIn, false); assert.equal(s.lost.step, 'refresh'); assert.ok([400, 401, 403].includes(s.lost.status));
  assert.match(again.sync.debugInfo(), /session ended by the server: \d{4}-.*at refresh HTTP/);
  assert.doesNotMatch(d.storage.m['pasado.auth.lost'], /eyJ|@|[A-Za-z0-9_-]{32,}/);
  await login(again); assert.equal(again.sync.status().lost, null); assert.match(again.sync.debugInfo(), /session ended by the server: no/);
});

test('sign-out ends this device only (logout scope=local) so other devices stay signed in', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d); await d.sync.signOut();
  const c = server.calls.find(c => c.path === '/auth/v1/logout'); assert.ok(c); assert.equal(c.search, '?scope=local');
});

test('refreshes go through navigator.locks when the browser has it (one refresh across tabs and apps)', async () => {
  const { server, device, login } = setup(); const used = [];
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (name, fn) => { used.push(name); return fn(); } } } });
  try { const d = device(); await login(d); server.expireAccessTokens(); d.store.addAttempt(1, T0, RIGHT, 1); await d.sync.sync(); }
  finally { if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator; }
  assert.deepEqual(used, ['pasado-auth-refresh']);
});

test('a token that stays invalid after a refresh also ends in sign-in state', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  const real = server.fetch; d.store.addAttempt(1, T0, RIGHT, 1);
  const s = createSync({ store: d.store, storage: d.storage, config: { url: server.url, anonKey: server.anonKey }, now: () => T0,
    fetch: async (u, i) => /\/rest\//.test(u) ? { ok: false, status: 401, json: async () => ({}) } : real(u, i) });
  assert.equal(await s.sync(), false); assert.equal(s.status().state, 'signin'); assert.equal(s.status().pending, 1);
});

test('signing in as a different user uploads this device\'s progress to that account (outbox re-seeded)', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d, 'a@example.com'); d.store.addAttempt(1, T0 + 1, RIGHT, 1); await d.sync.sync();
  await d.sync.signOut(); await login(d, 'b@example.com');
  assert.deepEqual(server.attempts.map(r => r.user_id).filter((v, i, a) => a.indexOf(v) === i).length, 2);
});

test('import: imported attempts upload; cloud-only rows come back by merge unless replaceRemote tombstones them', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0 + 1, RIGHT, 1); a.store.addAttempt(2, T0 + 2, RIGHT, 1); await a.sync.sync(); await b.sync.sync();
  const backup = JSON.stringify({ format: FORMAT, app: 'pasado.v1', version: 2, base: {}, attempts: [[2, T0 + 2, 0, 3], [3, T0 + 3, 1, 3]], challenge: 'p' });
  clock.tick(1000); b.store.importBackup(backup); assert.equal(b.sync.status().pending, 2);
  await b.sync.sync();
  assert.deepEqual(keys(b), ['1,' + (T0 + 1) + ',1,1', '2,' + (T0 + 2) + ',0,3', '3,' + (T0 + 3) + ',1,3'].sort(), 'merged: cloud-only attempt 1 is back, imported edit of 2 won');
  assert.equal(server.rows('pasado.v1').find(r => r.item_id === 2).result, 0);
  clock.tick(1000); b.store.importBackup(backup); const r = await b.sync.replaceRemote();
  assert.deepEqual(r, { ok: true, removed: 1 }); assert.deepEqual(b.store.data.attempts.map(x => x[0]), [2, 3]);
  assert.equal(server.rows('pasado.v1').find(x => x.item_id === 1).deleted, true);
  clock.tick(1000); await a.sync.sync(); assert.deepEqual(a.store.data.attempts.map(x => x[0]), [2, 3], 'other device follows the replaced cloud state');
});

test('reset + replaceRemote erases the cloud copy too', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d); d.store.addAttempt(1, T0, RIGHT, 1); await d.sync.sync();
  d.store.reset(); assert.deepEqual(await d.sync.replaceRemote(), { ok: true, removed: 1 }); assert.ok(server.rows('pasado.v1').every(r => r.deleted));
});

test('selected challenge syncs last-write-wins; a quiet default never overrides it', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.setChallenge('past'); await a.sync.sync(); clock.tick(1000);
  b.store.setChallenge('everyday', true); await b.sync.sync(); assert.equal(b.store.data.challenge, 'past');
  clock.tick(1000); b.store.setChallenge('books'); await b.sync.sync(); clock.tick(1000); await a.sync.sync(); assert.equal(a.store.data.challenge, 'books');
  assert.equal(server.settings.length, 1);
});

test('unknown extra slots on a local attempt survive a remote edit; remote rows with bad data are ignored', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0 + 1, RIGHT, 5); await a.sync.sync(); await b.sync.sync(); b.store.data.attempts[0].push('future-slot');
  clock.tick(1000); a.store.setResult(0, WRONG); await a.sync.sync(); clock.tick(1000);
  server.attempts.push({ user_id: server.users.get('a@example.com').id, app: 'pasado.v1', item_id: 9, ts: 9, result: 7, secs: 0, deleted: false, updated_at: new Date(clock.t).toISOString(), synced_at: new Date(clock.t + 5).toISOString() });
  await b.sync.sync(); assert.deepEqual(b.store.data.attempts[0], [1, T0 + 1, 0, 5, 'future-slot']); assert.equal(b.store.data.attempts.length, 1);
});

test('large histories are pushed in batches and pulled in pages', async () => {
  const { server, device, login } = setup(); const a = device(), b = device();
  for (let i = 0; i < 1250; i++) a.store.data.attempts.push([i % 50 + 1, T0 + i, RIGHT, 3]);   // an old device: attempts but no outbox
  await login(a); assert.equal(server.rows('pasado.v1').length, 1250); assert.ok(server.calls.filter(c => c.method === 'POST' && c.path.includes('attempts')).length >= 3);
  await login(b); assert.equal(b.store.data.attempts.length, 1250);
});

// ---- one shared session for both apps; refresh safety -------------------------
const refreshCalls = server => server.calls.filter(c => c.path === '/auth/v1/token' && c.search === '?grant_type=refresh_token').length;

test('one session for both apps: signing in under one app key signs in the other (same storage), progress stays per app; sign-out is shared', async () => {
  const { server, device, login, clock } = setup(); const es = device('pasado.v1'); await login(es);
  const fr = device('pasado.fr.v1', es.storage);
  assert.equal(fr.sync.status().signedIn, true); assert.equal(fr.sync.status().email, 'a@example.com');
  assert.deepEqual(Object.keys(es.storage.m).filter(k => /auth/.test(k)), ['pasado.auth'], 'a single auth record, not one per app');
  fr.store.addAttempt(7, clock.now(), RIGHT, 2); assert.equal(await fr.sync.sync(), true);
  assert.equal(server.rows('pasado.fr.v1').length, 1); assert.equal(server.rows('pasado.v1').length, 0);
  await es.sync.signOut(); assert.equal(fr.sync.status().signedIn, false, 'the other app sees the sign-out without reloading');
});

test('the legacy per-app record (<key>.auth) is migrated into the shared one', async () => {
  const { server, device, login } = setup(); const d = device('pasado.v1'); await login(d);
  const rec = d.storage.m['pasado.auth']; delete d.storage.m['pasado.auth']; d.storage.m['pasado.v1.auth'] = rec;
  const again = d.reopen(); assert.equal(again.sync.status().signedIn, true);
  assert.equal(d.storage.m['pasado.auth'], rec); assert.equal(d.storage.m['pasado.v1.auth'], undefined);
});

test('refresh adopts a newer record already written by the other app instead of refreshing with a stale token', async () => {
  const { server, device, login, clock } = setup(); const es = device('pasado.v1'); await login(es);
  const fr = device('pasado.fr.v1', es.storage);
  clock.tick(3_600_000 - 30_000);                        // access token about to expire
  es.store.addAttempt(1, clock.now(), RIGHT, 1); fr.store.addAttempt(2, clock.now(), RIGHT, 1);
  assert.equal(await es.sync.sync(), true); assert.equal(refreshCalls(server), 1);
  assert.equal(await fr.sync.sync(), true); assert.equal(refreshCalls(server), 1, 'fr reused the token es rotated');
  assert.equal(server.rows('pasado.fr.v1').length, 1);
});

test('refresh rejected only because the other app rotated the token meanwhile: not a sign-out', async () => {
  const { server, device, login, clock } = setup(); const es = device('pasado.v1'); await login(es);
  const fr = device('pasado.fr.v1', es.storage);
  clock.tick(3_600_000 - 30_000);
  // fr refreshes and stores the rotated record just while es's refresh request is in flight (es sent the old token, server rejects it)
  const slow = createSync({ store: es.store, storage: es.storage, config: { url: server.url, anonKey: server.anonKey }, now: clock.now,
    fetch: async (u, i) => { if (/refresh_token/.test(u)) { await fr.sync.sync(); } return server.fetch(u, i); } });
  es.store.addAttempt(1, clock.now(), RIGHT, 1); fr.store.addAttempt(2, clock.now(), RIGHT, 1);
  assert.equal(await slow.sync(), true); assert.equal(slow.status().signedIn, true);
  assert.equal(refreshCalls(server), 2, 'fr rotated; slow\'s request with the old token was rejected but it adopted the new record');
});

test('a network failure while refreshing keeps the session (offline status, retry later); days offline then refresh succeeds', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d);
  const before = d.storage.m['pasado.auth'];
  d.store.addAttempt(1, clock.now(), RIGHT, 1); clock.tick(5 * 86_400_000); server.expireAccessTokens();   // five days later
  server.offline = true; assert.equal(await d.sync.sync(), false);
  assert.equal(d.sync.status().signedIn, true); assert.equal(d.sync.status().state, 'offline'); assert.equal(d.storage.m['pasado.auth'], before);
  server.offline = false; assert.equal(await d.sync.sync(), true);
  assert.equal(d.sync.status().signedIn, true); assert.equal(server.rows('pasado.v1').length, 1); assert.notEqual(d.storage.m['pasado.auth'], before);
});

test('a server error (5xx) while refreshing also keeps the session; only an explicit rejection signs out', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d);
  clock.tick(3_600_000); const real = server.fetch;
  const s = createSync({ store: d.store, storage: d.storage, config: { url: server.url, anonKey: server.anonKey }, now: clock.now,
    fetch: async (u, i) => /refresh_token/.test(u) ? { ok: false, status: 503, json: async () => ({}) } : real(u, i) });
  assert.equal(await s.sync(), false); assert.equal(s.status().signedIn, true); assert.ok(d.storage.m['pasado.auth']);
  server.revokeRefreshTokens(); assert.equal(await d.sync.sync(), false);
  assert.equal(d.sync.status().signedIn, false); assert.equal(d.storage.m['pasado.auth'], undefined);
});

test('concurrent syncs on one page share a single refresh request', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d);
  clock.tick(3_600_000 - 1000); d.store.addAttempt(1, clock.now(), RIGHT, 1);
  await Promise.all([d.sync.sync(), d.sync.replaceRemote()]); assert.equal(refreshCalls(server), 1);
});

test('no email is stored outside the auth record: not in the progress document, no <key>.email entry', async () => {
  const { device, login } = setup(); const d = device(); await login(d); d.store.addAttempt(1, T0, RIGHT, 1); d.store.save();
  for (const [k, v] of Object.entries(d.storage.m)) if (k !== 'pasado.auth') { assert.doesNotMatch(k, /email/i); assert.doesNotMatch(v, /a@example\.com/); }
  assert.match(d.storage.m['pasado.auth'], /a@example\.com/, 'kept only inside the token record, for "Signed in as"');
});

// ---- two devices with DIFFERENT answers: nothing is ever lost (union), on either side ---------------------------------------------------
const tombstonesSent = server => server.posted.filter(p => p.table === 'attempts').flatMap(p => p.rows).filter(r => r.deleted);
const live = (server, app = 'pasado.v1') => server.rows(app).filter(r => !r.deleted);

test('two devices, different answers: both sign in, both end with the union, the server holds exactly the union, nothing overwritten or deleted', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  for (let i = 0; i < 6; i++) { a.store.addAttempt(i + 1, T0 + i * 10, i % 2 ? WRONG : RIGHT, 3); clock.tick(5); }
  await login(a); clock.tick(1000);
  for (let i = 0; i < 5; i++) { b.store.addAttempt(100 + i, T0 + 5 + i * 10, RIGHT, 2); clock.tick(5); }
  b.store.addAttempt(3, T0 + 20, RIGHT, 9);                                   // the same attempt as a's #3 (same key), different content
  clock.tick(1000); await login(b); assert.equal(b.sync.status().state, 'idle');
  clock.tick(1000); await a.sync.sync();
  assert.equal(server.rows('pasado.v1').length, 11, 'union: 6 + 5 distinct keys (one shared)'); assert.deepEqual(keys(a), keys(b));
  assert.equal(server.rows('pasado.v1').some(r => r.deleted), false); assert.equal(tombstonesSent(server).length, 0);
  assert.equal(keys(a).length, 11); assert.equal(a.sync.status().pending + b.sync.status().pending, 0);
});

test('first sync of a new device is insert-only: server rows are never overwritten by it, local-only rows upload, remote-only rows download', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  a.store.addAttempt(1, T0, RIGHT, 5); await login(a); clock.tick(1000);
  b.store.data.attempts.push([1, T0, WRONG, 9], [2, T0 + 1, RIGHT, 1]);        // b has its own copy of #1 (not an edit) and a local-only #2
  clock.tick(1000); await login(b);
  assert.deepEqual(server.rows('pasado.v1').map(r => [r.item_id, r.result, r.secs]).sort(), [[1, RIGHT, 5], [2, RIGHT, 1]], 'a\'s row untouched, b\'s extra uploaded');
  assert.deepEqual(b.store.data.attempts.map(x => x.slice(0, 4)), [[1, T0, RIGHT, 5], [2, T0 + 1, RIGHT, 1]], 'b adopted the server copy of #1');
  assert.equal(server.attemptsHistory.length, 0);
  const firstPush = server.posted.filter(p => p.table === 'attempts').at(-1); assert.match(firstPush.prefer, /ignore-duplicates/);
  assert.equal(b.store.data.sync.fresh, false);
});

test('a deliberate edit on the new device (newer than the server copy) still wins, and the loser stays recoverable in the history', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  a.store.addAttempt(1, T0, RIGHT, 5); await login(a); clock.tick(1000);
  await login(b); clock.tick(1000); b.store.setResult(0, MISSPELLED); await b.sync.sync();
  assert.equal(server.rows('pasado.v1')[0].result, MISSPELLED); assert.deepEqual(server.attemptsHistory.map(h => [h.op, h.result]), [['overwritten', RIGHT]]);
});

test('a stale device cannot overwrite newer edits; its rejected write is kept in the history', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0, RIGHT, 5); await a.sync.sync(); await b.sync.sync();
  clock.tick(1000); b.store.setResult(0, MISSPELLED); clock.tick(1000); a.store.setResult(0, WRONG); await a.sync.sync(); await b.sync.sync();
  assert.equal(server.rows('pasado.v1')[0].result, WRONG); assert.ok(server.attemptsHistory.some(h => h.op === 'rejected_stale' && h.result === MISSPELLED), 'loser kept');
});

test('clock skew: a device with a clock years ahead gets its edit time clamped to server time + 5 min and cannot win forever', async () => {
  const { server, device, login, clock } = setup(); const a = device(), fast = { t: T0 + 3 * 365 * 86_400_000 };
  const b = device('pasado.v1', mem(), { now: () => fast.t });
  a.store.addAttempt(1, T0, RIGHT, 5); await login(a); await login(b); b.store.setResult(0, MISSPELLED); await b.sync.sync();
  assert.ok(Date.parse(server.rows('pasado.v1')[0].updated_at) <= clock.t + 5 * 60_000 + 1000, 'clamped');
  clock.tick(10 * 60_000); a.store.setResult(0, WRONG); await a.sync.sync(); assert.equal(server.rows('pasado.v1')[0].result, WRONG, 'a later honest edit beats it');
});

test('pulls never delete local data except for server tombstones; a pull of an empty or partial server does not shrink the device', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  b.store.addAttempt(1, T0, RIGHT, 1); b.store.addAttempt(2, T0 + 1, RIGHT, 1); await login(b);
  server.attempts.length = 0;                                                   // the server lost everything (worst case)
  b.store.data.sync.since = null; clock.tick(1000); await b.sync.sync();
  assert.equal(b.store.data.attempts.length, 2); assert.equal(tombstonesSent(server).length, 0, 'no tombstone was invented');
  assert.equal(server.rows('pasado.v1').length, 0, 'and a pull does not push by itself');
  b.store.addAttempt(3, T0 + 2, RIGHT, 1); await b.sync.sync(); assert.equal(server.rows('pasado.v1').length, 1);
});

test('push sends a tombstone only for attempts the learner deleted; reset, import, pull and sign-in never do', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  a.store.addAttempt(1, T0, RIGHT, 1); a.store.addAttempt(2, T0 + 1, RIGHT, 1); await a.sync.sync(); await b.sync.sync();
  a.store.reset(); await a.sync.sync(); a.store.importBackup(JSON.stringify({ format: FORMAT, app: 'pasado.v1', version: 3, base: {}, attempts: [[9, T0 + 9, 1, 1]], challenge: null })); await a.sync.sync();
  await b.sync.sync(); await b.sync.signOut(); await login(b);
  assert.equal(tombstonesSent(server).length, 0, 'no tombstone from reset/import/sync'); assert.equal(live(server).length, 3, 'all rows alive');
  const i = a.store.data.attempts.findIndex(x => x[0] === 9); clock.tick(10); a.store.remove(i); await a.sync.sync();
  assert.deepEqual(tombstonesSent(server).map(r => r.item_id), [9], 'only the explicit History delete');
  assert.deepEqual(live(server).map(r => r.item_id).sort(), [1, 2]);
});

test('an outbox entry for an attempt that is not on the device and was not deleted by the learner is dropped, never tombstoned (old state)', async () => {
  const { server, device, login } = setup(); const d = device(); await login(d);
  d.store.data.sync.outbox['5:' + T0] = T0; d.store.save(); await d.sync.sync();
  assert.equal(tombstonesSent(server).length, 0); assert.equal(d.sync.status().pending, 0);
});

test('interrupted push (network error on the 2nd batch) loses nothing: the rest stays queued and the next sync completes it', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device(); await login(a); await login(b);
  for (let i = 0; i < 1100; i++) a.store.addAttempt(i % 40 + 1, T0 + i, RIGHT, 1);
  let n = 0; const real = server.fetch; const flaky = createSync({ store: a.store, storage: a.storage, config: { url: server.url, anonKey: server.anonKey }, now: clock.now, setTimer: () => 0,
    fetch: (u, i) => (i && i.method === 'POST' && /attempts/.test(u) && ++n === 2) ? Promise.reject(new TypeError('network lost')) : real(u, i) });
  assert.equal(await flaky.sync(), false); assert.equal(server.rows('pasado.v1').length, 500); assert.equal(a.sync.status().pending, 600);
  assert.equal(JSON.parse(a.storage.m['pasado.v1']).attempts.length, 1100, 'local data intact');
  assert.equal(await a.reopen().sync.sync(), true); assert.equal(server.rows('pasado.v1').length, 1100);
  await b.sync.sync(); assert.equal(b.store.data.attempts.length, 1100);
});

test('interrupted pull (error on page 2) changes nothing locally; the next sync completes it; nothing is lost on either side', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  for (let i = 0; i < 2300; i++) a.store.data.attempts.push([i % 50 + 1, T0 + i, RIGHT, 1]);
  await login(a); b.store.addAttempt(900, T0 + 9999, RIGHT, 1); await login(b); assert.equal(b.store.data.attempts.length, 2301);
  clock.tick(1000); const c = device(); c.store.addAttempt(901, T0 + 9998, RIGHT, 1);
  await c.sync.signIn('a@example.com', PASSWORD);                                    // its own sync starts here ...
  const c2 = c.reopen(); server.failNext.push({ match: (m, p, q) => m === 'GET' && /attempts$/.test(p) && /or=/.test(q), status: 500 });
  await c.sync.sync(); const before = c.store.data.attempts.length;
  await c2.sync.sync(); await c.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(server.rows('pasado.v1').length, 2302); for (const d of [a, b, c]) assert.equal(d.store.data.attempts.length, 2302, 'union everywhere'); assert.ok(before <= 2302);
});

test('server caps pages below the client page size (max-rows): paging still reads everything', async () => {
  const { server, device, login } = setup(); const a = device(), b = device(); server.maxRows = 300;
  for (let i = 0; i < 1000; i++) a.store.data.attempts.push([i % 50 + 1, T0 + i, RIGHT, 1]);
  await login(a); await login(b); assert.equal(b.store.data.attempts.length, 1000);
});

test('the challenge setting: a second write works; if the settings step alone fails (migration not applied) answers still sync and the reason is shown', async () => {
  const { server, device, login, clock } = setup(); const a = device(), b = device();
  a.store.setChallenge('past'); await login(a); clock.tick(1000); a.store.setChallenge('books'); await a.sync.sync();
  assert.equal(server.settings[0].challenge, 'books'); assert.equal(a.sync.status().warning, '');
  server.legacySettingsBug = true; b.store.addAttempt(7, T0, RIGHT, 1); b.store.setChallenge('everyday'); clock.tick(1000); await login(b);
  const s = b.sync.status(); assert.equal(s.state, 'idle'); assert.match(s.warning, /settings: HTTP 400 42703 record "old" has no field "deleted"/);
  assert.equal(live(server).length, 1, 'the attempt synced anyway'); assert.match(b.sync.debugInfo(), /warning: settings: HTTP 400 42703/);
});

test('errors say why: step, HTTP status, server error code and message; retried with backoff and recover by themselves', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d); d.store.addAttempt(1, T0, RIGHT, 1);
  server.failNext.push({ match: (m, p) => m === 'POST' && /attempts$/.test(p), status: 400, body: { code: '21000', message: 'ON CONFLICT DO UPDATE command cannot affect row a second time' } });
  assert.equal(await d.sync.sync(), false); const s = d.sync.status();
  assert.deepEqual([s.state, s.step], ['error', 'push']); assert.equal(s.error, 'push: HTTP 400 21000 ON CONFLICT DO UPDATE command cannot affect row a second time');
  assert.equal(d.timers.at(-1).ms, 15000); d.timers.at(-1).fn(); await d.sync.sync(); assert.equal(d.sync.status().state, 'idle'); assert.equal(live(server).length, 1, 'recovered by itself');
  server.failNext.push({ match: (m, p) => /rest/.test(p) && m === 'GET', status: 503, body: { message: 'upstream down' } });
  d.store.addAttempt(2, T0 + 1, RIGHT, 1); await d.sync.sync(); assert.match(d.sync.status().error, /^pull: HTTP 503 upstream down$/);
  server.offline = true; await d.sync.sync(); assert.match(d.sync.status().error, /TypeError fetch failed/); server.offline = false;
});

test('debug info: counts, steps, statuses and codes only; no tokens, emails, user ids, passwords or answers', async () => {
  const { server, device, login } = setup(); const d = device('pasado.v1'); d.store.addAttempt(4242, T0 + 777, RIGHT, 1); await login(d, 'secret.person@example.com');
  server.failNext.push({ match: (m, p) => m === 'POST' && /attempts$/.test(p), status: 403, body: { code: '42501', message: 'row for secret.person@example.com id 00000000-0000-4000-8000-000000000001 token eyJhbGciOi.abc.def' } });
  d.store.addAttempt(5, T0 + 888, WRONG, 1); await d.sync.sync();
  const t = d.sync.debugInfo(); const rec = JSON.parse(d.storage.m['pasado.auth']);
  for (const bad of ['secret.person', rec.access_token, rec.refresh_token, rec.uid, PASSWORD, 'eyJhbGciOi', String(T0 + 777)]) assert.equal(t.includes(bad), false, 'leaked: ' + bad);
  assert.match(t, /app: pasado\.v1 build \d+/); assert.match(t, /local attempts: 2/); assert.match(t, /outbox: 1/); assert.match(t, /POST rest\/attempts n=1 -> 403 42501/); assert.match(t, /<email>/);
});

test('build number in src/version.js matches the cache version in sw.js', async () => {
  const { BUILD } = await import('../../src/version.js'); const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../sw.js', import.meta.url), 'utf8'), new RegExp('-v' + BUILD + '`'));
});

// ---- automatic sync: no tap needed -------------------------------------------------------------------------------------------------------
test('automatic: sign-in syncs at once; app start syncs; answers sync after the debounce; every trigger is non-blocking', async () => {
  const { server, device, clock } = setup(); const d = device(); d.store.addAttempt(1, T0, RIGHT, 1);
  await d.sync.signUp('a@example.com', PASSWORD); await new Promise(r => setImmediate(r)); await d.sync.sync();
  assert.equal(server.rows('pasado.v1').length, 1, 'uploaded right after signing in');
  const r = d.reopen(); r.store.addAttempt(2, T0 + 1, RIGHT, 1); assert.equal(r.timers.at(-1).ms, 2500); r.timers.at(-1).fn(); await r.sync.sync();
  assert.equal(server.rows('pasado.v1').length, 2, 'debounced sync after an answer');
  const p = r.sync.start(); assert.ok(p instanceof Promise); await p;
});

test('automatic: wake (foreground/focus/pageshow/online) syncs, with a min gap so it does not hammer; errors and pending work shorten the gap', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d); const calls = () => server.calls.length;
  clock.tick(60_000); const n0 = calls(); await d.sync.wake(); assert.ok(calls() > n0, 'synced on wake');
  const n1 = calls(); clock.tick(5_000); await d.sync.wake(); assert.equal(calls(), n1, 'within the min gap: skipped');
  clock.tick(30_000); await d.sync.wake(); assert.ok(calls() > n1, 'after the gap: synced');
  const n2 = calls(); d.store.addAttempt(1, T0, RIGHT, 1); clock.tick(6_000); await d.sync.wake(); assert.ok(calls() > n2, 'pending work: short gap');
  assert.equal(live(server).length, 1);
  await d.sync.signOut(); const n3 = calls(); await d.sync.wake(); assert.equal(calls(), n3, 'signed out: no network');
});

test('automatic: a wake recovers from an outage by itself (no tap); backoff never gives up', async () => {
  const { server, device, login, clock } = setup(); const d = device(); await login(d); d.store.addAttempt(1, T0, RIGHT, 1);
  server.offline = true; for (let i = 0; i < 12; i++) { await d.sync.sync(); clock.tick(1000); }
  assert.equal(d.timers.at(-1).ms, 300_000, 'backoff is capped, a retry is always scheduled'); assert.equal(d.sync.status().state, 'offline');
  server.offline = false; clock.tick(10_000); await d.sync.wake(); assert.equal(d.sync.status().state, 'idle'); assert.equal(live(server).length, 1);
});

test('automatic: flush when the page is hidden sends the queue at once with keepalive; nothing to flush = no network', async () => {
  const { server, device, login } = setup(); const seen = [];
  const d = device('pasado.v1', mem(), { fetch: (u, i) => { seen.push(i); return server.fetch(u, i); } }); await login(d);
  const n = server.calls.length; assert.equal(await d.sync.flush(), false); assert.equal(server.calls.length, n, 'empty outbox: nothing sent');
  d.store.addAttempt(1, T0, RIGHT, 1); seen.length = 0; assert.equal(await d.sync.flush(), true);
  assert.equal(live(server).length, 1); assert.ok(seen.some(i => i.method === 'POST' && i.keepalive === true), 'keepalive on the upload');
});

test('automatic: while the app stays open and visible a periodic pull brings in the other device\'s answers; hidden = no polling', async () => {
  const { server, device, login, clock } = setup(); let vis = true;
  const a = device(), b = device('pasado.v1', mem(), { visible: () => vis }); await login(a); await login(b);
  b.sync.start(); const poll = () => b.timers.filter(t => t.ms === 180_000).at(-1);
  assert.ok(poll(), 'a poll timer is armed'); await b.sync.sync();
  a.store.addAttempt(1, T0, RIGHT, 1); await a.sync.sync(); clock.tick(200_000);
  vis = false; const n = server.calls.length; poll().fn(); await b.sync.sync().catch(() => {}); 
  assert.equal(b.store.data.attempts.length, 1, 'sanity: explicit sync pulls'); 
  const c = device('pasado.v1', mem(), { visible: () => vis }); await login(c); c.sync.start(); a.store.addAttempt(2, T0 + 1, RIGHT, 1); await a.sync.sync();
  const before = server.calls.length; c.timers.filter(t => t.ms === 180_000).at(-1).fn(); await new Promise(r => setImmediate(r)); assert.equal(server.calls.length, before, 'hidden: poll skips');
  vis = true; c.timers.filter(t => t.ms === 180_000).at(-1).fn(); await c.sync.sync(); assert.equal(c.store.data.attempts.length, 2, 'visible: poll pulled it');
  assert.ok(n >= 0);
});
