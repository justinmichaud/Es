# Storage and backup format

Everything lives in one `localStorage` key, `pasado.v1` (the key name is historical and never changes; the **document** inside carries the version).

```json
{
  "version": 3,
  "challenge": "past",
  "base": { "<itemId>": { "box": 2, "seen": 3, "right": 3, "wrong": 0, "due": 1700000000000, "first": 1690000000000 } },
  "attempts": [[itemId, timestampMs, result, seconds], ...],
  "sync": { "outbox": { "<itemId>:<ts>": editedAtMs }, "dels": { "<itemId>:<ts>": deletedAtMs }, "since": "<iso>|null", "uid": "<user id>|null", "fresh": false, "cAt": 0, "cDirty": false }
}
```

* `attempts` is the **source of truth**: an append-only log. `result` is `1` right, `0` wrong, `2` right-but-misspelled (scheduled like a miss).
* Per-item schedules (box, due date, counts) are **derived** by replaying the attempts through the scheduler (`src/history.js` `derive`). Nothing derived is stored, so changing the intervals later re-computes every due date from real history, and deleting or re-marking an answer in the History page simply recomputes.
* `sync` (added in version 3) is the optional cloud-sync state: the outbox of attempts to upload (new, edited or deleted, with their edit time), `dels` (the attempts the learner deleted: the only ones a sync may tombstone), `fresh` (the first sync of this account is not finished yet, so uploads are insert-only), the pull cursor, the account it belongs to and the challenge-sync flags. It is local bookkeeping: **never part of a backup**, empty (and never filled) when sync is not configured, and a v2 document migrates by getting an empty one (the first sync uploads everything). See `docs/supabase.md`.
* `base` holds per-item records migrated from the original v1 app (which stored only snapshots, no history). New attempts replay on top of it. It is empty for anyone who started on v2.

## Backup

"Copy backup" exports the same document plus `"format": "pasado-backup"` and `"exportedAt"` (ISO time). Import accepts:

* a v2 or v3 backup (checked: format string, version not newer than the app; v2 backups carry no `sync` state),
* the old v1 "Copy backup" text (no `format` field, has `items`) — migrated,
* nothing else: foreign JSON is rejected and the existing data is left untouched.

## Why this is future-proof

* **Versioned envelope + migration chain.** `migrate()` upgrades any older version to the current one; adding v3 means adding one step.
* **Newer data is never overwritten.** If the stored (or imported) version is newer than the app understands, the store goes read-only (`locked`) and the UI says so, so an old cached copy of the app cannot destroy newer progress.
* **Unknown fields are kept** on load/save, so a newer app's extra fields survive a round trip through an older one.
* **Item ids are permanent.** Content can be added, reworded or fixed, but an id is never removed or reused (`tests/ids.test.mjs` fails otherwise). Attempts for ids that no longer exist are kept and shown as "no longer in the app".
* **Corrupt JSON** is copied to `pasado.v1.corrupt` before starting fresh.
* **Malformed attempts** are dropped on load; everything else is kept.

## Size

An attempt is ~28 bytes of JSON. At the 72-card daily budget that is ~2 KB/day, ~0.75 MB/year, against about 5 MB of `localStorage`. If it ever matters, old attempts can be compacted into `base` (the replay model already supports that) — not built, since it is not needed yet.

## Known limits

* Progress is per device/browser. iOS may clear a home-screen app's storage if the app is deleted, so use "Copy backup" occasionally.
* Cloud sync is optional and off by default (`docs/supabase.md`); an import queues every imported attempt for upload.
