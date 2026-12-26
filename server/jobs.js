// Job discovery: employers' own public job feeds (Greenhouse, Lever, Ashby) plus Remotive.
import { all, get, kv, now, run, setKv, tx } from './db.js';
import { placeTest } from './places.js';
import { family, htmlToText, level, norm, payIn, unescapeHtml, levelsFor, seniorPeer } from './text.js';

const NAMES = { gitlab: 'GitLab', mongodb: 'MongoDB', scaleai: 'Scale AI', sofi: 'SoFi', openai: 'OpenAI', newrelic: 'New Relic', pagerduty: 'PagerDuty', sumologic: 'Sumo Logic', elevenlabs: 'ElevenLabs', langchain: 'LangChain', includedhealth: 'Included Health' };
const list = (source, slugs) => slugs.split(' ').map(slug => ({ source, slug, company: NAMES[slug] ?? slug[0].toUpperCase() + slug.slice(1) }));
export const DEFAULT_BOARDS = [
  ...list('greenhouse', 'anthropic stripe figma airbnb databricks coinbase dropbox instacart robinhood reddit discord cloudflare lyft pinterest gitlab datadog twilio mongodb okta elastic asana brex chime sofi gusto affirm block airtable samsara duolingo verkada waymo mixpanel fivetran toast scaleai intercom nuro roblox rubrik celonis collibra dataiku braze workato klaviyo vercel attentive newrelic mercury flexport pagerduty zscaler faire carta lattice sumologic checkr'),
  ...list('ashby', 'openai snowflake notion ramp confluent hightouch zapier airbyte anyscale linear replit plaid writer vanta benchling suno modal baseten elevenlabs decagon perplexity cohere langchain supabase sierra harvey'),
  ...list('lever', 'palantir spotify zoox highspot outreach includedhealth'),
  { source: 'remotive', slug: 'remotive', company: 'Remotive' },
];
const SOURCE_LABEL = { greenhouse: 'Greenhouse (employer feed)', ashby: 'Ashby (employer feed)', lever: 'Lever (employer feed)', remotive: 'Remotive', theirstack: 'TheirStack', web: 'Web search' };
const FRESH_MS = 6 * 36e5;

for (const b of DEFAULT_BOARDS) run('INSERT OR IGNORE INTO boards(id,source,slug,company) VALUES(?,?,?,?)', `${b.source}:${b.slug}`, b.source, b.slug, b.company);

// Title rules can change between versions, so refresh what was derived from cached titles.
tx(() => { for (const r of all('SELECT id,title,family,level FROM jobs')) { const f = family(r.title), l = level(r.title); if (f !== r.family || l !== r.level) run('UPDATE jobs SET family=?, level=? WHERE id=?', f, l, r.id); } });

async function json(url, ms = 45000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'job-discovery-app/0.1' } });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  return r.json();
}
const place = (loc, hint) => /remote/i.test(hint || '') || /\bremote\b/i.test(loc || '') ? 'remote' : /hybrid/i.test(`${hint} ${loc}`) ? 'hybrid' : /on-?site/i.test(hint || '') ? 'onsite' : null;
const iso = d => { const t = new Date(d); return d && !isNaN(t) ? t.toISOString() : null; };
const http = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

