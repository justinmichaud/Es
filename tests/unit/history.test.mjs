import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, todayStats, startOfDay, RIGHT, WRONG, MISSPELLED } from '../../src/history.js';
import { review, DAY } from '../../src/srs.js';

const T = new Date(2026, 5, 10, 9, 0, 0).getTime();

test('derive replays attempts through the scheduler', () => {
  const a = [[1, T, RIGHT, 5], [1, T + DAY, RIGHT, 5], [2, T, WRONG, 5]];
  const r = derive({}, a);
  assert.deepEqual(r[1], review(review(undefined, true, T), true, T + DAY)); assert.deepEqual(r[2], review(undefined, false, T));
});
test('derive does not depend on array order, never mutates its inputs and starts from the legacy base', () => {
  const base = { 9: { box: 3, seen: 3, right: 3, wrong: 0, due: 0 } }, attempts = [[9, T + DAY, RIGHT, 1], [9, T, RIGHT, 1]];
  const copy = JSON.stringify([base, attempts]);
  assert.equal(derive(base, attempts)[9].box, 5);
  assert.equal(JSON.stringify([base, attempts]), copy);
});
test('a misspelled answer counts as a miss for scheduling', () => {
  assert.deepEqual(derive({}, [[1, T, MISSPELLED, 5]])[1], derive({}, [[1, T, WRONG, 5]])[1]);
});
test('todayStats: answers, minutes and items first seen today', () => {
  const y = T - DAY, attempts = [[1, y, RIGHT, 30], [1, T, RIGHT, 90], [2, T + 1000, WRONG, 60]];
  const s = todayStats(attempts, derive({}, attempts), T + 5000);
  assert.deepEqual(s, { answers: 2, minutes: 3, newItems: 1 });
  assert.equal(startOfDay(T + 5000), new Date(2026, 5, 10).getTime());
});
