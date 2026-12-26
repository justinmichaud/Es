// End-to-end tests: real browser (iPhone-sized), real data, real localStorage.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { chromium, devices } = require('playwright');
const { start } = require('./helpers/server.cjs');

const DATA = path.join(__dirname, '..', 'data');
const manifest = JSON.parse(fs.readFileSync(path.join(DATA, 'challenges.json'), 'utf8'));
const challenges = manifest.map(c => ({ ...c, items: JSON.parse(fs.readFileSync(path.join(DATA, c.file), 'utf8')) }));
const byTitle = Object.fromEntries(challenges.map(c => [c.title, c]));
const KEY = 'pasado.v1';

let server, browser;
test.before(async () => { server = await start(); browser = await chromium.launch(); });
test.after(async () => { await browser.close(); await server.close(); });

// A fresh page per test (own localStorage) that records JS errors.
async function open(t, { seed, random, challenge } = {}) {
  const context = await browser.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  if (seed) await page.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v)); }, [KEY, seed]);
  if (random !== undefined) await page.addInitScript(r => { Math.random = () => r; }, random);
  await page.goto(server.url);
  await page.waitForSelector('#sentence:not(:empty)');
  if (challenge) await page.selectOption('#challenge', { label: challenge });
  t.after(async () => { assert.deepEqual(errors, [], 'no console/page errors'); await context.close(); });
  return page;
}

// Which data item is on screen? (cloze text shows "(infinitive)" in the blank; vocab shows the word)
async function shown(page) {
  const text = await page.textContent('#sentence');
  const title = await page.$eval('#challenge', s => s.selectedOptions[0].textContent);
  const c = byTitle[title];
  const label = { cloze: i => i.text.replace('___', `(${i.infinitive})`), wordcloze: i => i.text, vocab: i => i.es }[c.type];
  const it = c.items.find(i => label(i) === text);
  assert.ok(it, `item for "${text}" not found in ${title}`);
  return { c, it, correct: { cloze: i => i.answers.map(a => a.form), wordcloze: i => [i.options.find(o => o.correct).es], vocab: i => [i.en] }[c.type](it) };
}
const optionTexts = page => page.$$eval('#options .form', es => es.map(e => e.textContent));
const store = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), KEY);
const attemptsFor = async (page, id) => ((await store(page))?.attempts || []).filter(a => a[0] === id);
const NOW = () => Date.now();
const openSheet = async page => { await page.click('#due-btn'); await page.waitForSelector('#sheet:not([hidden])'); };
const openHistory = async page => { await openSheet(page); await page.click('#sheet-body button:has-text("History")'); await page.waitForSelector('#history:not([hidden])'); };
async function reveal(page) { await page.click('#action'); await page.waitForSelector('#options .opt'); }
async function pick(page, forms) { for (const f of forms) await page.locator('#options .opt', { has: page.locator('.form', { hasText: new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click(); }
async function answer(page, right = true) {
  const s = await shown(page); await reveal(page);
  const texts = await optionTexts(page);
  await pick(page, right ? s.correct : [texts.find(x => !s.correct.includes(x))]);
  await page.click('#action'); await page.waitForSelector('#feedback:not([hidden])');
  return s;
}

test('challenge selector lists every challenge from the manifest and each one renders a card', async t => {
  const page = await open(t);
  assert.deepEqual(await page.$$eval('#challenge option', os => os.map(o => o.textContent)), manifest.map(c => c.title));
  for (const c of manifest) {
    await page.selectOption('#challenge', c.id);
    const { it } = await shown(page);
    assert.ok(it);
    assert.equal(await page.isVisible('#options-wrap'), false);
  }
});

test('options stay hidden until the learner commits; Check needs a selection', async t => {
  const page = await open(t);
  assert.equal(await page.isVisible('#options-wrap'), false);
  assert.equal(await page.textContent('#action'), 'I know the answer');
  await reveal(page);
  assert.equal(await page.textContent('#action'), 'Check');
  assert.equal(await page.isDisabled('#action'), true);
  await page.locator('#options .opt').first().click();
  assert.equal(await page.isDisabled('#action'), false);
  await page.locator('#options .opt').first().click(); // un-select
  assert.equal(await page.isDisabled('#action'), true);
});

test('cloze: the verb is shown in the blank and labels appear only with the options', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const { it } = await shown(page);
  assert.equal(await page.textContent('#sentence .gap'), `(${it.infinitive})`);
  await reveal(page);
  const labels = await page.$$eval('#options .label', es => es.map(e => e.textContent));
  assert.ok(labels.every(l => l.length > 0));
});

test('cloze: selecting exactly the correct set is graded correct and the attempt is logged', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, true);
  assert.match(await page.textContent('#verdict'), /^Correct/);
  assert.equal(await page.$$eval('#options .opt.ok', e => e.length), s.correct.length);
  assert.equal(await page.textContent('#sentence .gap'), s.it.answers.map(a => a.form).join(' / '));
  const [a] = await attemptsFor(page, s.it.id);
  assert.equal(a[2], 1); assert.ok(a[1] <= NOW() && a[3] >= 0, 'attempt records time and seconds taken');
  assert.match(await page.textContent('#verdict'), /^Correct · back after the new cards$/);
  assert.equal(await page.textContent('#due-btn'), '0 due');
});

test('cloze: a wrong pick is graded wrong, the right answer is revealed and the item is due again', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, false);
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.ok(await page.$$eval('#options .opt.bad', e => e.length) >= 1);
  assert.equal(await page.$$eval('#options .opt.miss', e => e.length), s.correct.length);
  assert.equal(await page.textContent('#due-btn'), '1 due');
  assert.equal((await attemptsFor(page, s.it.id))[0][2], 0);
});