const ADAPTERS = {
  async greenhouse(b) {
    const { jobs } = await json(`https://boards-api.greenhouse.io/v1/boards/${b.slug}/jobs`);
    return jobs.map(j => ({ key: j.id, title: j.title, location: j.location?.name, workplace: place(j.location?.name), posted: j.first_published, url: j.absolute_url, company: j.company_name }));
  },
  async ashby(b) {
    const { jobs } = await json(`https://api.ashbyhq.com/posting-api/job-board/${b.slug}?includeCompensation=true`, 90000);
    return jobs.filter(j => j.isListed !== false).map(j => {
      const pay = (j.compensation?.compensationTiers ?? []).flatMap(t => t.components ?? []).filter(c => c.compensationType === 'Salary' && c.interval === '1 YEAR' && c.minValue);
      const same = pay.filter(c => c.currencyCode === pay[0].currencyCode);
      return { key: j.id, title: j.title, location: [...new Set([j.location, ...(j.secondaryLocations ?? []).map(l => l.location)])].filter(Boolean).join(' • '), workplace: place(j.location, j.isRemote && !j.workplaceType ? 'remote' : j.workplaceType), employment: j.employmentType === 'FullTime' ? 'Full-time' : j.employmentType, posted: j.publishedAt, url: j.jobUrl, description: htmlToText(j.descriptionHtml),
        comp: same.length ? { min: Math.min(...same.map(c => c.minValue)), max: Math.max(...same.map(c => c.maxValue ?? c.minValue)), currency: same[0].currencyCode, from: 'employer' } : null };
    });
  },
  async lever(b) {
    const jobs = await json(`https://api.lever.co/v0/postings/${b.slug}?mode=json`);
    return jobs.map(j => ({ key: j.id, title: j.text, location: (j.categories?.allLocations ?? [j.categories?.location]).filter(Boolean).join(' • '), workplace: place(j.categories?.location, j.workplaceType), employment: j.categories?.commitment, posted: j.createdAt, url: j.hostedUrl,
      description: [htmlToText(j.description), ...(j.lists ?? []).map(l => `## ${l.text}\n${htmlToText(l.content)}`), htmlToText(j.additional)].filter(Boolean).join('\n\n'),
      comp: j.salaryRange?.min && /year/.test(j.salaryRange.interval ?? 'year') ? { min: j.salaryRange.min, max: j.salaryRange.max, currency: j.salaryRange.currency, from: 'employer' } : null }));
  },
  async remotive() {
    const { jobs } = await json('https://remotive.com/api/remote-jobs');
    return jobs.map(j => ({ key: j.id, title: j.title, company: j.company_name, location: `Remote - ${j.candidate_required_location || 'unspecified'}`, workplace: 'remote', employment: j.job_type?.replace('_', '-'), posted: j.publication_date, url: j.url, description: htmlToText(j.description) }));
  },
};

export async function syncBoard(b) {
  try {
    const rows = await ADAPTERS[b.source](b);
    const at = now();
    // Only an employer's own feed confirms that a role is open. An aggregator does not.
    const status = b.source === 'remotive' ? 'unconfirmed' : 'verified';
    const company = b.source === 'greenhouse' && b.custom ? rows[0]?.company?.trim() || b.company : b.company;
    tx(() => {
      run("UPDATE jobs SET status='closed' WHERE board=?", b.id);
      for (const j of rows) {
        const url = http(j.url);
        if (!j.title || !url) continue;
        const title = unescapeHtml(j.title).trim();
        run(`INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET company=excluded.company,title=excluded.title,family=excluded.family,level=excluded.level,location=excluded.location,workplace=COALESCE(excluded.workplace,jobs.workplace),employment=COALESCE(excluded.employment,jobs.employment),comp=COALESCE(excluded.comp,jobs.comp),posted_at=excluded.posted_at,url=excluded.url,description=COALESCE(excluded.description,jobs.description),status=excluded.status,verified_at=excluded.verified_at`,
          `${b.source}-${b.slug}-${j.key}`, b.id, b.source, b.source === 'remotive' ? j.company : company, b.slug, title, family(title), level(title), j.location || 'Not stated', j.workplace, j.employment ?? null,
          JSON.stringify(j.comp ?? payIn(j.description) ?? null).replace(/^null$/, '') || null, iso(j.posted), url, j.description ?? null, status, at);
      }
      run('UPDATE boards SET fetched_at=?, error=NULL, jobs=?, company=? WHERE id=?', at, rows.length, company, b.id);
    });
  } catch (e) {
    // Rows from an earlier fetch stay, but they can no longer be called verified.
    run('UPDATE boards SET error=? WHERE id=?', String(e.message).slice(0, 200), b.id);
    run("UPDATE jobs SET status='unconfirmed' WHERE board=? AND status='verified'", b.id);
  }
}

