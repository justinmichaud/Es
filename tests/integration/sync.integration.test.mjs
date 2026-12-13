// REAL Postgres + REAL PostgREST integration tests for src/sync.js (opt-in: PASADO_PG=1, see README.md). They run the shipped client and the
// shipped migrations, unchanged, against the real thing; the fake in tests/helpers/fake-supabase.cjs can hide exactly the bugs found here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/store.js';
import { createSync } from '../../src/sync.js';
import { available, skipReason, startStack, jwt, SECRET } from './stack.mjs';

const skip = available() ? false : skipReason();
const mem = () => { const m = {}; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } }; };
const PW = 'correct horse';
const clock = { t: Date.now(), now: () => clock.t, tick: ms => { clock.t += ms; } };
const keysOf = d => d.store.data.attempts.map(a => a.slice(0, 4).join(',')).sort();
let stack;
const T0 = Date.now() - 86_400_000;

const device = (st, key = 'pasado.v1', over = {}) => {
  const storage = over.storage || mem(), store = createStore(storage, key, clock.now);
  const sync = createSync({ store, storage, config: { url: st.url, anonKey: st.anonKey }, now: clock.now, setTimer: () => 0, clearTimer() {}, ...over.sync });
  return { store, storage, sync, reopen: () => device(st, key, { storage }) };
};
const login = async (d, email, create = false) => { create ? await d.sync.signUp(email, PW) : await d.sync.signIn(email, PW); return d.sync.sync(); };
const rows = (st, where = 'true') => st.psql(`select item_id, ts, result, secs, deleted from attempts where ${where} order by item_id, ts`).split('\n').filter(Boolean);
const count = (st, tbl = 'attempts') => Number(st.psql(`select count(*) from ${tbl}`));

test('real PostgREST: the stack starts and the shipped migrations apply (twice, idempotent)', { skip }, async () => {
  stack = await startStack();
  for (const f of ['20261213000000_pasado_sync.sql', '20261214000000_pasado_guard_fix_and_history.sql']) stack.psql(`select 1`);
  assert.equal(stack.psql(`select count(*) from pg_trigger where tgname in ('attempts_guard','settings_guard')`), '2');
});

test('ROOT CAUSE of "Sync problem" on the second device: with ONLY the first migration the settings upsert fails with 42703; attempts still sync and the reason is reported', { skip }, async () => {
  const st = await startStack({ migrations: ['20261213000000_pasado_sync.sql'] });
  try {
    const a = device(st); a.store.addAttempt(1, T0, 1, 3); a.store.setChallenge('past'); await login(a, 'o@example.com', true);
    assert.equal(a.sync.status().state, 'idle'); assert.equal(a.sync.status().warning, '', 'first device: settings row is inserted, no conflict');
    const b = device(st); b.store.addAttempt(2, T0 + 1000, 1, 2); b.store.setChallenge('other');
    await login(b, 'o@example.com'); const s = b.sync.status();
    assert.equal(s.state, 'idle', 'answers are not blocked by a settings problem');
    assert.match(s.warning, /settings: HTTP 400 42703 record "old" has no field "deleted"/, 'exact server reason is surfaced');
    assert.deepEqual(keysOf(b), [`1,${T0},1,3`, `2,${T0 + 1000},1,2`]); assert.equal(count(st), 2);
    assert.match(b.sync.debugInfo(), /42703/);
  } finally { await st.stop(); }
});

test('after the fix migration the same two-device scenario syncs cleanly, challenge included', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st); a.store.addAttempt(1, T0, 1, 3); a.store.addAttempt(2, T0 + 1000, 0, 4); a.store.setChallenge('past'); await login(a, 'o@example.com', true);
    clock.tick(1000);
    const b = device(st); b.store.addAttempt(3, T0 + 2000, 1, 2); b.store.addAttempt(4, T0 + 3000, 0, 5); b.store.setChallenge('other'); clock.tick(1000);
    await login(b, 'o@example.com'); assert.equal(b.sync.status().state, 'idle'); assert.equal(b.sync.status().warning, '');
    clock.tick(1000); await a.sync.sync();
    assert.deepEqual(keysOf(a), keysOf(b)); assert.equal(keysOf(a).length, 4); assert.equal(count(st), 4);
    assert.equal(count(st, 'attempts_history'), 0, 'nothing was overwritten, so nothing archived');
    assert.equal(st.psql(`select challenge from settings`), 'other', 'the later deliberate choice wins');
    assert.equal(count(st, 'settings_history'), 1, 'and the earlier one is kept');
  } finally { await st.stop(); }
});

test('first sync of a device never overwrites server rows (insert-only); a deliberate newer edit still wins; the loser is archived', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st); a.store.addAttempt(1, T0, 1, 3); await login(a, 'o@example.com', true);
    const b = device(st); b.store.data.attempts.push([1, T0, 0, 9]);               // same attempt key, different content, but NOT an edit made on b
    clock.tick(1000); await login(b, 'o@example.com');
    assert.deepEqual(rows(st), [`1|${T0}|1|3|f`], 'server row untouched'); assert.equal(b.store.data.attempts[0][2], 1, 'b adopted the server copy');
    clock.tick(1000); b.store.setResult(0, 2); await b.sync.sync();                     // a deliberate edit
    assert.deepEqual(rows(st), [`1|${T0}|2|3|f`]); assert.equal(st.psql(`select op, result from attempts_history`), 'overwritten|1');
    clock.tick(1000); await a.sync.sync(); assert.equal(a.store.data.attempts[0][2], 2);
  } finally { await st.stop(); }
});

