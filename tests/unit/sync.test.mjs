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
