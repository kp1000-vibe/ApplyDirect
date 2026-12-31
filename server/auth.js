// Sign-in with Google and LinkedIn (OpenID Connect, authorization code flow), sessions, and who the current request belongs to.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { get, now, run, tx } from './db.js';

export const PROVIDERS = {
  google: { label: 'Google', env: 'GOOGLE', authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', issuers: ['https://accounts.google.com', 'accounts.google.com'], checks: true, extra: { prompt: 'select_account' } },
  // LinkedIn does not document PKCE or nonce for this flow, so only the state check applies.
  linkedin: { label: 'LinkedIn', env: 'LINKEDIN', authorize: 'https://www.linkedin.com/oauth/v2/authorization', token: 'https://www.linkedin.com/oauth/v2/accessToken', issuers: ['https://www.linkedin.com/oauth', 'https://www.linkedin.com'], checks: false, extra: {} },
};
let send = (...a) => fetch(...a);
export const setFetch = f => { send = f; }; // for tests

const env = k => (process.env[k] ?? '').trim();
const keys = p => ({ id: env(`${p.env}_CLIENT_ID`), secret: env(`${p.env}_CLIENT_SECRET`) });
export const available = () => Object.entries(PROVIDERS).filter(([, p]) => keys(p).id && keys(p).secret).map(([id, p]) => ({ id, label: p.label }));
/** Sign-in is required as soon as one service is set up. Until then the app serves one person on this computer. */
export const on = () => available().length > 0;

/** The address people open. Anything but this computer must use https. */
export function appUrl() {
  const u = new URL(env('APP_URL') || `http://localhost:${process.env.PORT || 4173}`), local = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new Error('APP_URL must start with https:// unless it is localhost.');
  if (!local && !on()) throw new Error('Set up Google or LinkedIn sign-in before using a public APP_URL.');
  return u;
}
export const callbackUrl = id => `${appUrl().origin}/auth/${id}/callback`;

// The signed-in user of the current request. "local" is the owner of this copy of the app.
const ctx = new AsyncLocalStorage();
export const asUser = (user, fn) => ctx.run(user, fn);
export function uid() {
  const u = ctx.getStore();
  if (!u && on()) throw Object.assign(new Error('Sign in first.'), { status: 401 });
  return u?.id ?? 'local';
}

const sha = s => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const secure = () => appUrl().protocol === 'https:';
const cookieName = n => (secure() ? '__Host-' : '') + n;
const cookie = (n, v, age) => `${cookieName(n)}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure() ? '; Secure' : ''}`;
const read = (req, n) => (req.headers.cookie ?? '').split(/;\s*/).find(c => c.startsWith(cookieName(n) + '='))?.slice(cookieName(n).length + 1) ?? null;

const DAYS = 30;
export function userOf(req) {
  const t = read(req, 'th_session'); if (!t) return null;
  return get('SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.expires>?', sha(t), now()) ?? null;
}
export function signOut(req) {
  const t = read(req, 'th_session'); if (t) run('DELETE FROM sessions WHERE hash=?', sha(t));
  return [cookie('th_session', '', 0)];
}

/** Finds or creates the account for a checked identity. The verified owner email opens the data already stored here. */
export function accountFor(provider, c) {
  const email = String(c.email ?? '').trim().toLowerCase() || null, verified = !!email && (c.email_verified === true || c.email_verified === 'true');
  const name = String(c.name ?? '').trim().slice(0, 120) || email || 'Your account', owner = env('OWNER_EMAIL').toLowerCase();
  return tx(() => {
    const known = get('SELECT user_id FROM identities WHERE provider=? AND sub=?', provider, c.sub);
    // The same person may use both services. Accounts join only when both services say the email is verified.
    const id = verified && owner && email === owner ? 'local' : known?.user_id ?? (verified && get('SELECT user_id FROM identities WHERE email=? AND verified=1', email)?.user_id) ?? null;
    const user = id || randomUUID();
    run('INSERT INTO users(id,name,email,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email', user, name, email, now());
    run('INSERT INTO identities(provider,sub,user_id,email,verified) VALUES(?,?,?,?,?) ON CONFLICT(provider,sub) DO UPDATE SET user_id=excluded.user_id, email=excluded.email, verified=excluded.verified', provider, c.sub, user, email, +verified);
    return user;
  });
}

function start(id) {
  const p = PROVIDERS[id], state = secret(), nonce = secret(), verifier = secret(), to = new URL(p.authorize);
  const q = { response_type: 'code', client_id: keys(p).id, redirect_uri: callbackUrl(id), scope: 'openid profile email', state, ...p.extra };
  if (p.checks) Object.assign(q, { nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  for (const [k, v] of Object.entries(q)) to.searchParams.set(k, v);
  // The cookie ties the answer to the browser that asked. It lasts 10 minutes and is used once.
  return { to: to.href, cookies: [cookie('th_login', [id, state, nonce, verifier].join('.'), 600)] };
}
async function finish(id, url, req) {
  const p = PROVIDERS[id], [from, state, nonce, verifier] = (read(req, 'th_login') ?? '').split('.'), clear = cookie('th_login', '', 0), back = why => ({ to: `/?signin=${why}`, cookies: [clear] });
  if (from !== id || !state || !same(state, url.searchParams.get('state') ?? '')) return back('expired');
  if (/denied|cancel/.test(url.searchParams.get('error') ?? '')) return back('cancelled');
  const code = url.searchParams.get('code'); if (!code) return back('failed');
  try {
    const { id: client, secret: pass } = keys(p);
    const r = await send(p.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl(id), client_id: client, client_secret: pass, ...(p.checks && { code_verifier: verifier }) }), signal: AbortSignal.timeout(10000) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${p.label} answered ${r.status} ${String(d.error ?? '').slice(0, 60)}`);
    // The token came straight from the service over https, which OpenID Connect accepts in place of a signature check.
    const c = JSON.parse(Buffer.from(String(d.id_token).split('.')[1] ?? '', 'base64url'));
    if (!p.issuers.includes(c.iss) || ![].concat(c.aud).includes(client) || !(c.exp * 1000 > Date.now()) || !c.sub || (p.checks && !same(c.nonce ?? '', nonce))) throw new Error(`${p.label} returned an identity that did not pass the checks`);
    const user = accountFor(id, { ...c, sub: String(c.sub) }), token = secret();
    run('DELETE FROM sessions WHERE expires<?', now());
    run('INSERT INTO sessions(hash,user_id,expires) VALUES(?,?,?)', sha(token), user, new Date(Date.now() + DAYS * 864e5).toISOString());
    return { to: '/', cookies: [clear, cookie('th_session', token, DAYS * 86400)] };
  } catch (e) { console.error('Sign-in failed:', e.message); return back('failed'); }
}
/** Handles /auth/<service> and /auth/<service>/callback. Returns where to send the browser, or null. */
export async function visit(req, url) {
  const m = url.pathname.match(/^\/auth\/([a-z]+)(\/callback)?$/);
  if (!m || req.method !== 'GET' || !available().some(a => a.id === m[1])) return null;
  // Cookies belong to one address, so sign-in always runs on the address the service will return to.
  if (req.headers.host !== appUrl().host) return { to: appUrl().origin + (m[2] ? '/?signin=expired' : url.pathname), cookies: [] };
  return m[2] ? finish(m[1], url, req) : start(m[1]);
}

// What one person, and everyone together, can use per day. The owner has no personal limit but counts toward the total.
export const LIMITS = { jobs: [30, 100, 'new jobs'], managers: [20, 200, 'hiring manager lookups'], emails: [20, 200, 'emails written by Claude'], addresses: [10, 50, 'work email lookups'], resumes: [5, 50, 'resumes read by Claude'], builds: [5, 50, 'resumes written by Claude'] };
export function spend(kind, n = 1) {
  if (!on()) return;
  const id = uid(), day = now().slice(0, 10), [each, total, label] = LIMITS[kind];
  if (n > 0) {
    if (id !== 'local' && (get('SELECT n FROM usage WHERE user_id=? AND day=? AND kind=?', id, day, kind)?.n ?? 0) + n > each) throw Object.assign(new Error(`You have reached today's limit for ${label}. Try again tomorrow.`), { status: 429 });
    if ((get('SELECT sum(n) n FROM usage WHERE day=? AND kind=?', day, kind)?.n ?? 0) + n > total) throw Object.assign(new Error(`ApplyDirect has reached today's limit for ${label}. Try again tomorrow.`), { status: 429 });
  }
  run('INSERT INTO usage(user_id,day,kind,n) VALUES(?,?,?,?) ON CONFLICT(user_id,day,kind) DO UPDATE SET n=max(0,n+excluded.n)', id, day, kind, n);
}
