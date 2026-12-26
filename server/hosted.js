// The online copy on Vercel. One shared password protects everything, and data lasts only with Supabase set up (see store.js).
import { createHash, timingSafeEqual } from 'node:crypto';

export const hosted = () => !!process.env.VERCEL;
export const MIN_PASSWORD = 12;
const sha = s => createHash('sha256').update(String(s)).digest();

/** Null when the visitor may come in. Otherwise the response to send. Without a good password set, nobody gets in. */
export function gate(req) {
  const want = (process.env.APP_PASSWORD ?? '').trim();
  if (want.length < MIN_PASSWORD) return { status: 503, text: `This app is locked. Its owner needs to set APP_PASSWORD, with at least ${MIN_PASSWORD} characters, in Vercel and deploy again.` };
  const m = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.headers.authorization ?? ''), given = m ? Buffer.from(m[1], 'base64').toString('utf8') : '';
  const at = given.indexOf(':'); // any user name is accepted
  return at >= 0 && timingSafeEqual(sha(given.slice(at + 1)), sha(want)) ? null : { status: 401, text: 'Enter the password to open ApplyDirect.', ask: true };
}
