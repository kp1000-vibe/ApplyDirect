// The free plan unlocks a few new jobs a day. Premium shows everything. There are no payments yet, so Premium is switched on by hand.
import { uid } from './auth.js';
import { all, get, kv, now, run, setKv, tx } from './db.js';

export const DAILY = 3;
/** Jobs looked up a day to fill a free plan's places. Some have no findable hiring manager, so this is higher than DAILY. */
export const TRIES = 9;
/** What each plan includes a month. A job counts once, at its first lookup or Claude draft. Free jobs are limited by the day instead. */
export const MONTHLY = { free: { email: 3 }, premium: { email: 100, job: 150 } };
run('CREATE TABLE IF NOT EXISTS monthly(user_id TEXT NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, month TEXT NOT NULL, PRIMARY KEY(user_id, kind, item))');
run('CREATE TABLE IF NOT EXISTS unlocked(user_id TEXT NOT NULL, job_id TEXT NOT NULL, day TEXT NOT NULL, main INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(user_id, job_id))');
const emails = () => (process.env.PREMIUM_EMAILS ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean);
/** PREMIUM=1 opens this whole copy of the app. PREMIUM_EMAILS opens it for signed-in people with those verified addresses. */
export function premium() {
  if ((process.env.PREMIUM ?? '').trim() === '1') return true;
  const list = emails(); return list.length > 0 && all('SELECT email FROM identities WHERE user_id=? AND verified=1', uid()).some(x => list.includes(x.email?.toLowerCase()));
}
/** A new day starts at midnight in New York. */
const today = () => new Date(now()).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const left = () => premium() ? Infinity : Math.max(0, DAILY - get('SELECT count(*) n FROM unlocked WHERE user_id=? AND day=? AND main=1', uid(), today()).n);
const tried = () => { const t = kv(`tries:${uid()}`, null); return t?.day === today() ? t.n : 0; };
export const triesLeft = () => Math.max(0, TRIES - tried());
/** Reserves lookups for today, or gives some back with a negative number. Returns how many may go ahead. */
export function useTries(n) { const ok = Math.min(n, triesLeft()); setKv(`tries:${uid()}`, { day: today(), n: Math.max(0, tried() + ok) }); return ok; }
/** A job that turned out to have no hiring manager stays visible but gives its place back. */
export const freePlaces = list => { for (const id of list) run('UPDATE unlocked SET main=0 WHERE user_id=? AND job_id=? AND day=? AND main=1', uid(), id, today()); };
const month = () => today().slice(0, 7);
const limit = kind => MONTHLY[premium() ? 'premium' : 'free'][kind] ?? Infinity;
const monthLeft = kind => Math.max(0, limit(kind) - get('SELECT count(*) n FROM monthly WHERE user_id=? AND kind=? AND month=?', uid(), kind, month()).n);
/** True when this person already has the item. It stays theirs and is not counted again. */
export const has = (kind, item) => !!get('SELECT 1 x FROM monthly WHERE user_id=? AND kind=? AND item=?', uid(), kind, item);
const resets = () => { const [y, m] = month().split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }); };
/** Reserves places for the items not counted before, as far as the month allows. Returns the items that may go ahead and the ones newly counted. */
export function take(kind, items) {
  if (limit(kind) === Infinity) return { ok: items, fresh: [] };
  return tx(() => {
    let n = monthLeft(kind); const fresh = [], ok = items.filter(i => { if (has(kind, i)) return true; if (n <= 0) return false; n--; fresh.push(i); run('INSERT INTO monthly VALUES(?,?,?,?)', uid(), kind, i, month()); return true; });
    return { ok, fresh };
  });
}
/** Gives a place back when nothing was delivered. */
export const giveBack = (kind, items) => { for (const i of items) run('DELETE FROM monthly WHERE user_id=? AND kind=? AND item=?', uid(), kind, i); };
export const usedUp = kind => `You have used this month's ${limit(kind)} ${kind === 'email' ? 'work emails' : 'jobs with lookups and drafts'}. More on ${resets()}.`;
export function status() {
  const p = premium(), of = kind => limit(kind) === Infinity ? null : { limit: limit(kind), left: monthLeft(kind) };
  return { premium: p, ...(!p && { daily: DAILY, left: left(), done: !left() || !triesLeft() }), emails: of('email'), jobs: of('job'), resets: resets(), offer: MONTHLY.premium };
}
const ids = j => [j.id, ...(j.also ?? []).map(x => x.id)];
export const canSee = id => premium() || !!get('SELECT 1 x FROM unlocked WHERE user_id=? AND job_id=?', uid(), id);
/** Keeps the jobs this person may see. Unless "hold" is set, today's remaining places go to the first new ones that pass "fits", so pass the best first. */
export function open(jobs, hold = false, fits = () => true) {
  if (premium()) return jobs;
  const mine = new Set(all('SELECT job_id FROM unlocked WHERE user_id=?', uid()).map(x => x.job_id)), day = today(); let n = hold ? 0 : left();
  return tx(() => jobs.filter(j => {
    const known = ids(j).some(i => mine.has(i)); if (!known && (n <= 0 || !fits(j))) return false;
    if (!known) n--;
    // The same job on another site is unlocked with it and does not use a place.
    for (const [k, i] of ids(j).entries()) if (!mine.has(i)) { mine.add(i); run('INSERT OR IGNORE INTO unlocked VALUES(?,?,?,?)', uid(), i, day, !known && !k ? 1 : 0); }
    return true;
  }));
}
