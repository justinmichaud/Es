import { BLANK, normalize } from './types.js';
import { review, pickNext, nextDue, isDue, isSeen, isMastered, formatWait, RECENT } from './srs.js';
import { createStore } from './store.js';

const $ = id => document.getElementById(id);
const el = Object.fromEntries(['challenge', 'due-btn', 'card', 'source', 'tag', 'sentence', 'context', 'feedback', 'verdict', 'note',
  'english', 'glossary', 'options-wrap', 'prompt', 'options', 'action', 'sheet', 'sheet-body', 'sheet-close'].map(id => [id, $(id)]));
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

const store = createStore(window.localStorage);
const recs = store.data.items;
let challenges = [];           // [{id, title, items:[normalized]}]
let current, item, phase, selected, shuffled;
const recent = [];

// ---- loading ---------------------------------------------------------------
async function load() {
  const manifest = await (await fetch('data/challenges.json')).json();
  challenges = await Promise.all(manifest.map(async c => {
    const raw = await (await fetch('data/' + c.file)).json();
    return { id: c.id, title: c.title, items: raw.map(r => normalize(c.type, r)) };
  }));
  for (const c of challenges) el.challenge.append(new Option(c.title, c.id));
  select(challenges.some(c => c.id === store.data.challenge) ? store.data.challenge : challenges[0].id);
}

function select(id) {
  current = challenges.find(c => c.id === id);
  store.data.challenge = id; store.save();
  el.challenge.value = id;
  recent.length = 0;
  ask();
}

// ---- one card: ask -> choose -> graded -------------------------------------
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function renderDue() { el['due-btn'].textContent = current.items.filter(i => isDue(recs[i.id], Date.now())).length + ' due'; }

function renderText(solved) {
  const s = el.sentence;
  s.textContent = '';
  if (!item.text.includes(BLANK)) { s.className = 'sentence word'; s.textContent = item.text + (solved ? ' = ' + item.answer : ''); return; }
  s.className = 'sentence';
  const [a, b] = item.text.split(BLANK);
  s.append(a, make('span', 'gap' + (solved ? ' filled' : ''), solved ? item.answer : '(' + item.cue + ')'), b);
}

function ask() {
  phase = 'ask'; selected = new Set(); renderDue();
  item = pickNext(current.items, recs, recent, Date.now());
  el['options-wrap'].hidden = true; el.feedback.hidden = true; el.card.scrollTop = 0;
  if (!item) {
    phase = 'idle';
    const t = nextDue(current.items, recs);
    el.source.textContent = 'all caught up'; el.tag.textContent = ''; el.context.hidden = true;
    el.sentence.className = 'sentence';
    el.sentence.textContent = 'Nothing due here. Next review in ' + (t ? formatWait(t - Date.now()) : '—') + '.';
    el.action.textContent = 'Nothing due'; el.action.disabled = true;
    return;
  }
  shuffled = shuffle([...item.options]);
  el.source.textContent = item.source; el.tag.textContent = item.tag;
  el.context.hidden = !item.context; el.context.textContent = item.context;
  renderText(false);
  el.action.textContent = 'I know the answer'; el.action.disabled = false;
}

