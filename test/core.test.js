process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
const T = await import('../server/text.js'), S = await import('../server/score.js'), A = await import('../server/ai.js'), P = await import('../server/profile.js'), J = await import('../server/jobs.js'), C = await import('../server/contacts.js');

test('title parsing', () => {
  for (const [t, f, l] of [['Director, Product Management - AI', 'Product Management', 'Director'], ['Sr. Director, Product Management (AI)', 'Product Management', 'Director'], ['Staff Product Manager', 'Product Management', 'Staff'], ['VP of Engineering', 'Engineering Management', 'VP'], ['Principal Software Engineer', 'Software Engineering', 'Principal'], ['Senior Product Designer', 'Product Design', 'Senior'], ['Senior Product Marketing Manager', 'Product Marketing', 'Senior'], ['Regional Director, Cloud Product Line Sales', 'Sales', 'Director'], ['Data Scientist', 'Data Science', 'Mid'], ['Director, Product PR', null, 'Director'], ['Senior Director, Product and Brand Communications', null, 'Director'], ['Director of Product, Mortgage', 'Product Management', 'Director'], ['Head of Product', 'Product Management', 'VP'], ['Director, Data & AI Product Management', 'Product Management', 'Director']]) { assert.equal(T.family(t), f, t); assert.equal(T.level(t), l, t); }
});
test('search matches role and level', () => {
  const fit = (t, q) => J.titleFit(t, T.family(t), T.level(t), q);
  assert.ok(fit('Director, Product Management', 'Director of Product'));
  assert.equal(fit('Senior Product Manager', 'Director of Product'), 0);
  assert.ok(fit('Senior Product Manager, AI', 'Product Manager'));
  assert.ok(J.titleFit('Senior Product Manager', 'Product Management', 'Senior', 'Director of Product', true));
  assert.ok(fit('Staff Software Engineer, APIs', 'Staff Engineer'));
  assert.ok(fit('Product Manager, AI', 'AI Product Manager') > fit('Product Manager, Ads', 'AI Product Manager'));
});
test('places', () => {
  assert.ok(T.matchesPlace({ location: 'San Mateo, CA' }, 'Bay Area'));
  assert.ok(!T.matchesPlace({ location: 'Remote - India', workplace: 'remote' }, 'Remote (US)'));
  assert.ok(!T.matchesPlace({ location: 'Canada - Remote (ON, AB, BC, or NS Only)', workplace: 'remote' }, 'Remote (US)'));
  assert.ok(T.matchesPlace({ location: 'Remote within Canada or United States', workplace: 'remote' }, 'Remote (US)'));
});
test('pay, years and reporting line', () => {
  assert.deepEqual(T.payIn('Base: $252,950-$295,100 a year'), { min: 252950, max: 295100, currency: 'USD', from: 'description' });
  assert.equal(T.payIn('between $180k and $220k').max, 220000);
  assert.equal(T.payIn('$10-$20 gift card'), null);
  assert.equal(T.yearsRequired('8+ years of product management experience'), 8);
  assert.equal(T.reportingLine('This role reports to the VP of Product and is remote.').title, 'VP of Product');
  assert.equal(T.reportingLine('You will report to work daily.'), null);
  assert.equal(T.reportingLine('A key role, reporting to the VP, Legal').title, 'VP, Legal');
  assert.equal(T.reportingLine('Reporting to the Head of Procurement, you will build').title, 'Head of Procurement');
});
test('HTML is reduced to text', () => assert.equal(T.htmlToText('<p>Hi &amp; bye</p><script>x()</script><ul><li>One</li></ul>'), 'Hi & bye\n\n- One'));

