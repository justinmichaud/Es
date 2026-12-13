// OPT-IN integration stack: a REAL Postgres + a REAL PostgREST, with the project's migrations applied unchanged, behind a tiny gateway
// that plays Supabase's edge (/auth/v1 = a GoTrue stand-in that mints JWTs, /rest/v1 = PostgREST). See tests/integration/README.md.
// Enabled only with PASADO_PG=1 and when the binaries exist; otherwise `available()` is false and the tests skip.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..');
export const SECRET = 'integration-test-jwt-secret-at-least-32-characters-long';
const findPgBin = () => {
  if (process.env.PASADO_PG_BIN) return process.env.PASADO_PG_BIN;
  for (const base of ['/usr/lib/postgresql']) if (existsSync(base)) for (const v of readdirSync(base).sort().reverse()) if (existsSync(join(base, v, 'bin', 'initdb'))) return join(base, v, 'bin');
  return null;
};
const findPostgrest = () => process.env.PASADO_POSTGREST || ['/usr/local/bin/postgrest', '/usr/bin/postgrest', join(tmpdir(), 'postgrest')].find(existsSync) || null;
export const available = () => process.env.PASADO_PG === '1' && !!findPgBin() && !!findPostgrest();
export const skipReason = () => process.env.PASADO_PG !== '1' ? 'set PASADO_PG=1 to run the real Postgres/PostgREST integration tests' : 'postgres or postgrest binary not found (PASADO_PG_BIN, PASADO_POSTGREST)';

