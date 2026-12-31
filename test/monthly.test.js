process.env.WARMPATH_DB = ':memory:'; process.env.MONID_API_KEY = 'monid_test'; process.env.SERPER_API_KEY = 'test'; process.env.ANTHROPIC_API_KEY = 'test'; delete process.env.PREMIUM; delete process.env.PREMIUM_EMAILS;
import test from 'node:test';
import assert from 'node:assert/strict';
const { run, now, all, setKv } = await import('../server/db.js'), plan = await import('../server/plan.js'), E = await import('../server/email.js'), S = await import('../server/serper.js'), A = await import('../server/ai.js'), { asUser } = await import('../server/auth.js'), { emptyPrefs } = await import('../server/profile.js'), { server } = await import('../server/index.js');
await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
const go = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, ...await r.json() }; };
let asked = 0, answer = b => ({ valid_email: `${b.full_name.split(' ')[0].toLowerCase()}@acme.com`, email_status: 'valid' });
E.setFetch(async (u, o) => { asked++; await new Promise(r => setTimeout(r, 10)); const out = answer(JSON.parse(o.body).input.body); return out ? new Response(JSON.stringify({ runId: 'r', status: 'COMPLETED', output: out })) : new Response('{}', { status: 500 }); });
run("INSERT INTO jobs VALUES('j','lever:t','lever','Acme','t','Product Manager','Product Management','Mid','Austin, TX',NULL,'Full-time',NULL,?,'https://jobs.lever.co/t/j','x','verified',?)", now(), now());
run("INSERT INTO unlocked VALUES('local','j','2020-01-01',1)");
['Ana Fox', 'Bea Fox', 'Cal Fox', 'Dee Fox', 'Eve Fox'].forEach((name, i) => run('INSERT INTO people(id,job_id,name,data,at) VALUES(?,?,?,?,?)', i + 1, 'j', name, JSON.stringify({ name, title: 'VP', relationship: 'likely_decision_maker', confidence: 'Medium', linkedinUrl: null, posts: [], evidence: [] }), now()));
const mail = personId => go('POST', 'people/email', { jobId: 'j', personId }), left = async () => (await go('GET', 'state')).plan.emails.left;

test('an address that is not found, or a failed lookup, does not count', async () => {
  const real = answer; answer = () => ({ valid_email: null, email_status: 'not_found' }); const r = await mail(5); assert.equal(r.email, null); assert.equal(r.plan.emails.left, 3);
  answer = () => null; assert.equal((await mail(4)).status, 502); assert.equal(await left(), 3); answer = real;
});
test('free includes 3 addresses a month, even with clicks at the same moment, and each counts once', async () => {
  asked = 0; const all4 = await Promise.all([1, 2, 3, 4].map(mail)); assert.deepEqual(all4.map(r => r.status).sort(), [200, 200, 200, 402]); assert.equal(asked, 3);
  assert.match(all4.find(r => r.status === 402).error, /this month's 3 work emails. More on [A-Z][a-z]+ 1\./);
  const got = all4.findIndex(r => r.email) + 1; assert.equal((await mail(got)).email, all4[got - 1].email); assert.equal(await left(), 0); assert.equal(asked, 3);
  assert.equal(Object.values((await go('GET', 'job?id=j')).emails).filter(x => x.email).length, 3);
  // The list shows the same addresses beside the names
  const listed = (await go('POST', 'search', { titles: ['Product Manager'], places: [], everything: true })).results.find(j => j.id === 'j'); assert.equal(Object.values(listed.who.emails).filter(x => x.email).length, 3);
});
test('an address someone else found stays hidden until this person uses one of theirs', () => {
  const key = all('SELECT item FROM monthly')[0].item; assert.ok(plan.has('email', key));
  asUser({ id: 'other' }, () => { assert.equal(plan.has('email', key), false); assert.equal(plan.status().emails.left, 3); });
});
test('the count starts again next month, and earlier addresses stay', async () => {
  run("UPDATE monthly SET month='2020-01'"); assert.equal(await left(), 3); assert.equal(Object.values((await go('GET', 'job?id=j')).emails).filter(x => x.email).length, 3); assert.equal(await left(), 3);
});
test('Premium includes 100 addresses and 150 jobs, counted once per job', async () => {
  process.env.PREMIUM = '1'; let p = plan.status(); assert.deepEqual([p.emails, p.jobs], [{ limit: 100, left: 100 }, { limit: 150, left: 150 }]);
  setKv('profile', { name: 'Me', headline: 'PM', achievements: [], roles: [], skills: [], domains: [], prefs: emptyPrefs() });
  const draft = ai => go('POST', 'outreach', { jobId: 'j', personId: 1, ai });
  A.setClient({ beta: { messages: { parse: async () => { throw new Error('down'); } } } }); assert.ok((await draft(true)).status >= 500); assert.equal(plan.status().jobs.left, 150); // nothing was written
  A.setClient({ beta: { messages: { parse: async () => ({ stop_reason: 'end_turn', parsed_output: { connection: 'c', message: 'm', emailSubject: 's', emailBody: 'b' } }) } } });
  assert.equal((await draft(true)).status, 200); await draft(true); assert.equal(plan.status().jobs.left, 149);
  assert.equal(plan.take('job', Array.from({ length: 200 }, (_, i) => 'x' + i)).ok.length, 149);
  assert.equal((await draft(true)).status, 200); // a job already counted still works
  run("INSERT INTO jobs SELECT 'k',board,source,'Beta',slug,title,family,level,location,workplace,employment,comp,posted_at,'https://jobs.lever.co/t/k',description,status,verified_at FROM jobs WHERE id='j'");
  assert.equal((await go('POST', 'outreach', { jobId: 'k', personId: null, ai: true })).status, 402); assert.equal((await go('POST', 'outreach', { jobId: 'k', personId: null, ai: false })).status, 200);
  assert.match((await go('POST', 'people/bulk', { ids: ['k'], quick: true })).error, /this month's 150 jobs/);
  delete process.env.PREMIUM;
});
test('a lookup that fails gives its job back', async () => {
  process.env.PREMIUM = '1'; run("DELETE FROM monthly WHERE kind='job'"); S.setFetch(async () => new Response('{}', { status: 500 }));
  assert.equal((await go('POST', 'people/bulk', { ids: ['k'], quick: true })).started, 1); let s; do { await new Promise(r => setTimeout(r, 20)); s = await go('GET', 'state'); } while (s.bulk.running);
  assert.ok(s.bulk.error); assert.equal(s.plan.jobs.left, 150); delete process.env.PREMIUM;
});
