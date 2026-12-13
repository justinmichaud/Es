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
  const it = c.items.find(i => c.type === 'cloze' ? i.text.replace('___', `(${i.infinitive})`) === text : i.es === text);
  assert.ok(it, `item for "${text}" not found in ${title}`);
  return { c, it, correct: c.type === 'cloze' ? it.answers.map(a => a.form) : [it.en] };
}
const optionTexts = page => page.$$eval('#options .form', es => es.map(e => e.textContent));
const store = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), KEY);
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

test('cloze: selecting exactly the correct set is graded correct and stored with SRS data', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, true);
  assert.match(await page.textContent('#verdict'), /^Correct/);
  assert.equal(await page.$$eval('#options .opt.ok', e => e.length), s.correct.length);
  assert.equal(await page.textContent('#sentence .gap'), s.it.answers.map(a => a.form).join(' / '));
  const rec = (await store(page)).items[s.it.id];
  assert.equal(rec.box, 1); assert.equal(rec.right, 1); assert.ok(rec.due > Date.now() + 20 * 3600e3);
});

test('cloze: a wrong pick is graded wrong, the right answer is revealed and the item is due again', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, false);
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.ok(await page.$$eval('#options .opt.bad', e => e.length) >= 1);
  assert.equal(await page.$$eval('#options .opt.miss', e => e.length), s.correct.length);
  assert.equal(await page.textContent('#due-btn'), '1 due');
  const rec = (await store(page)).items[s.it.id];
  assert.equal(rec.wrong, 1); assert.equal(rec.box, 0); assert.ok(rec.due <= Date.now());
});

test('cloze: with several correct answers, selecting only some of them is wrong', async t => {
  const multi = byTitle['Past tenses'].items.find(i => i.answers.length > 1);
  assert.ok(multi, 'dataset should contain a multi-answer item');
  const page = await open(t, { challenge: 'Past tenses', seed: { items: {}, challenge: 'past' } });
  // force that item to be the one shown: mark every other item as seen and not due
  const others = {}; for (const i of byTitle['Past tenses'].items) if (i.id !== multi.id) others[i.id] = { box: 1, seen: 1, right: 1, wrong: 0, due: Date.now() + 1e10 };
  await page.evaluate(([k, items]) => { localStorage.setItem(k, JSON.stringify({ items, challenge: 'past' })); }, [KEY, others]);
  await page.reload(); await page.waitForSelector('#sentence:not(:empty)');
  const s = await shown(page); assert.equal(s.it.id, multi.id);
  await reveal(page); await pick(page, [multi.answers[0].form]); await page.click('#action');
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.equal(await page.$$eval('#options .opt.miss', e => e.length), multi.answers.length - 1);
});

test('vocab: single select (choosing another option replaces the first) and correct answer is graded', async t => {
  const page = await open(t, { challenge: 'Books: words' });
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
  assert.equal((await store(page)).items[s.it.id].seen, 1);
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

test('progress sheet lists mistakes with the correct answer; reset erases everything', async t => {
  const page = await open(t, { challenge: 'Past tenses' });
  const s = await answer(page, false);
  await page.click('#due-btn');
  assert.equal(await page.isVisible('#sheet'), true);
  const mistakes = await page.textContent('#sheet-body');
  assert.ok(mistakes.includes(s.correct[0]), 'mistakes list shows the correct form');
  assert.match(mistakes, /missed 1×/);
  assert.match(mistakes, /Past tenses/);
  await page.click('#sheet-close'); assert.equal(await page.isVisible('#sheet'), false);
  await page.click('#due-btn');
  page.once('dialog', d => d.accept());
  await Promise.all([page.waitForNavigation(), page.click('#reset')]);
  await page.waitForSelector('#sentence:not(:empty)');
  assert.deepEqual((await store(page)).items, {}, 'no progress left after reset');
  assert.equal(await page.textContent('#due-btn'), '0 due');
});

test('caught-up state: nothing due and nothing new shows the wait and disables the button', async t => {
  const vocab = byTitle['Books: words'];
  const items = Object.fromEntries(vocab.items.map(i => [i.id, { box: 2, seen: 1, right: 1, wrong: 0, due: Date.now() + 3 * 864e5 }]));
  const page = await open(t, { seed: { items, challenge: 'vocab' } });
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
