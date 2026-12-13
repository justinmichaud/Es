import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/store.js';

const fake = (init = {}) => { const m = { ...init }; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } }; };

test('starts empty', () => { const s = createStore(fake()); assert.deepEqual(s.data, { items: {}, challenge: null }); });
test('save + reload round-trips', () => {
  const st = fake(); const a = createStore(st);
  a.data.items[7] = { box: 2, seen: 3 }; a.data.challenge = 'past'; a.save();
  assert.deepEqual(createStore(st).data, { items: { 7: { box: 2, seen: 3 } }, challenge: 'past' });
});
test('ignores legacy fields and corrupt JSON', () => {
  const legacy = createStore(fake({ 'pasado.v1': JSON.stringify({ items: { 1: { box: 1 } }, streak: 4, log: [1], set: 'books' }) }));
  assert.deepEqual(legacy.data, { items: { 1: { box: 1 } }, challenge: null });
  assert.deepEqual(createStore(fake({ 'pasado.v1': '{not json' })).data, { items: {}, challenge: null });
});
test('reset clears data and storage', () => {
  const st = fake(); const s = createStore(st); s.data.items[1] = {}; s.save(); s.reset();
  assert.deepEqual(s.data, { items: {}, challenge: null }); assert.equal(st.getItem('pasado.v1'), null);
});
test('storage failures are swallowed', () => {
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const s = createStore(broken); s.save(); s.reset();
});
