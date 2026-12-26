// Daily and weekly alerts: remembers one search per person, and reports jobs that were not there at the last check.
// Checks read only the free company job boards already stored here. They never spend TheirStack, Serper or Claude credits.
import { createHash, randomBytes } from 'node:crypto';
import { all, db, get, now, run } from './db.js';
import { appUrl, asUser, uid } from './auth.js';
import { orList, splitPlaces } from './places.js';

db.exec(`CREATE TABLE IF NOT EXISTS alerts(user_id TEXT PRIMARY KEY, role TEXT NOT NULL, place TEXT NOT NULL, every TEXT NOT NULL, seen TEXT NOT NULL, fresh TEXT NOT NULL DEFAULT '[]', found_at TEXT, checked_at TEXT, next_at TEXT NOT NULL, error TEXT, token TEXT NOT NULL)`);
const HOUR = 8, SHOWN = 10;
let send = (...a) => fetch(...a);
export const setFetch = f => { send = f; }; // for tests
const env = k => (process.env[k] ?? '').trim();
export const mailOn = () => !!env('RESEND_API_KEY');

/** The next 8:00 on this computer's clock: the following morning, or the following Monday. */
export function nextAt(every, from = new Date()) {
  const d = new Date(from); d.setHours(HOUR, 0, 0, 0);
  do d.setDate(d.getDate() + 1); while (every === 'weekly' && d.getDay() !== 1);
  return d.toISOString();
}
/** Alerts go only to an address the person has proved is theirs, or the owner's own address. */
const addressOf = id => (id === 'local' ? env('OWNER_EMAIL') : get('SELECT email FROM identities WHERE user_id=? AND verified=1 AND email IS NOT NULL', id)?.email) || null;
const ids = j => [j.id, ...(j.also ?? []).map(x => x.id)];
const query = a => ({ titles: [a.role], places: splitPlaces(a.place) });