test('stale device: an older edit pushed later is rejected and kept in attempts_history; tombstones are final and also archived', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st), b = device(st); await login(a, 'o@example.com', true); await login(b, 'o@example.com');
    a.store.addAttempt(1, T0, 1, 3); a.store.addAttempt(2, T0 + 1, 1, 3); await a.sync.sync(); await b.sync.sync();
    clock.tick(1000); b.store.setResult(0, 2);                                       // b edits first, offline
    clock.tick(1000); a.store.setResult(0, 0); await a.sync.sync();                  // a edits later and syncs first
    clock.tick(1000); await b.sync.sync();
    assert.equal(rows(st, 'item_id = 1')[0], `1|${T0}|0|3|f`); assert.equal(b.store.data.attempts[0][2], 0);
    assert.match(st.psql(`select string_agg(op || ':' || result, ',' order by id) from attempts_history where item_id = 1`), /rejected_stale:2/, 'the loser is kept');
    clock.tick(1000); a.store.remove(1); await a.sync.sync(); assert.equal(rows(st, 'item_id = 2')[0], `2|${T0 + 1}|0|0|t`);
    clock.tick(1000); b.store.setResult(1, 0); await b.sync.sync();
    assert.deepEqual(b.store.data.attempts.map(x => x[0]), [1], 'tombstone reached b'); assert.equal(rows(st, 'item_id = 2')[0], `2|${T0 + 1}|0|0|t`, 'still deleted');
    assert.equal(count(st), 2, 'rows are never physically deleted');
  } finally { await st.stop(); }
});

test('a device whose clock is far in the future cannot win forever: edit time is clamped to server time + 5 minutes', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st); a.store.addAttempt(1, T0, 1, 3); await login(a, 'o@example.com', true);
    const fast = { t: Date.now() + 10 * 365 * 86_400_000 }, b = device(st, 'pasado.v1', { sync: { now: () => fast.t } });
    b.store.data.attempts.push([1, T0, 1, 3]); await login(b, 'o@example.com');
    b.store.setResult(0, 2); await b.sync.sync();
    assert.ok(Number(st.psql(`select extract(epoch from updated_at) * 1000 from attempts`)) < Date.now() + 6 * 60_000, 'clamped');
    assert.equal(rows(st)[0], `1|${T0}|2|3|f`);
    await new Promise(r => setTimeout(r, 10));
    clock.t = Date.now() + 6 * 60_000; a.store.setResult(0, 0); await a.sync.sync();      // a's clock is "normal" but later than the clamp
    assert.equal(rows(st)[0], `1|${T0}|0|3|f`, 'an honest later edit beats the skewed device');
    clock.t = Date.now();
  } finally { await st.stop(); }
});

test('big histories: >500 per upload batch and >1000 rows per page, plus ties on synced_at, all arrive on a new device', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st), b = device(st);
    for (let i = 0; i < 2600; i++) a.store.data.attempts.push([i % 70 + 1, T0 + i, 1, 3]);
    await login(a, 'o@example.com', true); assert.equal(a.sync.status().state, 'idle'); assert.equal(count(st), 2600);
    st.psql(`update attempts set synced_at = '2026-01-01T00:00:00Z' where ts % 3 = 0`);          // many identical cursors: the tie-break must not skip rows
    st.gateway.log.length = 0; await login(b, 'o@example.com'); assert.equal(b.store.data.attempts.length, 2600); assert.deepEqual(keysOf(a), keysOf(b));
    assert.ok(st.gateway.log.filter(l => l.method === 'GET' && l.path.endsWith('/attempts')).length >= 3, 'paged');
  } finally { await st.stop(); }
});