export const sync = { running: false, done: 0, total: 0 };
export async function syncAll(force = false) {
  if (sync.running) return;
  const stale = all('SELECT * FROM boards').filter(b => force || !b.fetched_at || b.error || Date.now() - Date.parse(b.fetched_at) > FRESH_MS);
  Object.assign(sync, { running: true, done: 0, total: stale.length });
  try { await pool(stale, 8, async b => { await syncBoard(b); sync.done++; }); }
  finally { sync.running = false; setKv('lastSync', now()); }
}
export async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => { while (queue.length) await fn(queue.shift()); }));
}

export async function addBoard(input) {
  const s = String(input).trim();
  const m = s.match(/greenhouse\.io\/(?:embed\/job_board\?for=|v1\/boards\/)?([\w-]+)/i) ? ['greenhouse', RegExp.$1] : s.match(/ashbyhq\.com\/(?:posting-api\/job-board\/)?([\w.%-]+)/i) ? ['ashby', RegExp.$1] : s.match(/lever\.co\/(?:v0\/postings\/)?([\w-]+)/i) ? ['lever', RegExp.$1] : null;
  const slug = s.toLowerCase().replace(/[^a-z0-9-]/g, '');
  const tries = m ? [m] : slug && !/[/.]/.test(s) ? ['greenhouse', 'ashby', 'lever'].map(x => [x, slug]) : [];
  for (const [source, id] of tries) {
    const bid = `${source}:${id}`;
    if (get('SELECT 1 x FROM boards WHERE id=?', bid)) return { ...get('SELECT * FROM boards WHERE id=?', bid), existed: true };
    const b = { id: bid, source, slug: id, company: m ? id[0].toUpperCase() + id.slice(1) : s, custom: 1 };
    try { const rows = await ADAPTERS[source](b); if (!rows.length) continue; } catch { continue; }
    run('INSERT INTO boards(id,source,slug,company,custom) VALUES(?,?,?,?,1)', bid, source, id, b.company);
    await syncBoard(b);
    return get('SELECT * FROM boards WHERE id=?', bid);
  }
  return null;
}

export const hydrate = r => r && { ...r, comp: r.comp ? JSON.parse(r.comp) : null, sourceLabel: SOURCE_LABEL[r.source] ?? r.source };
export const job = id => hydrate(get('SELECT * FROM jobs WHERE id=?', id));

/** Greenhouse lists omit descriptions, so fetch them on demand. This also re-checks that the role is still open. */
export async function withDetail(j, recheck = false) {
  if (j.source !== 'greenhouse' || (j.description && !recheck)) return j;
  try {
    const d = await json(`https://boards-api.greenhouse.io/v1/boards/${j.slug}/jobs/${j.id.slice(`greenhouse-${j.slug}-`.length)}?pay_transparency=true`, 15000);
    const description = htmlToText(unescapeHtml(d.content));
    const p = (d.pay_input_ranges ?? []).filter(x => x.min_cents >= 3e6);
    const usd = p.filter(x => x.currency_type === 'USD'), use = usd.length ? usd : p.slice(0, 1);
    const comp = use.length ? { min: Math.min(...use.map(x => x.min_cents)) / 100, max: Math.max(...use.map(x => x.max_cents)) / 100, currency: use[0].currency_type, from: 'employer' } : payIn(description);
    const workplace = j.workplace ?? place('', /\b(hybrid)\b/i.exec(description)?.[1]);
    const at = now();
    run("UPDATE jobs SET description=?, comp=?, workplace=?, status='verified', verified_at=? WHERE id=?", description, comp ? JSON.stringify(comp) : null, workplace, at, j.id);
    return { ...j, description, comp, workplace, status: 'verified', verified_at: at };
  } catch (e) {
    const status = e.status === 404 ? 'closed' : j.status === 'closed' ? 'closed' : 'unconfirmed';
    run('UPDATE jobs SET status=? WHERE id=?', status, j.id);
    return { ...j, status };
  }
}