export function current() {
  const a = get('SELECT * FROM alerts WHERE user_id=?', uid()), mail = mailOn() ? addressOf(uid()) : null;
  return a ? { every: a.every, role: a.role, place: a.place, nextAt: a.next_at, foundAt: a.found_at, fresh: JSON.parse(a.fresh), error: a.error, mail } : { every: null, fresh: [], mail };
}
export function save({ every, role, place }, match) {
  if (every === 'off') { run('DELETE FROM alerts WHERE user_id=?', uid()); return; }
  const old = get('SELECT * FROM alerts WHERE user_id=?', uid()), same = old && old.role === role && old.place === place;
  // Everything already listed counts as seen, so the first alert holds only jobs that appear from now on.
  const seen = same ? old.seen : JSON.stringify(match(query({ role, place })).flatMap(ids));
  run('INSERT OR REPLACE INTO alerts(user_id,role,place,every,seen,fresh,found_at,checked_at,next_at,error,token) VALUES(?,?,?,?,?,?,?,?,?,NULL,?)', uid(), role, place, every, seen, same ? old.fresh : '[]', same ? old.found_at : null, same ? old.checked_at : null, nextAt(every), randomBytes(24).toString('base64url'));
}
export const stop = token => run('DELETE FROM alerts WHERE token=?', String(token ?? '')).changes > 0;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function letter(a, jobs, total) {
  const what = `${a.role}${a.place ? ` in ${orList(splitPlaces(a.place))}` : ''}`, n = `${total} new ${total === 1 ? 'job' : 'jobs'}`, home = appUrl().origin, off = `${home}/?alertoff=${a.token}`;
  const line = j => [j.grade && `Grade ${j.grade}`, j.manager && `Possible hiring manager: ${j.manager}`].filter(Boolean).join(' · ');
  const more = total > jobs.length ? `${total - jobs.length} more in ApplyDirect.` : '';
  return {
    subject: `${n} for ${what}`.slice(0, 150),
    text: `${n} for ${what}\n\n${jobs.map(j => `${j.title}\n${j.company}, ${j.location}\n${line(j) ? line(j) + '\n' : ''}${j.url}`).join('\n\n')}\n\n${more ? more + '\n' : ''}Open ApplyDirect: ${home}\nTurn off this ${a.every} alert: ${off}\n`,
    html: `<div style="font:16px/1.5 'Segoe UI',Arial,sans-serif;color:#1c1530;max-width:600px;margin:auto"><h1 style="font-size:22px">${esc(n)} for ${esc(what)}</h1>${jobs.map(j => `<div style="border-top:1px solid #e2dcef;padding:14px 0"><a href="${esc(j.url)}" style="color:#6b2fe0;font-weight:600;font-size:17px">${esc(j.title)}</a><br>${esc(j.company)}, ${esc(j.location)}${line(j) ? `<br><span style="color:#5f5773">${esc(line(j))}</span>` : ''}</div>`).join('')}<p style="border-top:1px solid #e2dcef;padding-top:14px">${esc(more)} <a href="${esc(home)}" style="color:#6b2fe0">Open ApplyDirect</a></p><p style="color:#5f5773;font-size:13px"><a href="${esc(off)}" style="color:#5f5773">Turn off this ${esc(a.every)} alert</a></p></div>`,
  };
}
async function mail(to, a, jobs, total) {
  const off = `${appUrl().origin}/api/alert/off?token=${a.token}`, body = { from: env('ALERT_FROM') || 'ApplyDirect <onboarding@resend.dev>', to: [to], ...letter(a, jobs, total), ...(off.startsWith('https:') && { headers: { 'List-Unsubscribe': `<${off}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }) }, text = JSON.stringify(body);
  let r; // The key stops a retry from sending the same email twice.
  try { r = await send('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json', 'user-agent': 'job-alerts/1.0', 'idempotency-key': createHash('sha256').update(text).digest('hex') }, body: text, signal: AbortSignal.timeout(20000) }); }
  catch { throw new Error('The email service could not be reached.'); }
  if (r.ok) return;
  const why = await r.json().then(d => d.message, () => null);
  throw new Error(r.status === 401 ? 'The email service rejected its key.' : `The email service answered ${r.status}${why ? `: ${String(why).slice(0, 200)}` : ''}.`);
}

/** Checks one alert. "match" lists current jobs for a search, and "describe" turns the best of them into lines for the email. */
export const check = (a, { match, describe }) => asUser({ id: a.user_id }, async () => {
  const seen = new Set(JSON.parse(a.seen)), rows = match(query(a)), fresh = rows.filter(j => !ids(j).some(i => seen.has(i))), to = mailOn() ? addressOf(a.user_id) : null;
  let error = null;
  if (fresh.length && to) try { await mail(to, a, await describe(fresh, SHOWN), fresh.length); } catch (e) { error = e.message; }
  const known = error ? a.seen : JSON.stringify([...new Set([...seen, ...rows.flatMap(ids)])].slice(-20000)), at = now();
  // A failed email is tried again within the hour. The token check skips alerts changed in the meantime.
  run('UPDATE alerts SET seen=?, fresh=?, found_at=?, checked_at=?, next_at=?, error=? WHERE user_id=? AND token=?', known, fresh.length ? JSON.stringify(fresh.map(j => j.id)) : a.fresh, fresh.length ? at : a.found_at, at, error ? new Date(Date.now() + 36e5).toISOString() : nextAt(a.every), error, a.user_id, a.token);
  return { fresh: fresh.length, error };
});
let busy = false;
/** Runs every alert that is due. A check missed while the app was closed runs once it is open again. */
export async function tick(deps, refresh) {
  const due = () => all('SELECT * FROM alerts WHERE next_at<=?', now()); if (busy || !due().length) return;
  busy = true;
  try { if (await refresh() === false) return; for (const a of due()) await check(a, deps).catch(e => console.error('Alert failed:', e.message)); } finally { busy = false; }
}
