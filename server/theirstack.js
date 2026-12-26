// TheirStack: job postings that name the person who posted them. Each job returned costs one TheirStack credit.
import { all, get, kv, now, run, setKv, tx, newId } from './db.js';
import { MAX_AGE, oldest } from './jobs.js';
import { isStage, learn, STAGES } from './funded.js';
import { LISTED_NAMES } from './listed.js';
import { resolve, STATES } from './places.js';
import { family, level, norm, titlesFor } from './text.js';

const API = 'https://api.theirstack.com';
// New jobs requested per search. 25 is the free plan's limit per page; JOBS_PER_SEARCH in .env can lower it.
export const PER_IMPORT = Math.min(25, Math.max(1, Math.floor(+process.env.JOBS_PER_SEARCH) || (process.env.VERCEL ? 3 : 25)));
let send = (...a) => fetch(...a), state = { at: 0 };
export function setFetch(f) { send = f; state = { at: 0 }; } // for tests
const key = () => process.env.THEIRSTACK_API_KEY?.trim();
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

async function call(path, body) {
  if (!key()) throw fail('Connect TheirStack to use this. See Settings.', 409);
  let r;
  try { r = await send(API + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key()}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(45000) }); }
  catch { throw fail('TheirStack could not be reached.'); }
  if (r.ok) return r.json();
  const why = await r.json().then(d => d.error?.title, () => null);
  throw r.status === 401 || r.status === 403 ? fail('TheirStack rejected the API key. Check it in the .env file.', 401) : r.status === 402 ? fail('Your TheirStack credits have run out.', 402) : r.status === 429 ? fail('TheirStack asked us to slow down. Try again in a minute.', 429) : fail(`TheirStack returned an error (${r.status}${why ? `: ${String(why).slice(0, 150)}` : ''}).`);
}

/** Connection state and credits left. Checking the balance is free. */
export async function status() {
  if (!key()) return { ok: false, reason: 'No TheirStack key was found.' };
  if (Date.now() - state.at < (state.ok ? 6e5 : 2e4)) return state;
  try { const c = await call('/v1/billing/credit-balance'); state = { ok: true, credits: c.credits_left, at: Date.now() }; }
  catch (e) { state = { ok: false, reason: e.message, at: Date.now() }; }
  return state;
}