/** Contract, temporary and freelance work, by the posting's own employment type or a plain statement in the title. */
export const isContract = j => /contract|temporary|fixed|freelance/i.test(j.employment ?? '') || /\b(contractor|contract (role|position|to hire)|contract-to-hire|c2c|corp[- ]to[- ]corp|fixed[- ]term|temporary|freelance)\b|\(contract\)|[-–—,|]\s*contract\s*$/i.test(j.title ?? '');

/** Same role at the same company becomes one result; other locations and sources are kept on it. */
export function dedupe(jobs) {
  const by = new Map();
  for (const j of jobs) {
    const k = `${norm(j.company)}|${norm(j.title)}`, first = by.get(k);
    if (!first) { by.set(k, { ...j, also: [] }); continue; }
    const other = { id: j.id, location: j.location, url: j.url, source: j.sourceLabel };
    if (first.status !== 'verified' && j.status === 'verified') by.set(k, { ...j, also: [...first.also, { id: first.id, location: first.location, url: first.url, source: first.sourceLabel }] });
    else first.also.push(other);
  }
  return [...by.values()];
}

const STOP = new Set(['of', 'the', 'and', 'a', 'in', 'for', 'at']);
export function titleFit(title, fam, lvl, query, anyLevel = false, also = []) {
  const q = query.replace(/\bPM\b/gi, 'Product Manager'), qf = family(q);
  if (qf) {
    if (fam !== qf) return also.includes(lvl) && seniorPeer(q, fam, lvl) ? 1 : 0;
    const asked = level(q), named = asked !== 'Mid';
    const extra = norm(q).split(' ').filter(w => !STOP.has(w) && !/^(senior|staff|principal|director|vp|vice|president|head|lead|group|manager|management|product|engineer|engineering|software|data|scientist|science|program|technical|designer|design|machine|learning|developer|manage)$/.test(w));
    const hits = extra.filter(w => norm(title).split(' ').includes(w)).length;
    return named && lvl !== asked ? anyLevel || also.includes(lvl) ? 1 + hits : 0 : 2 + hits;
  }
  const words = norm(q).split(' ').filter(w => w && !STOP.has(w)), t = norm(title).split(' ');
  return words.length && words.every(w => t.includes(w)) ? 3 : 0;
}

/** Postings older than this are never listed. Postings without a date are kept and shown as undated. */
export const MAX_AGE = 180;
export const oldest = () => new Date(Date.now() - MAX_AGE * 864e5).toISOString();
export function find({ titles = [], levels = [], places = [], company = '', employment = '', workplace = '', days = 0, who = null }) {
  const limit = oldest(), cutoff = days ? new Date(Date.now() - days * 864e5).toISOString() : null;
  const co = norm(company), there = places.map(placeTest), wide = titles.map(t => levelsFor(t, who));
  // An explicit seniority choice wins over the level named in the title.
  const out = [];
  for (const r of all("SELECT id,board,source,company,slug,title,family,level,location,workplace,employment,comp,posted_at,url,status,verified_at,description IS NOT NULL AS has_text FROM jobs WHERE status!='closed'")) {
    const fit = titles.length ? Math.max(...titles.map((t, i) => titleFit(r.title, r.family, r.level, t, levels.length > 0, wide[i]))) : 1;
    if (!fit) continue;
    if (levels.length && !levels.includes(r.level)) continue;
    if (places.length && !there.some(t => t(r))) continue;
    if (co && !norm(r.company).includes(co)) continue;
    if (r.posted_at && r.posted_at < limit) continue;
    if (cutoff && !(r.posted_at >= cutoff)) continue;
    if (workplace && r.workplace !== workplace) continue;
    if (employment && r.employment && !norm(r.employment).includes(norm(employment))) continue;
    out.push({ ...hydrate(r), fit });
  }
  return dedupe(out.sort((a, b) => b.fit - a.fit || (b.posted_at ?? '').localeCompare(a.posted_at ?? '')));
}
export const lastSync = () => kv('lastSync');
