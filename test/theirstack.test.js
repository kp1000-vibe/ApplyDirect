process.env.PREMIUM = '1'; // these tests expect every job
process.env.WARMPATH_DB = ':memory:'; process.env.THEIRSTACK_API_KEY = 'test'; delete process.env.ANTHROPIC_API_KEY;
import test from 'node:test';
import assert from 'node:assert/strict';
const { run, now, all, setKv } = await import('../server/db.js'), TS = await import('../server/theirstack.js'), A = await import('../server/ai.js'), { server } = await import('../server/index.js');
A.setClient({});
const today = now().slice(0, 10), who = (n, role = 'Talent Partner') => [{ full_name: n, role, linkedin_url: 'https://www.linkedin.com/in/x', image_url: 'https://media.licdn.com/x' }];
const post = (id, title, company, more = {}) => ({ id, job_title: title, company_object: { name: company }, url: `https://www.linkedin.com/jobs/view/${id}`, date_posted: today, short_location: 'Austin, TX', country: 'United States', remote: false, hybrid: true, hiring_team: who('Pat ' + id), description: '**About**\n* Lead things', employment_statuses: ['full_time'], ...more });
let big = false, sent = [], reply = () => ({ data: [] });
TS.setFetch(async (url, o) => { const body = o.body && JSON.parse(o.body); sent.push({ url, body, auth: o.headers.authorization }); const d = url.includes('credit-balance') ? { credits: 350, used_credits: 25, credits_left: 325 } : url.includes('/locations') ? [{ id: 7 }] : (body?.company_name_case_insensitive_or || body?.funding_stage_or) && !big ? { data: [] } : reply(body); return d.fail ? new Response('{}', { status: d.fail }) : new Response(JSON.stringify(d)); });
run("INSERT INTO jobs VALUES('own','lever:a','lever','Acme','a','Senior Product Manager','Product Management','Senior','Austin, TX',NULL,NULL,NULL,?,'https://jobs.lever.co/a/1','x','verified',?)", now(), now());
await new Promise(r => server.listen(0, '127.0.0.1', r)); test.after(() => server.close());
const api = async (m, u, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${u}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, ...await r.json() }; };
const every = () => sent.filter(x => x.url.endsWith('/jobs/search')).map(x => x.body), searches = () => every().filter(x => !x.company_name_case_insensitive_or && !x.funding_stage_or);

