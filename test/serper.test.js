process.env.PREMIUM = '1'; // these tests expect every job
process.env.SERPER_API_KEY = 'test'; process.env.WARMPATH_DB = ':memory:';
import test from 'node:test';
import assert from 'node:assert/strict';
const S = await import('../server/serper.js'), A = await import('../server/ai.js');
const li = 'https://www.linkedin.com/in/ana', job = { title: 'Product Manager', company: 'Acme', family: 'Product Management', location: 'Austin, TX', description: 'x' };
const person = (name, url) => ({ name, title: 'VP Product', company: 'Acme', team: null, linkedinUrl: url, relationship: 'likely_decision_maker', confidence: 'Medium', why: '', evidence: [{ url, claim: 'c', statesHiringForThisRole: false }], posts: [] });
let sent = [], streamed = 0;
A.setClient({ beta: { messages: { stream: () => { streamed++; throw new Error('should not be used'); }, parse: async () => ({ stop_reason: 'end_turn', parsed_output: { summary: 's', people: [person('Ana', li), person('Made Up', 'https://www.linkedin.com/in/madeup')] } }) } } });
test('looks up managers with Google results only, and drops links Google did not return', async () => {
  S.setFetch(async (u, o) => { sent.push({ u, key: o.headers['X-API-KEY'], q: JSON.parse(o.body).q }); return new Response(JSON.stringify({ organic: [{ title: 'Ana - VP Product - Acme', link: li, snippet: 'Acme' }] })); });
  const r = await A.findManager(job, 'VP of Product');
  assert.equal(streamed, 0); assert.equal(sent.length, 3); assert.equal(sent[0].key, 'test'); assert.match(sent[0].q, /site:linkedin\.com\/in "Acme" "VP of Product"/);
  assert.deepEqual(r.people.map(p => [p.name, p.linkedinUrl]), [['Ana', li]]);
});
test('a bad key and empty credits are explained', async () => {
  S.setFetch(async () => new Response('{"message":"Unauthorized."}', { status: 403 })); await assert.rejects(A.findManager(job), /rejected the API key/);
  S.setFetch(async () => new Response('{"message":"Not enough credits"}', { status: 400 })); await assert.rejects(A.findManager(job), /credits have run out/);
});
test('a hidden profile address is found by name, and the team is searched', async () => {
  const hidden = 'https://www.google.com/goto?url=abc'; sent = []; let company = 'Acme';
  A.setClient({ beta: { messages: { parse: async () => ({ stop_reason: 'end_turn', parsed_output: { summary: 's', people: [person('Ana', hidden), person('Bo Wrong', hidden)] } }) } } });
  S.setFetch(async (u, o) => { const { q } = JSON.parse(o.body); sent.push(q); return new Response(JSON.stringify({ organic: /^"Ana"/.test(q) ? [{ title: 'Ana - VP', link: li, snippet: company }] : [{ title: 'Ana - VP Product - Acme', link: hidden, snippet: 'Acme' }] })); });
  let r = await A.findManager({ ...job, title: 'Product Manager, Web Proxy' });
  assert.deepEqual(r.people.map(p => [p.name, p.linkedinUrl]), [['Ana', li]]); assert.match(sent[2], /Web Proxy/); assert.equal(sent.length, 4);
  company = 'Another firm'; r = await A.findManager(job); assert.equal(r.people[0].linkedinUrl, null); // same name elsewhere is not a match
});
