import http from 'node:http';
import { waitUntil } from '@vercel/functions'; // does nothing outside Vercel
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, db, get, kv, newId, now, run, setKv } from './db.js';
import * as J from './jobs.js';
import * as TS from './theirstack.js';
import { isFunded } from './funded.js';
import { isListed } from './listed.js';
import * as serper from './serper.js';
import * as email from './email.js';
import * as ai from './ai.js';
import * as auth from './auth.js';
import * as alerts from './alerts.js';
import * as CV from './cv.js';
import { hosted } from './hosted.js';
import * as plan from './plan.js';
import * as store from './store.js';
import { MAX_PLACES, placesNote, splitPlaces, suggest } from './places.js';
import { emptyPrefs, readResume, ruleProfile } from './profile.js';
import { achievementsFor, category, DEFAULT_WEIGHTS, FACTOR_LABEL, grade, score, total } from './score.js';
import { FUNC, emailBasics, managerSearch, searchLinks, templateOutreach } from './contacts.js';
import { domainsIn, FAMILY_NAMES, level, family, LEVELS, LOCATIONS, norm, qualifications, reportingLine, skillsIn, levelsFor, yearsFor } from './text.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const uid = auth.uid;
/** Settings and resume are stored per user. The owner's keep their original names. */
const mine = k => uid() === 'local' ? k : `u:${uid()}:${k}`;
const weights = () => ({ ...DEFAULT_WEIGHTS, ...kv(mine('weights'), {}) });
const profile = () => kv(mine('profile'));
const resume = () => kv(mine('resume'))?.text ?? '';
const hash = () => createHash('sha1').update(JSON.stringify(profile()) + resume()).digest('hex');
const savedMap = () => new Map(all('SELECT * FROM saved WHERE user_id=?', uid()).map(s => [s.job_id, s]));
const peopleOf = id => all('SELECT * FROM people WHERE job_id=? ORDER BY id', id).map(r => ({ id: r.id, at: r.at, ...JSON.parse(r.data) }));

