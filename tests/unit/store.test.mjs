import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, migrate, VERSION, FORMAT, DEFAULT_KEY as KEY } from '../../src/store.js';
import { RIGHT, WRONG, MISSPELLED } from '../../src/history.js';
import { DAY } from '../../src/srs.js';

const fake = (init = {}) => { const m = { ...init }; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } }; };
const T = 1_700_000_000_000;

test('starts empty at the current version', () => {
  const s = createStore(fake());
  assert.deepEqual(s.data, { version: VERSION, challenge: null, base: {}, attempts: [], sync: { outbox: {}, dels: {}, since: null, uid: null, fresh: false, cAt: 0, cDirty: false } }); assert.deepEqual(s.records, {});
});

test('attempts are persisted and records are derived from them after reload', () => {
  const st = fake(); const a = createStore(st);
  a.addAttempt(7, T, RIGHT, 12); a.addAttempt(7, T + DAY, WRONG, 20); a.setChallenge('past');
  const b = createStore(st);
  assert.deepEqual(b.data.attempts, [[7, T, 1, 12], [7, T + DAY, 0, 20]]); assert.equal(b.data.challenge, 'past');
  assert.deepEqual([b.records[7].seen, b.records[7].right, b.records[7].wrong, b.records[7].box], [2, 1, 1, 0]);
});

test('marking an answer as misspelled schedules it like a miss; unmarking restores it', () => {
  const s = createStore(fake()); s.addAttempt(1, T, RIGHT, 5);
  const before = { ...s.records[1] }; assert.equal(before.box, 1);
  s.setResult(0, MISSPELLED);
  assert.deepEqual([s.records[1].box, s.records[1].wrong, s.records[1].right, s.records[1].due], [0, 1, 0, T]);
  s.setResult(0, RIGHT); assert.deepEqual(s.records[1], before);
});

test('removing an attempt recomputes the schedule as if it never happened', () => {
  const s = createStore(fake()); s.addAttempt(1, T, RIGHT, 5); s.addAttempt(2, T + 1, WRONG, 5); s.addAttempt(1, T + DAY, RIGHT, 5);
  assert.equal(s.records[1].box, 2);
  s.remove(2); assert.equal(s.records[1].box, 1); s.remove(0); assert.deepEqual(Object.keys(s.records), ['2']);
  s.remove(0); assert.deepEqual(s.records, {});
});

test('v1 documents (the old format) migrate: records become the base snapshot, junk is dropped, progress survives', () => {
  const v1 = { items: { 3: { box: 2, seen: 2, right: 2, wrong: 0, due: T } }, streak: 4, log: [1], set: 'books', challenge: 'past' };
  const d = migrate(v1);
  assert.deepEqual(d, { version: 3, challenge: 'past', base: v1.items, attempts: [], sync: { outbox: {}, dels: {}, since: null, uid: null, fresh: false, cAt: 0, cDirty: false } });
  const s = createStore(fake({ [KEY]: JSON.stringify(v1) }));
  assert.equal(s.records[3].box, 2);
  s.addAttempt(3, T + DAY, RIGHT, 9); assert.equal(s.records[3].box, 3, 'new attempts build on the legacy snapshot');
});

test('v2 documents keep unknown fields and attempts for ids that may no longer exist', () => {
  const doc = { version: 2, challenge: 'x', base: {}, attempts: [[999999, T, 1, 3]], futureField: { a: 1 } };
  const st = fake({ [KEY]: JSON.stringify(doc) }); const s = createStore(st); s.addAttempt(1, T, RIGHT, 1);
  const saved = JSON.parse(st.m[KEY]);
  assert.deepEqual(saved.futureField, { a: 1 }); assert.deepEqual(saved.attempts[0], [999999, T, 1, 3]);
});

test('malformed attempts are filtered, other data kept', () => {
  const d = migrate({ version: 2, base: {}, attempts: [[1, T, 1, 2], 'x', [1], [1, T, 9, 1], [null, T, 1]] });
  assert.deepEqual(d.attempts, [[1, T, 1, 2]]);
});

test('a document from a NEWER version is never overwritten', () => {
  const doc = JSON.stringify({ version: 99, attempts: [[1, T, 1, 1]], who: 'future' });
  const st = fake({ [KEY]: doc }); const s = createStore(st);
  assert.equal(s.locked, true); s.addAttempt(1, T, RIGHT, 1); s.setChallenge('a'); s.save();
  assert.equal(st.m[KEY], doc);
});

test('corrupt JSON is set aside, not silently destroyed', () => {
  const st = fake({ [KEY]: '{not json' }); const s = createStore(st);
  assert.deepEqual(s.records, {}); assert.equal(st.m[KEY + '.corrupt'], '{not json');
});

test('backup round-trip: export has a header and re-imports to identical state', () => {
  const st = fake(); const a = createStore(st); a.addAttempt(5, T, WRONG, 9); a.addAttempt(5, T + 2, RIGHT, 4); a.setChallenge('imperative');
  const backup = a.exportBackup(new Date(T));
  assert.equal(backup.app, KEY); assert.equal(backup.format, FORMAT); assert.equal(backup.version, VERSION); assert.equal(backup.exportedAt, new Date(T).toISOString());
  const b = createStore(fake()); const r = b.importBackup(JSON.stringify(backup));
  assert.deepEqual(r, { attempts: 2, items: 1 });
  assert.deepEqual(b.data.attempts, a.data.attempts); assert.deepEqual(b.records, a.records); assert.equal(b.data.challenge, 'imperative');
  assert.equal(b.data.format, undefined, 'header fields are not persisted');
  assert.equal(backup.sync, undefined, 'the sync outbox never leaves the device in a backup');
});

