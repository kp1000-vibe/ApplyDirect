process.env.PREMIUM = '1'; // these tests expect every job
process.env.WARMPATH_DB = ':memory:'; process.env.MONID_API_KEY = 'monid_test';
import test from 'node:test';
import assert from 'node:assert/strict';
const { run, now } = await import('../server/db.js'), E = await import('../server/email.js'), { server } = await import('../server/index.js');
let sent = [];
const done = (output, more) => ({ runId: 'r1', status: 'COMPLETED', providerResponse: { httpStatus: 200 }, output, ...more }), hit = (valid_email, person_company_name = null) => done({ email: valid_email, valid_email, email_status: 'valid', person_company_name }), miss = done({ email: 'maybe@acme.com', valid_email: null, email_status: 'not_found', person_company_name: null });
/** Answers each call in turn, and keeps what was sent. */
const answers = (...list) => { sent = []; E.setFetch(async (u, o) => { sent.push({ u, o, body: o.body && JSON.parse(o.body).input.body }); const a = list.length > 1 ? list.shift() : list[0]; if (a instanceof Error) throw a; return new Response(JSON.stringify(a.body ?? a), { status: a.http ?? 200 }); }); };
let n = 0; const who = (x = {}) => ({ name: 'Ana Diaz', linkedinUrl: `https://www.linkedin.com/in/ana${++n}`, company: 'Acme', ...x });

test('looks up the profile first and returns only a verified address', async () => {
  answers(hit('Ana@acme.com', 'Acme, Inc.')); const p = who(), r = await E.find(p);
  assert.deepEqual([r.email, r.note], ['ana@acme.com', null]); assert.equal(sent.length, 1); assert.deepEqual(sent[0].body, { linkedin_url: p.linkedinUrl });
  assert.equal(sent[0].o.headers.authorization, 'Bearer monid_test'); assert.ok(sent[0].o.headers['idempotency-key']);
});
test('an unverified address is never returned, and the name is tried once', async () => {
  answers(miss); const r = await E.find(who()); assert.equal(r.email, null);
  assert.deepEqual(sent.map(s => Object.keys(s.body).join()), ['linkedin_url', 'full_name,company_name']);
  answers(miss); await E.find(who({ name: 'Adam A.' })); assert.equal(sent.length, 1); // a shortened name could be someone else
});
test('someone who moved, or an address at another company, is flagged', async () => {
  answers(hit('ana@plus.com', 'Plus')); assert.match((await E.find(who())).note, /profile shows Plus, not Acme/);
  answers(hit('ana@other.io')); assert.match((await E.find(who({ linkedinUrl: null, name: 'Bo Li' }))).note, /at other\.io/);
  answers(done({ email_status: 'not_found', person_company_name: 'Plus' })); const r = await E.find(who()); assert.equal(sent.length, 1); assert.equal(r.email, null); assert.match(r.note, /Plus/);
  assert.ok(E.sameCompany('Palo Alto Networks', 'Palo Alto Networks, Inc.')); assert.ok(!E.sameCompany('Block', 'Blockchain'));
});
test('a slow run is followed, and a dropped connection reuses the same id', async () => {
  answers({ runId: 'r9', status: 'RUNNING' }, hit('a@acme.com', 'Acme')); assert.equal((await E.find(who())).email, 'a@acme.com'); assert.match(sent[1].u, /runs\/r9$/);
  answers(new Error('reset'), hit('a@acme.com', 'Acme')); await E.find(who()); assert.equal(sent[0].o.headers['idempotency-key'], sent[1].o.headers['idempotency-key']);
});
test('empty credit, a bad key and failures are explained, and are not saved', async () => {
  const p = who();
  for (const [a, m] of [[{ http: 402, body: {} }, /credit has run out/], [{ runId: 'r', status: 'BLOCKED' }, /spending limit/], [{ http: 401, body: {} }, /rejected the API key/], [{ runId: 'r', status: 'FAILED' }, /did not finish/]]) { answers(a); await assert.rejects(E.find(p), m); }
  assert.equal(E.saved(p), null);
});
test('the app pays once per person, and only for people on the job', async () => {
  for (const id of ['j1', 'j2']) run("INSERT INTO jobs VALUES(?,'lever:t','lever','Acme','t',?,'Product Management','Mid','Austin, TX',NULL,'Full-time',NULL,?,?,'x','verified',?)", id, 'Product Manager ' + id, now(), 'https://jobs.lever.co/t/' + id, now());
  const add = (id, job, name) => run('INSERT INTO people(id,job_id,name,data,at) VALUES(?,?,?,?,?)', id, job, name, JSON.stringify({ name, title: 'VP', relationship: 'likely_decision_maker', confidence: 'Medium', linkedinUrl: 'https://www.linkedin.com/in/zed', posts: [], evidence: [] }), now());
  add(11, 'j1', 'Zed Fox'); add(22, 'j2', 'Zed Fox');
  await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
  const go = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, ...await r.json() }; };
  answers(hit('zed@acme.com', 'Acme'));
  assert.equal((await go('GET', 'state')).emails, true); assert.deepEqual((await go('GET', 'job?id=j1')).emails, {}); assert.equal(sent.length, 0);
  const both = await Promise.all([go('POST', 'people/email', { jobId: 'j1', personId: 11 }), go('POST', 'people/email', { jobId: 'j1', personId: 11 })]);
  assert.equal(both[0].error, undefined); assert.deepEqual(both.map(x => x.email), ['zed@acme.com', 'zed@acme.com']); assert.equal((await go('POST', 'people/email', { jobId: 'j2', personId: 22 })).email, 'zed@acme.com');
  assert.equal(sent.length, 1); assert.equal((await go('GET', 'job?id=j2')).emails[22].email, 'zed@acme.com');
  assert.equal((await go('POST', 'people/email', { jobId: 'j1', personId: 22 })).status, 404);
  delete process.env.MONID_API_KEY; assert.equal((await go('POST', 'people/email', { jobId: 'j1', personId: 11 })).status, 409);
});
