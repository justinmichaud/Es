import test from 'node:test';
import assert from 'node:assert/strict';
import { review, pickNext, nextDue, dueItems, isDue, isNeverMissed, isMastered, formatWait, INTERVALS, MIN, DAY, MAX_DUE_FOR_NEW, DAILY_BUDGET } from '../../src/srs.js';

const NOW = 1_000_000_000_000;

test('interval ladder is increasing, starts with a same-session step and ends at 120 days', () => {
  assert.equal(INTERVALS[0], 10 * MIN); assert.equal(INTERVALS[1], DAY); assert.equal(INTERVALS.at(-1), 120 * DAY);
  for (let i = 1; i < INTERVALS.length; i++) assert.ok(INTERVALS[i] > INTERVALS[i - 1]);
  assert.ok(MAX_DUE_FOR_NEW < DAILY_BUDGET);
});
test('review: first correct answer -> box 1, due in 1 day', () => {
  const r = review(undefined, true, NOW);
  assert.deepEqual([r.box, r.seen, r.right, r.wrong, r.due, r.first], [1, 1, 1, 0, NOW + INTERVALS[1], NOW]);
});
test('review: correct answers climb to the top box and stay there', () => {
  let r; for (let i = 0; i < 9; i++) r = review(r, true, NOW);
  assert.equal(r.box, INTERVALS.length - 1); assert.equal(r.due, NOW + INTERVALS[INTERVALS.length - 1]); assert.ok(isMastered(r));
});
test('review: wrong answer drops two boxes, is due immediately and is remembered', () => {
  let r = { box: 4, seen: 5, right: 5, wrong: 0, due: NOW + DAY };
  r = review(r, false, NOW);
  assert.deepEqual([r.box, r.wrong, r.due, r.lastWrong], [2, 1, NOW, NOW]);
  assert.equal(review({ box: 1, seen: 1, right: 1, wrong: 0, due: 0 }, false, NOW).box, 0); // never below 0
});
test('review does not mutate its input', () => {
  const rec = { box: 1, seen: 1, right: 1, wrong: 0, due: 5 }; review(rec, true, NOW); assert.equal(rec.box, 1);
});
test('isDue / isMastered', () => {
  assert.ok(!isDue(undefined, NOW)); assert.ok(!isDue({ seen: 0, due: 0 }, NOW));
  assert.ok(isDue({ seen: 1, due: NOW }, NOW)); assert.ok(!isDue({ seen: 1, due: NOW + 1 }, NOW));
  assert.ok(!isMastered({ seen: 1, box: 3 })); assert.ok(isMastered({ seen: 1, box: 4 }));
});

