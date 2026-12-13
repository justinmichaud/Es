// End-to-end tests for cloud sync against a FAKE Supabase (Playwright route interception; no network).
const test = require('node:test'), assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const { start } = require('./helpers/server.cjs');
const { createFake, PASSWORD } = require('./helpers/fake-supabase.cjs');

let server, browser;
test.before(async () => { server = await start(); browser = await chromium.launch(); });
test.after(async () => { await browser.close(); await server.close(); });

const KEY = 'pasado.v1';
// Open the app; when `fake` is given the page is served with Supabase configured to point at it.
async function open(t, fake, { context, expectedErrors = false } = {}) {
  context = context || await browser.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' });
  // The shipped index.html carries the real project config, so every test pins the config it needs:
  // the fake server's, or an empty one (= the app with sync not configured).
  const cfg = fake ? `supabase: { url: '${fake.url}', anonKey: '${fake.anonKey}', debounceMs: 100, pollMs: 300, minGapMs: 100 }` : "supabase: { url: '', anonKey: '' }";
  if (fake) await context.route(fake.url + '/**', fake.route);
  await context.route(u => u.href === server.url || u.href === server.url + 'fr/', async route => {
    const res = await route.fetch(); const body = (await res.text()).replace(/supabase: \{[^}]*\}/, cfg);
    await route.fulfill({ response: res, body });
  });
  const page = await context.newPage(), errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && !(expectedErrors && /status of 4\d\d|ERR_INTERNET_DISCONNECTED/.test(m.text())) && errors.push(m.text()));
  page.on('request', r => requests.push(r.url()));
  await page.goto(server.url); await page.waitForSelector('#sentence:not(:empty)');
  t.after(async () => { assert.deepEqual(errors, [], 'no console/page errors'); await context.close(); });
  return { page, context, requests };
}
const attempts = page => page.evaluate(k => (JSON.parse(localStorage.getItem(k) || 'null') || {}).attempts || [], KEY);
async function answerOne(page) {                      // reveal, pick the first option, check (right or wrong does not matter here)
  await page.click('#action'); await page.waitForSelector('#options .opt'); await page.locator('#options .opt').first().click();
  await page.click('#action'); await page.waitForSelector('#feedback:not([hidden])');
}
async function signIn(page, email, { create = true } = {}) {
  await page.click('#due-btn'); await page.click('#sync-box button:has-text("Sign in")'); await page.waitForSelector('#sync-email', { state: 'visible' });
  await page.fill('#sync-email', email); await page.fill('#sync-password', PASSWORD); if (create) await page.click('#sync-mode'); await page.click('#sync-signin');
  await page.waitForSelector('#signin', { state: 'hidden' });
  await page.waitForFunction(() => /Signed in as/.test(document.getElementById('sync-status').textContent));
}
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) assert.fail('condition not met in time'); await new Promise(r => setTimeout(r, 50)); } };

test('configured app: create an account (password), answer a card, the attempt reaches the server and a second device sees it', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const a = await open(t, fake);
  await signIn(a.page, 'learner@example.com'); await a.page.click('#sheet-close');
  assert.equal(fake.users.size, 1);
  await answerOne(a.page);
  await until(() => fake.rows(KEY).length === 1);
  const sent = fake.rows(KEY)[0], local = (await attempts(a.page))[0];
  assert.deepEqual([sent.item_id, sent.ts, sent.result, sent.secs], local);
  assert.ok(fake.calls.every(c => c.path.startsWith('/auth/v1/') || c.path.startsWith('/rest/v1/')));
  assert.equal(fake.calls.some(c => /sentence|answer/i.test(c.search)), false);
  assert.deepEqual(Object.keys(sent).sort(), ['app', 'deleted', 'item_id', 'result', 'secs', 'synced_at', 'ts', 'updated_at', 'user_id'], 'only ids, times, result and seconds leave the device');

  const b = await open(t, fake);                       // another device (fresh storage), same account
  assert.deepEqual(await attempts(b.page), []);
  await signIn(b.page, 'learner@example.com', { create: false });
  await until(async () => (await attempts(b.page)).length === 1);
  assert.deepEqual((await attempts(b.page))[0], local);
  await b.page.click('#sheet-close'); await b.page.click('#due-btn');             // reopen: the progress sheet now counts the synced answer
  assert.match(await b.page.textContent('#sheet-body'), /of 1 answers/);
  assert.match(await b.page.textContent('#sync-status'), /Signed in as learner@example.com/);
});

