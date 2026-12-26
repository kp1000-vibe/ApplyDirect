process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1'; process.env.PORT = '4998'; process.env.RESEND_API_KEY = ''; process.env.OWNER_EMAIL = 'me@example.com'; process.env.APP_URL = '';
for (const k of ['GOOGLE_CLIENT_ID', 'LINKEDIN_CLIENT_ID', 'ANTHROPIC_API_KEY', 'THEIRSTACK_API_KEY', 'SERPER_API_KEY']) process.env[k] = '';
import test from 'node:test';
import assert from 'node:assert/strict';
const { get, now, run } = await import('../server/db.js'), A = await import('../server/alerts.js'), { server, forAlerts } = await import('../server/index.js');
await new Promise(r => server.listen(4998, '127.0.0.1', r)); test.after(() => server.close());
const add = (id, title = 'Product Manager', o = {}) => run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t',?,?,'Mid','Austin, TX',NULL,?,NULL,?,?,'x','verified',?)", id, 'Co ' + id, title, title === 'Accountant' ? null : 'Product Management', o.type ?? 'Full-time', o.posted ?? now(), 'https://jobs.lever.co/t/' + id, now());
const api = async (m, p, b) => { const r = await fetch('http://localhost:4998/api/' + p, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, ...await r.json() }; };
const due = () => run("UPDATE alerts SET next_at='2020-01-01'"), tick = () => A.tick(forAlerts, async () => {}), row = () => get('SELECT * FROM alerts');
let sent = [], answer = () => new Response('{"id":"1"}'); A.setFetch(async (u, o) => { sent.push({ u, h: o.headers, b: JSON.parse(o.body) }); return answer(); });

test('daily means the next morning and weekly means the next Monday', () => {
  const at = (e, d) => { const x = new Date(A.nextAt(e, new Date(d))); return [x.getDate(), x.getDay(), x.getHours()]; };
  assert.deepEqual(at('daily', '2026-12-24T07:00'), [25, 5, 8]); assert.deepEqual(at('weekly', '2026-12-24T07:00'), [28, 1, 8]); assert.deepEqual(at('weekly', '2026-12-28T09:00'), [4, 1, 8]);
});
test('only jobs that appear after the alert was set are reported, once', async () => {
  add('old'); assert.equal((await api('PUT', 'alert', { every: 'daily', role: 'Product Manager', place: '' })).alert.every, 'daily');
  await tick(); assert.equal(row().checked_at, null); // not due yet
  due(); await tick(); assert.equal(row().fresh, '[]');
  add('new1'); add('stale', 'Product Manager', { posted: '2026-01-01' }); add('temp', 'Product Manager', { type: 'contract' }); add('other', 'Accountant');
  due(); await tick(); assert.deepEqual(JSON.parse(row().fresh), ['new1']); assert.ok(row().next_at > now()); assert.equal(sent.length, 0);
  due(); await tick(); assert.deepEqual(JSON.parse(row().fresh), ['new1']); // stays marked until something newer is found
});
test('emails go to the owner, with safe text, and a failed email is retried', async () => {
  process.env.RESEND_API_KEY = 'k'; add('new2', 'Product Manager <b>x</b>');
  answer = () => new Response('{"message":"quota"}', { status: 429 }); due(); await tick(); assert.match(row().error, /429: quota/); assert.ok(Date.parse(row().next_at) - Date.now() <= 36e5);
  answer = () => new Response('{"id":"1"}'); due(); await tick(); assert.equal(row().error, null); assert.equal(sent.length, 2); assert.equal(sent[0].h['idempotency-key'], sent[1].h['idempotency-key']);
  const { b } = sent[1]; assert.deepEqual(b.to, ['me@example.com']); assert.equal(b.subject, '1 new job for Product Manager'); assert.ok(!b.html.includes('<b>x</b>')); assert.match(b.text, /jobs\.lever\.co\/t\/new2/);
  due(); await tick(); assert.equal(sent.length, 2); // no new jobs, no email
});
test('the link in the email turns the alert off, and bad input is refused', async () => {
  const { token } = row(); assert.equal((await api('POST', 'alert/off?token=wrong')).status, 404); assert.ok(row());
  assert.equal((await api('PUT', 'alert', { every: 'hourly', role: 'x' })).status, 400); assert.equal((await api('PUT', 'alert', { every: 'daily', role: '' })).status, 400);
  assert.equal((await api('POST', `alert/off?token=${token}`)).status, 200); assert.equal(row(), undefined); assert.equal((await api('GET', 'state')).alert.every, null);
});
test('one alert can cover several locations', async () => {
  run("UPDATE jobs SET location='Denver, CO' WHERE id='new1'"); await api('PUT', 'alert', { every: 'weekly', role: 'Product Manager', place: 'Denver, CO; Baltimore, MD' });
  assert.equal(row().place, 'Denver, CO; Baltimore, MD'); assert.deepEqual(JSON.parse(row().seen), ['new1']);
  add('balt'); run("UPDATE jobs SET location='Baltimore, Maryland' WHERE id='balt'"); add('tx2'); sent = []; due(); await tick();
  assert.deepEqual(JSON.parse(row().fresh), ['balt']); assert.equal(sent[0].b.subject, '1 new job for Product Manager in Denver, CO or Baltimore, MD');
});
