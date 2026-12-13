// Persistence and the backup format. Storage is injected so tests can fake it.
//
// One JSON document (also the backup file, plus a header):
//   { version: 3, challenge, base: {id: record}, attempts: [[id, ts, result, secs], ...], sync: {...}, ...unknown fields kept }
// `sync` is the offline-first outbox for src/sync.js (never part of a backup): { outbox: {"id:ts": editedAtMs}, dels: {"id:ts": at} (attempts the
// learner deleted: the only ones a sync may tombstone), since, uid, fresh (first sync of this account not finished), cAt, cDirty }.
// Rules that keep this future-proof (see docs/data-format.md):
//   * `version` is always written; `migrate()` upgrades any older document and refuses a NEWER one (never overwrite it).
//   * Unknown fields are preserved. Attempts for ids that no longer exist are kept, never dropped.
//   * Item ids are immutable and never reused (enforced by tests/ids.test.mjs).
import { derive } from './history.js';

export const VERSION = 3, FORMAT = 'pasado-backup', DEFAULT_KEY = 'pasado.v1';
export const akey = (id, ts) => id + ':' + ts;                       // an attempt's identity (item id + timestamp), also the remote primary key
const freshSync = () => ({ outbox: {}, dels: {}, since: null, uid: null, fresh: false, cAt: 0, cDirty: false });
const plain = o => o && typeof o === 'object' && !Array.isArray(o) ? o : {};
const cleanSync = s => { const o = s && typeof s === 'object' && !Array.isArray(s) ? s : {}; return { ...freshSync(), ...o, outbox: plain(o.outbox), dels: plain(o.dels) }; };
const freshDoc = () => ({ version: VERSION, challenge: null, base: {}, attempts: [], sync: freshSync() });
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
  d.sync = cleanSync(v < 3 ? null : raw.sync);                       // v2 -> v3: add the (empty) sync state; the first sync uploads everything
  return d;
}

export function createStore(storage, KEY = DEFAULT_KEY, now = Date.now) {
  let data = freshDoc();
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

  const mark = (id, ts) => { if (s.track) data.sync.outbox[akey(id, ts)] = now(); };   // remember to upload this attempt (new, edited or deleted)
  const changed = () => { s.rebuild(); s.save(); if (s.onChange) s.onChange(); };
  const s = {
    track: false,                                                     // sync.js turns this on: without sync the outbox stays empty (no extra storage)
    onChange: null,                                                   // set by sync.js: called after every local progress change
    get key() { return KEY; },
    get data() { return data; },
    get locked() { return locked; },
    records: derive(data.base, data.attempts),
    save() { if (locked) return; try { storage.setItem(KEY, JSON.stringify(data)); } catch { /* quota/private mode */ } },
    rebuild() { s.records = derive(data.base, data.attempts); },
    addAttempt(id, t, result, secs) { data.attempts.push([id, t, result, secs]); mark(id, t); changed(); },
    setResult(index, result) { const a = data.attempts[index]; a[2] = result; mark(a[0], a[1]); changed(); },
    remove(index) { const [a] = data.attempts.splice(index, 1); mark(a[0], a[1]); if (s.track) data.sync.dels[akey(a[0], a[1])] = now(); changed(); },   // the learner's explicit delete: the only local path to a remote tombstone
    // quiet = the app picked a default (not the learner), so it must not overwrite the synced choice
    setChallenge(id, quiet = false) { const diff = data.challenge !== id; data.challenge = id; if (diff && !quiet && s.track) { data.sync.cAt = now(); data.sync.cDirty = true; } s.save(); if (diff && !quiet && s.onChange) s.onChange(); },
    reset() { data = freshDoc(); locked = false; s.rebuild(); try { storage.removeItem(KEY); } catch { /* ignore */ } },
    exportBackup(at = new Date()) { const { sync, ...rest } = data; return { format: FORMAT, app: KEY, exportedAt: at.toISOString(), ...rest }; },
    importBackup(text) {
      const raw = JSON.parse(text);
      if (raw.format !== undefined && raw.format !== FORMAT) throw new Error('not a Pasado backup');
      if (raw.app !== undefined && raw.app !== KEY) throw new Error('this backup belongs to a different app');
      const prev = data.sync;
      data = migrate(raw); locked = false;
      // An import replaces local data AND must propagate: every imported attempt is queued as a fresh edit (it overrides the
      // cloud copy of the same attempt) and the next sync re-reads the cloud (since: null). Remote rows missing from the backup
      // come back by that merge unless sync.replaceRemote() tombstones them (explicit confirm in the UI).
      data.sync = { ...freshSync(), uid: prev.uid };
      for (const a of data.attempts) mark(a[0], a[1]);
      if (s.track && data.challenge) { data.sync.cAt = now(); data.sync.cDirty = true; }
      changed();
      return { attempts: data.attempts.length, items: Object.keys(s.records).length };
    },
  };
  return s;
}
