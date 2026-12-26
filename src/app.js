import { BLANK, normalize } from './types.js';
import { pickNext, nextDue, dueItems, hasNew, isNeverMissed, isSeen, isMastered, formatWait, RECENT, NEW_PER_DAY, MAX_DUE_FOR_NEW, DAILY_BUDGET } from './srs.js';
import { RIGHT, WRONG, MISSPELLED, isRight, todayStats } from './history.js';
import { createStore } from './store.js';
import { createSync } from './sync.js';

const $ = id => document.getElementById(id);
const el = Object.fromEntries(['challenge', 'due-btn', 'card', 'source', 'tag', 'sentence', 'context', 'feedback', 'verdict', 'note', 'english',
  'mark', 'glossary', 'options-wrap', 'prompt', 'options', 'action', 'sheet', 'sheet-body', 'sheet-close',
  'history', 'history-body', 'history-close', 'wrong-only', 'menu-btn', 'menu'].map(id => [id, $(id)]));
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

const CFG = window.APP || {};                    // set by each app's index.html: { id, key }
const store = createStore(window.localStorage, CFG.key);
// Optional cloud sync (window.APP.supabase = { url, anonKey }); inert, with no network calls and no UI, when not configured.
const sync = createSync({ store, storage: window.localStorage, config: CFG.supabase, onStatus: s => syncUI && syncUI.update(s), visible: () => document.visibilityState === 'visible',
  onMerge: () => { if (!current) return; renderDue(); if (phase === 'idle') ask(); if (!el.history.hidden) renderHistory(); } });
let syncUI = null, openSignin = () => {};
let challenges = [], byId = new Map();   // challenges: [{id, title, items:[normalized]}]; byId: itemId -> {item, challenge}
let current, item, phase, selected, shuffled, askedAt, lastKey, learnMore = false;
const lastIdx = () => lastKey ? store.data.attempts.findIndex(a => a[0] === lastKey[0] && a[1] === lastKey[1]) : -1;   // a sync may have moved it
const recent = [];

// ---- loading ---------------------------------------------------------------
async function load() {
  const manifest = await (await fetch('data/challenges.json')).json();
  challenges = await Promise.all(manifest.map(async c => {
    const raw = await (await fetch('data/' + c.file)).json();
    return { id: c.id, title: c.title, items: raw.map(r => normalize(c.type, r)) };
  }));
  for (const c of challenges) { el.challenge.append(new Option(c.title, c.id)); for (const i of c.items) byId.set(i.id, { item: i, challenge: c }); }
  select(challenges.some(c => c.id === store.data.challenge) ? store.data.challenge : challenges[0].id, true);
}

function select(id, quiet) {
  current = challenges.find(c => c.id === id);
  store.setChallenge(id, quiet);
  el.challenge.value = id; recent.length = 0; learnMore = false;
  ask();
}

// ---- one card: ask -> choose -> graded -------------------------------------
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const dueIn = items => dueItems(items, store.records, Date.now()).length;   // items of ONE challenge
const dueTotal = () => challenges.reduce((n, c) => n + dueIn(c.items), 0);
const renderDue = () => { el['due-btn'].textContent = dueIn(current.items) + ' due'; };

// New items are throttled (daily cap + backlog rule) unless the learner asks to continue.
const newAllowed = () => learnMore || (todayStats(store.data.attempts, store.records, Date.now()).newItems < NEW_PER_DAY && dueTotal() < MAX_DUE_FOR_NEW);

function renderText(solved) {
  const s = el.sentence;
  s.textContent = '';
  if (!item.text.includes(BLANK)) { s.className = 'sentence word'; s.textContent = item.text + (solved ? ' = ' + item.answer : ''); return; }
  s.className = 'sentence';
  const [a, b] = item.text.split(BLANK);
  s.append(a, make('span', 'gap' + (solved ? ' filled' : ''), solved ? item.answer : item.cue ? '(' + item.cue + ')' : BLANK), b);
}