function fitFor(p, job) {
  const base = score(p, job, weights());
  const a = get('SELECT * FROM analyses WHERE user_id=? AND job_id=?', uid(), job.id);
  if (!a || a.profile_hash !== hash()) return base;
  const d = JSON.parse(a.data), s = total(d.factors, weights());
  return { ...base, ...d, score: s, category: category(s), by: 'ai', at: a.at };
}
const BEST = ['confirmed_hiring_manager', 'job_poster', 'likely_decision_maker', 'recruiter', 'team_contact'];
const slim = p => ({ id: p.id, name: p.name, title: p.title, relationship: p.relationship, linkedinUrl: p.linkedinUrl });
/** People for a job, including those found on another listing of the same role at the same company. */
const peopleFor = j => [j.id, ...all('SELECT id FROM jobs WHERE id!=? AND lower(company)=lower(?) AND lower(title)=lower(?)', j.id, j.company, j.title).map(r => r.id)].flatMap(peopleOf);
/** A contact by id, if they belong to this role, including a copy of it whose title is punctuated differently. */
function contactById(j, id) {
  const r = get('SELECT p.*, k.company, k.title FROM people p JOIN jobs k ON k.id=p.job_id WHERE p.id=?', id);
  return r && norm(r.company) === norm(j.company) && norm(r.title) === norm(j.title) ? { id: r.id, at: r.at, ...JSON.parse(r.data) } : null;
}
/** The best hiring contact known for a listing, and how it is known. */
function contactFor(j) {
  const own = [j.id, ...(j.also ?? []).map(x => x.id)].flatMap(peopleOf).sort((a, b) => BEST.indexOf(a.relationship) - BEST.indexOf(b.relationship))[0];
  if (own) return { kind: 'person', ...slim(own) };
  const line = reportingLine(j.description ?? '');
  const near = j.family && all('SELECT p.data, k.title FROM people p JOIN jobs k ON k.id=p.job_id WHERE k.company=? AND k.family=? AND p.job_id!=?', j.company, j.family, j.id).map(r => ({ ...JSON.parse(r.data), from: r.title })).sort((a, b) => BEST.indexOf(a.relationship) - BEST.indexOf(b.relationship))[0];
  if (near) return { kind: 'nearby', ...slim(near), relationship: 'team_contact', from: near.from, line: line?.title ?? null };
  if (line) return { kind: 'line', title: line.title };
  return { kind: get('SELECT 1 x FROM research WHERE job_id=?', j.id) ? 'none' : 'unknown' };
}
// Listings show only jobs with a named recruiter, or a confirmed or likely hiring manager, unless the user turns this off.
const namedOnly = () => kv(mine('namedOnly'), true);
const counts = c => c.kind === 'person' && c.relationship !== 'team_contact';
/** Returns a test for "has a named contact", reading the people table once so it is cheap over every job. */
const namedTest = () => {
  const ids = new Set(all('SELECT job_id, data FROM people').filter(r => counts({ kind: 'person', ...JSON.parse(r.data) })).map(r => r.job_id));
  return j => ids.has(j.id) || (j.also ?? []).some(x => ids.has(x.id));
};
const researched = id => !!get('SELECT 1 x FROM research WHERE job_id=?', id);
/** Two people asking about the same job share one lookup. */
const going = new Map();
const researchPeople = (id, quick, locked) => going.get(id) ?? going.set(id, lookUp(id, quick, locked).finally(() => going.delete(id))).get(id);
/** "locked" is for the app's own daily picks, which are looked up before anyone may see them. */
async function lookUp(id, quick = false, locked = false) {
  const j = await J.withDetail(locked ? J.job(id) : must(id));
  const recruiter = serper.connected() ? findRecruiter(j) : null;
  // A job looked up before recruiters were included only needs the recruiter.
  if (quick && researched(id)) { await recruiter; return peopleOf(id); }
  // Both finish before an error is passed on.
  const [manager] = await Promise.allSettled([findManagers(j, quick), recruiter]);
  if (manager.status === 'rejected') throw manager.reason;
  return peopleOf(id);
}
const triedRecruiter = id => kv('recruiter:' + id, false);
/** Looks once for a recruiter at the company, unless one is already known for the job. */
async function findRecruiter(j) {
  if (triedRecruiter(j.id)) return;
  const x = peopleOf(j.id).some(isRecruiter) || isAgency(j) ? null : await serper.recruiterFor(j, FUNC[j.family] ?? '');
  setKv('recruiter:' + j.id, true);
  if (x && !peopleOf(j.id).some(p => norm(p.name) === norm(x.name))) run('INSERT INTO people(id,job_id,name,data,at) VALUES(?,?,?,?,?)', newId(), j.id, x.name, JSON.stringify({ name: x.name, title: x.title, company: j.company, team: null, linkedinUrl: x.url, relationship: 'recruiter', confidence: 'Low', why: 'Their public LinkedIn headline says they recruit at this company. Nothing shows they handle this job.', evidence: [{ url: x.url, title: x.source, claim: 'LinkedIn headline names the company and a recruiting role.', statesHiringForThisRole: false }], posts: [], addedBy: 'google' }), now());
}
async function findManagers(j, quick) {
  const r = quick ? await ai.findManager(j, reportingLine(j.description ?? '')?.title) : await ai.findPeople(j);
  for (const old of peopleOf(j.id)) if (old.addedBy === 'ai') run('DELETE FROM people WHERE id=?', old.id);
  for (const x of r.people) run('INSERT INTO people(id,job_id,name,data,at) VALUES(?,?,?,?,?)', newId(), j.id, x.name, JSON.stringify(x), now());
  run('INSERT OR REPLACE INTO research VALUES(?,?,?)', j.id, r.summary + (r.dropped ? ` ${r.dropped} suggested ${r.dropped === 1 ? 'person was' : 'people were'} left out because no source page supported them.` : ''), now());
}
const MANAGES = ['confirmed_hiring_manager', 'likely_decision_maker'];
const isRecruiter = x => x.relationship === 'recruiter' || x.relationship === 'job_poster' && /recruit|talent|sourc(er|ing)|staffing/i.test(x.title ?? '');
const bulks = new Map(), idle = () => ({ running: false, done: 0, total: 0, named: 0, recruiters: 0, confirmed: 0, error: null, stop: false });
const bulkOf = () => bulks.get(uid()) ?? bulks.set(uid(), idle()).get(uid());
async function runBulk(ids, quick, fresh = []) {
  const bulk = bulkOf();
  Object.assign(bulk, { running: true, done: 0, total: ids.length, named: 0, recruiters: 0, confirmed: 0, error: null, stop: false });
  try {
    await J.pool(ids, quick && serper.connected() ? 5 : 2, async id => {
      if (bulk.stop) return;
      try { const found = await researchPeople(id, quick); if (found.some(x => MANAGES.includes(x.relationship))) bulk.named++; if (found.some(isRecruiter)) bulk.recruiters++; if (found.some(x => x.relationship === 'confirmed_hiring_manager')) bulk.confirmed++; }
      // Stop at the first failure so a billing or sign-in problem does not repeat for every job.
      catch (e) { bulk.error = ai.explain(e).message; bulk.stop = true; return; }
      bulk.done++;
    });
  } finally { plan.giveBack('job', fresh.filter(id => !researched(id))); await store.push().catch(() => {}); bulk.running = false; }
}
// A staffing firm hides the real employer, so its listings cannot lead to a hiring manager.
const isAgency = j => kv('agencies', []).includes(j.company.toLowerCase()) || /staffing|recruit(ing|ment|ers)|talent (partners|solutions|group)|cybercoders|robert half|jobot|\bmotion recruitment\b|programmers\.io/i.test(j.company);
const SURE = ['High', 'Medium', 'Low'];
/** Who likely manages the role, and who posted it, kept apart so a recruiter is never shown as the manager. */
/** Work emails this person has already used one of their lookups on, and lookups that found nothing. */
const emailsFor = j => Object.fromEntries(peopleFor(j).map(p => { const who = { ...p, company: j.company }, x = email.saved(who); return [p.id, x?.email && !plan.has('email', email.keyFor(who)) ? null : x]; }).filter(x => x[1]));
function whoFor(j, description) {
  const own = [...new Set([j.id, ...(j.also ?? []).map(x => x.id)])].flatMap(peopleOf), line = reportingLine(description ?? '')?.title ?? null, agency = isAgency(j);
  // Someone found to lead the team who also posted the job is supported twice.
  const posted = new Set(own.filter(x => x.relationship === 'job_poster').map(x => norm(x.name)));
  for (const x of own) if (x.relationship === 'likely_decision_maker' && posted.has(norm(x.name))) { x.alsoPosted = true; if (x.confidence === 'Low') x.confidence = 'Medium'; }
  // The recruiter who posted the job comes before one who only works at the company.
  const manages = new Set(own.filter(x => MANAGES.includes(x.relationship)).map(x => norm(x.name)));
  const recruiter = own.filter(x => isRecruiter(x) && !manages.has(norm(x.name))).sort((a, b) => BEST.indexOf(a.relationship) - BEST.indexOf(b.relationship))[0];
  const show = x => x && { ...slim(x), confidence: x.confidence, alsoPosted: !!x.alsoPosted };
  const manager = own.filter(x => ['confirmed_hiring_manager', 'likely_decision_maker'].includes(x.relationship)).sort((a, b) => BEST.indexOf(a.relationship) - BEST.indexOf(b.relationship) || SURE.indexOf(a.confidence) - SURE.indexOf(b.confidence) || !a.linkedinUrl - !b.linkedinUrl)[0];
  return { manager: show(manager) ?? null, poster: show(own.find(x => x.relationship === 'job_poster') ?? recruiter) ?? null, recruiter: show(recruiter) ?? null, askRecruiter: serper.connected() && !agency && !recruiter && ![j.id, ...(j.also ?? []).map(x => x.id)].some(triedRecruiter), reportsTo: line, agency, searchUrl: agency ? null : managerSearch(j, line), researched: [j.id, ...(j.also ?? []).map(x => x.id)].some(researched), contract: J.isContract(j) };
}
const brief = (j, p, saved) => {
  const f = p ? fitFor(p, j) : null, { description, ...rest } = j;
  const target = (p?.prefs?.companies ?? []).some(c => norm(j.company) === norm(c));
  return { ...rest, listed: (isListed(j.company) || isFunded(j.company)) && !isAgency(j), startup: isFunded(j.company), target, saved: saved.get(j.id)?.stage ?? null, contacts: get('SELECT count(*) n FROM people WHERE job_id=?', j.id).n, contact: contactFor(j), who: { ...whoFor(j, description), emails: emailsFor(j) }, fit: f && { score: f.score, category: f.category, by: f.by, grade: grade(f.score), good: f.good.slice(0, 4), gap: f.gaps[0] ?? null } };
};
const must = id => {
  const j = J.job(String(id ?? '')); if (!j) throw bad('That job is no longer in the list.', 404);
  if (!plan.canSee(j.id)) throw bad('This job is part of Premium.', 402);
  return j;
};
const arr = (x, n = 30) => (Array.isArray(x) ? x : []).map(v => String(v).trim().slice(0, 600)).filter(Boolean).slice(0, n);
const str = (x, n = 300) => String(x ?? '').trim().slice(0, n);
const httpUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