const RESUME = `Jordan Rivera
jordan@example.com
EXPERIENCE
Director, Product Management | Northwind Data
Jan 2021 - Present
- Led a data platform across 7 business units, delivering $10M+ annual impact with Snowflake and Salesforce
- Managed a team of 6 product managers and owned product strategy and roadmap
- Launched generative AI and agentic workflows used by 1,200 users, cutting review time 40%
Senior Product Manager | Contoso Analytics
Mar 2016 - Dec 2020
- Grew B2B SaaS analytics adoption by 35% through experimentation and customer research
EDUCATION
MBA, State University 2014 - 2016`;
const p = { ...P.ruleProfile(RESUME, new Date(2026, 11, 1)), prefs: { ...P.emptyPrefs(), locations: ['Remote (US)'] } };
test('resume rules', () => {
  assert.equal(p.name, 'Jordan Rivera'); assert.equal(p.level, 'Director'); assert.equal(p.family, 'Product Management');
  assert.equal(p.roles.length, 2); assert.equal(p.roles[0].company, 'Northwind Data'); assert.equal(p.years, 11); assert.equal(p.achievements.length, 3);
});
const jd = 'About us: enterprise SaaS data platform\n\n## Requirements\n- 8+ years of product management experience\n- Product strategy and roadmap ownership\n- Snowflake, SQL, analytics\n- Generative AI products\n- Stakeholder management';
const job = (o = {}) => ({ id: 'x', company: 'Acme', title: 'Director, Product Management', family: 'Product Management', level: 'Director', location: 'Remote - US', workplace: 'remote', comp: null, description: jd, ...o });
test('scoring is ordered and not inflated', () => {
  const a = S.score(p, job()), b = S.score(p, job({ level: 'Senior' })), c = S.score(p, job({ title: 'Staff Software Engineer', family: 'Software Engineering', level: 'Staff' }));
  assert.ok(a.score > b.score && b.score > c.score, `${a.score} ${b.score} ${c.score}`);
  assert.ok(a.score < 100 && a.score >= 65); assert.ok(c.score <= 44);
  assert.ok(a.missing.includes('Pay range')); assert.ok(a.gaps.some(g => /SQL/.test(g.text)));
});
test('weights change the total', () => {
  const f = S.score(p, job()).factors, only = k => Object.fromEntries(Object.keys(S.DEFAULT_WEIGHTS).map(x => [x, x === k ? 1 : 0]));
  assert.equal(S.total(f, only('skills')), f.skills.score); assert.equal(Object.values(S.DEFAULT_WEIGHTS).reduce((a, b) => a + b), 100);
});
test('sponsorship refusal is flagged', () => assert.ok(S.score({ ...p, prefs: { ...p.prefs, sponsorship: true } }, job({ description: jd + '\nWe are unable to sponsor visas.' })).gaps.some(g => /sponsor/i.test(g.label))));
test('duplicates collapse and prefer the verified posting', () => {
  const r = J.dedupe([job({ id: 'a', status: 'unconfirmed', sourceLabel: 'Remotive' }), job({ id: 'b', status: 'verified', title: 'Director, Product  Management', sourceLabel: 'Greenhouse' })]);
  assert.equal(r.length, 1); assert.equal(r[0].id, 'b'); assert.equal(r[0].also[0].id, 'a');
});

const src = new Map([['https://www.linkedin.com/in/ana-real', 'Ana'], ['https://acme.com/blog/hiring', 'Hiring']].map(([url, title]) => [A.cleanUrl(url), { url, title }]));
const person = o => ({ name: 'Ana Real', title: 'VP Product', company: 'Acme', team: null, linkedinUrl: 'https://linkedin.com/in/ana-real/?trk=x', relationship: 'confirmed_hiring_manager', confidence: 'High', why: '', evidence: [{ url: 'https://acme.com/blog/hiring', claim: 'x', statesHiringForThisRole: false }], posts: [{ url: 'https://www.linkedin.com/posts/made-up', date: null, kind: 'linkedin_post', summary: '', relevance: '', starter: '' }], ...o });
test('invented links and unsupported claims are removed', () => {
  const r = A.vetPeople({ summary: '', people: [person(), person({ name: 'Nobody', evidence: [{ url: 'https://fake.example/x', claim: '', statesHiringForThisRole: true }] })] }, src);
  assert.equal(r.people.length, 1); assert.equal(r.dropped, 1);
  const [a] = r.people; assert.equal(a.relationship, 'likely_decision_maker'); assert.equal(a.confidence, 'Medium'); assert.equal(a.posts.length, 0); assert.equal(a.linkedinUrl, 'https://www.linkedin.com/in/ana-real');
});
test('an email pattern alone is not an identity', () => {
  const r = A.vetEmail({ found: true, name: 'Ana Real', title: null, company: 'Acme', companySummary: null, linkedinUrl: null, confidence: 'High', explanation: '', evidence: [{ url: 'https://acme.com/blog/hiring', claim: '', showsThisEmail: false }] }, src, '');
  assert.equal(r.found, false); assert.equal(r.name, null);
  assert.equal(C.emailBasics('a@gmail.com').personal, true); assert.throws(() => C.emailBasics('nope'));
});
test('AI services send the expected requests', async () => {
  const calls = [], reply = { summary: 's', people: [person({ evidence: [{ url: 'https://acme.com/blog/hiring', claim: 'c', statesHiringForThisRole: true }] })] };
  A.setClient({ beta: { messages: {
    stream: q => { calls.push(structuredClone(q)); return { finalMessage: async () => calls.length === 1 ? { stop_reason: 'pause_turn', container: { id: 'c1' }, content: [{ type: 'web_search_tool_result', content: [{ url: 'https://acme.com/blog/hiring', title: 'Hiring' }] }] } : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'notes' }] } }; },
    parse: async q => { calls.push(q); return { stop_reason: 'end_turn', parsed_output: reply }; } } } });
  const r = await A.findPeople(job());
  assert.equal(calls.length, 3); assert.equal(calls[1].container, 'c1'); assert.equal(calls[1].messages.length, 2);
  assert.equal(r.people[0].relationship, 'confirmed_hiring_manager'); assert.equal(r.people[0].linkedinUrl, null);
  assert.equal(calls[2].output_config.format.type, 'json_schema');
});
test('template outreach uses only profile facts', () => {
  const o = C.templateOutreach(p, job(), { name: 'Ana Real', relationship: 'likely_decision_maker', posts: [] });
  assert.ok(o.connection.length <= 300); assert.match(o.emailBody, /\$10M\+/); assert.doesNotMatch(o.message, /you are hiring/);
});
