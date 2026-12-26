// Workload simulation for the scheduler in src/srs.js (the real pickNext/review are used).
// MODEL ASSUMPTIONS (not measured): recall probability = exp(-elapsed/S); S starts at 6 days, x2.4 after a correct
// answer, x0.4 (min 2 d) after a miss; 25 s per card. Treat results as relative comparisons, not predictions.
// usage: node tools/simulate-srs.mjs [days=180] [minutesPerDay=30] [items=1400]
import { pickNext, review, dueItems, isSeen, DAY, MAX_DUE_FOR_NEW, DAILY_BUDGET } from '../src/srs.js';

const days = +process.argv[2] || 180, minutes = +process.argv[3] || 30, N = +process.argv[4] || 1400, SEC = 25;
let seed = 12345; const rand = () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32; // deterministic

function run(policy) {
  seed = 12345;
  const items = Array.from({ length: N }, (_, i) => ({ id: i + 1 })), records = {}, mem = {};
  const rows = []; let acc = [0, 0], newTotal = 0;
  for (let d = 0; d < days; d++) {
    const day0 = d * DAY + 8 * 3600e3; let now = day0, done = 0, newToday = 0, wrong = 0;
    const dueStart = dueItems(items, records, now).length;
    const recent = [];
    while (done < minutes * 60 / SEC) {
      const dueNow = dueItems(items, records, now).length;
      const allowNew = policy === 'old' ? true : newToday < policy.cap && dueNow < (policy.backlog ?? MAX_DUE_FOR_NEW);
      const it = pickNext(items, records, recent, now, rand, allowNew);
      if (!it) break;
      const m = mem[it.id] || (mem[it.id] = { S: 6 * DAY, last: now });
      const first = !isSeen(records[it.id]);
      const ok = first ? rand() < 0.35 : rand() < Math.exp(-(now - m.last) / m.S);   // brand-new items are mostly guesses
      if (first) newToday++;
      if (!first) { acc[1]++; if (ok) acc[0]++; }
      m.S = ok ? m.S * 2.4 : Math.max(2 * DAY, m.S * 0.4); m.last = now;
      if (!ok) wrong++;
      records[it.id] = review(records[it.id], ok, now);
      recent.push(it.id); if (recent.length > 4) recent.shift();
      done++; now += SEC * 1000;
    }
    newTotal += newToday;
    if ((d + 1) % 15 === 0 || d === 0) rows.push({ day: d + 1, dueAtStart: dueStart, cards: done, newToday, seen: Object.keys(records).length, recallRate: acc[1] ? Math.round(100 * acc[0] / acc[1]) + '%' : '–' });
    if ((d + 1) % 15 === 0) acc = [0, 0];
  }
  return rows;
}

const policies = process.env.COMPARE ? JSON.parse(process.env.COMPARE) : ['old', { cap: Infinity, backlog: MAX_DUE_FOR_NEW }];
for (const policy of policies) {
  console.log(`\n== ${policy === 'old' ? 'OLD intake (no cap, new items mixed in 25% of the time)' : `${policy.cap === Infinity ? 'no daily cap' : 'cap ' + policy.cap + ' new/day'}, no new items while >= ${policy.backlog ?? MAX_DUE_FOR_NEW} are due`} — ${minutes} min/day, ${N} items`);
  console.table(run(policy));
}
