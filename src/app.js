(() => {
  'use strict';
  const SETS = { everyday: window.SENTENCES || [], books: window.BOOK_SENTENCES || [], words: window.VOCAB || [] };
  const ALL = [...SETS.everyday, ...SETS.books, ...SETS.words];
  const isV = i => !!i && i.es !== undefined;
  const BY_ID = Object.fromEntries(ALL.map(i => [i.id, i]));
  let ITEMS = SETS.everyday;
  const $ = id => document.getElementById(id);
  const el = { source: $('source'), remaining: $('remaining'), sentence: $('sentence'),
    wrap: $('options-wrap'), options: $('options'), feedback: $('feedback'), verdict: $('verdict'),
    explanation: $('explanation'), english: $('english'), hint: $('hint'), prompt: $('prompt'), glossary: $('glossary'), action: $('action'), card: $('card'),
    streak: $('stat-streak'), due: $('stat-due') };

  // ---- persistence -------------------------------------------------------
  // items[id] = { box, seen, right, wrong, due (ms), last (ms), lastWrong (ms) }
  const KEY = 'pasado.v1';
  const MIN = 60e3, DAY = 864e5;
  const INTERVALS = [10 * MIN, 1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY]; // by box 0..5
  let store = { items: {}, streak: 0, right: 0, total: 0, set: 'everyday', tense: {}, mix: {}, log: [] };
  try { Object.assign(store, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} };
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const rec = id => store.items[id] || (store.items[id] = { box: 0, seen: 0, right: 0, wrong: 0, due: 0 });
  for (const r of Object.values(store.items)) if (r.seen && !r.due) r.due = Date.now(); // migrate v1 records

  // ---- scheduler ---------------------------------------------------------
  const recent = [];     // ids shown lately (avoid immediate repeats)
  const retry = [];      // {id, wait} missed this session: come back after a few cards
  const isNew = i => !(store.items[i.id] && store.items[i.id].seen);
  const dueList = (items, now) => items.filter(i => !isNew(i) && store.items[i.id].due <= now)
    .sort((a, b) => store.items[a.id].due - store.items[b.id].due);

  function pickNext() {
    const now = Date.now();
    for (const r of retry) r.wait--;
    const ri = retry.findIndex(r => r.wait <= 0);
    if (ri >= 0) return BY_ID[retry.splice(ri, 1)[0].id];
    const due = dueList(ITEMS, now), dueFresh = due.filter(i => !recent.includes(i.id));
    const fresh = ITEMS.filter(i => isNew(i));
    if (dueFresh.length && (!fresh.length || Math.random() < 0.75)) return dueFresh[0];
    if (fresh.length) return fresh[Math.random() * fresh.length | 0];
    if (due.length) return due[0];
    return null; // caught up
  }
  function practiceAnyway() { // weakest items first, ignoring due dates
    const pool = ITEMS.filter(i => !recent.includes(i.id));
    const w = pool.map(i => 6 - store.items[i.id].box);
    let x = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let k = 0; k < pool.length; k++) { x -= w[k]; if (x <= 0) return pool[k]; }
    return pool[0];
  }
  const fmtIn = ms => ms < 90 * MIN ? Math.max(1, Math.round(ms / MIN)) + ' min' : ms < 36 * 60 * MIN ? Math.round(ms / 60 / MIN) + ' h' : Math.round(ms / DAY) + ' days';

  // ---- state machine -----------------------------------------------------
  let cur = null, phase = 'ask', selected = new Set(), opts = [];
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const keyOf = o => o.form + '|' + o.tense;

  function renderSentence(fill) {
    el.sentence.textContent = '';
    if (isV(cur)) {
      el.sentence.className = 'sentence word';
      el.sentence.textContent = cur.es + (fill ? ' = ' + fill : '');
      if (fill) el.sentence.classList.add('revealed');
      return;
    }
    el.sentence.className = 'sentence';
    const [a, b = ''] = cur.text.split('___');
    const gap = document.createElement('span');
    gap.className = 'gap' + (fill ? ' filled' : ' verb');
    gap.textContent = fill || '(' + cur.infinitive + ')';
    el.sentence.append(a, gap, b);
  }
  function renderStats() {
    el.streak.textContent = '🔥 ' + store.streak;
    el.due.textContent = dueList(ALL, Date.now()).length + ' due';
  }

  function showAsk(forcePractice) {
    phase = 'ask'; selected = new Set();
    cur = forcePractice ? practiceAnyway() : pickNext();
    renderStats();
    el.wrap.hidden = true; el.feedback.hidden = true; el.card.scrollTop = 0;
    if (!cur) { // nothing due, nothing new
      phase = 'idle';
      const nexts = ITEMS.map(i => store.items[i.id] && store.items[i.id].due).filter(Boolean);
      const wait = nexts.length ? Math.max(0, Math.min(...nexts) - Date.now()) : 0;
      el.source.textContent = 'all caught up'; el.remaining.textContent = ''; el.hint.hidden = true; el.sentence.className = 'sentence';
      el.sentence.textContent = '🎉 Nothing due in this set. Next review in ' + fmtIn(wait) + '.';
      el.action.textContent = 'Practice anyway'; el.action.disabled = false;
      return;
    }
    const r = store.items[cur.id], tag = r && r.seen ? (r.due <= Date.now() && r.wrong ? ' · review' : '') : ' · new';
    if (isV(cur)) {
      opts = shuffle([{ form: cur.en, tense: '', correct: true }, ...cur.distractors.slice(0, 3).map(d => ({ form: d, tense: '', correct: false }))]);
      el.source.textContent = cur.book + tag; el.remaining.textContent = cur.pos;
      el.hint.textContent = cur.example; el.hint.className = 'example'; el.hint.hidden = false;
      el.prompt.textContent = 'What does it mean?';
    } else {
      opts = shuffle([...cur.answers.map(o => ({ ...o, correct: true })), ...cur.distractors.map(o => ({ ...o, correct: false }))]);
      el.source.textContent = cur.source + tag; el.remaining.textContent = '';
      el.hint.hidden = true; el.prompt.innerHTML = 'Select <b>all</b> correct options';
    }
    renderSentence();
    el.action.textContent = 'I know the answer'; el.action.disabled = false;
  }

  function showChoose() {
    phase = 'choose';
    el.options.textContent = '';
    opts.forEach(o => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'opt'; b.setAttribute('aria-pressed', 'false');
      b.innerHTML = '<span class="box">✓</span><span><span class="form"></span><span class="tense"></span></span>';
      b.querySelector('.form').textContent = o.form;
      b.querySelector('.tense').textContent = o.tense;
      b.onclick = () => toggle(b, o);
      li.append(b); el.options.append(li);
    });
    el.wrap.hidden = false;
    el.action.textContent = 'Check'; el.action.disabled = true;
    el.wrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function toggle(b, o) {
    if (phase !== 'choose') return;
    const k = keyOf(o);
    if (isV(cur)) { selected.clear(); el.options.querySelectorAll('.opt').forEach(x => { x.classList.remove('sel'); x.setAttribute('aria-pressed', 'false'); }); selected.add(k); }
    else selected.has(k) ? selected.delete(k) : selected.add(k);
    b.classList.toggle('sel', selected.has(k));
    b.setAttribute('aria-pressed', selected.has(k));
    el.action.disabled = selected.size === 0;
  }

  function record(ok) {
    const now = Date.now(), r = rec(cur.id);
    r.seen++; r.last = now; store.total++;
    const tk = isV(cur) ? 'vocabulary' : cur.answers[0].tense, t = store.tense[tk] || (store.tense[tk] = { right: 0, total: 0 });
    t.total++;
    if (ok) {
      store.right++; store.streak++; r.right++; t.right++;
      r.box = Math.min(5, r.box + 1);
    } else {
      store.streak = 0; r.wrong++; r.lastWrong = now;
      r.box = Math.max(0, r.box - 2);
      if (!retry.some(x => x.id === cur.id)) retry.push({ id: cur.id, wait: 4 });
      // which confusions did the learner make?
      if (!isV(cur)) for (const o of opts) if (!o.correct && selected.has(keyOf(o))) {
        const k = o.tense === tk ? tk + ' · wrong person/form' : tk + ' → ' + o.tense;
        store.mix[k] = (store.mix[k] || 0) + 1;
      }
      if (!isV(cur)) for (const o of opts) if (o.correct && !selected.has(keyOf(o))) {
        const k = tk + ' · missed option';
        store.mix[k] = (store.mix[k] || 0) + 1;
      }
    }
    r.due = now + (ok ? INTERVALS[r.box] : INTERVALS[0]);
    store.log.push({ id: cur.id, t: now, ok, sel: [...selected] });
    if (store.log.length > 300) store.log.splice(0, store.log.length - 300);
    recent.push(cur.id); if (recent.length > 12) recent.shift();
    save();
  }

  function grade() {
    phase = 'graded';
    const ok = opts.every(o => o.correct === selected.has(keyOf(o)));
    [...el.options.querySelectorAll('.opt')].forEach((b, i) => {
      const o = opts[i], sel = selected.has(keyOf(o));
      b.disabled = true; b.classList.remove('sel');
      if (o.correct && sel) b.classList.add('ok');
      else if (o.correct) { b.classList.add('miss'); b.querySelector('.box').textContent = '!'; }
      else if (sel) { b.classList.add('bad'); b.querySelector('.box').textContent = '✕'; }
    });
    renderSentence(isV(cur) ? cur.en : cur.answers.map(a => a.form).join(' / '));
    record(ok); renderStats();
    const missed = opts.filter(o => o.correct && !selected.has(keyOf(o))).length;
    const extra = opts.filter(o => !o.correct && selected.has(keyOf(o))).length;
    el.verdict.className = 'verdict ' + (ok ? 'ok' : 'bad');
    const r = store.items[cur.id];
    el.verdict.textContent = (ok ? 'Correct!' :
      isV(cur) ? 'Not quite' :
      missed && !extra ? 'Almost – you missed ' + (cur.answers.length > 1 ? 'a correct option' : 'the answer') :
      extra && !missed ? 'Not quite – that option doesn’t fit' : 'Not quite') +
      ' · next review ' + (ok ? 'in ' + fmtIn(r.due - Date.now()) : 'soon');
    el.explanation.textContent = isV(cur) ? '' : cur.explanation;
    el.english.textContent = isV(cur) ? cur.example_en : cur.english;
    el.glossary.textContent = '';
    const g = isV(cur) ? [] : Object.entries(cur.glossary || {});
    g.forEach(([w, m]) => { const d = document.createElement('div'), t = document.createElement('dt'), n = document.createElement('dd'); t.textContent = w; n.textContent = '– ' + m; d.append(t, n); el.glossary.append(d); });
    el.glossary.hidden = !g.length;
    el.feedback.hidden = false;
    el.action.textContent = 'Next';
    el.card.scrollTo({ top: 0, behavior: 'smooth' });
  }

  el.action.onclick = () => {
    if (phase === 'ask') showChoose();
    else if (phase === 'choose') grade();
    else if (phase === 'idle') showAsk(true);
    else showAsk();
  };

  // ---- sets --------------------------------------------------------------
  function useSet(name) {
    if (!SETS[name] || !SETS[name].length) name = 'everyday';
    store.set = name; ITEMS = SETS[name]; retry.length = 0; recent.length = 0; save();
    $('set-everyday').setAttribute('aria-selected', name === 'everyday');
    $('set-books').setAttribute('aria-selected', name === 'books');
    $('set-words').setAttribute('aria-selected', name === 'words');
    if (!ITEMS.length) { el.sentence.textContent = 'No sentences loaded.'; el.action.disabled = true; return; }
    showAsk();
  }
  $('set-everyday').onclick = () => useSet('everyday');
  $('set-books').onclick = () => useSet('books');
  $('set-words').onclick = () => useSet('words');

  // ---- progress sheet ----------------------------------------------------
  const sheet = $('sheet'), body = $('sheet-body');
  const h3 = t => { const e = document.createElement('h3'); e.textContent = t; return e; };
  const row = (a, b) => { const d = document.createElement('div'); d.className = 'row'; const x = document.createElement('span'), y = document.createElement('small'); x.textContent = a; y.textContent = b; d.append(x, y); return d; };
  const btn = (t, f, cls) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + (cls || ''); b.textContent = t; b.onclick = f; return b; };

  function openSheet() {
    body.textContent = '';
    const now = Date.now(), seen = ALL.filter(i => !isNew(i));
    const tiles = document.createElement('div'); tiles.className = 'tiles';
    [[seen.length + '/' + ALL.length, 'seen'], [dueList(ALL, now).length, 'due now'],
     [seen.filter(i => store.items[i.id].box >= 4).length, 'mastered'],
     [store.total ? Math.round(100 * store.right / store.total) + '%' : '–', 'accuracy'],
     [store.total, 'answers'], [store.streak, 'streak']].forEach(([v, l]) => {
      const t = document.createElement('div'); t.className = 'tile'; const b = document.createElement('b'), s = document.createElement('span');
      b.textContent = v; s.textContent = l; t.append(b, s); tiles.append(t); });
    body.append(tiles);

    body.append(h3('By tense'));
    const tenses = Object.entries(store.tense).sort((a, b) => a[0].localeCompare(b[0]));
    if (!tenses.length) body.append(row('No answers yet', ''));
    tenses.forEach(([k, v]) => body.append(row(k.replace('pretérito ', ''), Math.round(100 * v.right / v.total) + '% of ' + v.total)));

    const mix = Object.entries(store.mix).sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (mix.length) { body.append(h3('Common mix-ups (answer → what you picked)')); mix.forEach(([k, n]) => body.append(row(k.replace(/pretérito /g, ''), n + '×'))); }

    body.append(h3('Mistakes to review'));
    const wrong = ALL.filter(i => store.items[i.id] && store.items[i.id].wrong)
      .sort((a, b) => (store.items[b.id].lastWrong || 0) - (store.items[a.id].lastWrong || 0)).slice(0, 25);
    if (!wrong.length) body.append(row('No mistakes recorded yet', ''));
    wrong.forEach(i => {
      const r = store.items[i.id], d = document.createElement('div'); d.className = 'mistake';
      const p = document.createElement('div'), s = document.createElement('small');
      const ans = document.createElement('span'); ans.className = 'ans';
      if (isV(i)) { ans.textContent = i.en; p.append(i.es + ' = ', ans); }
      else { const [a, b = ''] = i.text.split('___'); ans.textContent = i.answers.map(x => x.form).join(' / '); p.append(a, ans, b); }
      s.textContent = (isV(i) ? 'word · ' + i.book : i.answers[0].tense.replace('pretérito ', '')) + ' · missed ' + r.wrong + '× · next review ' + (r.due <= now ? 'now' : 'in ' + fmtIn(r.due - now));
      d.append(p, s); body.append(d);
    });

    body.append(h3('Backup'));
    const ta = document.createElement('textarea'); ta.placeholder = 'Paste a backup here to import';
    const btns = document.createElement('div'); btns.className = 'btns';
    btns.append(
      btn('Copy backup', async () => { const j = JSON.stringify(store); ta.value = j; try { await navigator.clipboard.writeText(j); } catch (e) { ta.select(); } }),
      btn('Import', () => { try { const o = JSON.parse(ta.value); if (!o.items) throw 0; store = Object.assign(store, o); save(); closeSheet(); useSet(store.set); } catch (e) { alert('That doesn’t look like a Pasado backup.'); } }),
      btn('Reset progress', () => { if (confirm('Erase all progress and mistakes?')) { try { localStorage.removeItem(KEY); } catch (e) {} location.reload(); } }, 'danger'));
    body.append(ta, btns);
    sheet.hidden = false;
  }
  function closeSheet() { sheet.hidden = true; renderStats(); }
  $('stats-btn').onclick = openSheet;
  $('sheet-close').onclick = closeSheet;
  sheet.onclick = e => { if (e.target === sheet) closeSheet(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderStats(); });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  useSet(store.set);
})();
