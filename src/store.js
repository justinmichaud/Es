// Persistence and the backup format. Storage is injected so tests can fake it.
//
// One JSON document (also the backup file, plus a header):
//   { version: 2, challenge, base: {id: record}, attempts: [[id, ts, result, secs], ...], ...unknown fields kept }
// Rules that keep this future-proof (see docs/data-format.md):
//   * `version` is always written; `migrate()` upgrades any older document and refuses a NEWER one (never overwrite it).
//   * Unknown fields are preserved. Attempts for ids that no longer exist are kept, never dropped.
//   * Item ids are immutable and never reused (enforced by tests/ids.test.mjs).
import { derive } from './history.js';

export const VERSION = 2, FORMAT = 'pasado-backup', DEFAULT_KEY = 'pasado.v1';
const isAttempt = a => Array.isArray(a) && a.length >= 3 && Number.isFinite(a[0]) && Number.isFinite(a[1]) && [0, 1, 2].includes(a[2]);

export function migrate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a Pasado document');
  const v = raw.version === undefined ? 1 : raw.version;
  if (!Number.isInteger(v) || v < 1) throw new Error('bad version');
  if (v > VERSION) throw new Error('written by a newer version of the app');
  const base = v === 1 ? raw.items : raw.base;                       // v1 stored per-item records under `items`
  if (v === 1 && !base) throw new Error('not a Pasado document');
  const d = v === 1 ? {} : { ...raw };                               // v1 carried only junk besides items/challenge
  delete d.format; delete d.exportedAt; delete d.app;
  d.version = VERSION;
  d.base = base && typeof base === 'object' ? base : {};
  d.attempts = Array.isArray(raw.attempts) ? raw.attempts.filter(isAttempt) : [];
  d.challenge = typeof raw.challenge === 'string' ? raw.challenge : null;
  return d;
}

export function createStore(storage, KEY = DEFAULT_KEY) {
  let data = { version: VERSION, challenge: null, base: {}, attempts: [] };
  let locked = false;
  try {
    const text = storage.getItem(KEY);
    if (text) {
      try { data = migrate(JSON.parse(text)); }
      catch (e) {
        if (/newer version/.test(e.message)) locked = true;                    // never clobber data we cannot read
        else try { storage.setItem(KEY + '.corrupt', text); } catch { /* keep going */ }
      }
    }
  } catch { /* unavailable storage */ }

  const s = {
    get data() { return data; },
    get locked() { return locked; },
    records: derive(data.base, data.attempts),
    save() { if (locked) return; try { storage.setItem(KEY, JSON.stringify(data)); } catch { /* quota/private mode */ } },
    rebuild() { s.records = derive(data.base, data.attempts); },
    addAttempt(id, t, result, secs) { data.attempts.push([id, t, result, secs]); s.rebuild(); s.save(); },
    setResult(index, result) { data.attempts[index][2] = result; s.rebuild(); s.save(); },
    remove(index) { data.attempts.splice(index, 1); s.rebuild(); s.save(); },
    setChallenge(id) { data.challenge = id; s.save(); },
    reset() { data = { version: VERSION, challenge: null, base: {}, attempts: [] }; locked = false; s.rebuild(); try { storage.removeItem(KEY); } catch { /* ignore */ } },
    exportBackup(now = new Date()) { return { format: FORMAT, app: KEY, exportedAt: now.toISOString(), ...data }; },
    importBackup(text) {
      const raw = JSON.parse(text);
      if (raw.format !== undefined && raw.format !== FORMAT) throw new Error('not a Pasado backup');
      if (raw.app !== undefined && raw.app !== KEY) throw new Error('this backup belongs to a different app');
      data = migrate(raw); locked = false; s.rebuild(); s.save();
      return { attempts: data.attempts.length, items: Object.keys(s.records).length };
    },
  };
  return s;
}
