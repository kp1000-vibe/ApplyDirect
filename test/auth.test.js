process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1'; process.env.PORT = '4999';
Object.assign(process.env, { GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret', LINKEDIN_CLIENT_ID: 'lid', LINKEDIN_CLIENT_SECRET: 'lsecret', OWNER_EMAIL: 'Owner@Example.com', APP_URL: '', ANTHROPIC_API_KEY: '', THEIRSTACK_API_KEY: '', SERPER_API_KEY: '' });
import test from 'node:test';
import assert from 'node:assert/strict';
const A = await import('../server/auth.js'), { get, now, run } = await import('../server/db.js'), { server } = await import('../server/index.js');
run("INSERT INTO kv VALUES('resume',?)", JSON.stringify({ name: 'owner.pdf', text: 'secret' })); run("INSERT INTO kv VALUES('profile',?)", JSON.stringify({ name: 'Owner', prefs: { titles: [], locations: [], companies: [] }, roles: [], skills: [], domains: [], achievements: [], leadership: [], strengths: [], gaps: [] }));
run("INSERT INTO jobs VALUES('j1','lever:t','lever','Acme','t','Product Manager','Product Management','Mid','Austin, TX',NULL,NULL,NULL,?,'https://jobs.lever.co/t/1','x','verified',?)", now(), now());
run("INSERT INTO outreach(job_id,data,at) VALUES('j1',?,?)", JSON.stringify({ emailBody: 'owner draft' }), now());
await new Promise(r => server.listen(4999, '127.0.0.1', r)); test.after(() => server.close());

const at = 'http://localhost:4999', go = (p, cookie, o = {}) => fetch(at + p, { redirect: 'manual', ...o, headers: { ...(cookie && { cookie }), ...o.headers } });
const jar = r => r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ');
let claims, asked;
A.setFetch(async (u, o) => { asked = { u, body: Object.fromEntries(o.body) }; return new Response(JSON.stringify({ id_token: ['h', Buffer.from(JSON.stringify(claims)).toString('base64url'), 's'].join('.') })); });
/** Signs in the way a browser would. "change" edits the identity the service returns. */
async function signIn(id, who, change = {}) {
  const r = await go(`/auth/${id}`), to = new URL(r.headers.get('location')), q = to.searchParams;
  claims = { iss: A.PROVIDERS[id].issuers[0], aud: q.get('client_id'), exp: Date.now() / 1000 + 600, nonce: q.get('nonce') ?? undefined, email_verified: true, ...who, ...change };
  const back = await go(`/auth/${id}/callback?code=abc&state=${q.get('state')}`, jar(r));
  return { q, start: r, back, cookie: jar(back), to: back.headers.get('location') };
}
const state = async c => (await go('/api/state', c)).json();

test('nothing private opens without signing in', async () => {
  for (const [m, p] of [['GET', '/api/state'], ['POST', '/api/search'], ['GET', '/api/job?id=j1'], ['PUT', '/api/outreach'], ['DELETE', '/api/profile']]) assert.equal((await go(p, null, { method: m })).status, 401, p);
  assert.equal((await go('/api/state', 'th_session=made-up')).status, 401);
  assert.deepEqual((await (await go('/api/session')).json()), { signIn: [{ id: 'google', label: 'Google' }, { id: 'linkedin', label: 'LinkedIn' }], user: null });
});
test('Google sign-in asks only for name and email, and the owner email opens the stored resume', async () => {
  const s = await signIn('google', { sub: '1', name: 'Owner', email: 'owner@example.com' });
  assert.equal(s.q.get('scope'), 'openid profile email'); assert.equal(s.q.get('redirect_uri'), at + '/auth/google/callback'); assert.equal(s.q.get('code_challenge_method'), 'S256');
  assert.ok(!s.start.headers.get('location').includes('gsecret')); assert.equal(asked.body.client_secret, 'gsecret'); assert.ok(asked.body.code_verifier);
  assert.match(s.back.headers.getSetCookie().find(c => c.startsWith('th_session')), /HttpOnly; SameSite=Lax/);
  assert.equal((await state(s.cookie)).resumeName, 'owner.pdf');
});
test('other people get an empty account and cannot reach the owner\'s data or shared settings', async () => {
  const { cookie } = await signIn('google', { sub: '2', name: 'Bea', email: 'bea@example.com' }), json = { 'content-type': 'application/json' };
  const s = await state(cookie); assert.equal(s.resumeName, null); assert.equal(s.profile, null);
  assert.deepEqual((await (await go('/api/job?id=j1', cookie)).json()).outreach, []);
  assert.equal((await go('/api/outreach', cookie, { method: 'PUT', headers: json, body: JSON.stringify({ id: 1, emailBody: 'changed' }) })).status, 404);
  await go('/api/profile', cookie, { method: 'DELETE' }); assert.ok(get("SELECT 1 x FROM kv WHERE k='resume'")); assert.match(get('SELECT data FROM outreach WHERE id=1').data, /owner draft/);
  for (const [m, p] of [['DELETE', '/api/person?id=1'], ['POST', '/api/sync'], ['GET', '/api/people'], ['PUT', '/api/named-only']]) assert.equal((await go(p, cookie, { method: m })).status, 404, p);
});
test('an unverified email never opens another account', async () => {
  const s = await signIn('linkedin', { sub: '9', name: 'Mallory', email: 'owner@example.com', email_verified: false }); assert.equal((await state(s.cookie)).resumeName, null);
  const t = await signIn('linkedin', { sub: '10', name: 'Mal', email: 'bea@example.com', email_verified: false }); assert.notEqual(get("SELECT user_id u FROM identities WHERE sub='10'").u, get("SELECT user_id u FROM identities WHERE sub='2'").u); assert.ok(t.cookie);
});
test('the same verified email shares one account across Google and LinkedIn', async () => {
  await signIn('linkedin', { sub: 'b', name: 'Bea', email: 'BEA@example.com' }); assert.equal(get("SELECT user_id u FROM identities WHERE sub='b'").u, get("SELECT user_id u FROM identities WHERE sub='2'").u);
});
test('forged, expired and mismatched answers are refused', async () => {
  const log = console.error; console.error = () => {};
  for (const bad of [{ aud: 'other' }, { iss: 'https://evil.example' }, { exp: 1 }, { nonce: 'wrong' }, { sub: '' }]) { const s = await signIn('google', { sub: '1', email: 'owner@example.com' }, bad); assert.equal(s.to, '/?signin=failed', JSON.stringify(bad)); assert.equal(s.cookie, ''); }
  console.error = log;
  const r = await go('/auth/google'), st = new URL(r.headers.get('location')).searchParams.get('state');
  assert.equal((await go('/auth/google/callback?code=a&state=wrong', jar(r))).headers.get('location'), '/?signin=expired');
  assert.equal((await go(`/auth/google/callback?code=a&state=${st}`)).headers.get('location'), '/?signin=expired'); // another browser
  assert.equal((await go(`/auth/google/callback?error=access_denied&state=${st}`, jar(r))).headers.get('location'), '/?signin=cancelled');
  assert.equal((await go('/auth/other')).status, 404);
});
test('signing out ends the session on the server', async () => {
  const { cookie } = await signIn('google', { sub: '2', name: 'Bea', email: 'bea@example.com' }); assert.equal((await go('/api/state', cookie)).status, 200);
  assert.equal((await go('/api/signout', cookie, { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
  await go('/api/signout', cookie, { method: 'POST' }); assert.equal((await go('/api/state', cookie)).status, 401);
});
test('daily limits apply per person and in total, but not personally to the owner', () => {
  const as = (id, n) => A.asUser({ id }, () => A.spend('managers', n));
  as('u1', 20); assert.throws(() => as('u1', 1), /your|You have reached/); as('u2', 20); as('local', 100); assert.throws(() => as('local', 61), /ApplyDirect has reached/);
  A.asUser({ id: 'u1' }, () => A.spend('managers', -5)); as('u1', 5);
});
test('a public address needs https, and secure cookies are used there', async () => {
  process.env.APP_URL = 'http://jobs.example.com'; assert.throws(A.appUrl, /https/);
  process.env.APP_URL = 'https://jobs.example.com'; const v = await A.visit({ method: 'GET', headers: { host: 'jobs.example.com' } }, new URL('https://jobs.example.com/auth/google'));
  assert.match(v.cookies[0], /^__Host-th_login=.*; Secure$/); process.env.APP_URL = '';
});
