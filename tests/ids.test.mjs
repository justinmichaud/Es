import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const shipped = load('./fixtures/shipped-ids.json');
const manifest = load('../data/challenges.json');

// Saved progress is keyed by item id, so a shipped id must never disappear. (Items may move between challenges.)
test('every shipped item id still exists', () => {
  const now = new Set(manifest.flatMap(c => load(`../data/${c.file}`).map(i => i.id)));
  for (const [cid, ids] of Object.entries(shipped)) for (const id of ids) assert.ok(now.has(id), `id ${id} (was in ${cid}) was removed`);
});
