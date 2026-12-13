// End-to-end tests for the French app at <server>/fr/ (same engine as the Spanish app, own data and storage key).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { chromium, devices } = require('playwright');
const { start } = require('./helpers/server.cjs');

const DATA = path.join(__dirname, '..', 'fr', 'data');
const manifest = JSON.parse(fs.readFileSync(path.join(DATA, 'challenges.json'), 'utf8'));
const challenges = manifest.map(c => ({ ...c, items: JSON.parse(fs.readFileSync(path.join(DATA, c.file), 'utf8')) }));
const byTitle = Object.fromEntries(challenges.map(c => [c.title, c]));
const typeTitle = type => challenges.find(c => c.type === type).title;
const KEY = 'pasado.fr.v1', ES_KEY = 'pasado.v1';

let server, browser;
test.before(async () => { server = await start(); browser = await chromium.launch(); });
test.after(async () => { await browser.close(); await server.close(); });

async function open(t, { challenge } = {}) {
  const context = await browser.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.goto(server.url + 'fr/');
  await page.waitForSelector('#sentence:not(:empty)');
  if (challenge) await page.selectOption('#challenge', { label: challenge });
  t.after(async () => { assert.deepEqual(errors, [], 'no console/page errors'); await context.close(); });
  return page;
}
async function shown(page) {
  const text = await page.textContent('#sentence');
  const title = await page.$eval('#challenge', s => s.selectedOptions[0].textContent);
  const c = byTitle[title];
  const label = { cloze: i => i.text.replace('___', `(${i.infinitive})`), wordcloze: i => i.text, vocab: i => i.term }[c.type];
  const it = c.items.find(i => label(i) === text);
  assert.ok(it, `item for "${text}" not found in ${title}`);
  const correct = { cloze: i => i.answers.map(a => a.form), wordcloze: i => [i.options.find(o => o.correct).term], vocab: i => [i.en] }[c.type](it);
  return { c, it, correct };
}
const optionTexts = page => page.$$eval('#options .form', es => es.map(e => e.textContent));
const store = (page, k = KEY) => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), k);
async function reveal(page) { await page.click('#action'); await page.waitForSelector('#options .opt'); }
async function pick(page, forms) {
  for (const f of forms) await page.locator('#options .opt', { has: page.locator('.form', { hasText: new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click();
}
async function answer(page, right) {
  const s = await shown(page); await reveal(page);
  const texts = await optionTexts(page);
  await pick(page, right ? s.correct : [texts.find(x => !s.correct.includes(x))]);
  await page.click('#action'); await page.waitForSelector('#feedback:not([hidden])');
  return s;
}

test('French app loads, lists every challenge from fr/data and each one renders a card with options hidden', async t => {
  const page = await open(t);
  assert.deepEqual(await page.$$eval('#challenge option', os => os.map(o => o.textContent)), manifest.map(c => c.title));
  for (const c of manifest) {
    await page.selectOption('#challenge', c.id);
    const { it } = await shown(page);
    assert.ok(it);
    assert.equal(await page.isVisible('#options-wrap'), false, `${c.id}: options hidden before the learner commits`);
    assert.equal(await page.textContent('#action'), 'I know the answer');
  }
});

test('options appear only after "I know the answer"; Check needs a selection', async t => {
  const page = await open(t);
  assert.equal(await page.isVisible('#options-wrap'), false);
  await reveal(page);
  assert.equal(await page.textContent('#action'), 'Check');
  assert.equal(await page.isDisabled('#action'), true);
  await page.locator('#options .opt').first().click();
  assert.equal(await page.isDisabled('#action'), false);
});

test('cloze: the infinitive sits in the blank, labels come with the options, correct set is graded right', async t => {
  const page = await open(t, { challenge: typeTitle('cloze') });
  const { it } = await shown(page);
  assert.equal(await page.textContent('#sentence .gap'), `(${it.infinitive})`);
  await reveal(page);
  assert.ok((await page.$$eval('#options .label', es => es.map(e => e.textContent))).every(l => l.length > 0));
  await pick(page, it.answers.map(a => a.form)); await page.click('#action');
  await page.waitForSelector('#feedback:not([hidden])');
  assert.match(await page.textContent('#verdict'), /^Correct/);
  assert.equal(await page.textContent('#sentence .gap'), it.answers.map(a => a.form).join(' / '));
  assert.equal(await page.textContent('#due-btn'), '0 due');
});
test('cloze: a wrong pick is graded wrong and the item is due again', async t => {
  const page = await open(t, { challenge: typeTitle('cloze') });
  const s = await answer(page, false);
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.equal(await page.$$eval('#options .opt.miss', e => e.length), s.correct.length);
  assert.equal(await page.textContent('#due-btn'), '1 due');
});

test('vocab: single select, French term on the card, correct answer is graded right', async t => {
  const page = await open(t, { challenge: typeTitle('vocab') });
  const s = await shown(page);
  assert.equal(await page.textContent('#sentence'), s.it.term);
  assert.equal(await page.isVisible('#context'), true);
  await reveal(page);
  await page.locator('#options .opt').nth(0).click(); await page.locator('#options .opt').nth(1).click();
  assert.equal(await page.$$eval('#options .opt.sel', e => e.length), 1);
  await pick(page, s.correct); await page.click('#action');
  assert.match(await page.textContent('#verdict'), /^Correct/);
});
test('vocab: a wrong answer is graded wrong', async t => {
  const page = await open(t, { challenge: typeTitle('vocab') });
  await answer(page, false);
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.equal(await page.textContent('#due-btn'), '1 due');
});

test('words in context: French-only options, translations only after grading (correct flow)', async t => {
  const page = await open(t, { challenge: typeTitle('wordcloze') });
  const s = await shown(page); await reveal(page);
  assert.equal((await optionTexts(page)).length, 4);
  assert.equal(await page.$$eval('#options .label', e => e.map(x => x.textContent).join('')), '', 'no translations yet');
  assert.equal(await page.isVisible('#feedback'), false);
  assert.ok((await page.textContent('#sentence')).includes('___'));
  await pick(page, s.correct); await page.click('#action');
  await page.waitForSelector('#feedback:not([hidden])');
  assert.match(await page.textContent('#verdict'), /^Correct/);
  const glosses = await page.$$eval('#options .opt', bs => bs.map(b => [b.querySelector('.form').textContent, b.querySelector('.label').textContent]));
  for (const [term, en] of glosses) assert.equal(en, s.it.options.find(o => o.term === term).en);
  assert.equal(await page.textContent('#english'), s.it.english);
});
test('words in context: a wrong word is marked, translations are revealed, repeat is scheduled', async t => {
  const page = await open(t, { challenge: typeTitle('wordcloze') });
  await answer(page, false);
  assert.match(await page.textContent('#verdict'), /^Not quite/);
  assert.equal(await page.$$eval('#options .label', e => e.every(x => x.textContent.length > 0)), true);
  assert.equal(await page.textContent('#due-btn'), '1 due');
});

test('progress is stored under pasado.fr.v1 and never under pasado.v1', async t => {
  const page = await open(t);
  assert.equal(await store(page, ES_KEY), null);
  const s = await answer(page, true);
  const doc = await store(page);
  assert.ok(doc && doc.attempts.some(a => a[0] === s.it.id), 'attempt stored under the French key');
  assert.equal(await store(page, ES_KEY), null, 'Spanish key untouched');
  await page.reload(); await page.waitForSelector('#sentence:not(:empty)');
  assert.ok((await store(page)).attempts.length >= 1);
});

test('app menu lists both apps and navigates between them', async t => {
  const page = await open(t);
  await page.click('#menu-btn');
  assert.deepEqual(await page.$$eval('#menu a', a => a.map(x => x.getAttribute('href'))), ['../', './']);
  await page.click('#menu a[href="../"]');
  await page.waitForURL(server.url);
  await page.waitForSelector('#sentence:not(:empty)');
  assert.match(await page.$eval('#challenge', s => s.selectedOptions[0].textContent), /Past tenses|Core|Dune|Cien|Pronouns|Subjunctive|Imperative|Irregular|Future|Present/);
  await page.click('#menu-btn'); await page.click('#menu a[href="fr/"]');
  await page.waitForURL(server.url + 'fr/');
  await page.waitForSelector('#sentence:not(:empty)');
  assert.deepEqual(await page.$$eval('#challenge option', os => os.map(o => o.textContent)), manifest.map(c => c.title));
});

test('works offline after the first visit to /fr/ (service worker cache)', async t => {
  const context = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  t.after(() => context.close());
  await page.goto(server.url + 'fr/');
  await page.waitForSelector('#sentence:not(:empty)');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  // every data file listed in the French manifest must be cached
  const cached = await page.evaluate(async () => { const name = (await caches.keys()).find(k => k.startsWith('pasado-fr-')); return (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname); });
  for (const c of manifest) assert.ok(cached.includes('/fr/data/' + c.file), `${c.file} cached`);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('#sentence:not(:empty)');
  assert.ok((await page.textContent('#sentence')).length > 3);
  assert.deepEqual(await page.$$eval('#challenge option', os => os.length), manifest.length);
  assert.deepEqual(errors, []);
});