function ask() {
  phase = 'ask'; selected = new Set(); renderDue();
  item = pickNext(current.items, store.records, recent, Date.now(), Math.random, newAllowed());
  el['options-wrap'].hidden = true; el.feedback.hidden = true; el.card.scrollTop = 0;
  if (!item) { idle(); return; }
  shuffled = shuffle([...item.options]);
  el.source.textContent = item.source; el.tag.textContent = item.tag;
  el.context.hidden = !item.context; el.context.textContent = item.context;
  renderText(false);
  el.action.textContent = 'I know the answer'; el.action.disabled = false;
  askedAt = Date.now();
}

function idle() {
  phase = 'idle';
  const t = nextDue(current.items, store.records), more = hasNew(current.items, store.records);
  el.source.textContent = more ? 'done for today' : 'all caught up'; el.tag.textContent = ''; el.context.hidden = true;
  el.sentence.className = 'sentence';
  el.sentence.textContent = more ? 'Daily limit of new items reached. ' + (t ? 'Next review in ' + formatWait(t - Date.now()) + '. ' : '') + 'Cards you never missed come back once there are no new ones left.'
    : 'Nothing due here. Next review in ' + (t ? formatWait(t - Date.now()) : '—') + '.';
  el.action.textContent = more ? 'Learn new items anyway' : 'Nothing due'; el.action.disabled = !more;
}

