import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, BLANK } from '../../src/types.js';

const cloze = { id: 1, source: 'diary', text: 'Ayer ___ al mercado.', infinitive: 'ir', english: 'Yesterday I went.', explanation: 'Ayer → indefinido.',
  answers: [{ form: 'fui', tense: 'pretérito indefinido' }], distractors: [{ form: 'iba', tense: 'pretérito imperfecto' }, { form: 'voy', tense: 'presente' }] };
const vocab = { id: 5001, book: 'Dune', es: 'la duna', pos: 'noun', en: 'dune', distractors: ['dust', 'dune buggy', 'dawn'], example: 'Subimos la duna.', example_en: 'We climbed the dune.' };

test('cloze: normalises to the uniform shape', () => {
  const n = normalize('cloze', cloze);
  assert.equal(n.id, 1); assert.equal(n.cue, 'ir'); assert.equal(n.multi, true); assert.equal(n.answer, 'fui');
  assert.ok(n.text.includes(BLANK));
  assert.deepEqual(n.options.map(o => [o.text, o.label, o.correct]), [
    ['fui', 'pretérito indefinido', true], ['iba', 'pretérito imperfecto', false], ['voy', 'presente', false]]);
  assert.equal(n.note, 'Ayer → indefinido.'); assert.deepEqual(n.glossary, {});
});

test('cloze: several answers are all marked correct and joined in `answer`', () => {
  const n = normalize('cloze', { ...cloze, answers: [{ form: 'llamaré', tense: 'futuro simple' }, { form: 'voy a llamar', tense: 'ir a + infinitivo' }] });
  assert.equal(n.options.filter(o => o.correct).length, 2); assert.equal(n.answer, 'llamaré / voy a llamar');
});

test('cloze: a variant answer is correct but flagged alt, so grading never requires it', () => {
  const n = normalize('cloze', { ...cloze, answers: [{ form: 'he ido', tense: 'pretérito perfecto' }, { form: 'fui', tense: 'pretérito indefinido', variant: 'co' }] });
  assert.deepEqual(n.options.map(o => [o.text, o.correct, !!o.alt]), [['he ido', true, false], ['fui', true, true], ['iba', false, false], ['voy', false, false]]);
});

test('vocab: word shown alone, one correct option, single select', () => {
  const n = normalize('vocab', vocab);
  assert.equal(n.text, 'la duna'); assert.ok(!n.text.includes(BLANK)); assert.equal(n.multi, false);
  assert.equal(n.options.length, 4); assert.equal(n.options.filter(o => o.correct).length, 1);
  assert.equal(n.answer, 'dune'); assert.equal(n.context, 'Subimos la duna.'); assert.equal(n.tag, 'noun'); assert.equal(n.source, 'Dune');
});

const wc = { id: 16001, source: 'Core', target: 'quejarse', text: 'Mi vecino siempre se ___ del ruido.', english: 'My neighbour always complains about the noise.', explanation: 'x',
  options: [{ es: 'queja', en: 'complains', correct: true }, { es: 'alegra', en: 'is glad', correct: false }, { es: 'olvida', en: 'forgets', correct: false }, { es: 'cansa', en: 'gets tired', correct: false }] };
test('wordcloze: Spanish-only options, translations kept as gloss (not shown as label), single select', () => {
  const n = normalize('wordcloze', wc);
  assert.ok(n.text.includes(BLANK)); assert.equal(n.multi, false); assert.equal(n.cue, ''); assert.equal(n.answer, 'queja');
  assert.deepEqual(n.options.map(o => o.label), ['', '', '', '']);
  assert.deepEqual(n.options.map(o => o.gloss), ['complains', 'is glad', 'forgets', 'gets tired']);
  assert.equal(n.options.filter(o => o.correct).length, 1); assert.equal(n.english, wc.english);
});

test('unknown type throws', () => assert.throws(() => normalize('nope', {}), /unknown item type/));

test('vocab adapter: `term` (French data) and `es` (Spanish data) both work', () => {
  const base = { id: 1, book: 'b', pos: 'noun', en: 'station', distractors: ['a', 'b', 'c'], example: 'x', example_en: 'y' };
  assert.equal(normalize('vocab', { ...base, term: 'la gare' }).text, 'la gare');
  assert.equal(normalize('vocab', { ...base, es: 'la estación' }).text, 'la estación');
});
test('wordcloze adapter: option `term` or `es`, answer is the correct one', () => {
  const mk = k => ({ id: 2, source: 's', text: 'a ___ b', english: 'e', explanation: 'x',
    options: [{ [k]: 'gare', en: 'station', correct: true }, { [k]: 'pluie', en: 'rain' }, { [k]: 'clé', en: 'key' }, { [k]: 'pont', en: 'bridge' }] });
  for (const k of ['term', 'es']) {
    const n = normalize('wordcloze', mk(k));
    assert.equal(n.answer, 'gare'); assert.deepEqual(n.options.map(o => o.text), ['gare', 'pluie', 'clé', 'pont']);
    assert.equal(n.options.filter(o => o.correct).length, 1);
  }
});
