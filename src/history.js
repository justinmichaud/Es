// Attempt history = the source of truth. Item records (box, due...) are DERIVED by replaying attempts through the
// scheduler, so deleting or editing an attempt, or retuning the scheduler, stays consistent.
// An attempt is a compact tuple: [itemId, timestampMs, result, seconds]. Never reorder or repurpose these slots.
import { review } from './srs.js';

export const RIGHT = 1, WRONG = 0, MISSPELLED = 2; // MISSPELLED = knew it, but would have misspelled it: scheduled like a miss
export const isRight = r => r === RIGHT;

export function derive(base, attempts) {
  const records = structuredClone(base || {});          // legacy snapshot from before history existed
  for (const [id, t, r] of [...attempts].sort((a, b) => a[1] - b[1])) records[id] = review(records[id], isRight(r), t);
  return records;
}

export const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function todayStats(attempts, records, now) {
  const start = startOfDay(now), mine = attempts.filter(a => a[1] >= start);
  return {
    answers: mine.length,
    minutes: Math.round(mine.reduce((n, a) => n + (a[3] || 0), 0) / 60),
    newItems: Object.values(records).filter(r => r.first >= start).length,
  };
}
