import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const fixture = load('./fixtures/irregular-verbs.json');
const manifest = load('../data/challenges.json');
const items = fixture.challenges.flatMap(id => load(`../data/${manifest.find(c => c.id === id).file}`));

for (const tense of ['presente', 'pretérito indefinido', 'pretérito perfecto']) {
  test(`irregular challenges cover all ${fixture[tense].length} listed verbs in the ${tense}`, () => {
    const have = new Set(items.filter(i => i.answers.some(a => a.tense === tense)).map(i => i.infinitive));
    assert.deepEqual(fixture[tense].filter(v => !have.has(v)), []);
  });
}

// "Hoy" and "siempre" fit both presente and indefinido, so a card with both on offer would have two right answers.
test('no presente card in the core deck opens with a cue that also fits the indefinido it offers', () => {
  const bad = load('../data/irregular-conjugation.json').filter(i => i.answers[0].tense === 'presente' && /^(Hoy|Siempre) /.test(i.text) && i.distractors.some(d => d.tense === 'pretérito indefinido'));
  assert.deepEqual(bad.map(i => i.text), []);
});