test('answers made offline upload when "Sync now" runs online; the page itself never waits for the network', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page } = await open(t, fake, { expectedErrors: true });
  await signIn(page, 'o@example.com'); await page.click('#sheet-close');
  fake.offline = true; await answerOne(page);          // instant, no network needed
  assert.equal((await attempts(page)).length, 1); assert.equal(fake.rows(KEY).length, 0);
  await page.click('#due-btn'); await until(async () => /waiting/.test(await page.textContent('#sync-status')));
  fake.offline = false; await page.click('#sheet-body button:has-text("Sync now")');
  await until(() => fake.rows(KEY).length === 1);
  await until(async () => /Synced/.test(await page.textContent('#sync-status')));
});

test('sign-in form: static standard login markup for password managers; wrong password and confirm-email messages show', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' }); fake.autoconfirm = false;
  const { page } = await open(t, fake, { expectedErrors: true });   // the browser logs rejected (400) auth calls
  // The form is in the served HTML (not built by JS) and is the only password form on the page.
  const html = await (await fetch(server.url)).text(); assert.match(html, /<form id="sync-form"[^>]*method="post"/);
  assert.deepEqual(await page.evaluate(() => {
    const f = document.getElementById('sync-form'), e = document.getElementById('sync-email'), p = document.getElementById('sync-password');
    const inputs = [...f.elements], label = i => document.querySelector(`label[for="${i.id}"]`);
    return { forms: document.forms.length, pw: document.querySelectorAll('input[type=password]').length, inForm: e.form === f && p.form === f,
      fields: inputs.map(i => i.tagName + ':' + (i.type || '')), buttons: f.querySelectorAll('button').length,
      order: e.compareDocumentPosition(p) === Node.DOCUMENT_POSITION_FOLLOWING && inputs.indexOf(p) === inputs.indexOf(e) + 1,
      labels: [label(e).textContent, label(p).textContent], names: [e.name, p.name], ac: [e.autocomplete, p.autocomplete], types: [e.type, p.type],
      modeInsideForm: f.contains(document.getElementById('sync-mode')), insideDialog: !!f.closest('[role=dialog]') };
  }), { forms: 1, pw: 1, inForm: true, fields: ['INPUT:email', 'INPUT:password', 'BUTTON:submit'], buttons: 1, order: true, labels: ['Email', 'Password'],
    names: ['username', 'password'], ac: ['username', 'current-password'], types: ['email', 'password'], modeInsideForm: false, insideDialog: true });
  await page.click('#due-btn'); await page.click('#sync-box button:has-text("Sign in")'); await page.waitForSelector('#sync-email', { state: 'visible' });
  assert.equal(await page.inputValue('#sync-email'), '', 'the app never prefills (or remembers) the email');
  await page.fill('#sync-email', 'new@example.com'); await page.click('#sync-mode');
  assert.equal(await page.getAttribute('#sync-password', 'autocomplete'), 'new-password');
  await page.fill('#sync-password', PASSWORD); await page.click('#sync-signin');
  await until(async () => /Check your email to confirm, then sign in\./.test(await page.textContent('#sync-note')));
  await page.click('#sync-mode'); assert.equal(await page.textContent('#sync-signin'), 'Sign in');   // back to sign-in mode
  assert.equal(await page.getAttribute('#sync-password', 'autocomplete'), 'current-password');
  await page.fill('#sync-email', 'new@example.com'); await page.fill('#sync-password', 'wrong password'); await page.click('#sync-signin');
  await until(async () => /Confirm your email|Wrong email or password/.test(await page.textContent('#sync-note')));
  fake.confirm('new@example.com'); await page.fill('#sync-password', 'wrong password'); await page.click('#sync-signin');
  await until(async () => /Wrong email or password/.test(await page.textContent('#sync-note')));
  await page.fill('#sync-password', PASSWORD); await page.click('#sync-signin');
  await page.waitForSelector('#signin', { state: 'hidden' });
  await page.waitForFunction(() => /Signed in as new@example.com/.test(document.getElementById('sync-status').textContent));
});

