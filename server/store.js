// Keeps private data in Supabase for the online copy. Requests still read the fast local database:
// newer rows are pulled in before a request, and changed rows are saved before it is answered.
import { randomUUID } from 'node:crypto';
import { all, db, get, run, tx } from './db.js';
import { hosted } from './hosted.js';

const env = k => (process.env[k] ?? '').trim();
/** On when both settings exist. With neither, the online copy is temporary. */
export const on = () => hosted() && !!(env('SUPABASE_URL') || env('SUPABASE_SECRET_KEY'));
let send = (...a) => fetch(...a);
export const setFetch = f => { send = f; }; // for tests
const fail = why => { console.error('Database:', why); return Object.assign(new Error('The database could not be reached, so nothing was changed for certain. Try again in a minute.'), { status: 503 }); };

async function call(fn, args) {
  const key = env('SUPABASE_SECRET_KEY'); let base;
  try { base = new URL(env('SUPABASE_URL')); } catch { throw fail('SUPABASE_URL is missing or not an address.'); }
  if (base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co')) throw fail('SUPABASE_URL must look like https://name.supabase.co');
  if (!key) throw fail('SUPABASE_SECRET_KEY is missing.');
  let why;
  for (let i = 0; i < 2; i++) {
    let r;
    // Only the older kind of key, a JWT, also goes in the authorization header.
    try { r = await send(`${base.origin}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: key, ...(key.startsWith('eyJ') && { authorization: `Bearer ${key}` }) }, body: JSON.stringify(args), signal: AbortSignal.timeout(10000) }); }
    catch (e) { why = `${fn}: ${e.name}`; continue; }
    const text = await r.text();
    if (r.ok) return text ? JSON.parse(text) : null;
    why = `${fn} answered ${r.status}: ${text.slice(0, 200)}`; if (r.status < 500) break;
  }
  throw fail(why);
}

// Tables that must last. Jobs from company boards are fetched again for free, so only bought ones are kept.
const TABLES = { kv: "k != 'lastSync'", people: '1', research: '1', outreach: '1', resumes: '1', saved: '1', analyses: '1', users: '1', identities: '1', sessions: '1', usage: '1', alerts: '1', unlocked: '1', monthly: '1', jobs: "source IN ('theirstack','web')" };
const shape = {};
let ready = false;
/** Triggers note every changed row, so no other code has to remember to save. */
function setup() {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS mirror(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL, quiet INTEGER NOT NULL); INSERT OR IGNORE INTO mirror VALUES(1,0,0);
    CREATE TABLE IF NOT EXISTS dirty(seq INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT NOT NULL, k TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage_base(k TEXT PRIMARY KEY, n INTEGER NOT NULL);`);
  for (const [t, keep] of Object.entries(TABLES)) {
    const info = all(`PRAGMA table_info(${t})`), pk = info.filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name);
    shape[t] = { cols: info.map(c => c.name), pk };
    for (const [op, row] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']]) {
      const test = keep.replace(/^(k|source)\b/, `${row}.$1`);
      db.exec(`CREATE TRIGGER IF NOT EXISTS mirror_${t}_${op} AFTER ${op} ON ${t} WHEN (${test}) AND (SELECT quiet FROM mirror)=0 BEGIN INSERT INTO dirty(t,k) VALUES('${t}', json_array(${pk.map(c => `${row}.${c}`).join(',')})); END`);
    }
  }
  ready = true;
}
const where = t => shape[t].pk.map(c => `${c} IS ?`).join(' AND ');
const clean = v => typeof v === 'string' ? v.replaceAll('\0', '').toWellFormed() : v; // Postgres refuses these characters
const base = k => get('SELECT n FROM usage_base WHERE k=?', k)?.n ?? 0;
const setBase = (k, n) => run('INSERT INTO usage_base VALUES(?,?) ON CONFLICT(k) DO UPDATE SET n=excluded.n', k, n);

let line = Promise.resolve();
/** Loads and saves run one after another, so neither sees the other half done. */
const inTurn = fn => { const p = line.then(fn); line = p.catch(() => {}); return p; };

async function load() {
  setup();
  const { rev, rows } = await call('app_pull', { since: get('SELECT rev FROM mirror').rev });
  tx(() => {
    run('UPDATE mirror SET quiet=1');
    const waiting = new Set(all('SELECT DISTINCT t, k FROM dirty').map(x => x.t + x.k));
    for (const { t, k, d } of rows) {
      if (!shape[t]) continue;
      const key = JSON.parse(k);
      if (t === 'usage' && d) { // counters add up: keep what was counted here but not saved yet
        const extra = (get(`SELECT n FROM usage WHERE ${where(t)}`, ...key)?.n ?? 0) - base(k);
        setBase(k, d.n); d.n = Math.max(0, d.n + extra);
      } else if (waiting.has(t + k)) continue; // changed here since, and about to be saved
      if (!d) { run(`DELETE FROM ${t} WHERE ${where(t)}`, ...key); continue; }
      const cols = shape[t].cols.filter(c => c in d);
      run(`INSERT OR REPLACE INTO ${t}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, ...cols.map(c => d[c]));
    }
    run('UPDATE mirror SET rev=?, quiet=0', rev);
  });
}
async function store() {
  setup();
  for (;;) {
    const list = all('SELECT t, k, max(seq) seq FROM dirty GROUP BY t, k ORDER BY seq LIMIT 300'); if (!list.length) return;
    const counted = [], changes = list.map(({ t, k }) => {
      const row = get(`SELECT * FROM ${t} WHERE ${where(t)}`, ...JSON.parse(k)); if (!row) return { t, k: clean(k), d: null };
      const c = { t, k: clean(k), d: Object.fromEntries(Object.entries(row).map(([n, v]) => [n, clean(v)])) };
      if (t === 'usage') { c.add = row.n - base(k); counted.push([k, row.n]); }
      return c;
    });
    await call('app_push', { changes });
    tx(() => { for (const x of list) run('DELETE FROM dirty WHERE t=? AND k=? AND seq<=?', x.t, x.k, x.seq); for (const [k, n] of counted) setBase(k, n); });
  }
}
export const pull = async () => { if (on()) await inTurn(load); };
export const push = async () => { if (on()) await inTurn(store); };
/** Runs a short step that two copies of the app must not do at the same moment, on fresh data, and saves the result. */
export async function alone(name, fn) {
  if (!on()) return fn();
  const holder = randomUUID(), end = Date.now() + 20000;
  while (!await call('app_lock', { lock_name: name, lock_holder: holder })) { if (Date.now() > end) throw fail(`waited too long for ${name}`); await new Promise(r => setTimeout(r, 150)); }
  try { await pull(); const r = await fn(); await push(); return r; }
  finally { await call('app_unlock', { lock_name: name, lock_holder: holder }).catch(() => {}); }
}
