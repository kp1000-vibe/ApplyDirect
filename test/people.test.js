process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
const { run, now } = await import('../server/db.js'), A = await import('../server/ai.js'), { server } = await import('../server/index.js');
const add = (id, title, company, text = 'About the role') => run("INSERT INTO jobs VALUES(?,?,'lever',?,?,?,'Product Management','Director','Remote - US','remote',NULL,NULL,?,?,?,'verified',?)", id, 'lever:t', company, 't', title, now(), 'https://jobs.lever.co/t/' + id, text, now());
add('a', 'Director of Product, Ads', 'Acme'); add('b', 'Director of Product, Search', 'Acme', 'Reporting to the VP of Product, you will lead.'); add('c', 'Director of Product, Maps', 'Other', 'Reporting to the VP of Product, you will lead.'); add('d', 'Director of Product, Home', 'Third');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const call = async (m, u, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${u}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, ...await r.json() }; };
await call('PUT', 'named-only', { on: false });
const contacts = async () => Object.fromEntries((await call('POST', 'search', { titles: ['Director of Product'] })).results.map(j => [j.id, j.contact]));
const settle = async () => { for (let i = 0; i < 100; i++) { const { bulk } = await call('GET', 'state'); if (!bulk.running) return bulk; await new Promise(r => setTimeout(r, 10)); } };
const url = 'https://acme.com/hiring';
let parse = async () => ({ stop_reason: 'end_turn', parsed_output: { summary: 's', people: [{ name: 'Ana Real', title: 'VP Product', company: 'Acme', team: null, linkedinUrl: null, relationship: 'confirmed_hiring_manager', confidence: 'High', why: '', evidence: [{ url, claim: 'hiring', statesHiringForThisRole: true }], posts: [] }] } });
A.setClient({ beta: { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'web_search_tool_result', content: [{ url, title: 'Hiring' }] }, { type: 'text', text: 'n' }] }) }), parse: q => parse(q) } } });
test.after(() => server.close());

test('every listing says what is known about its hiring contact', async () => {
  const c = await contacts();
  assert.equal(c.a.kind, 'unknown'); assert.deepEqual(c.c, { kind: 'line', title: 'VP of Product' });
});
test('bulk research names contacts, and other roles get only a possible contact', async () => {
  assert.equal((await call('POST', 'people/bulk', { ids: ['a', 'nope'] })).started, 1);
  const b = await settle(); assert.equal(b.done, 1); assert.equal(b.confirmed, 1);
  const c = await contacts();
  assert.equal(c.a.relationship, 'confirmed_hiring_manager');
  assert.equal(c.b.kind, 'nearby'); assert.equal(c.b.relationship, 'team_contact'); assert.equal(c.b.line, 'VP of Product');
  assert.equal(c.c.kind, 'line');
  assert.equal((await call('POST', 'people/bulk', { ids: ['a'] })).started, 0);
});
test('a job with nobody verified says so, and an error stops the run', async () => {
  parse = async () => ({ stop_reason: 'end_turn', parsed_output: { summary: 's', people: [] } });
  await call('POST', 'people/bulk', { ids: ['d'] }); await settle(); assert.equal((await contacts()).d.kind, 'none');
  parse = async () => ({ stop_reason: 'refusal' });
  await call('POST', 'people/bulk', { ids: ['c'] }); const b = await settle(); assert.match(b.error, /declined/); assert.equal(b.done, 0);
});
test('by default jobs without a named contact are hidden', async () => {
  run("DELETE FROM kv WHERE k='namedOnly'");
  const r = await call('POST', 'search', { titles: ['Director of Product'] });
  assert.deepEqual(r.results.map(j => j.id), ['a']); assert.equal(r.count, 4); assert.equal(r.namedOnly, true);
  assert.deepEqual([...r.pending].sort(), ['b', 'c']); // d was researched already
});

test('a named recruiter is enough, a general team contact is not', async () => {
  const list = async () => (await call('POST', 'search', { titles: ['Director of Product'] })).results.map(j => j.id).sort();
  await call('POST', 'person', { jobId: 'c', name: 'Tim Team', relationship: 'team_contact' }); assert.deepEqual(await list(), ['a']);
  await call('POST', 'person', { jobId: 'c', name: 'Rae Cruiter', relationship: 'recruiter' }); assert.deepEqual(await list(), ['a', 'c']);
});

test('postings older than 180 days are not listed, even with a named contact', async () => {
  const at = n => new Date(Date.now() - n * 864e5).toISOString();
  for (const [id, posted] of [['old', at(181)], ['edge', at(179)], ['undated', null]]) { add(id, 'Director of Product, ' + id, 'Co ' + id); run('UPDATE jobs SET posted_at=? WHERE id=?', posted, id); await call('POST', 'person', { jobId: id, name: 'Rae Cruiter', relationship: 'recruiter' }); }
  const ids = (await call('POST', 'search', { titles: ['Director of Product'] })).results.map(j => j.id);
  assert.ok(!ids.includes('old')); assert.ok(ids.includes('edge') && ids.includes('undated'));
  assert.equal((await call('GET', 'state')).counts.jobs, 6);
});
