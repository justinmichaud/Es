// Persistence: one JSON blob { items: {id: record}, challenge }. Storage is injected so tests can fake it.
const KEY = 'pasado.v1';

export function createStore(storage) {
  const data = { items: {}, challenge: null };
  try {
    const saved = JSON.parse(storage.getItem(KEY) || '{}');
    if (saved.items && typeof saved.items === 'object') data.items = saved.items;
    if (typeof saved.challenge === 'string') data.challenge = saved.challenge;
  } catch { /* corrupt or unavailable storage: start empty */ }
  const save = () => { try { storage.setItem(KEY, JSON.stringify(data)); } catch { /* quota/private mode */ } };
  const reset = () => { data.items = {}; data.challenge = null; try { storage.removeItem(KEY); } catch { /* ignore */ } };
  return { data, save, reset };
}
