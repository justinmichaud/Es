import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const shipped = load('./fixtures/shipped-ids.json');
const manifest = load('../data/challenges.json');

// Saved progress is keyed by item id, so a shipped id must never disappear or move to another challenge.
test('every shipped item id still exists in the same challenge', () => {
  for (const [cid, ids] of Object.entries(shipped)) {
    const c = manifest.find(m => m.id === cid);
    assert.ok(c, `challenge ${cid} was removed`);
    const now = new Set(load(`../data/${c.file}`).map(i => i.id));
    for (const id of ids) assert.ok(now.has(id), `id ${id} was removed from ${cid}`);
  }
});