test('titles become phrases, not loose words', () => {
  const m = (t, s) => new RegExp(TS.titlePattern(t), 'i').test(s);
  assert.ok(m('Product Manager', 'Senior Product Manager, Ads')); assert.ok(!m('Product Manager', 'Product Marketing Manager'));
  assert.ok(m('Director of Product', 'Director, Product')); assert.ok(m('Senior Product Manager', 'Sr. Product Manager')); assert.ok(m('VP of Product', 'Vice President of Product'));
});
test('nothing is requested, and no credit used, by an ordinary search', async () => {
  sent = []; await api('POST', 'search', { titles: ['Product Manager'] }); await api('GET', 'state'); assert.equal(searches().length, 0);
});
test('imports named jobs, joins the employer listing, and labels the poster', async () => {
  sent = []; reply = () => ({ data: [post(1, 'Senior Product Manager', 'Acme'), post(2, 'Product Manager', 'Beta'), post(3, 'Product Manager', 'Nobody', { hiring_team: [] }), post(4, 'Product Manager', 'Blur', { has_blurred_data: true })] });
  const r = await api('POST', 'theirstack', { titles: ['Product Manager'], places: ['Austin'] });
  assert.equal(r.status, 200); assert.deepEqual(r.imported, { problem: null, returned: 4, added: 2, shown: 2 });
  assert.deepEqual(r.results.map(j => j.id).sort(), ['own', 'theirstack-2']);
  const b = r.results.find(j => j.id === 'theirstack-2'); assert.equal(b.contact.relationship, 'job_poster'); assert.equal(b.status, 'unconfirmed'); assert.equal(b.workplace, 'hybrid');
  assert.equal(r.results.find(j => j.id === 'own').contact.name, 'Pat 1');
  const [q] = searches(); assert.equal(q.limit, 25); assert.deepEqual(q.property_exists_and, ['hiring_team']); assert.equal(q.posted_at_max_age_days, 180); assert.deepEqual(q.job_location_or, [{ id: 7 }]);
  assert.ok(!JSON.stringify(all('SELECT data FROM people')).includes('licdn')); // photos are not kept
  assert.equal((await api('GET', 'job?id=own')).people[0].name, 'Pat 1');
});
test('jobs already paid for are not requested again', async () => {
  sent = []; reply = () => ({ data: [] }); await api('POST', 'theirstack', { titles: ['Product Manager'], levels: ['Senior'], places: ['Remote (US)', 'Austin'] });
  const qs = searches(); assert.equal(qs.length, 2); assert.equal(qs[0].limit, 13); assert.equal(qs[1].limit, 25); assert.deepEqual(qs[0].job_id_not, [1, 2, 3, 4]);
  assert.deepEqual(qs[0].workplace_types_or, ['remote']); assert.deepEqual(qs[0].job_country_code_or, ['US']); assert.match(qs[0].job_title_pattern_or[0], /senior/);
});
test('running out of credits and a bad key are explained', async () => {
  reply = () => ({ fail: 402 }); assert.match((await api('POST', 'theirstack', { titles: ['Product Manager'] })).error, /credits have run out/);
  reply = () => ({ fail: 401 }); assert.match((await api('POST', 'theirstack', { titles: ['Product Manager'] })).error, /rejected the API key/);
});
test('public companies are requested first and listed first', async () => {
  big = true; sent = []; setKv('tsSeen', []); reply = b => ({ data: b.company_name_case_insensitive_or ? [post(50, 'Product Manager', 'Google')] : b.funding_stage_or ? [{ ...post(52, 'Product Manager', 'Seedling Labs'), company_object: { name: 'Seedling Labs', funding_stage: 'seed' } }] : [post(51, 'Product Manager', 'Tiny Startup')] });
  const r = await api('POST', 'theirstack', { titles: ['Product Manager'], places: ['Austin'], namedOnly: true });
  const [a, s, b] = every(); assert.ok(s.funding_stage_or.includes('series_b')); assert.ok(!s.funding_stage_or.some(x => /ipo|grant|debt|private_equity/.test(x))); assert.equal(s.limit, 24); assert.ok(a.company_name_case_insensitive_or.includes('Google')); assert.equal(a.limit, 13); assert.equal(b.limit, 23); assert.equal(b.company_name_case_insensitive_or, undefined);
  assert.equal(r.results[0].company, 'Google'); assert.equal(r.results[0].listed, true);
  sent = []; await api('POST', 'theirstack', { titles: ['Product Manager'], listedOnly: true }); assert.equal(every().length, 2);
});
test('S&P 500 names are matched whole', async () => {
  const { isSp500, SP500_NAMES } = await import('../server/sp500.js');
  for (const n of ['Google', 'Meta', 'The Walt Disney Company', 'Teradyne', 'Block', 'Eli Lilly and Company', 'Amazon Web Services (AWS)', 'Ford Motor Company', 'JPMorganChase', 'Coca-Cola', "Lowe's", 'Estée Lauder Companies', 'Okta', 'NVIDIA', 'Palantir', 'Robinhood']) assert.ok(isSp500(n), n);
  for (const n of ['Blockchain Inc', 'Southern', 'GMI Cloud', 'B-Stock', 'Metabase', 'Target Recruiting', 'OpenAI', '']) assert.ok(!isSp500(n), n);
  assert.ok(SP500_NAMES.length > 500);
});
test('listed companies are recognized without mistaking private companies that share a word', async () => {
  const { isListed, LISTED_NAMES } = await import('../server/listed.js');
  for (const n of ['Datadog', 'Lyft', 'Robinhood', 'Coinbase', 'Instacart', 'Google', 'Uber', 'GitLab', 'Spotify', 'SAP']) assert.ok(isListed(n), n);
  for (const n of ['Sierra', 'Mercury', 'Stripe', 'OpenAI', 'Compass', 'Linear', 'Harvey', 'ATA Creativity Global', '', null]) assert.ok(!isListed(n), String(n)); // the last named one is a penny stock
  assert.ok(LISTED_NAMES.length > 3000 && LISTED_NAMES.length < 5000);
});