test('cloze: with several correct answers, selecting only some of them is wrong', async t => {
  const multi = byTitle['Present · past · future'].items.find(i => i.answers.length > 1);
  assert.ok(multi, 'dataset should contain a multi-answer item');
  const page = await open(t, { challenge: 'Present · past · future', seed: { items: {}, challenge: 'time-frame' } });
  // force that item to be the one shown: mark every other item as seen and not due
  const others = {}; for (const i of byTitle['Present · past · future'].items) if (i.id !== multi.id) others[i.id] = { box: 1, seen: 1, right: 1, wrong: 0, due: Date.now() + 1e10 };
  await page.evaluate(([k, items]) => { localStorage.setItem(k, JSON.stringify({ items, challenge: 'time-frame' })); }, [KEY, others]);
  await page.reload(); await page.waitForSelector('#sentence:not(:empty)');
  const s = await shown(page); assert.equal(s.it.id, multi.id);
  await reveal(page); await pick(page, [multi.answers[0].form]); await page.click('#action');
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.equal(await page.$$eval('#options .opt.miss', e => e.length), multi.answers.length - 1);
});

test('vocab: single select (choosing another option replaces the first) and correct answer is graded', async t => {
  const page = await open(t, { challenge: 'Dune: words (easy)' });
  const s = await shown(page);
  assert.equal(await page.isVisible('#context'), true);
  await reveal(page);
  await page.locator('#options .opt').nth(0).click(); await page.locator('#options .opt').nth(1).click();
  assert.equal(await page.$$eval('#options .opt.sel', e => e.length), 1);
  await pick(page, s.correct); await page.click('#action');
  assert.match(await page.textContent('#verdict'), /^Correct/);
  assert.match(await page.textContent('#sentence'), new RegExp(`= ${s.it.en.replace(/[()]/g, '\\$&')}$`));
});

test('progress survives a reload, including the selected challenge', async t => {
  const page = await open(t, { challenge: 'Books: past tenses' });
  const s = await answer(page, true);
  await page.reload(); await page.waitForSelector('#sentence:not(:empty)');
  assert.equal(await page.$eval('#challenge', e => e.selectedOptions[0].textContent), 'Books: past tenses');
  assert.equal((await attemptsFor(page, s.it.id)).length, 1);
  assert.equal((await shown(page)).it.id !== s.it.id, true, 'the item just answered is not shown again immediately');
});

test('a missed item comes back within a few cards (deterministic: due items are preferred)', async t => {
  const page = await open(t, { challenge: 'Past tenses', random: 0.5 });
  const missed = await answer(page, false);
  let back = 0;
  for (let n = 1; n <= 8 && !back; n++) {
    await page.click('#action');                // Next
    const s = await shown(page);
    if (s.it.id === missed.it.id) back = n; else { await reveal(page); await pick(page, s.correct); await page.click('#action'); }
  }
  assert.ok(back >= 4 && back <= 6, `missed item returned after ${back} cards`);
});