test('signing out stops all sync traffic but keeps local progress', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page } = await open(t, fake);
  await signIn(page, 's@example.com'); await page.click('#sheet-body button:has-text("Sign out")'); await page.waitForSelector('#sync-box button:has-text("Sign in")');
  await page.click('#sheet-close'); const n = fake.calls.length; await answerOne(page);
  await new Promise(r => setTimeout(r, 400)); assert.equal(fake.calls.length, n); assert.equal((await attempts(page)).length, 1);
});

test('unconfigured app (the default): no request to any supabase host, no Sync section', async t => {
  const { page, requests } = await open(t);
  await answerOne(page); await page.click('#due-btn'); await page.waitForSelector('#sheet:not([hidden])');
  await new Promise(r => setTimeout(r, 400));
  assert.equal(await page.locator('#sync-box').count(), 0); assert.doesNotMatch(await page.textContent('#sheet-body'), /Sync|Sign in/);
  assert.equal(requests.filter(u => /supabase/i.test(u)).length, 0);
  assert.ok(requests.every(u => u.startsWith(server.url) || u.startsWith('data:')), 'only same-origin requests');
  assert.deepEqual((await attempts(page)).length, 1); assert.deepEqual(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).sync.outbox, KEY), {}, 'outbox not used without sync');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => /auth|sync/.test(k)).length), 0);
});

test('no email is remembered outside the auth record; the sign-in form is empty again after sign-out', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page } = await open(t, fake);
  await signIn(page, 'me@example.com');
  await page.click('#sheet-body button:has-text("Sign out")'); await page.click('#sync-box button:has-text("Sign in")'); await page.waitForSelector('#sync-email', { state: 'visible' });
  assert.equal(await page.inputValue('#sync-email'), '');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /email/i.test(k) || (!/auth/.test(k) && /me@example/.test(localStorage.getItem(k))))), []);
});

test('log in once for both apps (same origin): signed in the root app, the fr app is already signed in; reload keeps the session', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page, context } = await open(t, fake);
  await signIn(page, 'both@example.com'); await page.click('#sheet-close');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => /auth/.test(k)).join()), 'pasado.auth');
  await page.reload(); await page.waitForSelector('#sentence:not(:empty)'); await page.click('#due-btn');
  await page.waitForFunction(() => /Signed in as both@example.com/.test(document.getElementById('sync-status').textContent));
  const fr = await context.newPage(); fr.on('pageerror', e => assert.fail(e.message));
  await fr.goto(server.url + 'fr/'); await fr.waitForSelector('#sentence:not(:empty)'); await fr.click('#due-btn');
  await fr.waitForFunction(() => /Signed in as both@example.com/.test(document.getElementById('sync-status').textContent));
  assert.equal(await fr.locator('#sync-box button:has-text("Sign in")').count(), 0, 'no second sign-in needed');
  assert.equal(fake.users.size, 1);
  await fr.click('#sheet-close'); await fr.click('#action'); await fr.waitForSelector('#options .opt'); await fr.locator('#options .opt').first().click();
  await fr.click('#action'); await fr.waitForSelector('#feedback:not([hidden])');
  await until(() => fake.rows('pasado.fr.v1').length === 1); assert.equal(fake.rows(KEY).length, 0);
});

test('unconfigured app has no password form at all', async t => {
  const { page } = await open(t);
  assert.equal(await page.locator('input[type=password], #signin, #sync-form').count(), 0);
});

// Answer a specific attempt directly in storage (a device that has its own, different, answers before it ever signs in).
const seed = (page, rows) => page.evaluate(([k, rows]) => { const d = JSON.parse(localStorage.getItem(k) || 'null') || { version: 3, challenge: null, base: {}, attempts: [], sync: { outbox: {}, dels: {}, since: null, uid: null, fresh: false, cAt: 0, cDirty: false } }; d.attempts.push(...rows); localStorage.setItem(k, JSON.stringify(d)); }, [KEY, rows]);

