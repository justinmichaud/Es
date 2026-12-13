// Spaced repetition: pure functions, no DOM, no storage.
export const MIN = 60e3, DAY = 864e5;
export const INTERVALS = [10 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY]; // by box 0..5
export const MASTERED_BOX = 4;
export const RECENT = 4; // an item is not repeated within this many cards

export const isSeen = rec => !!(rec && rec.seen);
export const isDue = (rec, now) => isSeen(rec) && rec.due <= now;
export const isMastered = rec => isSeen(rec) && rec.box >= MASTERED_BOX;

// New record after one answer. Right: climb a box and wait. Wrong: drop two boxes and come back soon.
export function review(rec, ok, now) {
  const r = { box: 0, seen: 0, right: 0, wrong: 0, due: 0, ...rec };
  r.seen++;
  if (ok) { r.right++; r.box = Math.min(INTERVALS.length - 1, r.box + 1); r.due = now + INTERVALS[r.box]; }
  else { r.wrong++; r.box = Math.max(0, r.box - 2); r.lastWrong = now; r.due = now; }
  return r;
}

// Next item: overdue items first (oldest due), mixed with new ones (25% of the time when both exist).
// Returns null when nothing is due and nothing is new.
export function pickNext(items, records, recentIds, now, rand = Math.random) {
  const ok = items.filter(i => !recentIds.includes(i.id));
  const byDue = list => list.sort((a, b) => records[a.id].due - records[b.id].due);
  const due = byDue(ok.filter(i => isDue(records[i.id], now)));
  const fresh = ok.filter(i => !isSeen(records[i.id]));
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
