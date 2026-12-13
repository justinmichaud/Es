import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validate } from '../tools/validate.mjs';

const DATA = new URL('../data', import.meta.url).pathname;

test('shipped data passes validation', () => assert.deepEqual(validate(DATA), []));

test('every manifest entry points at a file and ids are globally unique', () => {
  const manifest = JSON.parse(readFileSync(join(DATA, 'challenges.json'), 'utf8'));
  const seen = new Set();
  for (const c of manifest) for (const it of JSON.parse(readFileSync(join(DATA, c.file), 'utf8'))) {
    assert.ok(!seen.has(it.id), `duplicate id ${it.id}`); seen.add(it.id);
  }
  assert.ok(seen.size > 500);
});

// --- the validator must actually catch problems ---
const clozeOk = { id: 1, source: 's', text: 'Ayer ___ al mercado.', infinitive: 'ir', english: 'e', explanation: 'x',
  answers: [{ form: 'fui', tense: 'pretérito indefinido' }], distractors: [{ form: 'iba', tense: 'pretérito imperfecto' }, { form: 'voy', tense: 'presente' }] };
const vocabOk = { id: 2, book: 'b', es: 'la duna', pos: 'noun', en: 'dune', distractors: ['a', 'b', 'c'], example: 'x', example_en: 'y' };
function run(items, type = 'cloze', extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pasado-'));
  writeFileSync(join(dir, 'challenges.json'), JSON.stringify([{ id: 'c', title: 'C', type, file: 'c.json', labels: ['presente', 'pretérito indefinido', 'pretérito imperfecto'], ...extra }]));
  writeFileSync(join(dir, 'c.json'), JSON.stringify(items));
  return validate(dir);
}
const wcOk = { id: 3, source: 's', target: 't', text: 'Se ___ mucho.', english: 'e', explanation: 'x',
  options: [{ es: 'queja', en: 'complains', correct: true }, { es: 'alegra', en: 'g', correct: false }, { es: 'olvida', en: 'f', correct: false }, { es: 'cansa', en: 't', correct: false }] };
const bad = (mut, type) => { const it = structuredClone({ vocab: vocabOk, wordcloze: wcOk }[type] || clozeOk); mut(it); return run([it], type); };

test('validator: accepts good cloze and vocab items', () => { assert.deepEqual(run([clozeOk]), []); assert.deepEqual(run([vocabOk], 'vocab'), []); });
test('validator: rejects cloze problems', () => {
  assert.match(bad(i => { i.text = 'No blank.'; }).join(), /exactly one/);
  assert.match(bad(i => { i.text = 'A ___ b ___'; }).join(), /exactly one/);
  assert.match(bad(i => { i.answers = []; }).join(), /no answers/);
  assert.match(bad(i => { i.distractors = [i.distractors[0]]; }).join(), /distractors/);
  assert.match(bad(i => { i.distractors[0].tense = 'tiempo raro'; }).join(), /not allowed/);
  assert.match(bad(i => { i.distractors[0].form = 'FUI'; }).join(), /duplicate option/);
  assert.match(bad(i => { delete i.explanation; }).join(), /missing explanation/);
  assert.match(bad(i => { i.id = 'x'; }).join(), /integer/);
});
test('validator: rejects vocab problems', () => {
  assert.match(bad(i => { i.distractors = ['a', 'b']; }, 'vocab').join(), /3 distractors/);
  assert.match(bad(i => { i.distractors[0] = 'Dune'; }, 'vocab').join(), /duplicate option/);
  assert.match(bad(i => { delete i.example; }, 'vocab').join(), /missing example/);
});
test('validator: rejects duplicate ids/sentences, unknown types, unreadable files, missing labels', () => {
  assert.match(run([clozeOk, { ...clozeOk }]).join(), /duplicate id/);
  assert.match(run([clozeOk, { ...clozeOk, id: 3 }]).join(), /duplicate sentence/);
  assert.match(run([clozeOk], 'mystery').join(), /unknown type/);
  assert.match(run([clozeOk], 'cloze', { labels: undefined }).join(), /needs labels/);
  assert.match(run([]).join(), /no items/);
});

test('validator: wordcloze rules', () => {
  assert.deepEqual(run([wcOk], 'wordcloze'), []);
  assert.match(bad(i => { i.options.pop(); }, 'wordcloze').join(), /exactly 4/);
  assert.match(bad(i => { i.options[1].correct = true; }, 'wordcloze').join(), /exactly 1 correct/);
  assert.match(bad(i => { i.options[0].correct = false; }, 'wordcloze').join(), /exactly 1 correct/);
  assert.match(bad(i => { i.options[1].es = 'QUEJA'; }, 'wordcloze').join(), /duplicate option/);
  assert.match(bad(i => { delete i.options[2].en; }, 'wordcloze').join(), /es and en/);
  assert.match(bad(i => { i.text = 'sin hueco'; }, 'wordcloze').join(), /exactly one/);
});