test('two browsers with DIFFERENT answers: first sync of the second one gives both the union, the server has exactly the union, nothing lost', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' }), T = Date.now() - 86_400_000;
  const a = await open(t, fake); await seed(a.page, [[1, T, 1, 3], [2, T + 1000, 0, 4], [3, T + 2000, 1, 5]]); await a.page.reload(); await a.page.waitForSelector('#sentence:not(:empty)');
  await signIn(a.page, 'u@example.com'); await until(() => fake.rows(KEY).length === 3);
  const b = await open(t, fake); await seed(b.page, [[3, T + 2000, 1, 5], [4, T + 3000, 1, 2], [5, T + 4000, 0, 6]]); await b.page.reload(); await b.page.waitForSelector('#sentence:not(:empty)');
  await signIn(b.page, 'u@example.com', { create: false });
  await until(async () => (await attempts(b.page)).length === 5); await until(() => fake.rows(KEY).length === 5);
  await a.page.evaluate(() => dispatchEvent(new Event('focus'))); await until(async () => (await attempts(a.page)).length === 5);   // a picks it up by itself
  const ids = async p => (await attempts(p)).map(x => x[0]).sort(); assert.deepEqual(await ids(a.page), [1, 2, 3, 4, 5]); assert.deepEqual(await ids(b.page), [1, 2, 3, 4, 5]);
  assert.equal(fake.rows(KEY).some(r => r.deleted), false); assert.equal(fake.attemptsHistory.length, 0);
  await b.page.waitForFunction(() => /Synced/.test(document.getElementById('sync-status').textContent) || true);
  assert.equal(fake.posted.flatMap(p => p.rows).filter(r => r.deleted).length, 0, 'no tombstone was ever sent');
});

test('automatic: a second browser sees the first one\'s new answers without any click (periodic pull), and focus/online trigger a sync', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const a = await open(t, fake), b = await open(t, fake);
  await signIn(a.page, 'p@example.com'); await a.page.click('#sheet-close'); await signIn(b.page, 'p@example.com', { create: false }); await b.page.click('#sheet-close');
  await answerOne(a.page); await until(() => fake.rows(KEY).length === 1);
  await until(async () => (await attempts(b.page)).length === 1, 8000);                 // no click on b: the poll (300 ms in this test) pulled it
  const n = fake.calls.length; await b.page.evaluate(() => dispatchEvent(new Event('online'))); await until(() => fake.calls.length > n);
  await b.page.click('#due-btn'); assert.match(await b.page.textContent('#sync-status'), /Signed in as p@example.com/); assert.match(await b.page.textContent('#sync-box'), /Synced/);
});

test('status line shows the real reason of a sync error, and Copy debug info gives a non-sensitive report', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page, context } = await open(t, fake, { expectedErrors: true }); await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await signIn(page, 'd@example.com'); await page.click('#sheet-close');
  fake.failNext.push({ match: (m, p) => m === 'POST' && /attempts$/.test(p), status: 400, body: { code: '42703', message: 'record "old" has no field "deleted"' } });
  await answerOne(page); await page.click('#due-btn');
  await until(async () => /Sync problem: push: HTTP 400 42703 record "old" has no field "deleted"/.test(await page.textContent('#sync-status')));
  await page.click('#debug-btn'); const text = await page.inputValue('#debug-text');
  assert.match(text, /state: error \(step: push\)/); assert.match(text, /POST rest\/attempts n=1 -> 400 42703/); assert.match(text, /local attempts: 1/);
  assert.doesNotMatch(text, /d@example\.com|eyJ|at-\d|rt-\d|correct horse/);
  await until(async () => /Synced/.test(await page.textContent('#sync-status')), 8000);        // the automatic retry recovered by itself
});

test('Reset and Import prompts default to KEEPING the cloud copy; only typing ERASE removes it', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page } = await open(t, fake); await signIn(page, 'r@example.com'); await page.click('#sheet-close');
  await answerOne(page); await until(() => fake.rows(KEY).length === 1);
  const reset = async answer => { let n = 0; const h = async d => { if (++n === 1) return d.accept(); assert.match(d.message(), /KEPT by default/); answer === null ? await d.dismiss() : await d.accept(answer); }; page.on('dialog', h);
    await page.click('#due-btn'); await Promise.all([page.waitForNavigation().catch(() => {}), page.click('#reset')]); await page.waitForSelector('#sentence:not(:empty)'); page.off('dialog', h); };
  await reset(null); await until(async () => (await attempts(page)).length === 1);       // dismissed prompt: cloud kept and synced back
  assert.equal(fake.rows(KEY).filter(r => !r.deleted).length, 1);
  await reset(''); await until(async () => (await attempts(page)).length === 1);          // empty answer: kept too
  await reset('erase'); await until(() => fake.rows(KEY).every(r => r.deleted)); assert.equal(fake.attemptsHistory.length, 1, 'and the server keeps the erased row recoverable');
});