function cleanProfile(b) {
  const p = b.prefs ?? {}, n = (v, d = 0) => Number.isFinite(+v) && +v >= 0 ? +v : d;
  return {
    name: str(b.name), headline: str(b.headline), roles: (Array.isArray(b.roles) ? b.roles : []).slice(0, 20).map(r => ({ title: str(r.title), company: str(r.company), years: n(r.years) })).filter(r => r.title),
    years: n(b.years), relevantYears: n(b.relevantYears), family: FAMILY_NAMES.includes(b.family) ? b.family : null, level: LEVELS.includes(b.level) ? b.level : 'Mid',
    skills: arr(b.skills, 80), domains: arr(b.domains), achievements: arr(b.achievements), leadership: arr(b.leadership), specialization: str(b.specialization), strengths: arr(b.strengths), gaps: arr(b.gaps), parsedBy: b.parsedBy === 'ai' ? 'ai' : 'rules', edited: !!b.edited,
    prefs: { titles: arr(p.titles), locations: arr(p.locations), companies: arr(p.companies), industries: arr(p.industries), levels: arr(p.levels).filter(l => LEVELS.includes(l)), minComp: +p.minComp > 0 ? +p.minComp : null, employment: str(p.employment, 40), workplaces: arr(p.workplaces).filter(w => ['remote', 'hybrid', 'onsite'].includes(w)), sponsorship: !!p.sponsorship, notes: str(p.notes, 1000) },
  };
}

const asked = b => ({ titles: arr(b.titles, 8), levels: arr(b.levels), places: arr(b.places, MAX_PLACES), company: str(b.company), employment: str(b.employment, 40), workplace: str(b.workplace, 20), days: +b.days || 0, who: whoAmI() });
/** The field and years used to widen a search to other levels. */
const whoAmI = () => { const p = profile(); return p && { family: p.family, years: p.relevantYears ?? p.years ?? 0, total: p.years ?? 0 }; };
/** Says which other levels a search covers, and why. */
function levelNote(q) {
  if (q.levels.length) return null;
  const also = LEVELS.filter(l => q.titles.some(t => levelsFor(t, q.who).includes(l))); if (!also.length) return null;
  const n = Math.floor(yearsFor(q.titles.find(t => levelsFor(t, q.who).length), q.who)); return `Also showing ${also.length > 1 ? `${also.slice(0, -1).join(', ')} and ${also.at(-1)}` : also[0]} level roles, based on your ${n < 1 ? 'experience' : `${n} ${n === 1 ? 'year' : 'years'} of experience`}.`;
}
const SHOW = 60;
/** Posted within the last 30 days. Undated postings do not count as recent. */
const RECENT = 30, recent = j => !!j.posted_at && Math.floor((Date.now() - Date.parse(j.posted_at)) / 864e5) <= RECENT;
async function search(b) {
  // A new online copy starts empty, so the first search waits for company job boards to load.
  if (hosted()) for (let i = 0; i < 100 && J.sync.running; i++) await new Promise(r => setTimeout(r, 250));
  const q = asked(b), me = profile(), saved = savedMap();
  // The place searched for counts as the preferred location unless the profile names its own.
  const p = me && q.places.length && !me.prefs.locations.length ? { ...me, prefs: { ...me.prefs, locations: q.places } } : me;
  let found = J.find(q);
  if (b.onlyTargets && p?.prefs.companies.length) found = found.filter(j => p.prefs.companies.some(c => norm(c) === norm(j.company)));
  const count = found.length;
  // Rank on title, level and preferences first, then read full descriptions for the best of them.
  if (p) found = found.map(j => ({ j, r: J_rank(p, j) })).sort((a, b) => b.r - a.r).map(x => x.j);
  // Recent postings are read first, public companies and VC-funded startups before others.
  const first = new Map(), top_ = c => first.get(c) ?? first.set(c, isListed(c) || isFunded(c)).get(c);
  const turn = j => (recent(j) ? 0 : 2) + (top_(j.company) ? 0 : 1);
  found = found.map((j, i) => ({ j, i, t: turn(j) })).sort((a, b) => a.t - b.t || a.i - b.i).map(x => x.j);
  // Jobs with a named contact are always included, however far down they rank.
  const withName = new Set(b.everything || namedOnly() ? found.filter(namedTest()).map(j => j.id) : []);
  if (b.everything) for (const id of alerts.current().fresh) if (found.some(j => j.id === id)) withName.add(id);
  const top = [...found.filter(j => withName.has(j.id)).slice(0, SHOW), ...found.filter(j => !withName.has(j.id)).slice(0, b.namedOnly ? 0 : SHOW)], full = [];
  await J.pool(top.map((j, i) => [j, i]), 10, async ([j, i]) => { full[i] = { ...await J.withDetail(J.job(j.id)), also: j.also }; });
  const jd = str(b.description, 20000), want = jd ? [...skillsIn(jd), ...domainsIn(jd)] : [];
  let results = full.filter(j => j.status !== 'closed').map(j => {
    const r = brief(j, p, saved);
    if (want.length) { const has = new Set([...skillsIn(j.description ?? ''), ...domainsIn(j.description ?? '')]); r.similar = { hit: want.filter(w => has.has(w)).length, of: want.length }; }
    return r;
  });
  if (want.length) results.sort((a, b) => b.similar.hit - a.similar.hit);
  else if (p) results.sort((a, b) => b.fit.score - a.fit.score);
  // Public companies and VC-funded startups come first and contract work last. Within each group the best match leads.
  const place = r => r.who.contract ? 2 : r.listed ? 0 : 1;
  results.sort((a, b) => place(a) - place(b));
  if (b.everything) results = results.map(r => ({ ...r, ready: !r.who.contract && recent(r) && !!r.who.manager?.linkedinUrl, recent: recent(r) }));
  const named = results.filter(j => recent(j) && !j.who.contract && (j.who.manager || j.who.poster)), known = { named: named.length, first: named.filter(j => j.listed).length };
  let locked = null, todo = null;
  if (!plan.premium()) {
    // Jobs with a hiring manager to contact are unlocked first, then ones that name who posted them. "hold" waits while new jobs are about to be fetched.
    const rank = j => j.who.contract ? 3 : recent(j) && j.who.manager?.linkedinUrl ? 0 : recent(j) && j.who.poster ? 1 : 2;
    const order = results.map((j, i) => ({ j, i, r: rank(j) })).sort((x, y) => x.r - y.r || x.i - y.i).map(x => x.j);
    // When names can be looked up, a place only goes to a recent job whose hiring manager is known.
    const auto = serper.connected() && (await ai.aiStatus()).ok, hold = b.hold > 0 && known.first < b.hold, done = j => rank(j) === 0;
    const seen = new Set((await store.alone(`unlock:${uid()}`, () => { if (auto) plan.freePlaces(results.filter(j => !j.who.manager?.linkedinUrl).map(j => j.id)); return plan.open(order, hold, auto ? done : undefined); })).map(j => j.id)), hidden = results.filter(j => !seen.has(j.id));
    // Two spare jobs are looked up with the rest, because some have no findable manager. What is not needed today is ready for tomorrow.
    const room = plan.left(), tries = room && Math.min(room + 2, plan.triesLeft());
    todo = !auto || hold ? [] : [...results.filter(j => recent(j) && !j.who.contract && !j.who.agency && !j.who.manager && !j.who.researched).slice(0, tries).map(j => ({ id: j.id, pick: true })),
      ...results.filter(j => seen.has(j.id) && done(j) && j.who.askRecruiter).slice(0, 10).map(j => ({ id: j.id }))];
    results = results.filter(j => seen.has(j.id));
    locked = { auto, todo: todo.length, short: auto && !hold && !todo.length ? room : 0, count: Math.max(0, count - results.length), strong: hidden.filter(j => j.fit?.grade === 'A').length, good: hidden.filter(j => j.fit?.grade === 'B').length };
  }
  return { count, known, locked, todo, place: placesNote(q.places), also: levelNote(q), ...split(results, b.everything) };
}
/** Applies the named-only rule. "pending" are the best hidden jobs that have not been researched. */
function split(all, everything = false) {
  const only = !everything && namedOnly(), results = only ? all.filter(r => counts(r.contact)) : everything ? all : all.slice(0, SHOW);
  const seen = new Set(only ? results.map(r => r.id) : []);
  return { namedOnly: only, all, results, shown: results.length, pending: all.filter(r => !seen.has(r.id) && !counts(r.contact) && !researched(r.id)).slice(0, 10).map(r => r.id) };
}
const listing = ({ all, todo, ...r }) => r;
async function myMatches() {
  const p = profile(); if (!p) throw bad('Add your resume first.', 409);
  const x = p.prefs;
  return search({ titles: x.titles.length ? x.titles : p.roles.slice(0, 1).map(r => r.title), levels: x.levels, places: x.locations, employment: x.employment, workplace: x.workplaces.length === 1 ? x.workplaces[0] : '' });
}
function J_rank(p, j) {
  const d = Math.abs(LEVELS.indexOf(j.level) - LEVELS.indexOf(p.level)), age = j.posted_at ? (Date.now() - Date.parse(j.posted_at)) / 864e5 : 90;
  return j.fit * 6 + (j.family === p.family ? 20 : 0) - d * 6 - Math.min(20, age / 9) + (p.prefs.companies.some(c => norm(c) === norm(j.company)) ? 15 : 0);
}

