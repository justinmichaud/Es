import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const targets = read('./fixtures/fr-coverage-targets.json');
const manifest = read('../fr/data/challenges.json');
const answers = id => read('../fr/data/' + manifest.find(c => c.id === id).file).flatMap(it => it.answers.map(a => a.form));
// "n'ai pas pu" counts as "ai pu"; "ne vais pas" as "vais"
const positive = f => f.replace(/^ne /, '').replace(/^n'/, '').replace(/ pas /, ' ').replace(/ pas$/, '');
const forms = id => new Set(answers(id).map(positive));
const alts = x => Array.isArray(x) ? x : [x];

test('présent: être, avoir, aller, faire appear in every person as an answer', () => {
  const have = forms('present');
  const missing = Object.entries(targets.present).flatMap(([verb, list]) => list.filter(f => !have.has(f)).map(f => `${verb}: ${f}`));
  assert.deepEqual(missing, []);
});
test('passé composé: être, avoir, aller, faire in every person (agreement variants for aller)', () => {
  const have = forms('pc');
  const missing = Object.entries(targets.passeCompose).flatMap(([verb, list]) => list.filter(f => !alts(f).some(x => have.has(x))).map(f => `${verb}: ${alts(f).join(' | ')}`));
  assert.deepEqual(missing, []);
});
test('passé composé: every irregular participle is an answer at least once', () => {
  const last = new Set([...forms('pc')].map(f => f.split(' ').pop()));
  assert.deepEqual(targets.participles.filter(p => !last.has(p)), []);
});
test('the four verb-form challenges are big enough', () => {
  for (const [id, min] of Object.entries(targets.minAnswersPerChallenge)) assert.ok(answers(id).length >= min, `${id} has ${answers(id).length} < ${min}`);
});
