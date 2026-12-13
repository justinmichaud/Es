import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const shipped = load('./fixtures/fr-shipped-ids.json');
const manifest = load('../fr/data/challenges.json');

// Same rule as the Spanish app: saved progress (key pasado.fr.v1) is keyed by item id, so a shipped id must never disappear.
test('every shipped French item id still exists', () => {
  const now = new Set(manifest.flatMap(c => load(`../fr/data/${c.file}`).map(i => i.id)));
  for (const [cid, ids] of Object.entries(shipped)) for (const id of ids) assert.ok(now.has(id), `id ${id} (was in ${cid}) was removed`);
});
test('French ids do not collide with the Spanish ids', () => {
  const es = new Set(load('../data/challenges.json').flatMap(c => load(`../data/${c.file}`).map(i => i.id)));
  for (const c of manifest) for (const i of load(`../fr/data/${c.file}`)) assert.ok(!es.has(i.id), `id ${i.id} is also used by the Spanish app`);
});