class Download { constructor(data, name, type) { Object.assign(this, { data, name, type }); } }
const cvRow = (job, pages) => get('SELECT * FROM resumes WHERE user_id=? AND job_id=? AND pages=?', uid(), job ?? '', pages);
const cvView = r => { const d = JSON.parse(r.data), p = CV.pagesOf(d.cv, d.size); return { blocks: CV.blocks(d.cv), notes: d.notes, missing: d.missing, pages: p.pages, used: p.used, at: r.at }; };
export const forAlerts = {
  match: q => J.find(asked(q)).filter(j => recent(j) && !J.isContract(j)),
  async describe(rows, n) {
    const p = profile(), rank = j => (isListed(j.company) || isFunded(j.company) ? 10 : 0) + (p ? J_rank(p, j) : j.fit * 6), out = [];
    await J.pool(rows.map((j, i) => ({ j, i })).sort((a, b) => rank(b.j) - rank(a.j) || a.i - b.i).slice(0, n), 5, async ({ j }) => { const d = { ...await J.withDetail(J.job(j.id)), also: j.also }, f = p && fitFor(p, d); out.push({ id: d.id, also: d.also, title: d.title, company: d.company, location: d.location, url: httpUrl(d.url) ?? auth.appUrl().origin, grade: f ? grade(f.score) : null, manager: whoFor(d, d.description).manager?.name ?? null, score: f?.score ?? 0 }); });
    const best = out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title) || a.url.localeCompare(b.url));
    return plan.open(best);
  },
};
const routes = {
  'PUT /api/alert': async b => {
    const role = str(b.role, 100), place = splitPlaces(b.place).join('; '); if (!['off', 'daily', 'weekly'].includes(b.every)) throw bad('Choose off, daily or weekly.');
    if (hosted() && b.every !== 'off') throw bad('Job alerts do not run on this online copy.');
    if (b.every !== 'off' && !role) throw bad('Enter a role first.');
    alerts.save({ every: b.every, role, place }, forAlerts.match); return { alert: alerts.current() };
  },
  'GET /api/state': async () => ({
    profile: profile(), resumeName: kv(mine('resume'))?.name ?? null, weights: weights(), ai: { ...(await ai.aiStatus()), model: ai.MODEL }, theirstack: { ...await TS.status(), perSearch: TS.PER_IMPORT }, serper: serper.connected(), emails: email.connected(), hosted: hosted(), lasting: !hosted() || store.on(), plan: plan.status(), alert: alerts.current(), sync: J.sync, bulk: bulkOf(), lastSync: J.lastSync(),
    boards: all('SELECT id,source,company,fetched_at,error,jobs,custom FROM boards ORDER BY company'), levels: LEVELS, families: FAMILY_NAMES, locations: LOCATIONS, factorLabels: FACTOR_LABEL, defaults: DEFAULT_WEIGHTS,
    counts: { jobs: get("SELECT count(*) n FROM jobs WHERE status!='closed' AND (posted_at IS NULL OR posted_at>=?)", J.oldest()).n, saved: get('SELECT count(*) n FROM saved WHERE user_id=?', uid()).n, people: get('SELECT count(*) n FROM people').n },
  }),
  'POST /api/resume': async (_, url, raw) => {
    const name = str(url.searchParams.get('name'), 200), text = await readResume(name, raw), rules = ruleProfile(text);
    let p = rules, note = null;
    if (url.searchParams.get('ai') === '1' && (await ai.aiStatus()).ok) {
      try { auth.spend('resumes'); p = { ...await ai.aiProfile(text, skillsIn(text), domainsIn(text)), parsedBy: 'ai' }; } catch (e) { note = `AI reading failed (${ai.explain(e).message}) so the built-in reader was used.`; }
    }
    setKv(mine('resume'), { name, text }); run('DELETE FROM resumes WHERE user_id=?', uid()); // built from the old one
    setKv(mine('profile'), cleanProfile({ ...p, prefs: profile()?.prefs ?? { ...emptyPrefs(), titles: p.roles[0] ? [p.roles[0].title] : [] } }));
    return { profile: profile(), note };
  },
  'PUT /api/profile': async b => { setKv(mine('profile'), cleanProfile({ ...b, edited: true })); return { profile: profile() }; },
  'DELETE /api/profile': async () => { run('DELETE FROM kv WHERE k IN (?,?)', mine('profile'), mine('resume')); run('DELETE FROM analyses WHERE user_id=?', uid()); run('DELETE FROM resumes WHERE user_id=?', uid()); return {}; },
  'PUT /api/weights': async b => {
    const w = {}; for (const k of Object.keys(DEFAULT_WEIGHTS)) { const n = +b[k]; if (!(n >= 0 && n <= 100)) throw bad('Weights must be between 0 and 100.'); w[k] = n; }
    if (!Object.values(w).some(Boolean)) throw bad('At least one weight must be above 0.');
    setKv(mine('weights'), w); return { weights: w };
  },
  'POST /api/search': async b => listing(await search(b)),
  // Fills today's free places: looks up the best jobs that have no name yet, then shows the ones where a hiring manager was found.
  'POST /api/daily': async b => {
    const { todo } = await search(b); if (!todo?.length) return listing(await search(b));
    const n = await store.alone(`tries:${uid()}`, () => plan.useTries(todo.filter(x => x.pick).length)), picks = todo.filter(x => x.pick).slice(0, n), list = [...picks, ...todo.filter(x => !x.pick)];
    const back = k => k && store.alone(`tries:${uid()}`, () => plan.useTries(-k)); let problem = null;
    try { auth.spend('managers', list.length); } catch (e) { await back(n); throw e; }
    await J.pool(list, 5, async ({ id }) => { if (!problem) try { await researchPeople(id, true, true); } catch (e) { problem = ai.explain(e).message; } });
    await back(picks.filter(x => !researched(x.id)).length);
    const r = listing(await search(b)); if (problem) r.locked.todo = 0; return { ...r, problem };
  },
  // Runs only when the user asks, because each job returned costs a TheirStack credit.
  'POST /api/theirstack': async b => {
    if (plan.status().done) throw bad(`You have today's ${plan.DAILY} new jobs. More unlock tomorrow.`, 402);
    auth.spend('jobs', TS.PER_IMPORT); let got = null;
    try { got = await TS.importJobs({ ...asked(b), listedOnly: !!b.listedOnly, ...(b.recentOnly && { days: RECENT }) }); } finally { auth.spend('jobs', (got?.returned ?? 0) - TS.PER_IMPORT); }
    const r = await search(b), here = new Set(r.results.flatMap(j => [j.id, ...j.also.map(x => x.id)]));
    return { ...listing(r), imported: { problem: got.problem, returned: got.returned, added: got.ids.length, shown: got.ids.filter(id => here.has(id)).length } };
  },
  'PUT /api/named-only': async b => { setKv(mine('namedOnly'), b.on !== false); return {}; },
  'GET /api/matches': async () => listing(await myMatches()),
  'GET /api/job': async (_, url) => {
    const j = await J.withDetail(must(url.searchParams.get('id')), true), p = profile();
    return { job: j, qualifications: qualifications(j.description ?? ''), reporting: reportingLine(j.description ?? ''), fit: p ? fitFor(p, j) : null, people: peopleFor(j), emails: emailsFor(j), research: get('SELECT * FROM research WHERE job_id=?', j.id) ?? null, links: searchLinks(j), saved: get('SELECT * FROM saved WHERE user_id=? AND job_id=?', uid(), j.id) ?? null, outreach: all('SELECT * FROM outreach WHERE user_id=? AND job_id=? ORDER BY id DESC', uid(), j.id).map(o => ({ id: o.id, personId: o.person_id, at: o.at, ...JSON.parse(o.data) })) };
  },
  'POST /api/job/analyze': async b => {
    const j = await J.withDetail(must(b.id)), p = profile(); if (!p) throw bad('Add your resume first.', 409);
    const d = await ai.aiFit(p, resume(), j), flat = s => s.toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').trim(), body = flat(resume() + ' ' + JSON.stringify(p));
    for (const f of Object.values(d.factors)) f.score = Math.max(0, Math.min(100, Math.round(f.score)));
    // Keep only matches whose quoted evidence is really in the resume or the edited profile.
    d.matches = d.matches.filter(m => flat(m.resumeEvidence).length > 5 && body.includes(flat(m.resumeEvidence)));
    run('INSERT OR REPLACE INTO analyses(user_id,job_id,profile_hash,data,at) VALUES(?,?,?,?,?)', uid(), j.id, hash(), JSON.stringify(d), now());
    return { fit: fitFor(p, j) };
  },
  'POST /api/job/people': async b => {
    const j = must(b.id); await researchPeople(j.id);
    return { people: peopleFor(j), research: get('SELECT * FROM research WHERE job_id=?', j.id) };
  },
  'POST /api/people/bulk': async b => {
    if (!(await ai.aiStatus()).ok) throw bad('Connect the Claude API to use this. See Settings.', 409);
    if (bulkOf().running) throw bad('Research is already running.', 409);
    const ids = arr(b.ids, 20).filter(id => J.job(id) && plan.canSee(id) && (!researched(id) || serper.connected() && !triedRecruiter(id)));
    if (!ids.length) return { started: 0 };
    const { ok, fresh } = await store.alone(`month:${uid()}`, () => plan.take('job', ids)); if (!ok.length) throw bad(plan.usedUp('job'), 402);
    try { auth.spend('managers', ok.length); } catch (e) { plan.giveBack('job', fresh); throw e; }
    waitUntil(runBulk(ok, !!b.quick, fresh).catch(console.error));
    return { started: ok.length };
  },
  'POST /api/people/stop': async () => { bulkOf().stop = true; return {}; },
  'POST /api/person': async b => {
    const j = must(b.jobId), name = str(b.name, 120); if (!name) throw bad('Enter a name.');
    const li = b.linkedinUrl ? httpUrl(b.linkedinUrl) : null, src = b.sourceUrl ? httpUrl(b.sourceUrl) : null, post = b.postUrl ? httpUrl(b.postUrl) : null;
    if ((b.linkedinUrl && !li) || (b.sourceUrl && !src) || (b.postUrl && !post)) throw bad('Links must start with http:// or https://.');
    const rel = ['confirmed_hiring_manager', 'likely_decision_maker', 'team_contact', 'recruiter', 'job_poster'].includes(b.relationship) ? b.relationship : 'team_contact';
    if (rel === 'confirmed_hiring_manager' && !src && !post) throw bad('Add the link that shows this person is hiring, or choose a different relationship.');
    const x = { name, title: str(b.title), company: j.company, team: null, linkedinUrl: li, relationship: rel, confidence: rel === 'confirmed_hiring_manager' ? 'High' : src || post ? 'Medium' : 'Low', why: str(b.why, 600), evidence: src || post ? [{ url: src ?? post, claim: 'Source you added', title: null }] : [], posts: post ? [{ url: post, date: str(b.postDate, 20) || null, kind: /linkedin\./i.test(post) ? 'linkedin_post' : 'article', summary: str(b.postSummary, 600) || 'Link you added', relevance: '', starter: '' }] : [], addedBy: 'you' };
    run('INSERT INTO people(id,job_id,name,data,at) VALUES(?,?,?,?,?)', newId(), j.id, name, JSON.stringify(x), now());
    return { people: peopleFor(j) };
  },
  'DELETE /api/person': async (_, url) => { run('DELETE FROM people WHERE id=?', +url.searchParams.get('id')); return {}; },
  'GET /api/people': async () => ({ people: all('SELECT p.*, j.title AS jt, j.company AS jc FROM people p JOIN jobs j ON j.id=p.job_id ORDER BY p.id DESC').map(r => ({ id: r.id, jobId: r.job_id, jobTitle: r.jt, jobCompany: r.jc, at: r.at, ...JSON.parse(r.data) })) }),
  'GET /api/places': async (_, url) => ({ places: suggest(url.searchParams.get('q')) }),
  // A 1 or 2 page resume, for one job or in general. The last one of each kind is kept, so opening it again costs nothing.
  'GET /api/cv': async (_, url) => { const r = cvRow(url.searchParams.get('job'), +url.searchParams.get('pages')); return { cv: r ? cvView(r) : null }; },
  'POST /api/cv': async b => {
    const text = resume(), pages = b.pages === 1 ? 1 : 2; if (!text) throw bad('Add your resume first.', 409);
    const j = b.jobId ? await J.withDetail(must(b.jobId)) : null; if (!(await ai.aiStatus()).ok) throw bad('Building a resume needs Claude, which is not connected.', 409);
    auth.spend('builds');
    const { cv, notes } = CV.vet(await ai.aiResume(text, pages, j), text, profile() ?? {}); if (!cv.roles.length) throw bad('Claude did not return a usable resume. Try again.', 502);
    const f = CV.fit(cv, pages), have = new Set(skillsIn(text)), missing = j ? skillsIn(j.description ?? '').filter(s => !have.has(s)) : [];
    if (f.cut) notes.push(`${f.cut} less important ${f.cut === 1 ? 'point was' : 'points were'} left out to fit ${pages === 1 ? '1 page' : '2 pages'}.`);
    run('INSERT OR REPLACE INTO resumes(user_id,job_id,pages,data,at) VALUES(?,?,?,?,?)', uid(), j?.id ?? '', pages, JSON.stringify({ cv: f.cv, size: f.size, notes, missing }), now());
    return { cv: cvView(cvRow(j?.id, pages)) };
  },
  'GET /api/cv/file': async (_, url) => {
    const q = url.searchParams, r = cvRow(q.get('job'), +q.get('pages')); if (!r) throw bad('Build the resume first.', 404);
    const { cv, size } = JSON.parse(r.data), word = q.get('type') === 'docx', plain = s => s.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60), co = r.job_id ? plain(J.job(r.job_id)?.company ?? '') : '';
    return new Download(word ? await CV.docx(cv, size) : await CV.pdf(cv, size), [plain(cv.name) || 'My', 'Resume', co].filter(Boolean).join('_') + (word ? '.docx' : '.pdf'), word ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf');
  },
  'POST /api/outreach': async b => {
    const p = profile(); if (!p) throw bad('Add your resume first, so messages can use your real experience.', 409);
    const j = await J.withDetail(must(b.jobId)), person = b.personId ? contactById(j, +b.personId) : null;
    if (person) person.alsoPosted = [whoFor(j, j.description).manager].some(m => m?.id === person.id && m.alsoPosted);
    let d;
    if (b.ai) {
      const { ok, fresh } = await store.alone(`month:${uid()}`, () => plan.take('job', [j.id])); if (!ok.length) throw bad(plan.usedUp('job'), 402);
      try { auth.spend('emails'); d = { ...await ai.aiOutreach(p, j, person, achievementsFor(p, j, 5)), by: 'ai' }; } catch (e) { plan.giveBack('job', fresh); throw e; }
    } else d = templateOutreach(p, j, person);
    run('DELETE FROM outreach WHERE user_id=? AND job_id=? AND person_id IS ?', uid(), j.id, person?.id ?? null);
    const r = run('INSERT INTO outreach(id,user_id,job_id,person_id,data,at) VALUES(?,?,?,?,?,?)', newId(), uid(), j.id, person?.id ?? null, JSON.stringify({ ...d, to: person?.name ?? null }), now());
    return { outreach: { id: Number(r.lastInsertRowid), personId: person?.id ?? null, to: person?.name ?? null, ...d } };
  },
  // Only on a click, for one person, because an address costs about 2 cents.
  'POST /api/people/email': async b => {
    if (!email.connected()) throw bad('Work email lookup is not set up.', 409);
    const j = must(b.jobId), x = contactById(j, +b.personId); if (!x) throw bad('That person is no longer listed for this job.', 404);
    const p = { name: x.name, linkedinUrl: x.linkedinUrl, company: j.company }, key = email.keyFor(p), had = email.saved(p);
    if (had && !had.email) return { ...had, plan: plan.status() };
    // An address someone else paid for still counts for this person. One that is not found never counts.
    const { ok, fresh } = await store.alone(`month:${uid()}`, () => plan.take('email', [key])); if (!ok.length) throw bad(plan.usedUp('email'), 402);
    let r = had;
    if (!r) try {
      auth.spend('addresses');
      try { r = await email.find(p); } catch (e) { auth.spend('addresses', -1); throw e; }
    } catch (e) { plan.giveBack('email', fresh); throw e; }
    if (!r.email) plan.giveBack('email', fresh);
    return { ...r, plan: plan.status() };
  },
  'PUT /api/outreach': async b => {
    const o = get('SELECT * FROM outreach WHERE id=? AND user_id=?', +b.id, uid()); if (!o) throw bad('That draft no longer exists.', 404);
    const d = JSON.parse(o.data); for (const k of ['connection', 'message', 'emailSubject', 'emailBody']) if (k in b) d[k] = String(b[k]).slice(0, 5000);
    run('UPDATE outreach SET data=?, at=? WHERE id=?', JSON.stringify(d), now(), o.id); return {};
  },
  'GET /api/outreach': async () => ({ drafts: all('SELECT o.*, j.title AS jt, j.company AS jc FROM outreach o JOIN jobs j ON j.id=o.job_id WHERE o.user_id=? ORDER BY o.at DESC', uid()).map(o => ({ id: o.id, jobId: o.job_id, jobTitle: o.jt, jobCompany: o.jc, at: o.at, ...JSON.parse(o.data) })) }),
  'GET /api/saved': async () => {
    const p = profile(), s = savedMap(), out = [];
    await J.pool([...s.values()], 6, async r => { const j = J.job(r.job_id); if (j) { const d = await J.withDetail(j, true); out.push({ ...brief(d, p, s), note: r.note, savedAt: r.saved_at, people: peopleFor(j), good: p ? fitFor(p, d).good : [] }); } });
    return { saved: out.sort((a, b) => (b.fit?.score ?? 0) - (a.fit?.score ?? 0)) };
  },
  'PUT /api/saved': async b => {
    const j = must(b.id);
    if (!b.stage) run('DELETE FROM saved WHERE user_id=? AND job_id=?', uid(), j.id);
    else {
      if (!['Saved', 'Applied', 'Contacted', 'Interviewing', 'Closed'].includes(b.stage)) throw bad('Unknown stage.');
      run('INSERT INTO saved(user_id,job_id,stage,note,saved_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,job_id) DO UPDATE SET stage=excluded.stage, note=COALESCE(excluded.note,saved.note)', uid(), j.id, b.stage, b.note == null ? null : str(b.note, 2000), now());
    }
    return {};
  },
  'POST /api/email': async b => {
    const e = emailBasics(b.email), name = str(b.name, 120);
    // Prefer openings for the user's target titles, then their job family, then anything recent.
    const at = e.company ? J.find({ company: e.company }).filter(j => j.company === e.company).filter(namedOnly() ? namedTest() : () => true) : [], me = profile(), want = me?.prefs.titles ?? [];
    const openings = [at.filter(j => want.some(t => J.titleFit(j.title, j.family, j.level, t))), at.filter(j => me?.family && j.family === me.family), at].find(a => a.length)?.slice(0, 8) ?? [];
    let match = null, note = null;
    if ((await ai.aiStatus()).ok) match = await ai.findByEmail(e.email, name);
    else note = 'Identity lookup needs the Claude API, so no person was searched for.';
    const co = e.company ?? (e.personal ? null : e.core);
    return { ...e, name, match, note, openings, links: co ? [{ label: name ? `${name} at ${co}` : `People at ${co}`, url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in "${co}" ${name ? `"${name}"` : ''}`)}` }, { label: `${e.domain} website`, url: `https://${e.domain}` }] : [] };
  },
  'POST /api/boards': async b => { const r = await J.addBoard(str(b.input)); if (!r) throw bad('No public Greenhouse, Lever or Ashby job board was found for that. Try pasting the link to its careers page or one of its postings.', 404); return { board: r }; },
  'POST /api/sync': async () => { J.syncAll(true).catch(console.error); return {}; },
  'POST /api/websearch': async b => {
    const found = await ai.findWebJobs({ role: str(b.query), company: str(b.company), location: arr(b.places).join(', ') }), ids = [];
    for (const x of found) {
      // If the posting sits on a supported board, read the employer's feed so the role can be confirmed.
      if (/(greenhouse\.io|ashbyhq\.com|lever\.co)\//.test(x.url)) await J.addBoard(x.url).catch(() => {});
      const known = get("SELECT id FROM jobs WHERE status!='closed' AND (url=? OR (lower(company)=lower(?) AND lower(title)=lower(?))) LIMIT 1", x.url, x.company, x.title);
      if (known) { ids.push(known.id); continue; }
      const id = 'web-' + createHash('sha1').update(x.url).digest('hex').slice(0, 16), posted = Date.parse(x.postedAt);
      run("INSERT OR REPLACE INTO jobs VALUES(?,'web','web',?,'web',?,?,?,?,?,NULL,NULL,?,?,?,'unconfirmed',?)", id, x.company, x.title, family(x.title), level(x.title), x.location || 'Not stated', /remote/i.test(x.location) ? 'remote' : null, posted ? new Date(posted).toISOString() : null, x.url, x.description, now());
      ids.push(id);
    }
    const p = profile(), s = savedMap(); const fresh = [...new Set(ids)].map(id => J.job(id)).filter(j => !j.posted_at || j.posted_at >= J.oldest());
    return { count: fresh.length, ...listing(split(fresh.map(j => ({ ...brief(j, p, s), also: [] })))) };
  },
  'GET /api/dashboard': async () => {
    const p = profile(), week = new Date(Date.now() - 7 * 864e5).toISOString(), m = p ? await myMatches() : null;
    const top = m?.all.slice(0, SHOW) ?? [], saved = savedMap(), only = namedOnly();
    // find() rows carry a title-relevance number in "fit"; drop it so it is not read as a match score.
    const recent = J.find(p ? { titles: p.prefs.titles, days: 7 } : only ? {} : { days: 3 }).filter(only ? namedTest() : () => true).slice(0, 6).map(j => ({ ...j, fit: null, contact: contactFor(J.job(j.id)), saved: saved.get(j.id)?.stage ?? null }));
    const posts = all('SELECT data FROM people').flatMap(r => { const d = JSON.parse(r.data); return d.posts.map(x => ({ ...x, author: d.name })); }).slice(0, 5);
    return { matched: m?.count ?? 0, scored: top.length, strong: top.filter(r => r.fit.category === 'Strong match').length, good: top.filter(r => r.fit.category === 'Good match').length, namedOnly: only, pending: m?.pending ?? [], top: m?.results.slice(0, 5) ?? [], spread: ['Strong match', 'Good match', 'Stretch opportunity', 'Low match'].map(c => [c, top.filter(r => r.fit.category === c).length]), recentCount: get("SELECT count(*) n FROM jobs WHERE status!='closed' AND posted_at>=?", week).n, recent, posts, hiring: all("SELECT company, count(*) n FROM jobs WHERE status!='closed' AND posted_at>=? AND (? IS NULL OR family=?) GROUP BY company ORDER BY n DESC LIMIT 8", week, p?.family ?? null, p?.family ?? null) };
  },
};

// With sign-in on, or online, only what the page uses is open. The other routes change data that everyone shares.
const SIGNED_IN = new Set(['GET /api/state', 'POST /api/resume', 'DELETE /api/profile', 'POST /api/search', 'POST /api/daily', 'POST /api/theirstack', 'GET /api/job', 'POST /api/people/bulk', 'POST /api/outreach', 'POST /api/people/email', 'PUT /api/outreach', 'PUT /api/alert', 'GET /api/places', 'GET /api/cv', 'POST /api/cv', 'GET /api/cv/file']);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const port = +process.env.PORT || 4173;
/** Answers one request. Online, api/index.js checks the password first. */
export const handle = async (req, res) => {
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  let synced = false;
  try {
    const url = new URL(req.url, 'http://localhost'), host = (req.headers.host ?? '').replace(/:\d+$/, '');
    // This app holds a resume, so refuse other sites and rebinding hosts.
    if (!hosted() && !['localhost', '127.0.0.1'].includes(host) && !(auth.on() && host === auth.appUrl().hostname)) return send(403, { error: 'Forbidden' });
    if (req.method !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return send(403, { error: 'Forbidden' });
    // Newer rows come in first. Place suggestions use none.
    if (/^\/(auth|api)\//.test(url.pathname) && url.pathname !== '/api/places') { await store.pull(); synced = true; }
    if (url.pathname.startsWith('/auth/')) {
      const go = await auth.visit(req, url); await store.push(); if (!go) return send(404, 'Not found', 'text/plain');
      res.writeHead(302, { location: go.to, 'set-cookie': go.cookies, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return res.end();
    }
    if (url.pathname.startsWith('/api/')) {
      const route = `${req.method} ${url.pathname}`, user = auth.on() ? auth.userOf(req) : { id: 'local' };
      if (route === 'GET /api/session') return send(200, { signIn: auth.available(), user: auth.on() && user ? { name: user.name, email: user.email } : null });
      if (route === 'POST /api/signout') { res.setHeader('set-cookie', auth.signOut(req)); await store.push(); return send(200, {}); }
      // Works from an email without signing in. The token is random and only turns that alert off.
      if (route === 'POST /api/alert/off') { const off = alerts.stop(url.searchParams.get('token')); await store.push(); return off ? send(200, {}) : send(404, { error: 'This alert is already off.' }); }
      if (!user) return send(401, { error: 'Sign in to continue.', signIn: true });
      const fn = !auth.on() && !hosted() || SIGNED_IN.has(route) ? routes[route] : null; if (!fn) return send(404, { error: 'Not found' });
      const chunks = []; let size = 0;
      for await (const c of req) { if ((size += c.length) > 10e6) throw bad('Files can be up to 10 MB.', 413); chunks.push(c); }
      const raw = Buffer.concat(chunks); let body = {};
      if (raw.length && /json/.test(req.headers['content-type'] ?? '')) try { body = JSON.parse(raw); } catch { throw bad('Invalid request.'); }
      const out = await auth.asUser(user, () => fn(body ?? {}, url, raw));
      if (synced) await store.push(); // saved before the answer goes out
      if (out instanceof Download) { res.writeHead(200, { 'content-type': out.type, 'content-disposition': `attachment; filename="${out.name}"`, 'content-length': out.data.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); return res.end(out.data); }
      return send(200, out);
    }
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep)) return send(404, 'Not found', 'text/plain');
    send(200, await readFile(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch (e) {
    if (synced) await store.push().catch(() => {}); // what was used before the failure still counts
    if (e.code === 'ENOENT') return send(404, 'Not found', 'text/plain');
    const x = ai.explain(e); if (!x.status) console.error(e);
    send(x.status ?? 500, { error: x.status ? x.message : 'Something went wrong. Check the server window for details.' });
  }
};
export const server = http.createServer(handle);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = auth.appUrl(); // stops here if the address is unsafe
  server.listen(port, '127.0.0.1', () => console.log(`ApplyDirect is running at ${at.origin}. Sign-in: ${auth.available().map(a => a.label).join(' and ') || 'not set up'}.`));
  J.syncAll().catch(console.error);
  setInterval(() => J.syncAll().catch(console.error), 36e5).unref();
  // Waits for a refresh already under way, so an alert never reads half-updated boards.
  const tick = () => alerts.tick(forAlerts, async () => { if (J.sync.running) return false; await J.syncAll(); }).catch(console.error);
  setInterval(tick, 6e4).unref();
}