const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
export const jwt = (claims, secret = SECRET) => { const h = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(claims); return h + '.' + createHmac('sha256', secret).update(h).digest('base64url'); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

export async function startStack({ migrations = null } = {}) {
  const bin = findPgBin(), pgrst = findPostgrest(), isRoot = process.getuid && process.getuid() === 0;
  const dir = mkdtempSync(join('/var/tmp', 'pasado-int-')), data = join(dir, 'data'), procs = [];
  if (isRoot) chmodSync(dir, 0o755);
  const asPg = (cmd, args, opts = {}) => isRoot ? spawnSync('su', ['postgres', '-c', [cmd, ...args].map(a => `'${a}'`).join(' ')], { encoding: 'utf8', ...opts })
    : spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (isRoot) { execFileSync('mkdir', ['-p', data]); execFileSync('chown', ['-R', 'postgres', dir]); }
  let r = asPg(join(bin, 'initdb'), ['-D', data, '-A', 'trust']); if (r.status) throw new Error('initdb: ' + r.stderr);
  const pgPort = await freePort();
  r = asPg(join(bin, 'pg_ctl'), ['-D', data, '-o', `-p ${pgPort} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, '-l', join(dir, 'pg.log'), '-w', 'start']);
  if (r.status) throw new Error('pg_ctl: ' + r.stderr + r.stdout);
  const psqlEnv = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'postgres' };
  const psql = (sql, db = 'pasado_test') => { const o = spawnSync(join(bin, 'psql'), ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], { encoding: 'utf8', env: psqlEnv }); if (o.status) throw new Error(o.stderr); return o.stdout.trim(); };
  const psqlFile = f => { const o = spawnSync(join(bin, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'pasado_test', '-f', f], { encoding: 'utf8', env: psqlEnv }); if (o.status) throw new Error(f + ': ' + o.stderr); };
  psql('create database pasado_test', 'postgres');
  psqlFile(join(here, 'supabase-stub.sql'));
  const files = migrations || readdirSync(join(root, 'supabase', 'migrations')).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) psqlFile(join(root, 'supabase', 'migrations', f));

  const apiPort = await freePort(), conf = join(dir, 'pgrst.conf');
  writeFileSync(conf, `db-uri = "postgres://authenticator:authpw@127.0.0.1:${pgPort}/pasado_test"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-host = "127.0.0.1"\nserver-port = ${apiPort}\ndb-max-rows = 1000\n`);
  const pr = spawn(pgrst, [conf], { stdio: ['ignore', 'pipe', 'pipe'] }); procs.push(pr);
  let plog = ''; pr.stdout.on('data', d => plog += d); pr.stderr.on('data', d => plog += d);
  for (let i = 0; i < 100 && !/Schema cache loaded/.test(plog); i++) await wait(100);
  if (!/Schema cache loaded/.test(plog)) throw new Error('postgrest did not start: ' + plog);

  // Gateway: /auth/v1 (GoTrue stand-in) and /rest/v1 -> PostgREST (what Supabase's edge does). Failure injection hooks for tests.
  const users = new Map(), refresh = new Map(), g = { log: [], failNext: [], delayMs: 0 };
  const mint = u => { const rt = 'rt-' + randomUUID(); refresh.set(rt, u);
    return { access_token: jwt({ sub: u.id, role: 'authenticated', aud: 'authenticated', email: u.email, exp: Math.floor(Date.now() / 1000) + 3600 }), refresh_token: rt, expires_in: 3600, token_type: 'bearer', user: { id: u.id, email: u.email } }; };
  g.addUser = (email, password) => { const id = randomUUID(); psql(`insert into auth.users (id, email) values ('${id}', '${email}')`); const u = { id, email, password }; users.set(email, u); return u; };
  const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const gw = createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', async () => {
      const body = Buffer.concat(chunks), u = new URL(req.url, 'http://x');
      g.log.push({ method: req.method, path: u.pathname, search: u.search, body: body.length ? body.toString() : '' });
      if (g.delayMs) await wait(g.delayMs);
      const inj = g.failNext.find(f => f.match(req.method, u.pathname, u.search));
      if (inj) { g.failNext.splice(g.failNext.indexOf(inj), 1); if (inj.destroy) return req.socket.destroy(); return send(res, inj.status, inj.body || { message: 'injected' }); }
      if (u.pathname === '/auth/v1/token' || u.pathname === '/auth/v1/signup') {
        const j = body.length ? JSON.parse(body) : {};
        if (u.searchParams.get('grant_type') === 'refresh_token') { const x = refresh.get(j.refresh_token); if (!x) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' }); refresh.delete(j.refresh_token); return send(res, 200, mint(x)); }
        if (u.pathname.endsWith('signup')) { if (users.has(j.email)) return send(res, 422, { error_code: 'user_already_exists', msg: 'User already registered' }); return send(res, 200, mint(g.addUser(j.email, j.password))); }
        const x = users.get(j.email); if (!x || x.password !== j.password) return send(res, 400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return send(res, 200, mint(x));
      }
      if (u.pathname.startsWith('/rest/v1/')) {
        const headers = { ...req.headers, host: `127.0.0.1:${apiPort}` }; delete headers.apikey;        // the edge consumes `apikey`; PostgREST only sees the user's JWT
        const up = httpRequest({ host: '127.0.0.1', port: apiPort, path: req.url.slice('/rest/v1'.length), method: req.method, headers }, pr2 => { res.writeHead(pr2.statusCode, pr2.headers); pr2.pipe(res); });
        up.on('error', e => send(res, 502, { message: String(e) })); return up.end(body);
      }
      send(res, 404, { message: 'not found' });
    });
  });
  const gwPort = await freePort(); await new Promise(r => gw.listen(gwPort, '127.0.0.1', r));
  const stack = { url: `http://127.0.0.1:${gwPort}`, anonKey: 'sb_publishable_integration', gateway: g, psql, users, apiUrl: `http://127.0.0.1:${apiPort}`, pgrstLog: () => plog,
    async stop() { gw.close(); gw.closeAllConnections && gw.closeAllConnections(); for (const p of procs) p.kill(); asPg(join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', 'stop']); await wait(100); rmSync(dir, { recursive: true, force: true }); } };
  return stack;
}
