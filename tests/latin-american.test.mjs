import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The app teaches Latin American Spanish (docs/pedagogy.md, section 0). These checks stop Peninsular words and forms from coming back.
const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const items = load('../data/challenges.json').flatMap(c => load(`../data/${c.file}`));

// Every Spanish string a learner sees. Notes and explanations are left out: they are in English and may name a regional variant.
const spanish = it => [it.text, it.infinitive, it.es, it.example, it.target,
  ...(it.options || []).map(o => o.es), ...(it.answers || []).map(a => a.form),
  ...(it.answers ? it.distractors.map(d => d.form) : [])].filter(Boolean);
const words = s => s.toLowerCase().match(/[a-záéíóúüñ]+/g) || [];
const offenders = bad => items.flatMap(it => spanish(it).flatMap(s => words(s).filter(bad).map(w => `${it.id}: ${w}`)));

const PENINSULAR = new RegExp('^(?:' + [
  'coches?', 'móvil(?:es)?', 'ordenador(?:es)?', 'zumos?', 'patatas?', 'gafas', 'bocadillos?', 'jerseys?', 'frigoríficos?', 'lavavajillas',
  'camarer[oa]s?', 'dependient[ae]s?', 'fontaner[oa]s?', 'aparc(?:a|ar|o|as|an|ó|é|amos|aron|ado|amiento)', 'enfad(?:a|o|as|an|ar|arse|ó|é|ado|ada|ados|adas)',
  'atascos?', 'grifos?', 'bombillas?', 'tartas?', 'billetes?', 'carnés?', 'asignaturas?', 'deberes', 'constipad[oa]s?', 'pegatinas?', 'setas?', 'bordillos?',
  'estrope(?:a|ar|arse|ó|ado|ada)', 'cog(?:er|í|e|es|en|emos|ió|iste|imos|ieron|ido)', 'coj(?:as|amos|an)', 'vale',
].join('|') + ')$');

test('no Peninsular vocabulary in the Spanish data', () => {
  const allowed = new Set(['1051: vale', '31177: vales']);   // valer, 'to be worth', not the interjection
  assert.deepEqual(offenders(w => PENINSULAR.test(w)).filter(o => !allowed.has(o)), []);
});

test('no vosotros forms in the Spanish data', () => {
  const NOT_VERBS = new Set(['seis', 'dieciséis', 'veintiséis']);
  assert.deepEqual(offenders(w => /^(?:os|vosotr[oa]s|vuestr[oa]s?)$/.test(w) || (/(?:áis|éis|[ai]steis)$/.test(w) && !NOT_VERBS.has(w))), []);
});

test("no perfecto answer for a finished action today ('Hoy he comido' is the Peninsular norm)", () => {
  const bad = items.filter(it => (it.answers || []).some(a => a.tense === 'pretérito perfecto')
    && /\b(?:hoy|esta (?:mañana|tarde))\b/i.test(it.text) && !/todavía no|hasta hoy|nunca|en toda mi vida|informe de hoy|pero hoy vamos|como el de hoy/i.test(it.text));
  assert.deepEqual(bad.map(it => `${it.id}: ${it.text}`), []);
});
