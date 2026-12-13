import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const targets = read('./fixtures/past-irregular-targets.json');
const past = read('../data/past.json');

// Normalise 'levantarse'-style infinitives so reflexives count for their base verb.
const base = inf => { const v = inf.trim().toLowerCase(); return v.endsWith('se') && /(ar|er|ir|ír)$/.test(v.slice(0, -2)) ? v.slice(0, -2) : v; };
const have = new Map(); // "inf|tense" -> Set(forms)
for (const it of past) for (const a of it.answers) {
  const k = base(it.infinitive) + '|' + a.tense; if (!have.has(k)) have.set(k, new Set()); have.get(k).add(a.form);
}

test(`past challenge covers all ${targets.forms.length} irregular forms (indefinido, imperfecto)`, () => {
  const missing = targets.forms.filter(t => !(have.get(t.infinitive + '|' + t.tense) || new Set()).has(t.form));
  assert.deepEqual(missing.map(t => `${t.infinitive} ${t.tense} ${t.form}`), []);
});

test('irregular participles appear in perfecto and pluscuamperfecto with at least 2 distinct forms each', () => {
  const { verbs, tenses, minForms } = targets.participles;
  const thin = [];
  for (const v of verbs) for (const t of tenses) { const n = (have.get(v + '|' + t) || new Set()).size; if (n < minForms) thin.push(`${v} ${t} (${n})`); }
  assert.deepEqual(thin, []);
});
