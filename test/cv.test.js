process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1'; process.env.PORT = '4997';
for (const k of ['GOOGLE_CLIENT_ID', 'LINKEDIN_CLIENT_ID', 'ANTHROPIC_API_KEY', 'THEIRSTACK_API_KEY', 'SERPER_API_KEY', 'RESEND_API_KEY', 'APP_URL']) process.env[k] = '';
import test from 'node:test';
import assert from 'node:assert/strict';
const CV = await import('../server/cv.js'), { readResume } = await import('../server/profile.js'), ai = await import('../server/ai.js'), { setKv, run, now } = await import('../server/db.js'), { server } = await import('../server/index.js');
await new Promise(r => server.listen(4997, '127.0.0.1', r)); test.after(() => server.close());
const TEXT = `Jane Doe\nAustin, TX | 512-555-0100 | jane@example.com\nSenior Product Manager\nAcme Corp, Austin, TX\nJan 2020 - Present\n• Led launch of the billing platform, raising revenue 25% to $4M\n• Ran SQL analysis for 12 teams\nProduct Manager\nBeta Inc\n2016 - 2019\n• Shipped mobile app to 30,000 users\nEducation\nBS Computer Science, University of Texas, 2015\nSkills: SQL, Roadmapping`;
const role = (o = {}) => ({ title: 'Senior Product Manager', company: 'Acme Corp', location: 'Austin, TX', dates: 'Jan 2020 - Present', bullets: [{ text: 'Raised revenue 25% to $4M by launching the billing platform', source: 'Led launch of the billing platform, raising revenue 25% to $4M' }], ...o });
const draft = (o = {}) => ({ name: 'Jane Doe', contact: ['Austin, TX', '512-555-0100', 'jane@example.com'], summary: 'Product manager who launches billing platforms.', skills: ['SQL', 'Roadmapping'], roles: [role(), role({ title: 'Product Manager', company: 'Beta Inc', location: '', dates: '2016 - 2019', bullets: [{ text: 'Shipped mobile app to 30,000 users', source: 'Shipped mobile app to 30,000 users' }] })], projects: [], education: ['BS Computer Science, University of Texas, 2015'], certifications: [], ...o });