test('progress sheet shows today and per-challenge stats; reset erases everything', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  await answer(page, false);
  await openSheet(page);
  const body = await page.textContent('#sheet-body');
  assert.match(body, /1 answers/); assert.match(body, /1 new items/); assert.match(body, /Past tenses/); assert.match(body, /0% of 1 answers/);
  await page.click('#sheet-close'); assert.equal(await page.isVisible('#sheet'), false);
  await openSheet(page);
  page.once('dialog', d => d.accept());
  await Promise.all([page.waitForNavigation(), page.click('#reset')]);
  await page.waitForSelector('#sentence:not(:empty)');
  assert.deepEqual((await store(page))?.attempts ?? [], [], 'no history left after reset');
  assert.equal(await page.textContent('#due-btn'), '0 due');
});

test('"Mark for review" after a correct answer (spelling slip) reschedules the item as a miss', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, true);
  assert.equal(await page.isVisible('#mark'), true);
  await page.click('#mark');
  assert.match(await page.textContent('#verdict'), /^Marked for review/);
  assert.equal(await page.isVisible('#mark'), false);
  assert.equal((await attemptsFor(page, s.it.id))[0][2], 2);
  assert.equal(await page.textContent('#due-btn'), '1 due');
});
test('the Mark button is not offered after a wrong answer', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  await answer(page, false);
  assert.equal(await page.isVisible('#mark'), false);
});

test('words in context: Spanish-only options appear after "I know the answer"; translations appear only after grading', async t => {
  const page = await open(t, { challenge: 'Core words in context' });
  assert.equal(await page.textContent('#action'), 'I know the answer');
  assert.equal(await page.isVisible('#options-wrap'), false, 'no options before the learner commits');
  const s = await shown(page); await reveal(page);
  const texts = await optionTexts(page);
  assert.equal(texts.length, 4);
  assert.equal(await page.$$eval('#options .label', e => e.map(x => x.textContent).join('')), '', 'no translations yet');
  assert.equal(await page.isVisible('#feedback'), false, 'no feedback/translation before grading');
  const gaps = await page.textContent('#sentence'); assert.ok(gaps.includes('___'));
  await pick(page, [s.it.options.find(o => o.correct).es]); await page.click('#action');
  await page.waitForSelector('#feedback:not([hidden])');
  assert.match(await page.textContent('#verdict'), /^Correct/);
  const glosses = await page.$$eval('#options .opt', bs => bs.map(b => [b.querySelector('.form').textContent, b.querySelector('.label').textContent]));
  for (const [es, en] of glosses) assert.equal(en, s.it.options.find(o => o.es === es).en, `gloss for ${es}`);
  assert.equal(await page.textContent('#english'), s.it.english);
  assert.equal(await page.$$eval('#options .opt.ok', e => e.length), 1);
});

test('words in context: choosing a wrong word marks it, still reveals all translations, and schedules a repeat', async t => {
  const page = await open(t, { challenge: 'Core words in context' });
  const s = await shown(page); await reveal(page);
  await pick(page, [s.it.options.find(o => !o.correct).es]); await page.click('#action');
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.equal(await page.$$eval('#options .label', e => e.every(x => x.textContent.length > 0)), true);
  assert.equal(await page.textContent('#due-btn'), '1 due');
});

test('app menu lists both apps; the root URL stays the Spanish app', async t => {
  const page = await open(t);
  assert.equal(await page.isVisible('#menu'), false);
  await page.click('#menu-btn'); assert.equal(await page.isVisible('#menu'), true);
  assert.deepEqual(await page.$$eval('#menu a', a => a.map(x => x.getAttribute('href'))), ['./', 'fr/']);
  await page.click('#menu-btn'); assert.equal(await page.isVisible('#menu'), false);
}) ;

