// The free plan unlocks a few new jobs a day. Premium shows everything. There are no payments yet, so Premium is switched on by hand.
import { uid } from './auth.js';
import { all, get, now, run, tx } from './db.js';

export const DAILY = 3;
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
const ids = j => [j.id, ...(j.also ?? []).map(x => x.id)];
export const canSee = id => premium() || !!get('SELECT 1 x FROM unlocked WHERE user_id=? AND job_id=?', uid(), id);
/** Keeps the jobs this person may see. Unless "hold" is set, today's remaining places go to the first new ones, so pass the best first. */
export function open(jobs, hold = false) {
  if (premium()) return jobs;
  const mine = new Set(all('SELECT job_id FROM unlocked WHERE user_id=?', uid()).map(x => x.job_id)), day = today(); let n = hold ? 0 : left();
  return tx(() => jobs.filter(j => {
    const known = ids(j).some(i => mine.has(i)); if (!known && n <= 0) return false;
    if (!known) n--;
    // The same job on another site is unlocked with it and does not use a place.
    for (const [k, i] of ids(j).entries()) if (!mine.has(i)) { mine.add(i); run('INSERT OR IGNORE INTO unlocked VALUES(?,?,?,?)', uid(), i, day, !known && !k ? 1 : 0); }
    return true;
  }));
}
