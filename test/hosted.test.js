process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1'; process.env.VERCEL = '1'; delete process.env.APP_PASSWORD;
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
const J = await import('../server/jobs.js'), { run } = await import('../server/db.js'); run('DELETE FROM boards'); // no network
const { default: app } = await import('../api/index.js'), { PER_IMPORT } = await import('../server/theirstack.js');
const s = http.createServer(app); await new Promise(r => s.listen(0, '127.0.0.1', r)); test.after(() => s.close());
const go = (path, pass, o = {}) => new Promise((ok, no) => { const q = http.request({ port: s.address().port, path, method: o.method ?? 'GET', headers: { host: 'applydirect.vercel.app', ...(pass != null && { authorization: `Basic ${Buffer.from(`me:${pass}`).toString('base64')}` }), ...o.headers } }, r => { let t = ''; r.on('data', d => t += d).on('end', () => ok({ status: r.statusCode, headers: r.headers, text: t })); }); q.on('error', no); q.end(o.body); });
const PASS = 'correct horse: battery';

test('the online copy stays locked without a good password', async () => {
  assert.equal((await go('/', '')).status, 503); process.env.APP_PASSWORD = 'short'; assert.equal((await go('/', 'short')).status, 503);
});
test('every page and request needs the password', async () => {
  process.env.APP_PASSWORD = PASS;
  for (const p of ['/', '/app.js', '/api/state', '/api/session', '/auth/google']) { const r = await go(p); assert.equal(r.status, 401, p); assert.match(r.headers['www-authenticate'], /^Basic/); assert.equal((await go(p, 'wrong password')).status, 401, p); }
  assert.match((await go('/', PASS)).text, /ApplyDirect/); assert.equal((await go('/app.js', PASS)).headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(JSON.parse((await go('/api/state', PASS)).text).hosted, true);
  for (const p of ['/.env', '/../.env', '/%2e%2e/.env', '/server/db.js']) assert.equal((await go(p, PASS)).status, 404, p);
});
test('other sites cannot use a saved password, and alerts are off', async () => {
  const body = JSON.stringify({ every: 'daily', role: 'Product Manager', place: '' }), json = { 'content-type': 'application/json' };
  assert.equal((await go('/api/alert', PASS, { method: 'PUT', body, headers: { ...json, origin: 'https://evil.example' } })).status, 403);
  assert.equal((await go('/api/alert', PASS, { method: 'PUT', body, headers: { ...json, origin: 'https://applydirect.vercel.app' } })).status, 400);
  assert.equal(PER_IMPORT, +process.env.JOBS_PER_SEARCH || 3);
});
