process.env.WARMPATH_DB = ':memory:'; delete process.env.PREMIUM; delete process.env.PREMIUM_EMAILS; delete process.env.ANTHROPIC_API_KEY;
import test from 'node:test';
import assert from 'node:assert/strict';
const { run, now, all } = await import('../server/db.js'), plan = await import('../server/plan.js'), { server, forAlerts } = await import('../server/index.js');
for (let i = 1; i <= 9; i++) run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t',?,'Product Management','Mid','Austin, TX',NULL,'Full-time',NULL,?,?,'x','verified',?)", `j${i}`, `Hidden Co ${i}`, `Product Manager ${i}`, now(), `https://jobs.lever.co/t/${i}`, now());
run('INSERT INTO people(job_id,name,data,at) VALUES(?,?,?,?)', 'j7', 'Mia', JSON.stringify({ name: 'Mia', title: 'VP of Product', relationship: 'likely_decision_maker', confidence: 'Medium', linkedinUrl: 'https://www.linkedin.com/in/mia', posts: [], evidence: [] }), now());
await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, text: await r.text() }; };
const search = async (b = {}) => { const r = await api('POST', 'search', { titles: ['Product Manager'], everything: true, ...b }); return { ...JSON.parse(r.text), text: r.text }; };
const ids = r => r.results.map(j => j.id).sort();
let first;

test('searching while new jobs are being fetched uses up nothing', async () => {
  const r = await search({ hold: 3 }); assert.equal(r.results.length, 0); assert.equal(r.locked.count, 9); assert.equal(plan.left(), 3);
});
test('three jobs unlock a day, starting with one that has a hiring manager', async () => {
  const r = await search(); first = ids(r); assert.equal(first.length, 3); assert.ok(first.includes('j7')); assert.equal(r.locked.count, 6); assert.equal(plan.left(), 0);
  assert.deepEqual(ids(await search()), first); const p = JSON.parse((await api('GET', 'state')).text).plan; assert.deepEqual([p.premium, p.daily, p.left, p.emails, p.jobs], [false, 3, 0, { limit: 3, left: 3 }, null]);
});
test('hidden jobs never reach the browser', async () => {
  const r = await search(), hidden = all('SELECT id, company FROM jobs').filter(j => !first.includes(j.id));
  for (const j of hidden) { assert.ok(!r.text.includes(j.company) && !r.text.includes(`"${j.id}"`), j.id); assert.equal((await api('GET', `job?id=${j.id}`)).status, 402); }
  assert.equal((await api('GET', `job?id=${first[0]}`)).status, 200); assert.equal((await api('POST', 'theirstack', { titles: ['Product Manager'] })).status, 402);
  assert.deepEqual(await forAlerts.describe(hidden.map(j => ({ ...j, title: 'x', fit: 1 })), 5), []);
});
test('three more unlock the next day, and earlier ones stay', async () => {
  run("UPDATE unlocked SET day='2020-01-01'"); const r = await search(); assert.equal(r.results.length, 6); for (const id of first) assert.ok(ids(r).includes(id));
});
test('Premium shows everything', async () => {
  process.env.PREMIUM = '1'; const r = await search(); assert.equal(r.results.length, 9); assert.equal(r.locked, null); assert.equal(JSON.parse((await api('GET', 'state')).text).plan.premium, true); delete process.env.PREMIUM;
  run("INSERT INTO identities VALUES('google','1','local','me@example.com',1)"); process.env.PREMIUM_EMAILS = 'Me@Example.com'; assert.equal((await search()).locked, null);
  run('UPDATE identities SET verified=0'); assert.ok((await search()).locked);
});