const items = ['a', 'b', 'c', 'd'].map((x, i) => ({ id: i + 1 }));
const missed = t => ({ seen: 1, wrong: 1, due: t, lastWrong: t });   // what review() leaves after a wrong answer
test('pickNext: oldest-due item first when due items exist (rand < .75)', () => {
  const recs = { 1: missed(NOW - 10), 2: missed(NOW - 50), 3: { seen: 1, due: NOW + 1000 } };
  assert.equal(pickNext(items, recs, [], NOW, () => 0.5).id, 2);
});
test('pickNext: sometimes serves a new item even when due ones exist (rand >= .75)', () => {
  const recs = { 1: missed(NOW - 10), 2: missed(NOW - 50), 3: { seen: 1, due: NOW + 1000 } };
  assert.equal(pickNext(items, recs, [], NOW, () => 0.9).id, 4);
});
test('pickNext: no new items when new items are not allowed', () => {
  const recs = { 1: { seen: 1, due: NOW + 5 } };
  assert.equal(pickNext(items, recs, [], NOW, () => 0, false), null);
  assert.equal(pickNext(items, { ...recs, 2: missed(NOW - 5) }, [], NOW, () => 0.99, false).id, 2);
});
test('pickNext: new items when nothing is due', () => {
  assert.equal(pickNext(items, { 1: { seen: 1, due: NOW + 5 } }, [], NOW, () => 0).id, 2);
});
test('pickNext: skips recent ids, but falls back to a due recent one rather than nothing', () => {
  const recs = { 1: missed(NOW - 1), 2: { seen: 1, due: NOW + 9 }, 3: { seen: 1, due: NOW + 9 }, 4: { seen: 1, due: NOW + 9 } };
  assert.equal(pickNext(items, recs, [1], NOW, () => 0.5)?.id, 1);
  assert.equal(pickNext(items, { ...recs, 1: missed(NOW - 1), 2: missed(NOW - 2) }, [2], NOW, () => 0.5).id, 1);
});
test('pickNext: an unseen item in the recent window is still shown when nothing else is left', () => {
  const recs = { 1: review(undefined, true, NOW), 2: review(undefined, true, NOW), 3: review(undefined, true, NOW) };
  assert.equal(pickNext(items, recs, [4], NOW).id, 4);
});
test('pickNext: null when everything is seen and not due', () => {
  const recs = Object.fromEntries(items.map(i => [i.id, { seen: 1, due: NOW + DAY }]));
  assert.equal(pickNext(items, recs, [], NOW), null);
});
test('pickNext: a missed item comes back after the recent window', () => {
  const recs = {}; recs[1] = review(undefined, false, NOW);
  assert.notEqual(pickNext(items, recs, [1], NOW, () => 0.5)?.id, 1); // still in the recent window
  assert.equal(pickNext(items, recs, [], NOW, () => 0.5).id, 1);
});
test('isNeverMissed: one miss is enough, a later right answer does not undo it', () => {
  const right = review(undefined, true, NOW), wrong = review(right, false, NOW + DAY), again = review(wrong, true, NOW + 2 * DAY);
  assert.deepEqual([undefined, right, wrong, again].map(isNeverMissed), [false, true, false, false]);
});
test('never-missed items are held back while the challenge has new items, however overdue', () => {
  const later = NOW + 100 * DAY, recs = { 1: review(undefined, true, NOW), 2: review(undefined, true, NOW), 3: review(undefined, true, NOW) };
  assert.deepEqual(dueItems(items, recs, later), []);
  for (const r of [0, 0.5, 0.99]) assert.equal(pickNext(items, recs, [], later, () => r).id, 4);
  assert.equal(pickNext(items, recs, [], later, () => 0, false), null, 'also when new items are paused');
  recs[2] = review(recs[2], false, NOW + DAY);
  assert.deepEqual(dueItems(items, recs, later).map(i => i.id), [2], 'a missed item still comes back');
});
test('an item missed once and then right follows the intervals, new items or not', () => {
  const rec = review(review(undefined, false, NOW), true, NOW), recs = { 1: rec, 2: review(undefined, true, NOW) };
  assert.equal(rec.due, NOW + DAY);
  assert.deepEqual(dueItems(items, recs, NOW + DAY - 1), []);
  assert.deepEqual(dueItems(items, recs, NOW + DAY).map(i => i.id), [1]);
  assert.equal(nextDue(items, recs), NOW + DAY);
  assert.equal(nextDue(items, { 2: recs[2] }), null, 'held items have no next review yet');
  recs[1] = review(rec, true, NOW + DAY); assert.equal(recs[1].due, NOW + 4 * DAY);
});
test('never-missed items return, oldest due first, once every item has been seen', () => {
  const recs = { 1: review(undefined, true, NOW + 9), 2: review(undefined, true, NOW), 3: review(undefined, true, NOW + 5), 4: review(undefined, true, NOW + 7) };
  assert.equal(dueItems(items, recs, NOW + 2 * DAY).length, 4);
  assert.equal(pickNext(items, recs, [], NOW + 2 * DAY).id, 2);
  assert.equal(pickNext(items, recs, [], NOW + MIN), null, 'the normal waiting time still applies');
});
test('nextDue', () => {
  assert.equal(nextDue(items, {}), null);
  assert.equal(nextDue(items, { 1: missed(50), 2: missed(20) }), 20);
});
test('formatWait', () => {
  assert.equal(formatWait(10 * MIN), '10 min'); assert.equal(formatWait(0), '1 min');
  assert.equal(formatWait(5 * 60 * MIN), '5 h'); assert.equal(formatWait(3 * DAY), '3 days');
});
