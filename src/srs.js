// Spaced repetition: pure functions, no DOM, no storage.
export const MIN = 60e3, DAY = 864e5;
// Interval after a correct answer, by box 0..7: 10 min, then 1/3/7/16/35 days, then ~x2.2 per step capped at 120 days.
// Rationale and sources: docs/srs-research.md; workload check: tools/simulate-srs.mjs.
export const INTERVALS = [10 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 77 * DAY, 120 * DAY];
export const MASTERED_BOX = 4;
export const RECENT = 4; // an item is not repeated within this many cards
// Workload for a 30 min/day habit at ~25 s/card = ~72 cards. New items are throttled so the reviews they create fit:
// at most NEW_PER_DAY a day, and none while MAX_DUE_FOR_NEW items are already due (see docs/scheduler.md, tools/simulate-srs.mjs).
export const DAILY_BUDGET = 72;       // cards per day that fit in the time budget (shown as the daily goal)
export const NEW_PER_DAY = 15;
export const MAX_DUE_FOR_NEW = 40;

export const isSeen = rec => !!(rec && rec.seen);
export const isDue = (rec, now) => isSeen(rec) && rec.due <= now;
export const isMastered = rec => isSeen(rec) && rec.box >= MASTERED_BOX;

// New record after one answer. Right: climb a box and wait. Wrong: drop two boxes and come back soon.
export function review(rec, ok, now) {
  const r = { box: 0, seen: 0, right: 0, wrong: 0, due: 0, ...rec };
  if (!r.seen) r.first = now;
  r.seen++;
  if (ok) { r.right++; r.box = Math.min(INTERVALS.length - 1, r.box + 1); r.due = now + INTERVALS[r.box]; }
  else { r.wrong++; r.box = Math.max(0, r.box - 2); r.lastWrong = now; r.due = now; }
  return r;
}

// Next item: overdue items first (oldest due), mixed with new ones (25% of the time when both exist).
// Returns null when nothing is due and nothing is new.
export function pickNext(items, records, recentIds, now, rand = Math.random, allowNew = true) {
  const ok = items.filter(i => !recentIds.includes(i.id));
  const byDue = list => list.sort((a, b) => records[a.id].due - records[b.id].due);
  const due = byDue(ok.filter(i => isDue(records[i.id], now)));
  const fresh = allowNew ? ok.filter(i => !isSeen(records[i.id])) : [];
  if (due.length && (!fresh.length || rand() < 0.75)) return due[0];
  if (fresh.length) return fresh[Math.floor(rand() * fresh.length)];
  const anyDue = byDue(items.filter(i => isDue(records[i.id], now))); // only recent ones are left
  return anyDue[0] || null;
}

export function nextDue(items, records) {
  const t = items.filter(i => isSeen(records[i.id])).map(i => records[i.id].due);
  return t.length ? Math.min(...t) : null;
}

export function formatWait(ms) {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 90) return m + ' min';
  const h = Math.round(ms / 60 / MIN);
  return h < 36 ? h + ' h' : Math.round(ms / DAY) + ' days';
}
