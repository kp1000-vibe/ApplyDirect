process.env.PREMIUM = '1'; // these tests expect every job
process.env.SERPER_API_KEY = 'test'; process.env.WARMPATH_DB = ':memory:'; process.env.ANTHROPIC_API_KEY = 'test';
import test from 'node:test';
import assert from 'node:assert/strict';
const { all, run, now } = await import('../server/db.js'), S = await import('../server/serper.js'), A = await import('../server/ai.js'), { server } = await import('../server/index.js');
const { templateOutreach } = await import('../server/contacts.js');
const hit = (id, title, snippet = '') => ({ link: `https://www.linkedin.com/in/${id}`, title, snippet });
const answer = organic => async (u, o) => new Response(JSON.stringify({ organic: typeof organic === 'function' ? organic(JSON.parse(o.body).q) : organic }));
const pick = async (organic, company = 'Block') => { S.setFetch(answer(organic)); return S.recruiterFor({ company }, 'product'); };

test('only someone whose headline says they recruit at this company is used', async () => {
  assert.equal(await pick([hit('a', 'Xi F - Tech Recruiting @ CoreWeave | Ex-Block'), hit('b', 'Matt Block - Senior Recruiter, Talent Advisor'), hit('c', 'Al B - Recruiter at Block Renovation'), hit('d', 'Di E - Product Lead at Block'), hit('e', 'Ed G - Former Recruiter at Block'), { link: 'https://example.com', title: 'Jo K - Recruiter at Block' }]), null);
  const r = await pick([hit('f', 'Mad Bloom - Senior Technical Recruiter at Block | LinkedIn')]);
  assert.deepEqual([r.name, r.title, r.url], ['Mad Bloom', 'Senior Technical Recruiter at Block', 'https://www.linkedin.com/in/f']);
});
test('one who hires for this work comes first, and a shortened headline is completed', async () => {
  assert.equal((await pick([hit('x', 'Ex Ec - Executive Recruiting at Block'), hit('g', 'Gen Al - Recruiter at Block'), hit('p', 'Pro D - Product Recruiting @ Block')])).name, 'Pro D');
  assert.equal((await pick([hit('s', 'Shan H (she/her) - Talent Acquisition Leader ...', 'Talent Acquisition Leader at Block | Teams · More')])).title, 'Talent Acquisition Leader at Block');
});

const add = (id, company) => run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t','Product Manager','Product Management','Mid','Austin, TX',NULL,'Full-time',NULL,?,?,?,'verified',?)", id, company, now(), 'https://jobs.lever.co/t/' + id, 'x', now());
const person = (id, name, relationship, title, addedBy) => run('INSERT INTO people(job_id,name,data,at) VALUES(?,?,?,?)', id, name, JSON.stringify({ name, title, relationship, confidence: 'Medium', linkedinUrl: 'https://www.linkedin.com/in/' + name, posts: [], evidence: [], addedBy }), now());
await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
const call = async (m, p, b) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) })).json();
const who = async () => Object.fromEntries((await call('POST', 'search', { titles: ['Product Manager'], everything: true })).results.map(j => [j.id, j.who]));
const bulk = async ids => { assert.ok((await call('POST', 'people/bulk', { ids, quick: true })).started); let b; do { await new Promise(r => setTimeout(r, 20)); b = (await call('GET', 'state')).bulk; } while (b.running); return b; };

test('a job shows the manager and the recruiter, and a poster who is neither stays separate', async () => {
  add('three', 'Acme'); person('three', 'Mia', 'likely_decision_maker', 'VP Product'); person('three', 'Pia', 'job_poster', 'Product Director'); person('three', 'Rex', 'recruiter', 'Recruiter');
  add('posted', 'Beta'); person('posted', 'Mo', 'likely_decision_maker', 'VP Product'); person('posted', 'Tia', 'job_poster', 'Senior Talent Partner');
  const w = await who();
  assert.deepEqual([w.three.manager.name, w.three.recruiter.name, w.three.poster.name], ['Mia', 'Rex', 'Pia']);
  assert.deepEqual([w.posted.manager.name, w.posted.recruiter.name, w.posted.recruiter.relationship], ['Mo', 'Tia', 'job_poster']);
  assert.equal(w.posted.askRecruiter, false);
});
test('a lookup finds both, and an older job only gets its recruiter, once', async () => {
  let asked = 0, searches = 0;
  A.setClient({ beta: { messages: { parse: async () => { asked++; return { stop_reason: 'end_turn', parsed_output: { summary: 's', people: [{ name: 'Ana', title: 'VP Product', company: 'Gamma', team: null, linkedinUrl: 'https://www.linkedin.com/in/ana', relationship: 'likely_decision_maker', confidence: 'Medium', why: '', evidence: [{ url: 'https://www.linkedin.com/in/ana', claim: 'c', statesHiringForThisRole: false }], posts: [] }] } }; } } } });
  S.setFetch(answer(q => { searches++; return /recruiter OR/.test(q) ? [hit('rae', `Rae - Recruiter at ${q.match(/"(.+?)"/)[1]}`)] : [hit('ana', 'Ana - VP Product - Gamma', 'Gamma')]; }));
  add('fresh', 'Gamma'); add('old', 'Delta'); person('old', 'Max', 'likely_decision_maker', 'VP Product', 'ai'); run("INSERT INTO research VALUES('old','s',?)", now());
  assert.equal((await who()).old.askRecruiter, true);
  const b = await bulk(['fresh', 'old']), w = await who();
  assert.equal(b.error, null); assert.deepEqual([b.named, b.recruiters], [2, 2]); assert.equal(asked, 1); assert.equal(searches, 5);
  for (const [id, m] of [['fresh', 'Ana'], ['old', 'Max']]) { assert.equal(w[id].manager.name, m); assert.equal(w[id].recruiter.name, 'Rae'); assert.equal(w[id].askRecruiter, false); }
  assert.equal((await call('POST', 'people/bulk', { ids: ['fresh', 'old'], quick: true })).started, 0);
  assert.equal(all("SELECT 1 FROM people WHERE job_id='old'").length, 2);
});
test('an email to a company recruiter does not claim they handle this job', () => {
  const t = templateOutreach({ name: 'Me', achievements: [], roles: [], skills: [] }, { title: 'Product Manager', company: 'Acme' }, { name: 'Rae', relationship: 'recruiter' });
  assert.match(t.emailBody, /you recruit at Acme/); assert.match(A.approach({ relationship: 'recruiter' }).opening, /Do not say they are recruiting for this role/);
});
test('the manager and the recruiter each keep their own draft', async () => {
  const { setKv } = await import('../server/db.js'), { emptyPrefs } = await import('../server/profile.js');
  setKv('profile', { name: 'Me', headline: 'PM', achievements: [], roles: [], skills: [], domains: [], prefs: emptyPrefs?.() ?? {} });
  const w = (await who()).three, ids = [w.manager.id, w.recruiter.id];
  for (const personId of ids) assert.equal((await call('POST', 'outreach', { jobId: 'three', personId, ai: false })).outreach.personId, personId);
  const drafts = (await call('GET', 'job?id=three')).outreach;
  assert.deepEqual(drafts.map(d => d.personId).sort(), [...ids].sort());
  assert.match(drafts.find(d => d.personId === ids[0]).emailBody, /^Hi Mia,/); assert.match(drafts.find(d => d.personId === ids[1]).emailBody, /^Hi Rex,[^]*you recruit at Acme/);
});
