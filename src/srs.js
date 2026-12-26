// Spaced repetition: pure functions, no DOM, no storage.
export const MIN = 60e3, DAY = 864e5;
// Interval after a correct answer, by box 0..7: 10 min, then 1/3/7/16/35 days, then ~x2.2 per step capped at 120 days.
// Rationale and sources: docs/srs-research.md; workload check: tools/simulate-srs.mjs.
export const INTERVALS = [10 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 77 * DAY, 120 * DAY];
export const MASTERED_BOX = 4;
export const RECENT = 4; // an item is not repeated within this many cards
// Workload for a 30 min/day habit at ~25 s/card = ~72 cards. There is no daily limit on new items;
// new ones only pause while MAX_DUE_FOR_NEW items of the challenge are due (see docs/scheduler.md, tools/simulate-srs.mjs).
export const DAILY_BUDGET = 72;       // cards per day that fit in the time budget (shown as the daily goal)
export const MAX_DUE_FOR_NEW = 40;

export const isSeen = rec => !!(rec && rec.seen);
export const isDue = (rec, now) => isSeen(rec) && rec.due <= now;
// Seen and right every time. One miss (or "marked for review") puts an item on the normal review intervals for good.
export const isNeverMissed = rec => isSeen(rec) && !rec.wrong;
export const hasNew = (items, records) => items.some(i => !isSeen(records[i.id]));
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

// Items of one challenge that are in the review rotation. Never-missed items are held back while the challenge still has
// new ones, however old their due date is; items missed at least once always follow their intervals.
export function reviewItems(items, records) {
  const hold = hasNew(items, records);
  return items.filter(i => isSeen(records[i.id]) && !(hold && isNeverMissed(records[i.id])));
}
export const dueItems = (items, records, now) => reviewItems(items, records).filter(i => isDue(records[i.id], now));

// Next item: due items first (oldest due), mixed with new ones (25% of the time when both exist).
// Returns null when nothing is due and nothing is new.
export function pickNext(items, records, recentIds, now, rand = Math.random, allowNew = true) {
  const ok = items.filter(i => !recentIds.includes(i.id));
  const allDue = dueItems(items, records, now).sort((a, b) => records[a.id].due - records[b.id].due);
  const due = allDue.filter(i => !recentIds.includes(i.id));
  const fresh = allowNew ? ok.filter(i => !isSeen(records[i.id])) : [];
  if (due.length && (!fresh.length || rand() < 0.75)) return due[0];
  if (fresh.length) return fresh[Math.floor(rand() * fresh.length)];
  return allDue[0] || (allowNew && items.find(i => !isSeen(records[i.id]))) || null; // only recent ones are left
}

export function nextDue(items, records) {
  const t = reviewItems(items, records).map(i => records[i.id].due);
  return t.length ? Math.min(...t) : null;
}

export function formatWait(ms) {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 90) return m + ' min';
  const h = Math.round(ms / 60 / MIN);
  return h < 36 ? h + ' h' : Math.round(ms / DAY) + ' days';
}