test('history page: lists answers, filters to mistakes, marks/unmarks and deletes (schedule follows)', async t => {
  const page = await open(t, { challenge: 'Past tenses', random: 0.5 });
  const good = await answer(page, true);
  await page.click('#action');
  const bad = await answer(page, false);
  await openHistory(page);
  assert.equal(await page.locator('.hrow').count(), 2);
  assert.match(await page.textContent('.hrow:first-child'), /✗/, 'newest first');
  await page.check('#wrong-only'); assert.equal(await page.locator('.hrow').count(), 1);
  await page.uncheck('#wrong-only');
  // mark the correct one for review, then unmark
  const goodRow = page.locator('.hrow', { hasText: '✓' });
  await goodRow.locator('button:has-text("Mark for review")').click();
  assert.equal((await attemptsFor(page, good.it.id))[0][2], 2);
  await page.check('#wrong-only'); assert.equal(await page.locator('.hrow').count(), 2);
  await page.locator('.hrow', { hasText: '✎' }).locator('button:has-text("Unmark")').click();
  assert.equal((await attemptsFor(page, good.it.id))[0][2], 1);
  await page.uncheck('#wrong-only');
  // delete the wrong one: it disappears and is no longer due
  page.once('dialog', d => d.accept());
  await page.locator('.hrow', { hasText: '✗' }).locator('button:has-text("Delete")').click();
  assert.equal(await page.locator('.hrow').count(), 1);
  assert.deepEqual(await attemptsFor(page, bad.it.id), []);
  await page.click('#history-close');
  assert.equal(await page.textContent('#due-btn'), '0 due');
});

test('history delete can be cancelled', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, true);
  await openHistory(page);
  page.once('dialog', d => d.dismiss());
  await page.click('.hrow button:has-text("Delete")');
  assert.equal((await attemptsFor(page, s.it.id)).length, 1);
});

test('backup: copy -> reset -> import restores the same history', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  await answer(page, true); await page.click('#action'); await answer(page, false);
  const before = (await store(page)).attempts;
  await openSheet(page); await page.click('button:has-text("Copy backup")');
  const text = await page.inputValue('#backup-text');
  const doc = JSON.parse(text);
  assert.equal(doc.format, 'pasado-backup'); assert.equal(doc.version, 3); assert.deepEqual(doc.attempts, before);
  page.once('dialog', d => d.accept());
  await Promise.all([page.waitForNavigation(), page.click('#reset')]);
  await page.waitForSelector('#sentence:not(:empty)');
  assert.deepEqual((await store(page))?.attempts ?? [], []);
  await openSheet(page);
  await page.fill('#backup-text', text);
  page.on('dialog', d => d.accept());
  await page.click('button:has-text("Import backup")');
  await page.waitForFunction(([k, n]) => (JSON.parse(localStorage.getItem(k) || '{}').attempts || []).length === n, [KEY, before.length]);
  assert.deepEqual((await store(page)).attempts, before);
  assert.equal(await page.textContent('#due-btn'), '1 due');
});

test('importing garbage is rejected and keeps existing progress', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, true);
  await openSheet(page);
  await page.fill('#backup-text', '{"format":"other"}');
  const msgs = []; page.on('dialog', d => { msgs.push(d.message()); d.accept(); });
  await page.click('button:has-text("Import backup")');
  await page.waitForFunction(() => true);
  assert.ok(msgs.some(m => /Could not import/.test(m)));
  assert.equal((await attemptsFor(page, s.it.id)).length, 1);
});

test('a v1 store (old app version) is migrated without losing progress', async t => {
  const past = byTitle['Past tenses'].items;
  const old = Object.fromEntries(past.slice(0, 3).map((i, n) => [i.id, { box: 2, seen: 2, right: 2, wrong: 0, due: NOW() + 3 * 864e5 }]));
  const page = await open(t, { challenge: 'Past tenses', seed: { items: old, streak: 5, log: [], challenge: 'past' } });
  await answer(page, true);
  const st = await store(page);
  assert.equal(st.version, 3); assert.equal(Object.keys(st.base).length, 3); assert.equal(st.streak, undefined);
  await openSheet(page); assert.match(await page.textContent('#sheet-body'), /4\/447 seen/);
});

test('data written by a newer app version is left untouched and the user is warned', async t => {
  const doc = { version: 99, attempts: [[1, 1, 1, 1]], mystery: true };
  const page = await open(t, { challenge: 'Past tenses', seed: doc });
  await answer(page, true);
  assert.deepEqual(await store(page), doc);
  await openSheet(page); assert.match(await page.textContent('#sheet-body'), /newer version/);
});