test('invented facts never reach the resume', () => {
  const own = 'Ran SQL analysis for 12 teams', { cv, notes } = CV.vet(draft({ contact: ['jane@example.com', 'jane@fake.com'], skills: ['SQL', 'Kubernetes', 'SQL'], certifications: ['PMP, 2021'], summary: 'Product manager. She ships products. Grew sales 900%.',
    roles: [role({ bullets: [{ text: 'Ran SQL analysis for 40 teams', source: own }, { text: 'Ran Tableau and SQL analysis for 12 teams', source: own }, { text: 'Won an award', source: 'Won an award' }] }), role({ company: 'Google' }), role({ title: 'VP of Product' })] }), TEXT, { roles: [{ company: 'Acme Corp' }, { company: 'Beta Inc' }] });
  assert.deepEqual(cv.contact, ['jane@example.com']); assert.deepEqual(cv.skills, ['SQL']); assert.deepEqual(cv.certifications, []); assert.equal(cv.summary, 'Product manager.');
  assert.equal(cv.roles.length, 1); assert.deepEqual(cv.roles[0].bullets, [own]); assert.match(notes.join(' '), /Beta Inc/); assert.match(notes.join(' '), /3 lines went beyond/);
});
test('a true resume passes unchanged', () => { const { cv, notes } = CV.vet(draft(), TEXT, {}); assert.deepEqual(notes, []); assert.equal(cv.roles[0].bullets[0], 'Raised revenue 25% to $4M by launching the billing platform'); assert.equal(cv.education.length, 1); });
test('projects may be reworded but not embellished', () => {
  const source = 'Shipped mobile app to 30,000 users', { cv, notes } = CV.vet(draft({ projects: [{ name: 'Mobile app', text: 'Delivered to 30,000 people', source }, { name: 'Beta Inc', text: 'Delivered to 90,000 people', source }, { name: 'Moon Lander', text: 'Landed', source }] }), TEXT, {});
  assert.deepEqual(cv.projects, ['Mobile app: Delivered to 30,000 people', `Beta Inc: ${source}`]); assert.match(notes.join(' '), /A project line was left out/);
});
test('broken lines, repeats and odd separators are cleaned up', () => {
  const text = `${TEXT}\nLed two teams (8 engineers, a PMO lead, and shared\nUX support), partnering with sales.\nOwned strategy for a data platform used by 500+ people.\nOwned strategy and roadmap for a data platform used by 500+ people.`, b = (t, source = t) => ({ text: t, source });
  const { cv } = CV.vet(draft({ contact: ['Austin, TX │ jane@example.com'], skills: ['Roadmapping, SQL', 'sql'], roles: [role({ bullets: [b('Led 9 teams', 'Led two teams (8 engineers, a PMO lead, and shared'), b('Owned strategy for a data platform used by 500+ people.'), b('Owned strategy and roadmap for a data platform used by 500+ people.')] })] }), text, {});
  assert.deepEqual(cv.contact, ['Austin, TX', 'jane@example.com']); assert.deepEqual(cv.skills, ['Roadmapping', 'SQL']);
  assert.deepEqual(cv.roles[0].bullets, ['Led two teams (8 engineers, a PMO lead, and shared UX support), partnering with sales.', 'Owned strategy and roadmap for a data platform used by 500+ people.']);
});
test('a long resume is cut to the chosen length, keeping every job', () => {
  const long = { ...draft(), roles: Array.from({ length: 7 }, (_, i) => ({ title: 'Product Manager', company: `Company ${i}`, location: 'Austin, TX', dates: '2016 - 2019', bullets: Array.from({ length: 9 }, (_, n) => `Point ${n} ${'delivered measurable customer value across teams '.repeat(3)}`) })) };
  for (const pages of [1, 2]) { const f = CV.fit(long, pages); assert.ok(CV.pagesOf(f.cv, f.size).used <= pages); assert.equal(f.cv.roles.length, 7); assert.ok(f.cut > 0); assert.ok(f.cv.roles[0].bullets.length >= f.cv.roles[6].bullets.length); assert.ok(CV.pagesOf(f.cv, f.size).used > pages - 0.12); }
  assert.equal(CV.fit(draft(), 1).size, 11);
});
test('both files can be read back as plain text in the right order', async () => {
  const cv = { ...draft(), roles: draft().roles.map(r => ({ ...r, bullets: r.bullets.map(b => b.text) })), name: 'José Łuk & Co' };
  for (const [name, buf] of [['a.pdf', await CV.pdf({ ...cv, name: 'José Doe & Co' }, 11)], ['a.docx', await CV.docx(cv, 11)]]) {
    const t = await readResume(name, buf), order = ['José', 'jane@example.com', 'Summary', 'Skills', 'Experience', 'Senior Product Manager', 'Jan 2020', 'Acme Corp', 'Raised revenue 25%', 'Beta Inc', 'Education', 'University of Texas'].map(x => t.indexOf(x));
    assert.ok(order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), `${name} ${order}`);
  }
  await assert.rejects(CV.pdf({ ...cv, name: '山田' }, 11), /Word file/);
});
test('the resume is built, kept, downloaded, and deleted with the original', async () => {
  const api = (m, p, b) => fetch('http://localhost:4997/api/' + p, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) });
  assert.equal((await api('POST', 'cv', { pages: 1 })).status, 409);
  setKv('resume', { name: 'r.pdf', text: TEXT }); setKv('profile', { name: 'Jane Doe', roles: [], skills: [], domains: [], achievements: [], leadership: [], strengths: [], prefs: { titles: [], locations: [], companies: [] } });
  run("INSERT INTO jobs VALUES('j','lever:t','lever','Zed Co','t','PM','Product Management','Mid','Austin, TX',NULL,NULL,NULL,?,'https://jobs.lever.co/t/1','Needs SQL and Tableau','verified',?)", now(), now());
  let sent; ai.setClient({ beta: { messages: { parse: async q => { sent = q; return { stop_reason: 'end_turn', parsed_output: draft() }; } } } });
  const r = await (await api('POST', 'cv', { pages: 1, jobId: 'j' })).json(); assert.equal(r.cv.pages, 1); assert.deepEqual(r.cv.missing, ['Tableau']); assert.match(sent.messages[0].content, /Zed Co/);
  assert.equal((await (await api('GET', 'cv?pages=2&job=j')).json()).cv, null); assert.ok((await (await api('GET', 'cv?pages=1&job=j')).json()).cv);
  const f = await api('GET', 'cv/file?type=docx&pages=1&job=j'); assert.match(f.headers.get('content-disposition'), /"Jane_Doe_Resume_Zed_Co\.docx"/); assert.equal(Buffer.from(await f.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  await api('DELETE', 'profile'); assert.equal((await api('GET', 'cv/file?type=pdf&pages=1&job=j')).status, 404);
});
