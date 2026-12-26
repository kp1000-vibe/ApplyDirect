process.env.PREMIUM = '1'; // these tests expect every job
process.env.WARMPATH_DB = ':memory:';
import test from 'node:test';
import assert from 'node:assert/strict';
const { run, now } = await import('../server/db.js'), { isContract } = await import('../server/jobs.js'), { server } = await import('../server/index.js');
const add = (id, company, employment, description) => run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t','Product Manager','Product Management','Mid','Austin, TX',NULL,?,NULL,?,?,?,'verified',?)", id, company, employment, now(), 'https://jobs.lever.co/t/' + id, description, now());
const person = (id, name, relationship, confidence) => run('INSERT INTO people(job_id,name,data,at) VALUES(?,?,?,?)', id, name, JSON.stringify({ name, title: 'T', relationship, confidence, linkedinUrl: null, posts: [], evidence: [] }), now());
add('con', 'Acme', 'contract', 'x'); add('full', 'Beta', 'Full-time', 'Reporting to the VP of Product, you will lead.'); add('firm', 'Best Staffing', 'Full-time', 'x');
person('con', 'Rae', 'job_poster', 'Medium'); person('firm', 'Kim', 'recruiter', 'Medium');
person('full', 'Lee', 'recruiter', 'Medium'); person('full', 'Low', 'likely_decision_maker', 'Low'); person('full', 'Mia', 'likely_decision_maker', 'Medium');
add('both', 'Gamma', 'Full-time', 'x'); person('both', 'Pat', 'job_poster', 'Medium'); person('both', 'Pat', 'likely_decision_maker', 'Low');
await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
const r = await (await fetch(`http://127.0.0.1:${server.address().port}/api/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ titles: ['Product Manager'], namedOnly: true }) })).json();
const by = Object.fromEntries(r.results.map(j => [j.id, j.who]));

test('contract work is recognized and listed last', () => {
  assert.equal(r.results.length, 4); assert.equal(r.results.at(-1).id, 'con');
  assert.ok(isContract({ title: 'Product Manager (Contract)' })); assert.ok(!isContract({ title: 'Contracts Manager', employment: 'Full-time' })); assert.ok(!isContract({ title: 'Product Manager, Contract Lifecycle' }));
});
test('a recruiter is never shown as the hiring manager', () => {
  assert.equal(by.con.manager, null); assert.equal(by.con.poster.name, 'Rae');
  assert.equal(by.full.manager.name, 'Mia'); assert.equal(by.full.poster.name, 'Lee');
});
test('a team lead who also posted the job counts as likely', () => { assert.equal(by.both.manager.confidence, 'Medium'); assert.equal(by.both.manager.alsoPosted, true); });
test('each job links to a LinkedIn search, except staffing firm posts', () => {
  assert.match(by.full.searchUrl, /keywords=Beta%20VP%20of%20Product/); assert.equal(by.firm.searchUrl, null); assert.equal(by.firm.agency, true);
});
test('only recent jobs with a manager and a LinkedIn profile are ready to contact, and the rest are still returned', async () => {
  const days = n => new Date(Date.now() - n * 864e5).toISOString(), li = 'https://www.linkedin.com/in/z';
  const lead = (id, url) => run('INSERT INTO people(job_id,name,data,at) VALUES(?,?,?,?)', id, 'Zoe', JSON.stringify({ name: 'Zoe', title: 'T', relationship: 'likely_decision_maker', confidence: 'Medium', linkedinUrl: url, posts: [], evidence: [] }), now());
  for (const [id, age, url] of [['d30', 30, li], ['d31', 31, li], ['nolink', 1, null], ['nodate', null, li], ['temp', 1, li]]) { add(id, 'Co ' + id, id === 'temp' ? 'contract' : 'Full-time', 'x'); run('UPDATE jobs SET posted_at=? WHERE id=?', age === null ? null : days(age), id); lead(id, url); }
  add('nobody', 'Delta Co', 'Full-time', 'x');
  const r = await (await fetch(`http://127.0.0.1:${server.address().port}/api/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ titles: ['Product Manager'], everything: true }) })).json();
  assert.deepEqual(r.results.filter(j => j.ready).map(j => j.id), ['d30']);
  for (const id of ['d31', 'nolink', 'nodate', 'temp', 'nobody']) assert.ok(r.results.some(j => j.id === id), id);
});
test('the grade guide on the page matches the cutoffs used for grading', async () => {
  const { grade } = await import('../server/score.js'), { readFileSync } = await import('node:fs'), page = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const [, g, from, to] of page.matchAll(/\['([A-F])', '(\d+) to (\d+)'/g)) { assert.equal(grade(+from), g); assert.equal(grade(+to), g); }
  assert.equal(grade(34), 'F'); assert.match(page, /'F', 'under 35'/);
});
test('the email request fits how the person is connected to the job', async () => {
  const { approach } = await import('../server/ai.js'), ask = (relationship, alsoPosted) => approach({ relationship, alsoPosted }).request;
  assert.match(ask('likely_decision_maker'), /right person/); assert.match(ask('likely_decision_maker', true), /short call/); assert.match(ask('confirmed_hiring_manager'), /short call/); assert.match(ask('recruiter'), /pass the note/);
});
