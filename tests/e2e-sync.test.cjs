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
  const cfg = fake ? `supabase: { url: '${fake.url}', anonKey: '${fake.anonKey}', debounceMs: 100 }` : "supabase: { url: '', anonKey: '' }";
  if (fake) await context.route(fake.url + '/**', fake.route);
  await context.route(server.url, async route => {
    const res = await route.fetch(); const body = (await res.text()).replace(/supabase: \{[^}]*\}/, cfg);
    await route.fulfill({ response: res, body });
  });
  const page = await context.newPage(), errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && !(expectedErrors && /status of 4\d\d/.test(m.text())) && errors.push(m.text()));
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
  await page.click('#due-btn'); await page.waitForSelector('#sync-email');
  await page.fill('#sync-email', email); await page.fill('#sync-password', PASSWORD); if (create) await page.click('#sync-mode'); await page.click('#sync-signin');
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
  const { page } = await open(t, fake);
  await signIn(page, 'o@example.com'); await page.click('#sheet-close');
  fake.offline = true; await answerOne(page);          // instant, no network needed
  assert.equal((await attempts(page)).length, 1); assert.equal(fake.rows(KEY).length, 0);
  await page.click('#due-btn'); await until(async () => /waiting/.test(await page.textContent('#sync-status')));
  fake.offline = false; await page.click('#sheet-body button:has-text("Sync now")');
  await until(() => fake.rows(KEY).length === 1);
  await until(async () => /Up to date/.test(await page.textContent('#sync-status')));
});

test('sign-in form: password field is a real form with autofill hints; wrong password and confirm-email messages show', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' }); fake.autoconfirm = false;
  const { page } = await open(t, fake, { expectedErrors: true });   // the browser logs rejected (400) auth calls
  await page.click('#due-btn'); await page.waitForSelector('#sync-form');
  assert.deepEqual(await page.evaluate(() => { const e = document.getElementById('sync-email'), p = document.getElementById('sync-password');
    return [e.form === p.form, e.type, e.autocomplete, p.type, p.autocomplete, p.form.tagName]; }), [true, 'text', 'username', 'password', 'current-password', 'FORM']);
  await page.fill('#sync-email', 'new@example.com'); await page.click('#sync-mode'); await page.fill('#sync-password', PASSWORD); await page.click('#sync-signin');
  await until(async () => /Check your email to confirm, then sign in\./.test(await page.textContent('#sync-note')));
  await page.click('#sync-mode'); assert.equal(await page.textContent('#sync-signin'), 'Sign in');   // back to sign-in mode
  await page.fill('#sync-password', 'wrong password'); await page.click('#sync-signin');
  await until(async () => /Confirm your email|Wrong email or password/.test(await page.textContent('#sync-note')));
  fake.confirm('new@example.com'); await page.fill('#sync-password', 'wrong password'); await page.click('#sync-signin');
  await until(async () => /Wrong email or password/.test(await page.textContent('#sync-note')));
  await page.fill('#sync-password', PASSWORD); await page.click('#sync-signin');
  await page.waitForFunction(() => /Signed in as new@example.com/.test(document.getElementById('sync-status').textContent));
});

test('signing out stops all sync traffic but keeps local progress', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page } = await open(t, fake);
  await signIn(page, 's@example.com'); await page.click('#sheet-body button:has-text("Sign out")'); await page.waitForSelector('#sync-email');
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

test('the email is remembered after signing in, so after sign-out only the password needs filling', async t => {
  const fake = createFake({ url: 'https://fake-project.supabase.co' });
  const { page } = await open(t, fake);
  await signIn(page, 'me@example.com');
  await page.click('#sheet-body button:has-text("Sign out")'); await page.waitForSelector('#sync-email');
  assert.equal(await page.inputValue('#sync-email'), 'me@example.com');
});
