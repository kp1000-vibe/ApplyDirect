// Verified work emails from Anymail Finder, through Monid. Charged only when an address is found. Nothing is ever guessed.
import { randomUUID } from 'node:crypto';
import { kv, now, setKv } from './db.js';
import { norm } from './text.js';

let send = (...a) => fetch(...a), wait = 2000;
export function setFetch(f, ms = 0) { send = f; wait = ms; } // for tests
const key = () => process.env.MONID_API_KEY?.trim();
export const connected = () => !!key();
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

async function call(method, path, body, id) {
  const go = () => send('https://api.monid.ai/v1/' + path, { method, headers: { authorization: `Bearer ${key()}`, 'content-type': 'application/json', ...(id && { 'idempotency-key': id }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(25000) });
  let r;
  // The same id returns the same run, so a second try is never charged twice.
  try { r = await go().catch(go); } catch { throw fail('The email lookup service could not be reached.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 402) throw fail('Your Monid credit has run out. Add more at app.monid.ai.', 402);
  if (r.status === 401 || r.status === 403) throw fail('Monid rejected the API key. Check MONID_API_KEY.');
  if (r.status === 429) throw fail('The email lookup service is busy. Try again in a minute.', 429);
  if (!r.ok && !d.runId) throw fail(`The email lookup service returned an error (${r.status}).`);
  return d;
}
async function lookUp(body) {
  let r = await call('POST', 'run', { provider: 'anymailfinder', endpoint: '/find-email/person', input: { body } }, randomUUID());
  for (let i = 0; i < 12 && ['READY', 'RUNNING'].includes(r.status); i++) { await new Promise(f => setTimeout(f, wait)); r = await call('GET', `runs/${encodeURIComponent(r.runId)}`); }
  if (r.status === 'BLOCKED') throw fail('Monid stopped the lookup because the credit or a spending limit was reached. Check app.monid.ai.', 402);
  const http = r.providerResponse?.httpStatus ?? 200;
  if (r.status !== 'COMPLETED' || http >= 400 && http !== 404) throw fail('The email lookup did not finish. Try again later.');
  const o = r.output ?? {}, email = String(o.valid_email ?? '').trim().toLowerCase();
  return { email: o.email_status === 'valid' && /^[^\s@<>"]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? email : null, company: o.person_company_name || null };
}
const plain = s => norm(s).replace(/ (inc|corp|corporation|company|llc|ltd)$/, '');
/** True when two company names, or a name and an email domain, look like the same company. */
export function sameCompany(a, b) {
  const x = plain(a), y = plain(b); if (!x || !y) return false;
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  return ` ${l} `.includes(` ${s} `) || x.replace(/ /g, '') === y.replace(/ /g, '');
}
const atDomain = (email, company) => { const core = email.split('@')[1].split('.').slice(0, -1).join(' '), c = plain(company).replace(/ /g, ''); return core.split(' ').some(p => p.length > 1 && (p === c || c.length > 3 && p.includes(c) || p.length > 3 && c.startsWith(p))); };

export const keyFor = p => `email:${norm(p.linkedinUrl ? new URL(p.linkedinUrl).pathname : p.name)}|${norm(p.company)}`, DAY = 864e5;
/** An answer already paid for. Addresses are kept 180 days and "not found" for 7, because people change jobs. */
export function saved(p) { const v = kv(keyFor(p), null); return v && Date.now() - Date.parse(v.at) < (v.email ? 180 : 7) * DAY ? v : null; }

const going = new Map();
/** The verified work email of someone at a company, or null with nothing charged. */
export function find(p) {
  const k = keyFor(p);
  return going.get(k) ?? going.set(k, search(p).then(v => { setKv(k, v); return v; }).finally(() => going.delete(k))).get(k);
}
async function search(p) {
  let r = p.linkedinUrl ? await lookUp({ linkedin_url: p.linkedinUrl }) : { email: null };
  const name = p.name.replace(/\(.*?\)/g, ' ').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
  // A shortened last name, as in "Adam A.", could match someone else.
  if (!r.email && !(r.company && !sameCompany(r.company, p.company)) && /\s\S*[\p{L}]{2,}$/u.test(name)) r = await lookUp({ full_name: name, company_name: p.company });
  const domain = r.email?.split('@')[1];
  const note = !r.email ? r.company && !sameCompany(r.company, p.company) ? `Their profile shows ${r.company}, not ${p.company}.` : null
    : r.company ? sameCompany(r.company, p.company) ? null : `Their profile shows ${r.company}, not ${p.company}. Check that they are still the right person.`
    : atDomain(r.email, p.company) ? null : `The address is at ${domain}. Check that this is the right company.`;
  return { email: r.email, note, at: now() };
}