test('no daily limit: new cards keep coming after many new ones today', async t => {
  const past = byTitle['Past tenses'].items, now = NOW(), seen = past.slice(0, 80).map(i => i.id);
  const attempts = seen.map((id, n) => [id, now - 60000 + n, 1, 20]);
  const page = await open(t, { seed: { version: 2, challenge: 'past', base: {}, attempts } });
  for (let n = 0; n < 3; n++) {
    assert.equal(await page.textContent('#action'), 'I know the answer');
    const s = await answer(page, true); assert.ok(!seen.includes(s.it.id), 'a new card'); seen.push(s.it.id);
    await page.click('#action');
  }
  await openSheet(page); assert.match(await page.textContent('#sheet-body'), /83 new items/);
});

test('a backlog in another challenge does not stop new cards in this one', async t => {
  const attempts = byTitle['Dune: words (easy)'].items.slice(0, 45).map((i, n) => [i.id, NOW() - 60000 + n, 0, 20]);
  const page = await open(t, { seed: { version: 3, challenge: 'past', base: {}, attempts } });
  await shown(page); assert.equal(await page.textContent('#action'), 'I know the answer');
});

test('a card missed before and then answered right is scheduled by the review intervals, among new cards', async t => {
  const past = byTitle['Past tenses'].items, old = NOW() - 2 * 864e5, id = past[0].id;
  const page = await open(t, { random: 0.5, seed: { version: 3, challenge: 'past', base: {}, attempts: [[id, old, 0, 20], [id, old + 60000, 1, 20], [past[1].id, old, 1, 20]] } });
  assert.equal(await page.textContent('#due-btn'), '1 due');
  assert.equal((await answer(page, true)).it.id, id);
  assert.equal(await page.textContent('#verdict'), 'Correct · next review in 3 days');
});

test('a never-missed card is not shown again while there are new cards, even long overdue', async t => {
  const past = byTitle['Past tenses'].items, old = NOW() - 90 * 864e5;
  const attempts = past.slice(0, 60).map((i, n) => [i.id, old + n, 1, 20]), seen = new Set(attempts.map(a => a[0]));
  const page = await open(t, { random: 0.5, seed: { version: 3, challenge: 'past', base: {}, attempts } });
  assert.equal(await page.textContent('#due-btn'), '0 due');
  for (let n = 0; n < 5; n++) {
    const s = await answer(page, true);
    assert.ok(!seen.has(s.it.id), 'a new card'); seen.add(s.it.id);
    assert.equal(await page.textContent('#verdict'), 'Correct · back after the new cards');
    await page.click('#action');
  }
});

test('remembered cards come back once the challenge has no new cards', async t => {
  const past = byTitle['Past tenses'].items, old = NOW() - 90 * 864e5;
  const page = await open(t, { seed: { version: 3, challenge: 'past', base: {}, attempts: past.map((i, n) => [i.id, old + n, 1, 20]) } });
  assert.equal(await page.textContent('#due-btn'), past.length + ' due');
  assert.equal((await answer(page, true)).it.id, past[0].id, 'oldest first');
  assert.match(await page.textContent('#verdict'), /^Correct · next review in 3 days/);
});

test('caught-up state: nothing due and nothing new shows the wait and disables the button', async t => {
  const vocab = byTitle['Dune: words (easy)'];
  const items = Object.fromEntries(vocab.items.map(i => [i.id, { box: 2, seen: 1, right: 1, wrong: 0, due: Date.now() + 3 * 864e5 }]));
  const page = await open(t, { seed: { items, challenge: 'vocab-dune-easy' } });
  assert.match(await page.textContent('#sentence'), /Nothing due here\. Next review in \d+ (days|h)/);
  assert.equal(await page.isDisabled('#action'), true);
  assert.equal(await page.textContent('#due-btn'), '0 due');
  await page.selectOption('#challenge', { index: 0 });           // other challenges are unaffected
  assert.equal(await page.isDisabled('#action'), false);
});

test('works offline after the first visit (service worker cache)', async t => {
  const context = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  t.after(() => context.close());
  await page.goto(server.url);
  await page.waitForSelector('#sentence:not(:empty)');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller || true);
  await page.reload();                                           // now controlled by the SW
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('#sentence:not(:empty)');
  assert.ok((await page.textContent('#sentence')).length > 5);
  assert.deepEqual(errors, []);
});
