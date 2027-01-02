// The free plan gives 3 jobs a day that each come with a hiring manager.
process.env.SERPER_API_KEY = 'test'; process.env.WARMPATH_DB = ':memory:'; process.env.ANTHROPIC_API_KEY = 'test'; delete process.env.PREMIUM; delete process.env.PREMIUM_EMAILS;
import test from 'node:test';
import assert from 'node:assert/strict';
const { all, run, now } = await import('../server/db.js'), S = await import('../server/serper.js'), A = await import('../server/ai.js'), plan = await import('../server/plan.js'), { server } = await import('../server/index.js');
await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
const post = async (p, b = {}) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ titles: ['Product Manager'], everything: true, ...b }) }), text = await r.text(); return { code: r.status, text, ...JSON.parse(text) }; };
const fill = async () => { let r = await post('search'), rounds = 0; while (r.locked.todo && rounds++ < 12) r = await post('daily'); return { ...r, rounds }; };
const add = n => run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t',?,'Product Management','Mid','Austin, TX',NULL,'Full-time',NULL,?,?,'x','verified',?)", `j${n}`, `Firm${n}x`, `Product Manager ${n}`, now(), `https://jobs.lever.co/t/${n}`, now());
let hidden = () => false, broken = false, asked = 0; // hidden: companies whose manager cannot be found
A.setClient({ beta: { messages: { parse: async m => {
  asked++; if (broken) throw new Error('down'); const co = JSON.stringify(m).match(/Firm\d+x/)[0];
  return { stop_reason: 'end_turn', parsed_output: { summary: 's', people: hidden(co) ? [] : [{ name: 'Ana', title: 'VP Product', company: co, team: null, linkedinUrl: 'https://www.linkedin.com/in/ana', relationship: 'likely_decision_maker', confidence: 'Medium', why: '', evidence: [{ url: 'https://www.linkedin.com/in/ana', claim: 'c', statesHiringForThisRole: false }], posts: [] }] } };
} } } });
S.setFetch(async (u, o) => { const q = JSON.parse(o.body).q, co = q.match(/Firm\d+x/)?.[0] ?? ''; return new Response(JSON.stringify({ organic: /recruiter OR/.test(q) ? [{ link: 'https://www.linkedin.com/in/rae', title: `Rae - Recruiter at ${co}`, snippet: '' }] : [{ link: 'https://www.linkedin.com/in/ana', title: `Ana - VP Product - ${co}`, snippet: co }] })); });
const reset = () => { for (const t of ['jobs', 'people', 'research', 'unlocked', 'kv']) run(`DELETE FROM ${t}`); asked = 0; broken = false; hidden = () => false; };
const ready = r => r.results.filter(j => j.ready);

test('nothing is shown or used before names are looked up, then 3 jobs come with a manager and a recruiter', async () => {
  for (let i = 1; i <= 8; i++) add(i);
  const r = await post('search'); assert.equal(r.results.length, 0); assert.equal(r.locked.todo, 5); assert.equal(plan.left(), 3); assert.ok(!/Firm\d/.test(r.text)); assert.ok(!('todo' in r));
  const d = await fill(); assert.equal(d.results.length, 3); assert.equal(asked, 5); assert.equal(plan.left(), 0);
  for (const j of d.results) { assert.equal(j.ready, true); assert.equal(j.who.manager.name, 'Ana'); assert.equal(j.who.recruiter.name, 'Rae'); }
  await fill(); assert.equal(asked, 5); // searching again costs nothing
  run("UPDATE unlocked SET day='2020-01-01'"); run('DELETE FROM kv WHERE k LIKE ?', 'tries:%'); assert.equal((await fill()).results.length, 6); assert.equal(asked, 8); // three more the next day, two of them already looked up
});
test('a job with no findable manager is replaced and stays hidden', async () => {
  reset(); for (let i = 1; i <= 8; i++) add(i); let n = 0; const bad = new Set(); hidden = co => { if (!bad.has(co) && n < 3) { n++; bad.add(co); } return bad.has(co); };
  const d = await fill(); assert.equal(ready(d).length, 3); assert.equal(d.results.length, 3); assert.ok(asked <= 8); for (const co of bad) assert.ok(!d.text.includes(co));
});
test('lookups stop at the daily cap, and the page is told how many are missing', async () => {
  reset(); for (let i = 1; i <= 15; i++) add(i); hidden = () => true;
  const d = await fill(); assert.equal(asked, plan.TRIES); assert.equal(d.results.length, 0); assert.equal(d.locked.short, 3); assert.equal(d.locked.todo, 0); assert.equal(plan.status().done, true); assert.equal((await post('theirstack')).code, 402);
});
test('a failed lookup uses neither a place nor a try', async () => {
  reset(); for (let i = 1; i <= 4; i++) add(i); broken = true; const d = await post('daily'); assert.ok(d.problem); assert.equal(d.locked.todo, 0); assert.equal(plan.left(), 3); assert.equal(plan.triesLeft(), plan.TRIES);
  broken = false; assert.equal(ready(await fill()).length, 3);
});
test('a job unlocked on an earlier day gets its missing recruiter, once', async () => {
  reset(); add(1); run("INSERT INTO unlocked VALUES('local','j1','2020-01-01',1)"); run("INSERT INTO research VALUES('j1','s',?)", now());
  run('INSERT INTO people(job_id,name,data,at) VALUES(?,?,?,?)', 'j1', 'Max', JSON.stringify({ name: 'Max', title: 'VP', relationship: 'likely_decision_maker', confidence: 'Medium', linkedinUrl: 'https://www.linkedin.com/in/max', posts: [], evidence: [] }), now());
  const d = await fill(); assert.equal(d.results[0].who.recruiter.name, 'Rae'); assert.equal(d.rounds, 1); assert.equal(asked, 0); assert.equal(plan.triesLeft(), plan.TRIES); assert.equal((await fill()).rounds, 0);
});
test('a job opened earlier today without a manager gives its place back', async () => {
  reset(); for (let i = 1; i <= 6; i++) add(i); const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  run('INSERT INTO unlocked VALUES(?,?,?,1)', 'local', 'j6', day); run("INSERT INTO research VALUES('j6','s',?)", now());
  const d = await fill(); assert.equal(ready(d).length, 3); assert.ok(d.results.some(j => j.id === 'j6' && !j.ready));
});
