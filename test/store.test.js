// Two separate copies of the app share one real Postgres engine running supabase/schema.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import JSZip from 'jszip';

if (process.argv[2] === 'copy') {
  // One online copy. Its requests to Supabase go to the test's Postgres instead.
  const store = await import('../server/store.js'), { run, now } = await import('../server/db.js'), J = await import('../server/jobs.js');
  store.setFetch((url, o) => fetch(process.env.PG_AT + new URL(url).pathname, o)); run('DELETE FROM boards');
  for (let i = 1; i <= 9; i++) run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t',?,'Product Management','Mid','Austin, TX',NULL,'Full-time',NULL,?,?,'x','verified',?)", `j${i}`, `Co ${i}`, `Product Manager ${i}`, now(), `https://jobs.lever.co/t/${i}`, now());
  const auth = await import('../server/auth.js'), { handle } = await import('../server/index.js'), plan = await import('../server/plan.js');
  const s = http.createServer((q, r) => { if (q.url.startsWith('/take/')) return void store.alone('month:local', () => plan.take('email', [q.url.slice(6)])).then(x => r.end(JSON.stringify(x)), e => { r.statusCode = 500; r.end(e.message); }); if (q.url !== '/spend') return handle(q, r); (async () => { await store.pull(); run("INSERT INTO usage VALUES('u','d','jobs',1) ON CONFLICT(user_id,day,kind) DO UPDATE SET n=n+1"); await store.push(); r.end('ok'); })(); });
  s.listen(0, '127.0.0.1', () => process.send(s.address().port));
} else {
  const pg = new PGlite(); await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;'); await pg.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  let down = false; const kids = [];
  const ARGS = { app_pull: ['since'], app_push: ['changes'], app_lock: ['lock_name', 'lock_holder'], app_unlock: ['lock_name', 'lock_holder'] };
  const db = http.createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c; const fn = q.url.split('/').pop(), a = JSON.parse(b);
    if (down || q.headers.apikey !== 'sb_secret_test') { r.writeHead(down ? 503 : 401); return r.end('no'); }
    try { const x = await pg.query(`SELECT public.${fn}(${ARGS[fn].map((n, i) => `$${i + 1}`)}) v`, ARGS[fn].map(n => a[n])); r.end(JSON.stringify(x.rows[0].v || null) ?? ''); } catch (e) { console.error(fn, e.message); r.writeHead(400); r.end(e.message); }
  });
  db.listen(0, '127.0.0.1'); await once(db, 'listening');
  const copy = async (extra = {}) => {
    const env = { ...process.env, WARMPATH_DB: ':memory:', VERCEL: '1', SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test', PG_AT: `http://127.0.0.1:${db.address().port}`, ...extra };
    for (const k of ['PREMIUM', 'PREMIUM_EMAILS', 'ANTHROPIC_API_KEY', 'THEIRSTACK_API_KEY', 'SERPER_API_KEY', 'GOOGLE_CLIENT_ID', 'LINKEDIN_CLIENT_ID', 'NODE_TEST_CONTEXT']) delete env[k];
    const p = spawn(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), 'copy'], { env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }); let err = ''; p.stderr.on('data', d => err += d); kids.push(p);
    const [port] = await Promise.race([once(p, 'message'), once(p, 'exit').then(() => { throw new Error(err); })]);
    return { stop: () => { p.kill(); return once(p, 'exit'); }, log: () => err, api: async (m, path, body, type = 'application/json') => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: m, headers: { 'content-type': type }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)) }); const t = await r.text(); try { return { status: r.status, ...JSON.parse(t) }; } catch { return { status: r.status, t }; } } };
  };
  test.after(() => { kids.forEach(k => k.kill()); db.close(); db.closeAllConnections(); return pg.close(); });
  const rows = async t => (await pg.query('SELECT * FROM public.app_rows WHERE tbl=$1 AND data IS NOT NULL', [t])).rows;
  const find = c => c.api('POST', '/api/search', { titles: ['Product Manager'], everything: true });
  const zip = new JSZip(); // a small Word file
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${['Jane Doe', 'Product Manager', 'jane@example.com', 'Experience', 'Product Manager, Acme, 2018 - 2024', 'Led the payments roadmap and grew revenue 30% in one year.', 'Launched three products with engineering, design and sales teams.', 'Skills: SQL, Roadmapping, Analytics, Experimentation'].map(t => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  const resume = await zip.generateAsync({ type: 'nodebuffer' }), DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  let a, b, seen;

  test('a resume, draft and unlocked jobs survive a restart and reach a second copy', async () => {
    a = await copy(); const up = await a.api('POST', '/api/resume?name=jane.docx', resume, DOCX); assert.equal(up.status, 200, JSON.stringify(up) + a.log());
    seen = (await find(a)).results.map(j => j.id).sort(); assert.equal(seen.length, 3);
    assert.equal((await a.api('POST', '/api/outreach', { jobId: seen[0], personId: null, ai: false })).status, 200);
    assert.equal((await rows('jobs')).length, 0); await a.stop();
    [a, b] = await Promise.all([copy(), copy()]);
    for (const c of [a, b]) { const s = await c.api('GET', '/api/state'); assert.equal(s.resumeName, 'jane.docx'); assert.ok(s.resumeName && s.profile); assert.equal(s.lasting, true); assert.equal(s.plan.left, 0); assert.deepEqual((await find(c)).results.map(j => j.id).sort(), seen); assert.equal((await c.api('GET', `/api/job?id=${seen[0]}`)).outreach.length, 1); }
  });
  test('two copies searching at once still unlock only 3 jobs a day', async () => {
    await pg.query("UPDATE public.app_rows SET data=NULL, rev=nextval('public.app_rev') WHERE tbl='unlocked'");
    await Promise.all([find(a), find(b), find(a), find(b)]); assert.equal((await rows('unlocked')).length, 3);
  });
  test('two copies at once still allow only 3 work emails a month', async () => {
    const all6 = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).api('GET', `/take/p${i}`)));
    assert.equal(all6.flatMap(x => x.ok).length, 3); assert.equal((await rows('monthly')).length, 3);
    for (const c of [a, b]) assert.equal((await c.api('GET', '/api/state')).plan.emails.left, 0);
  });
  test('daily counts from two copies add up', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).api('GET', '/spend')));
    assert.equal((await rows('usage')).find(r => r.data.user_id === 'u').data.n, 10);
  });
  test('removing the resume removes it from the lasting copy and the other copy', async () => {
    assert.equal((await a.api('DELETE', '/api/profile')).status, 200);
    assert.ok(!(await rows('kv')).some(r => /resume|profile/.test(r.id))); assert.equal((await b.api('GET', '/api/state')).resumeName, null);
  });
  test('when the database is down, nothing pretends to be saved', async () => {
    down = true; const r = await a.api('POST', '/api/resume?name=jane.docx', resume, DOCX); assert.equal(r.status, 503); assert.match(r.error, /database/); down = false;
    assert.equal((await a.api('GET', '/api/state')).status, 200);
    const wrong = await copy({ SUPABASE_SECRET_KEY: 'sb_publishable_x' }); assert.equal((await wrong.api('GET', '/api/state')).status, 503);
  });
  test('public keys can reach nothing', async () => {
    for (const role of ['anon', 'authenticated']) for (const q of ['SELECT * FROM public.app_rows', 'SELECT public.app_pull(0)', "SELECT public.app_push('[]')", "SELECT public.app_lock('a','b')"]) { await pg.exec(`SET ROLE ${role}`); await assert.rejects(pg.query(q), /permission denied/); await pg.exec('RESET ROLE'); }
    await pg.exec('SET ROLE service_role'); await pg.query("SELECT public.app_push('[{\"t\":\"kv\",\"k\":\"[\\\"x\\\"]\",\"d\":{\"k\":\"x\",\"v\":\"1\"}}]')"); await pg.query('SELECT public.app_pull(0)'); await pg.query("SELECT public.app_lock('a','b')"); await pg.query("SELECT public.app_unlock('a','b')"); await pg.exec('RESET ROLE');
  });
}