function choose() {
  phase = 'choose';
  el.prompt.textContent = item.multi ? 'Select all correct options' : 'Pick one';
  el.options.textContent = '';
  shuffled.forEach((o, i) => {
    const b = make('button', 'opt'); b.type = 'button'; b.setAttribute('aria-pressed', 'false');
    const text = make('span'); text.append(make('span', 'form', o.text), make('span', 'label', o.label));
    b.append(make('span', 'box', '✓'), text);
    b.onclick = () => toggle(i, b);
    const li = make('li'); li.append(b); el.options.append(li);
  });
  el['options-wrap'].hidden = false;
  el.action.textContent = 'Check'; el.action.disabled = true;
  el['options-wrap'].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function toggle(i, button) {
  if (phase !== 'choose') return;
  if (!item.multi) { selected.clear(); el.options.querySelectorAll('.opt').forEach(b => { b.classList.remove('sel'); b.setAttribute('aria-pressed', 'false'); }); }
  selected.has(i) ? selected.delete(i) : selected.add(i);
  button.classList.toggle('sel', selected.has(i)); button.setAttribute('aria-pressed', String(selected.has(i)));
  el.action.disabled = selected.size === 0;
}

function renderVerdict() {
  const attempt = store.data.attempts[lastIdx()], r = store.records[item.id];
  if (!attempt) { el.mark.hidden = true; return; }
  const result = attempt[2];
  el.verdict.className = 'verdict ' + (result === RIGHT ? 'ok' : 'bad');
  el.verdict.textContent = result === RIGHT ? 'Correct · ' + (isNeverMissed(r) && hasNew(current.items, store.records) ? 'back after the new cards' : 'next review in ' + formatWait(r.due - Date.now()))
    : result === MISSPELLED ? 'Marked for review (spelling) · coming back soon' : 'Not quite · coming back soon';
  el.mark.hidden = result !== RIGHT;
}

function grade() {
  phase = 'graded';
  const ok = shuffled.every((o, i) => o.correct === selected.has(i));
  el.options.querySelectorAll('.opt').forEach((b, i) => {
    const o = shuffled[i], picked = selected.has(i), box = b.querySelector('.box');
    b.disabled = true; b.classList.remove('sel');
    if (o.gloss) b.querySelector('.label').textContent = o.gloss;
    if (o.correct) { b.classList.add(picked ? 'ok' : 'miss'); if (!picked) box.textContent = '!'; }
    else if (picked) { b.classList.add('bad'); box.textContent = '✕'; }
  });
  store.addAttempt(item.id, Date.now(), ok ? RIGHT : WRONG, Math.min(90, Math.round((Date.now() - askedAt) / 1000)));
  lastKey = store.data.attempts[store.data.attempts.length - 1].slice(0, 2);
  recent.push(item.id); if (recent.length > RECENT) recent.shift();
  renderText(true); renderDue(); renderVerdict();
  el.note.textContent = item.note; el.note.hidden = !item.note;
  el.english.textContent = item.english;
  el.glossary.textContent = '';
  const g = Object.entries(item.glossary);
  for (const [w, m] of g) { const d = make('div'); d.append(make('dt', '', w), make('dd', '', '– ' + m)); el.glossary.append(d); }
  el.glossary.hidden = !g.length;
  el.feedback.hidden = false; el.card.scrollTo({ top: 0, behavior: 'smooth' });
  el.action.textContent = 'Next';
}

el.mark.onclick = () => { const i = lastIdx(); if (i >= 0) store.setResult(i, MISSPELLED); renderVerdict(); renderDue(); };
el.action.onclick = () => {
  if (phase === 'ask') choose();
  else if (phase === 'choose') grade();
  else if (phase === 'idle') { learnMore = true; ask(); }
  else if (phase === 'graded') ask();
};
el.challenge.onchange = () => select(el.challenge.value);

// ---- progress sheet --------------------------------------------------------
const row = (a, b) => { const d = make('div', 'row'); d.append(make('span', '', a), make('small', '', b)); return d; };
const button = (text, onclick, cls = '') => { const b = make('button', 'btn ' + cls, text); b.type = 'button'; b.onclick = onclick; return b; };

// Erasing cloud data is never the default: Enter, OK with an empty box, Cancel and dismissing all KEEP the cloud copy. Only typing ERASE removes it.
const eraseCloud = why => { const a = prompt(why + '\n\nTo ALSO erase the cloud copy, type ERASE. Leave empty to keep it.'); return !!a && a.trim().toUpperCase() === 'ERASE'; };

function openSheet() {
  const body = el['sheet-body'], now = Date.now(), recs = store.records;
  body.textContent = '';
  const t = todayStats(store.data.attempts, recs, now);
  body.append(make('h3', '', 'Today'), row(`${t.answers} answers · ${t.minutes} min`, `${t.newItems}/${NEW_PER_DAY} new items · goal ${Math.round(DAILY_BUDGET)} cards`));
  body.append(make('h3', '', 'Challenges'));
  for (const c of challenges) {
    const seen = c.items.filter(i => isSeen(recs[i.id])).length;
    body.append(row(c.title, `${seen}/${c.items.length} seen · ${dueIn(c.items)} due · ${c.items.filter(i => isMastered(recs[i.id])).length} mastered`));
  }
  const att = store.data.attempts, right = att.filter(a => isRight(a[2])).length;
  body.append(row('Accuracy', att.length ? Math.round(100 * right / att.length) + '% of ' + att.length + ' answers' : '–'));

  if (sync.enabled) syncSection(body);
  body.append(make('h3', '', 'Your data'));
  body.append(button('History', () => { el.sheet.hidden = true; openHistory(); }));
  const ta = make('textarea'); ta.placeholder = 'Paste a backup here, then tap Import'; ta.id = 'backup-text';
  body.append(button('Copy backup', async () => { const j = JSON.stringify(store.exportBackup()); ta.value = j; try { await navigator.clipboard.writeText(j); } catch { ta.select(); } }));
  body.append(button('Import backup', () => {
    if (!ta.value.trim() || !confirm('Replace ALL current progress with this backup?')) return;
    let r;
    try { r = store.importBackup(ta.value); } catch (e) { alert('Could not import: ' + e.message); return; }
    alert(`Imported ${r.attempts} answers.`); closeSheet(); select(store.data.challenge && challenges.some(c => c.id === store.data.challenge) ? store.data.challenge : challenges[0].id, true);
    // Imported answers upload by themselves. Cloud answers that are not in the backup merge back unless the learner says to remove them.
    if (sync.status().signedIn && eraseCloud('Your cloud copy may have answers that are not in this backup. They are KEPT by default and merge back into this device.'))
      sync.replaceRemote().then(x => { if (!x.ok) alert('Could not reach the cloud. Import again while online to clean it up.'); else { renderDue(); alert(`Removed ${x.removed} cloud answers (the server keeps a recoverable history).`); } });
  }));
  body.append(button('Reset all progress', async () => {
    if (!confirm('Erase all progress and history?')) return;
    const cloud = sync.status().signedIn && eraseCloud('Your cloud copy is KEPT by default: it syncs back to this device.');
    store.reset();
    if (cloud && !(await sync.replaceRemote()).ok) alert('Could not reach the cloud, so its copy was kept and will sync back.');
    location.reload();
  }, 'danger'));
  body.lastChild.id = 'reset';
  body.append(ta);
  if (store.locked) body.append(row('⚠ Saved data comes from a newer version of the app', 'Nothing will be saved until you update.'));
  el.sheet.hidden = false;
}
const closeSheet = () => { el.sheet.hidden = true; syncUI = null; clearInterval(ticker); renderDue(); };

// ---- sync section (only when Supabase is configured) -------------------------
const ago = t => { const d = Math.max(0, Math.round((Date.now() - t) / 1000)); return d < 10 ? 'just now' : d < 60 ? d + ' s ago' : d < 3600 ? Math.round(d / 60) + ' min ago' : d < 86400 ? Math.round(d / 3600) + ' h ago' : Math.round(d / 86400) + ' d ago'; };
function syncText(s) {
  if (!s.signedIn) return ['Not signed in', s.state === 'signin' ? 'Signed out. Sign in again.' + (s.error ? ' (' + s.error + ')' : '') : s.lost ? `Signed out by the server ${ago(s.lost.t)} (${s.lost.step}: HTTP ${s.lost.status}${s.lost.code ? ' ' + s.lost.code : ''}). Progress stays on this device.` : 'Progress stays on this device.'];
  const wait = s.pending ? `${s.pending} waiting` : '';
  const ok = s.lastSync ? 'Synced ' + ago(s.lastSync) : 'Waiting for the first sync';
  const detail = { syncing: 'Syncing…', offline: ['Offline', wait, s.error].filter(Boolean).join(' · ') + ' · retrying automatically', error: 'Sync problem: ' + s.error + ' · retrying automatically' }[s.state]
    || [ok, wait, s.warning && 'not synced: ' + s.warning].filter(Boolean).join(' · ');
  return ['Signed in as ' + s.email, detail];
}
let ticker = 0;
function syncSection(body) {
  body.append(make('h3', '', 'Sync'));
  const box = make('div'); box.id = 'sync-box'; body.append(box);
  const build = () => {
    box.textContent = '';
    const s = sync.status(), line = row('', ''); line.id = 'sync-status'; box.append(line);
    syncUI = { update: st => { const [a, b] = syncText(st); line.firstChild.textContent = a; line.lastChild.textContent = b; if (st.signedIn !== s.signedIn) build(); } };
    syncUI.update(s);
    clearInterval(ticker); ticker = setInterval(() => syncUI && syncUI.update(sync.status()), 15_000);   // keeps "Synced 2 min ago" honest
    if (s.signedIn) box.append(button('Sync now', () => sync.sync()), button('Sign out', () => sync.signOut()));
    else box.append(button('Sign in', openSignin));
    const dbg = button('Copy debug info', async () => {
      const t = sync.debugInfo(); let ok = true;
      try { await navigator.clipboard.writeText(t); } catch { ok = false; }
      const ta = box.querySelector('#debug-text') || box.appendChild(make('textarea')); ta.id = 'debug-text'; ta.readOnly = true; ta.value = t; if (!ok) ta.select();
      dbg.textContent = ok ? 'Copied' : 'Select and copy below'; setTimeout(() => { dbg.textContent = 'Copy debug info'; }, 2500);
    }); dbg.id = 'debug-btn'; box.append(dbg);
  };
  build();
}
// The login form is static markup in index.html (a separate sheet, the only password form on the page); here we only wire it.
// Create-account is a mode of the same form. The email is never remembered by the app; password managers fill it.
const signinEl = $('signin');
if (!sync.enabled) signinEl.remove();                                 // no sync = no password form at all
else {
  const form = $('sync-form'), email = $('sync-email'), pw = $('sync-password'), submit = $('sync-signin'), mode = $('sync-mode'), note = $('sync-note');
  let creating = false;
  const setMode = c => {
    creating = c; note.textContent = '';
    pw.autocomplete = c ? 'new-password' : 'current-password';
    submit.textContent = $('signin-title').textContent = c ? 'Create account' : 'Sign in'; mode.textContent = c ? 'I already have an account' : 'Create an account instead';
  };
  mode.onclick = () => setMode(!creating);
  $('signin-close').onclick = () => { signinEl.hidden = true; };
  form.onsubmit = async e => {
    e.preventDefault(); note.textContent = '';
    try {
      const r = await (creating ? sync.signUp : sync.signIn)(email.value, pw.value);
      if (r && r.confirm) note.textContent = r.message; else { pw.value = ''; signinEl.hidden = true; }
    } catch (err) { note.textContent = err.message; }
  };
  openSignin = () => { setMode(false); email.value = pw.value = ''; signinEl.hidden = false; };
}
el['due-btn'].onclick = openSheet; el['sheet-close'].onclick = closeSheet;
el.sheet.onclick = e => { if (e.target === el.sheet) closeSheet(); };

// ---- history page ------------------------------------------------------------
const MARKS = { [RIGHT]: ['✓', 'r1'], [WRONG]: ['✗', 'r0'], [MISSPELLED]: ['✎', 'r2'] };
let shown = 100;

function renderHistory() {
  const body = el['history-body'], att = store.data.attempts, now = Date.now();
  body.textContent = '';
  const idx = att.map((a, i) => i).reverse().filter(i => !el['wrong-only'].checked || att[i][2] !== RIGHT);
  if (!idx.length) body.append(row('Nothing here yet', ''));
  for (const i of idx.slice(0, shown)) {
    const [id, ts, result] = att[i], hit = byId.get(id), d = make('div', 'hrow');
    const [sym, cls] = MARKS[result], line = make('div');
    line.append(make('span', 'mark ' + cls, sym));
    if (!hit) line.append(`Item #${id} (no longer in the app)`);
    else if (hit.item.text.includes(BLANK)) { const [a, b] = hit.item.text.split(BLANK); line.append(a, make('b', '', hit.item.answer), b); }
    else line.append(hit.item.text + ' = ', make('b', '', hit.item.answer));
    d.append(line, make('small', '', (hit ? hit.challenge.title + ' · ' : '') + new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })));
    if (result === RIGHT) d.append(button('Mark for review', () => { store.setResult(i, MISSPELLED); renderHistory(); }));
    if (result === MISSPELLED) d.append(button('Unmark', () => { store.setResult(i, RIGHT); renderHistory(); }));
    d.append(button('Delete', () => { if (confirm('Remove this answer from your history? Your schedule is recalculated without it.')) { store.remove(i); renderHistory(); } }, 'danger'));
    body.append(d);
  }
  if (idx.length > shown) body.append(button('Show more', () => { shown += 100; renderHistory(); }));
}
function openHistory() { shown = 100; renderHistory(); el.history.hidden = false; }
el['wrong-only'].onchange = () => { shown = 100; renderHistory(); };
el['history-close'].onclick = () => { el.history.hidden = true; renderDue(); };

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register(new URL('../sw.js?app=' + (CFG.id || ''), import.meta.url).href, { scope: './' }).catch(() => {});

el['menu-btn'].onclick = () => { el.menu.hidden = !el.menu.hidden; };
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if (sync.enabled) {                                                  // automatic sync: nothing here needs a tap
  const wake = () => sync.wake();
  addEventListener('online', wake); addEventListener('focus', wake); addEventListener('pageshow', wake);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); else sync.flush(); });
  addEventListener('pagehide', () => sync.flush());
}
load().then(() => sync.start());