function choose() {
  phase = 'choose';
  el.prompt.textContent = item.multi ? 'Select all correct options' : 'Pick one';
  el.options.textContent = '';
  shuffled.forEach((o, i) => {
    const b = make('button', 'opt'); b.type = 'button'; b.dataset.i = i; b.setAttribute('aria-pressed', 'false');
    const text = make('span'); text.append(make('span', 'form', o.text), make('span', 'label', o.label));
    b.append(make('span', 'box', '✓'), text);
    b.onclick = () => toggle(i, b);
    el.options.append(make('li')); el.options.lastChild.append(b);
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

function grade() {
  phase = 'graded';
  const ok = shuffled.every((o, i) => o.correct === selected.has(i));
  el.options.querySelectorAll('.opt').forEach((b, i) => {
    const o = shuffled[i], picked = selected.has(i), box = b.querySelector('.box');
    b.disabled = true; b.classList.remove('sel');
    if (o.correct) { b.classList.add(picked ? 'ok' : 'miss'); if (!picked) box.textContent = '!'; }
    else if (picked) { b.classList.add('bad'); box.textContent = '✕'; }
  });
  recs[item.id] = review(recs[item.id], ok, Date.now()); store.save();
  recent.push(item.id); if (recent.length > RECENT) recent.shift();
  renderText(true); renderDue();
  const r = recs[item.id];
  el.verdict.className = 'verdict ' + (ok ? 'ok' : 'bad');
  el.verdict.textContent = (ok ? 'Correct' : 'Not quite') + ' · next review ' + (ok ? 'in ' + formatWait(r.due - Date.now()) : 'soon');
  el.note.textContent = item.note; el.note.hidden = !item.note;
  el.english.textContent = item.english;
  el.glossary.textContent = '';
  const g = Object.entries(item.glossary);
  for (const [w, m] of g) { const d = make('div'); d.append(make('dt', '', w), make('dd', '', '– ' + m)); el.glossary.append(d); }
  el.glossary.hidden = !g.length;
  el.feedback.hidden = false; el.card.scrollTo({ top: 0, behavior: 'smooth' });
  el.action.textContent = 'Next';
}

el.action.onclick = () => { if (phase === 'ask') choose(); else if (phase === 'choose') grade(); else if (phase === 'graded') ask(); };
el.challenge.onchange = () => select(el.challenge.value);

// ---- progress sheet --------------------------------------------------------
const row = (a, b) => { const d = make('div', 'row'); d.append(make('span', '', a), make('small', '', b)); return d; };

function openSheet() {
  const body = el['sheet-body'], now = Date.now();
  body.textContent = '';
  body.append(make('h3', '', 'Challenges'));
  const all = challenges.flatMap(c => c.items);
  for (const c of challenges) {
    const seen = c.items.filter(i => isSeen(recs[i.id])).length;
    body.append(row(c.title, `${seen}/${c.items.length} seen · ${c.items.filter(i => isDue(recs[i.id], now)).length} due · ${c.items.filter(i => isMastered(recs[i.id])).length} mastered`));
  }
  const total = Object.values(recs).reduce((n, r) => n + r.seen, 0), right = Object.values(recs).reduce((n, r) => n + r.right, 0);
  body.append(row('Accuracy', total ? Math.round(100 * right / total) + '% of ' + total + ' answers' : '–'));

  body.append(make('h3', '', 'Mistakes to review'));
  const wrong = all.filter(i => recs[i.id] && recs[i.id].wrong).sort((a, b) => recs[b.id].lastWrong - recs[a.id].lastWrong).slice(0, 25);
  if (!wrong.length) body.append(row('No mistakes recorded yet', ''));
  for (const i of wrong) {
    const d = make('div', 'mistake'), p = make('div'), r = recs[i.id], ans = make('span', 'ans', i.answer);
    if (i.text.includes(BLANK)) { const [a, b] = i.text.split(BLANK); p.append(a, ans, b); } else p.append(i.text + ' = ', ans);
    d.append(p, make('small', '', `${i.source} · missed ${r.wrong}× · next review ${r.due <= now ? 'now' : 'in ' + formatWait(r.due - now)}`));
    body.append(d);
  }
  const reset = make('button', 'btn', 'Reset all progress'); reset.type = 'button'; reset.id = 'reset';
  reset.onclick = () => { if (confirm('Erase all progress and mistakes?')) { store.reset(); location.reload(); } };
  body.append(reset);
  el.sheet.hidden = false;
}
const closeSheet = () => { el.sheet.hidden = true; renderDue(); };
el['due-btn'].onclick = openSheet; el['sheet-close'].onclick = closeSheet;
el.sheet.onclick = e => { if (e.target === el.sheet) closeSheet(); };

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
load();