const FILLER = new Set(['of', 'the', 'and', 'a', 'in', 'for', 'at']);
const WORDS = { senior: '(senior|sr\\.?)', sr: '(senior|sr\\.?)', vp: '(vp|vice president)' };
/** Matches the words in order with only punctuation or "of" between them, so "product manager" skips "product marketing manager". */
export function titlePattern(title) {
  const words = title.replace(/\bPM\b/g, 'Product Manager').split(/[\s,/–—-]+/).filter(w => w && !FILLER.has(w.toLowerCase())).map(w => WORDS[w.toLowerCase().replace(/\.$/, '')] ?? w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return words.length ? `\\b${words.join('[\\s,/-]+(of\\s+|the\\s+)*')}\\b` : null;
}
const AREA = { 'bay area': ['San Francisco', 'San Jose', 'Oakland', 'Palo Alto', 'Mountain View', 'Santa Clara', 'Sunnyvale', 'Cupertino', 'Menlo Park', 'Redwood City', 'San Mateo', 'South San Francisco', 'Fremont', 'Foster City', 'Pleasanton'], 'new york': ['New York City'] };
async function locationIds(typed) {
  const p = resolve(typed), place = p.label, saved = kv('tsPlaces3', {}), k = place.toLowerCase(); if (saved[k]) return saved[k];
  const ids = [], us = p.kind !== 'text', look = (name, n) => call(`/v0/catalog/locations?limit=${n}&name=${encodeURIComponent(name)}${us ? '&country_code=US' : ''}`);
  if (p.kind === 'state' || p.kind === 'city' && p.state) {
    const hits = await look(p.kind === 'state' ? STATES[p.state] : p.name, 25), there = hits.filter(h => h.admin1_name === STATES[p.state]);
    const hit = p.kind === 'state' ? hits.find(h => h.feature_code === 'ADM1' && h.name === STATES[p.state]) : there.find(h => h.feature_name === 'city' && h.name.toLowerCase() === p.name.toLowerCase()) ?? there.find(h => h.feature_name === 'city');
    if (hit?.id) ids.push(hit.id);
  } else for (const name of AREA[k] ?? [p.name ?? place]) { const [hit] = await look(name, 1); if (hit?.id) ids.push(hit.id); }
  if (!ids.length) throw fail(`TheirStack does not know the location "${place}". Try a larger city nearby.`, 400);
  setKv('tsPlaces3', { ...kv('tsPlaces3', {}), [k]: ids }); return ids;
}
/** With several cities, one that TheirStack does not know is skipped. */
async function allIds(cities) {
  const r = await Promise.allSettled(cities.map(locationIds)), ids = [...new Set(r.flatMap(x => x.value ?? []))];
  if (!ids.length) throw r[0].reason; return ids.map(id => ({ id }));
}
/** Remote and city choices cannot share one request, so each kind gets its own. */
async function requests(q) {
  const remote = q.places.filter(p => /^remote/i.test(p)), cities = q.places.filter(p => !/^remote/i.test(p) && resolve(p).kind !== 'any'), out = [];
  if (remote.length) out.push({ workplace_types_or: ['remote'], ...(!remote.some(p => /anywhere/i.test(p)) && { job_country_code_or: ['US'] }) });
  if (cities.length) out.push({ job_location_or: await allIds(cities) });
  if (!out.length) out.push({});
  const mode = { remote: 'remote', hybrid: 'hybrid', onsite: 'on_site' }[q.workplace];
  return mode ? out.filter(r => !r.workplace_types_or || mode === 'remote').map(r => ({ ...r, workplace_types_or: [mode] })) : out;
}

const web = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const linkedin = u => { const x = web(u); return x && /^https:\/\/([a-z]+\.)?linkedin\.com\/in\//i.test(x) ? x : null; };
const bare = u => { const x = web(u); return x && x.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/(apply|application)?\/*$/, '').toLowerCase(); };
export const markdown = s => (s ?? '').split('\n').map(l => l.replace(/^\s*[*•+-]\s+/, '- ').replace(/^\s*#+\s*/, '## ').replace(/\*\*|__/g, '').replace(/\\([-*_.#+()[\]&!])/g, '$1').trimEnd()).join('\n').trim();

/** Fetches up to 25 new postings that name someone, and stores them with that person. Returns the ids now holding a contact. */
export async function importJobs(q) {
  // A chosen seniority goes into the title search, so credits are not spent on levels that would be filtered out.
  const lvl = q.levels.length === 1 && /^(Senior|Staff|Principal)$/.test(q.levels[0]) ? q.levels[0] : null;
  const patterns = [...q.titles, ...(q.levels.length ? [] : q.titles.flatMap(t => titlesFor(t, q.who)))].map(t => titlePattern(lvl && level(t) === 'Mid' ? `${lvl} ${t}` : t)).filter(Boolean);
  if (!patterns.length) throw fail('Enter a role to search for.', 400);
  const seen = kv('tsSeen', []), groups = await requests(q);
  if (!groups.length) throw fail('A remote location and a hybrid or on-site arrangement cannot both apply. Change one of them.', 400);
  // Public companies get half, then VC-funded startups. Other employers fill what is left, unless only the first two are wanted.
  const passes = q.company ? [{}] : [{ company_name_case_insensitive_or: LISTED_NAMES }, { funding_stage_or: STAGES }, ...(q.listedOnly ? [] : [{}])];
  const rows = []; let problem = null, left = PER_IMPORT;
  fetching: for (const [n, who] of passes.entries()) {
    let share = passes.length > 1 && !n ? Math.ceil(left / 2) : left;
    for (const [i, g] of groups.entries()) {
      const limit = Math.ceil(share / (groups.length - i)); if (!left) break fetching; if (!limit) break;
      let r;
      try { r = await call('/v1/jobs/search', { page: 0, limit, job_title_pattern_or: patterns, posted_at_max_age_days: Math.min(q.days || MAX_AGE, MAX_AGE), is_closed: false, property_exists_and: ['hiring_team'], ...who, ...(q.company && { company_name_partial_match_or: [q.company] }), job_id_not: [...seen, ...rows.map(x => x.id)].slice(-2000), ...g }); }
      // Keep what was already paid for if a later request fails.
      catch (e) { if (!rows.length) throw e; problem = e.message; break fetching; }
      rows.push(...(r.data ?? [])); share = Math.max(0, share - (r.data?.length ?? 0)); left = Math.max(0, PER_IMPORT - rows.length);
    }
  }
  state.at = 0; // the balance has changed
  learn(rows.filter(j => isStage(j.company_object?.funding_stage)).map(j => j.company_object?.name ?? j.company ?? ''));
  const ids = [], at = now(), agencies = new Set(kv('agencies', []));
  tx(() => {
    for (const j of rows) {
      seen.push(j.id);
      const team = (j.hiring_team ?? []).filter(p => p.full_name?.trim()), company = (j.company_object?.name ?? j.company ?? '').trim(), url = web(j.final_url) ?? web(j.url);
      if (j.has_blurred_data || !team.length || !company || !j.job_title || !url) continue;
      if (j.company_object?.is_recruiting_agency) agencies.add(company.toLowerCase());
      const title = j.job_title.trim(), id = attach(j, company, title) ?? `theirstack-${j.id}`;
      if (id.startsWith('theirstack-')) {
        const where = [j.short_location ?? j.location, j.country].filter(Boolean).join(', '), pay = j.min_annual_salary && j.salary_currency ? { min: j.min_annual_salary, max: j.max_annual_salary ?? j.min_annual_salary, currency: j.salary_currency, from: 'posting' } : null;
        run("INSERT OR REPLACE INTO jobs VALUES(?,'theirstack','theirstack',?,'theirstack',?,?,?,?,?,?,?,?,?,?,'unconfirmed',?)", id, company, title, family(title), level(title), (j.remote ? `Remote - ${where || 'unspecified'}` : where) || 'Not stated', j.remote ? 'remote' : j.hybrid ? 'hybrid' : null, j.employment_statuses?.[0] === 'full_time' ? 'Full-time' : j.employment_statuses?.[0]?.replace('_', '-') ?? null, pay && JSON.stringify(pay), j.date_posted ? new Date(j.date_posted).toISOString() : null, url, markdown(j.description) || null, at);
      }
      const source = web(j.url) ?? url;
      for (const p of team.slice(0, 4)) {
        const name = p.full_name.trim().slice(0, 120);
        if (get('SELECT 1 x FROM people WHERE job_id=? AND lower(name)=lower(?)', id, name)) continue;
        run('INSERT INTO people(id,job_id,name,data,at) VALUES(?,?,?,?,?)', newId(), id, name, JSON.stringify({ name, title: (p.role ?? '').trim().slice(0, 200) || 'Title not listed', company, team: null, linkedinUrl: linkedin(p.linkedin_url), relationship: 'job_poster', confidence: 'Medium', why: 'TheirStack lists them as the person who posted this job. That is often a recruiter, not the future manager.', evidence: [{ url: source, claim: 'Listed by TheirStack in the hiring team for this posting.', title: 'Job posting' }], posts: [], addedBy: 'theirstack' }), at);
      }
      ids.push(id);
    }
    setKv('tsSeen', seen.slice(-2000)); setKv('agencies', [...agencies]);
  });
  return { ids, returned: rows.length, problem };
}
/** Puts the person on the employer's own listing when it is clearly the same job, so the verified listing is the one shown. */
function attach(j, company, title) {
  const same = all("SELECT id,title,url,company FROM jobs WHERE source NOT IN ('theirstack','web','remotive') AND status!='closed' AND lower(company)=lower(?) AND (posted_at IS NULL OR posted_at>=?)", company, oldest());
  const links = [j.final_url, j.url, j.source_url].map(bare).filter(Boolean), byUrl = same.find(x => links.includes(bare(x.url)));
  if (byUrl) return byUrl.id;
  const byTitle = same.filter(x => norm(x.title) === norm(title));
  return byTitle.length === 1 ? byTitle[0].id : null;
}