test('import accepts the old v1 "Copy backup" text (whole old store, no header) and rejects foreign data', () => {
  const old = JSON.stringify({ items: { 1: { box: 1, seen: 1, right: 1, wrong: 0, due: T } }, streak: 1, right: 1, total: 1, set: 'everyday', tense: {}, mix: {}, log: [] });
  const s = createStore(fake()); assert.deepEqual(s.importBackup(old), { attempts: 0, items: 1 });
  assert.throws(() => s.importBackup('{"format":"something-else","version":2}'), /not a Pasado backup/);
  assert.throws(() => s.importBackup('[]'), /not a Pasado/);
  assert.throws(() => s.importBackup('nope'));
  assert.throws(() => s.importBackup(JSON.stringify({ format: FORMAT, version: 4 })), /newer version/);
  assert.equal(s.records[1].box, 1, 'a failed import leaves the existing data untouched');
});

test('reset clears data and storage; storage failures are swallowed', () => {
  const st = fake(); const s = createStore(st); s.addAttempt(1, T, RIGHT, 1); s.reset();
  assert.deepEqual(s.records, {}); assert.equal(st.getItem(KEY), null);
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const b = createStore(broken); b.addAttempt(1, T, RIGHT, 1); b.reset();
});

test('two apps keep separate data in the same storage, and a backup cannot be imported into the other app', () => {
  const st = fake(); const es = createStore(st), fr = createStore(st, 'pasado.fr.v1');
  es.addAttempt(1, T, RIGHT, 1); fr.addAttempt(20001, T, WRONG, 2);
  assert.deepEqual(createStore(st).data.attempts, [[1, T, 1, 1]]);
  assert.deepEqual(createStore(st, 'pasado.fr.v1').data.attempts, [[20001, T, 0, 2]]);
  const backup = JSON.stringify(fr.exportBackup());
  assert.throws(() => es.importBackup(backup), /different app/);
  assert.deepEqual(createStore(st, 'pasado.fr.v1').importBackup(backup), { attempts: 1, items: 1 });
});

test('v2 documents (before sync existed) migrate to v3 and keep their attempts and unknown fields', () => {
  const v2 = { version: 2, challenge: 'x', base: {}, attempts: [[1, T, 1, 2]], extra: 1 };
  const d = migrate(v2);
  assert.equal(d.version, 3); assert.deepEqual(d.attempts, v2.attempts); assert.equal(d.extra, 1); assert.deepEqual(d.sync.outbox, {});
  assert.equal(migrate({ ...v2, sync: { outbox: 'junk', future: 1 } }).sync.future, undefined, 'v2 never had sync state');
  assert.deepEqual(migrate({ ...v2, version: 3, sync: { outbox: 'junk', future: 1 } }).sync.outbox, {}, 'bad outbox repaired, unknown sync fields kept');
});

test('every progress change is queued in the outbox with its edit time; challenge changes mark cDirty unless quiet', () => {
  let clock = 100; const s = createStore(fake(), KEY, () => clock); s.track = true; let fired = 0; s.onChange = () => fired++;
  s.addAttempt(4, T, RIGHT, 3); assert.deepEqual(s.data.sync.outbox, { [`4:${T}`]: 100 });
  clock = 200; s.setResult(0, MISSPELLED); assert.equal(s.data.sync.outbox[`4:${T}`], 200);
  clock = 300; s.remove(0); assert.equal(s.data.sync.outbox[`4:${T}`], 300, 'a delete is an edit too'); assert.equal(s.data.attempts.length, 0);
  assert.equal(fired, 3);
  s.setChallenge('a', true); assert.equal(s.data.sync.cDirty, false); assert.equal(fired, 3);
  clock = 400; s.setChallenge('b'); assert.deepEqual([s.data.sync.cDirty, s.data.sync.cAt, fired], [true, 400, 4]);
});

test('import queues every imported attempt for upload and forces a re-read of the cloud', () => {
  let clock = 500; const s = createStore(fake(), KEY, () => clock); s.track = true;
  s.data.sync.uid = 'u1'; s.data.sync.since = 'x'; s.addAttempt(9, T, RIGHT, 1); s.data.sync.outbox = {};
  s.importBackup(JSON.stringify({ format: FORMAT, app: KEY, version: 2, base: {}, attempts: [[1, T, 1, 2], [2, T + 1, 0, 3]], challenge: 'p' }));
  assert.deepEqual(s.data.sync, { outbox: { [`1:${T}`]: 500, [`2:${T + 1}`]: 500 }, dels: {}, since: null, uid: 'u1', fresh: false, cAt: 500, cDirty: true });
});

test('without sync the outbox is not filled (no extra storage for people who never enable it)', () => {
  const s = createStore(fake()); s.addAttempt(1, T, RIGHT, 1); s.setResult(0, WRONG); s.setChallenge('x');
  assert.deepEqual(s.data.sync, { outbox: {}, dels: {}, since: null, uid: null, fresh: false, cAt: 0, cDirty: false });
});
