import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validate } from '../tools/validate.mjs';

const DATA = new URL('../data', import.meta.url).pathname;
const FR = new URL('../fr/data', import.meta.url).pathname;   // second app: French

test('shipped data passes validation', () => assert.deepEqual(validate(DATA), []));
test('shipped French data passes validation', () => assert.deepEqual(validate(FR), []));

test('every manifest entry points at a file and ids are globally unique', () => {
  const manifest = JSON.parse(readFileSync(join(DATA, 'challenges.json'), 'utf8'));
  const seen = new Set();
  for (const c of manifest) for (const it of JSON.parse(readFileSync(join(DATA, c.file), 'utf8'))) {
    assert.ok(!seen.has(it.id), `duplicate id ${it.id}`); seen.add(it.id);
  }
  assert.ok(seen.size > 500);
});

test('French data: unique ids >= 20001 inside fr/data, and the expected amount of content per type', () => {
  const manifest = JSON.parse(readFileSync(join(FR, 'challenges.json'), 'utf8'));
  const seen = new Set(), perType = {};
  for (const c of manifest) for (const it of JSON.parse(readFileSync(join(FR, c.file), 'utf8'))) {
    assert.ok(it.id >= 20001, `id ${it.id} below the French range`);
    assert.ok(!seen.has(it.id), `duplicate id ${it.id}`); seen.add(it.id);
    perType[c.type] = (perType[c.type] || 0) + 1;
  }
  assert.ok(perType.cloze >= 350 && perType.vocab >= 300 && perType.wordcloze >= 100, JSON.stringify(perType));
});
test('French data uses `term`, never the Spanish field, and every cloze label is French', () => {
  const manifest = JSON.parse(readFileSync(join(FR, 'challenges.json'), 'utf8'));
  for (const c of manifest) {
    const items = JSON.parse(readFileSync(join(FR, c.file), 'utf8'));
    if (c.type === 'vocab') for (const it of items) assert.ok(it.term && !('es' in it), `vocab ${it.id}`);
    if (c.type === 'wordcloze') for (const it of items) for (const o of it.options) assert.ok(o.term && !('es' in o), `wordcloze ${it.id}`);
    if (c.type === 'cloze') assert.ok(c.labels.includes('passé composé') && c.labels.includes('mauvais auxiliaire'));
  }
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

test('validator: vocab and wordcloze accept `term` (other languages) as well as `es`', () => {
  const v = { ...vocabOk, term: 'la gare' }; delete v.es;
  assert.deepEqual(run([v], 'vocab'), []);
  assert.match(bad(i => { delete i.es; }, 'vocab').join(), /missing term/);
  const w = structuredClone(wcOk); w.options.forEach(o => { o.term = o.es; delete o.es; });
  assert.deepEqual(run([w], 'wordcloze'), []);
  w.options[1].term = 'QUEJA'; assert.match(run([w], 'wordcloze').join(), /duplicate option/);
  delete w.options[2].term; assert.match(run([w], 'wordcloze').join(), /es and en/);
});
