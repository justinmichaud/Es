(() => {
  'use strict';
  const SETS = { everyday: window.SENTENCES || [], books: window.BOOK_SENTENCES || [] };
  let ITEMS = SETS.everyday;
  const $ = id => document.getElementById(id);
  const el = { source: $('source'), remaining: $('remaining'), sentence: $('sentence'),
    wrap: $('options-wrap'), options: $('options'), feedback: $('feedback'), verdict: $('verdict'),
    explanation: $('explanation'), english: $('english'), glossary: $('glossary'), action: $('action'), card: $('card'),
    streak: $('stat-streak'), acc: $('stat-acc') };

  // ---- persistence -------------------------------------------------------
  const KEY = 'pasado.v1';
  let store = { items: {}, streak: 0, right: 0, total: 0, set: 'everyday' };
  try { Object.assign(store, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} };

  // ---- queue -------------------------------------------------------------
  const recent = [];           // ids shown lately
  const retry = [];            // {id, wait} missed items to repeat soon
  const rec = id => store.items[id] || (store.items[id] = { box: 0, seen: 0 });

  function pickNext() {
    for (const r of retry) r.wait--;
    const due = retry.findIndex(r => r.wait <= 0);
    if (due >= 0) return ITEMS.find(i => i.id === retry.splice(due, 1)[0].id);
    const pool = ITEMS.filter(i => !recent.includes(i.id));
    const cand = pool.length ? pool : ITEMS;
    // weight: unseen highest, then low boxes
    const w = cand.map(i => { const r = store.items[i.id]; return !r || !r.seen ? 6 : Math.max(1, 5 - r.box); });
    let x = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let k = 0; k < cand.length; k++) { x -= w[k]; if (x <= 0) return cand[k]; }
    return cand[cand.length - 1];
  }

  // ---- state machine -----------------------------------------------------
  let cur = null, phase = 'ask', selected = new Set(), opts = [];

  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const keyOf = o => o.form + '|' + o.tense;

  function renderSentence(fill, wrong) {
    el.sentence.textContent = '';
    const [a, b = ''] = cur.text.split('___');
    const gap = document.createElement('span');
    gap.className = 'gap' + (fill ? ' filled' + (wrong ? ' wrong' : '') : '');
    gap.textContent = fill || '      ';
    el.sentence.append(a, gap, b);
  }

  function renderStats() {
    el.streak.textContent = '🔥 ' + store.streak;
    el.acc.textContent = (store.total ? Math.round(100 * store.right / store.total) : 0) + '%';
  }

  function showAsk() {
    phase = 'ask'; selected = new Set();
    cur = pickNext();
    opts = shuffle([...cur.answers.map(o => ({ ...o, correct: true })), ...cur.distractors.map(o => ({ ...o, correct: false }))]);
    el.source.textContent = cur.source;
    el.remaining.textContent = cur.infinitive;
    renderSentence();
    el.wrap.hidden = true; el.feedback.hidden = true;
    el.action.textContent = 'I know the answer'; el.action.disabled = false;
    el.card.scrollTop = 0;
    renderStats();
  }

  function showChoose() {
    phase = 'choose';
    el.options.textContent = '';
    opts.forEach(o => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'opt'; b.dataset.k = keyOf(o);
      b.setAttribute('aria-pressed', 'false');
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
    selected.has(k) ? selected.delete(k) : selected.add(k);
    b.classList.toggle('sel', selected.has(k));
    b.setAttribute('aria-pressed', selected.has(k));
    el.action.disabled = selected.size === 0;
  }

  function grade() {
    phase = 'graded';
    const ok = opts.every(o => o.correct === selected.has(keyOf(o)));
    [...el.options.querySelectorAll('.opt')].forEach((b, i) => {
      const o = opts[i], sel = selected.has(keyOf(o));
      b.disabled = true; b.classList.remove('sel');
      if (o.correct && sel) { b.classList.add('ok'); }
      else if (o.correct) { b.classList.add('miss'); b.querySelector('.box').textContent = '!'; }
      else if (sel) { b.classList.add('bad'); b.querySelector('.box').textContent = '✕'; }
    });
    renderSentence(cur.answers.map(a => a.form).join(' / '));
    const r = rec(cur.id); r.seen++;
    store.total++;
    if (ok) { store.right++; store.streak++; r.box = Math.min(5, r.box + 1); }
    else {
      store.streak = 0; r.box = 0;
      if (!retry.some(x => x.id === cur.id)) retry.push({ id: cur.id, wait: 4 });
    }
    recent.push(cur.id); if (recent.length > 12) recent.shift();
    save(); renderStats();
    const missed = opts.filter(o => o.correct && !selected.has(keyOf(o))).length;
    const extra = opts.filter(o => !o.correct && selected.has(keyOf(o))).length;
    el.verdict.className = 'verdict ' + (ok ? 'ok' : 'bad');
    el.verdict.textContent = ok ? 'Correct!' :
      missed && !extra ? 'Almost – you missed ' + (cur.answers.length > 1 ? 'a correct option' : 'the answer') :
      extra && !missed ? 'Not quite – that option doesn’t fit' : 'Not quite';
    el.explanation.textContent = cur.explanation;
    el.english.textContent = cur.english;
    el.glossary.textContent = '';
    const g = Object.entries(cur.glossary || {});
    g.forEach(([w, m]) => { const d = document.createElement('div'), t = document.createElement('dt'), n = document.createElement('dd'); t.textContent = w; n.textContent = '– ' + m; d.append(t, n); el.glossary.append(d); });
    el.glossary.hidden = !g.length;
    el.feedback.hidden = false;
    el.action.textContent = 'Next';
    el.feedback.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  el.action.onclick = () => {
    if (phase === 'ask') showChoose();
    else if (phase === 'choose') grade();
    else showAsk();
  };

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  function useSet(name) {
    if (!SETS[name] || !SETS[name].length) name = 'everyday';
    store.set = name; ITEMS = SETS[name]; retry.length = 0; recent.length = 0; save();
    $('set-everyday').setAttribute('aria-selected', name === 'everyday');
    $('set-books').setAttribute('aria-selected', name === 'books');
    if (!ITEMS.length) { el.sentence.textContent = 'No sentences loaded.'; el.action.disabled = true; return; }
    showAsk();
  }
  $('set-everyday').onclick = () => useSet('everyday');
  $('set-books').onclick = () => useSet('books');
  useSet(store.set);
})();