test('interrupted syncs lose nothing: a dropped connection mid-push and mid-pull, then the next sync completes both sides', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st), b = device(st); await login(a, 'o@example.com', true); await login(b, 'o@example.com');
    for (let i = 0; i < 1200; i++) a.store.addAttempt(i % 60 + 1, T0 + i, 1, 3);
    for (let i = 0; i < 30; i++) b.store.addAttempt(100 + i, T0 + 5000 + i, 0, 1);
    let posts = 0; st.gateway.failNext.push({ match: (m, p) => m === 'POST' && p.endsWith('/attempts') && ++posts === 2, destroy: true });   // second batch dies
    assert.equal(await a.sync.sync(), false); assert.equal(a.sync.status().state, 'offline', a.sync.status().error);
    assert.equal(count(st), 500, 'first batch is in'); assert.equal(a.sync.status().pending, 700, 'the rest is still queued');
    await b.sync.sync(); const before = b.store.data.attempts.length; assert.equal(before, 530, '500 pulled + own 30');
    let gets = 0; st.gateway.failNext.push({ match: (m, p) => m === 'GET' && p.endsWith('/attempts') && ++gets === 2, destroy: true });   // pull dies on page 2
    assert.equal(await b.sync.sync(), false); assert.equal(b.store.data.attempts.length, before, 'a failed pull changes nothing');
    assert.equal(await a.sync.sync(), true); assert.equal(await b.sync.sync(), true); assert.equal(await a.sync.sync(), true);
    assert.equal(count(st), 1230); assert.deepEqual(keysOf(a), keysOf(b)); assert.equal(keysOf(a).length, 1230);
    // app killed mid first sync: state persisted by the store survives a reopen
    const c = device(st); c.store.addAttempt(900, T0 + 9000, 1, 1); let kill = true;
    st.gateway.failNext.push({ match: (m, p) => kill && m === 'POST' && p.endsWith('/attempts') ? (kill = false, true) : false, destroy: true });
    await c.sync.signIn('o@example.com', PW); await c.sync.sync();                          // sign-in's own sync dies on the push; the explicit one then completes
    const c2 = c.reopen(); assert.equal(await c2.sync.sync(), true); assert.equal(count(st), 1231); assert.equal(c2.store.data.attempts.length, 1231);
  } finally { await st.stop(); }
});

test('rows that change while a pull is paging are not skipped (keyset paging)', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st), b = device(st);
    for (let i = 0; i < 2300; i++) a.store.data.attempts.push([i % 70 + 1, T0 + i, 1, 3]);
    await login(a, 'o@example.com', true);
    let n = 0; st.gateway.failNext.push({ match: (m, p) => m === 'GET' && p.endsWith('/attempts') && ++n === 2 && (st.psql(`update attempts set result = 2 where ts < ${T0 + 400}`), false), status: 500 });
    await login(b, 'o@example.com'); assert.equal(b.store.data.attempts.length, 2300);
  } finally { await st.stop(); }
});

test('RLS and grants on the real database: no cross-user reads; history is read-only for the owner; no DELETE anywhere', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st), b = device(st); a.store.addAttempt(1, T0, 1, 3); await login(a, 'a@example.com', true);
    clock.tick(1000); a.store.setResult(0, 2); await a.sync.sync();
    await login(b, 'b@example.com', true); assert.equal(b.store.data.attempts.length, 0);
    const tok = who => { const id = st.psql(`select id from auth.users where email = '${who}'`); return { id, t: jwt({ sub: id, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600 }) }; };
    const A = tok('a@example.com'), B = tok('b@example.com'), q = (t, path, init = {}) => fetch(st.apiUrl + path, { ...init, headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json', ...init.headers } });
    assert.equal((await (await q(A.t, '/attempts_history')).json()).length, 1, 'owner reads own history');
    assert.equal((await (await q(B.t, '/attempts_history')).json()).length, 0, 'other user sees none');
    assert.equal((await (await q(B.t, '/attempts')).json()).length, 0);
    for (const [m, p] of [['POST', '/attempts_history'], ['PATCH', '/attempts_history?id=gt.0'], ['DELETE', '/attempts_history?id=gt.0'], ['DELETE', '/attempts?item_id=gt.0'], ['DELETE', '/settings?app=neq.x']]) {
      const r = await q(A.t, p, { method: m, body: m === 'DELETE' ? undefined : JSON.stringify({ user_id: A.id, app: 'x', item_id: 1, ts: 1, op: 'x' }) });
      assert.ok([401, 403].includes(r.status), `${m} ${p} -> ${r.status}`);
    }
    assert.equal((await q(B.t, '/attempts', { method: 'POST', body: JSON.stringify({ user_id: A.id, app: 'x', item_id: 1, ts: 1, result: 1 }) })).status, 403, 'forged user_id');
    const anon = await fetch(st.apiUrl + '/attempts'); assert.ok([401, 403].includes(anon.status), 'anon has no privileges');
    assert.equal(count(st), 1); assert.equal(count(st, 'attempts_history'), 1);
  } finally { await st.stop(); }
});

test('Reset/Import cloud erase is explicit only: a normal sync of an empty device never tombstones; replaceRemote does, and history keeps the rows', { skip }, async () => {
  const st = await startStack();
  try {
    const a = device(st); a.store.addAttempt(1, T0, 1, 3); a.store.addAttempt(2, T0 + 1, 1, 3); await login(a, 'o@example.com', true);
    a.store.reset(); await a.sync.sync(); assert.equal(a.store.data.attempts.length, 2, 'cloud data comes back after a reset'); assert.equal(rows(st).every(r => r.endsWith('|f')), true);
    a.store.reset(); const r = await a.sync.replaceRemote(); assert.deepEqual([r.ok, r.removed], [true, 2]); assert.equal(rows(st).every(x => x.endsWith('|t')), true);
    assert.equal(count(st, 'attempts_history'), 2, 'the live copies are archived');
  } finally { await st.stop(); }
});

test.after(async () => { if (stack) await stack.stop(); });
