import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.WARMPATH_DB || (process.env.VERCEL ? '/tmp/applydirect.db' : '') || path.join(root, 'data', 'warmpath.db');
if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
export const db = new DatabaseSync(file);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY, source TEXT, slug TEXT, company TEXT, fetched_at TEXT, error TEXT, jobs INTEGER DEFAULT 0, custom INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, board TEXT, source TEXT, company TEXT, slug TEXT, title TEXT, family TEXT, level TEXT, location TEXT, workplace TEXT, employment TEXT, comp TEXT, posted_at TEXT, url TEXT, description TEXT, status TEXT, verified_at TEXT);
CREATE INDEX IF NOT EXISTS jobs_pick ON jobs(status, family, level);
CREATE INDEX IF NOT EXISTS jobs_board ON jobs(board);
CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, job_id TEXT, name TEXT, data TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS people_job ON people(job_id);
CREATE TABLE IF NOT EXISTS research(job_id TEXT PRIMARY KEY, summary TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS outreach(id INTEGER PRIMARY KEY, job_id TEXT, person_id INTEGER, data TEXT, at TEXT, user_id TEXT NOT NULL DEFAULT 'local');
CREATE TABLE IF NOT EXISTS resumes(user_id TEXT NOT NULL, job_id TEXT NOT NULL, pages INTEGER NOT NULL, data TEXT NOT NULL, at TEXT, PRIMARY KEY(user_id, job_id, pages));
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT, email TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS identities(provider TEXT, sub TEXT, user_id TEXT NOT NULL, email TEXT, verified INTEGER, PRIMARY KEY(provider, sub));
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage(user_id TEXT, day TEXT, kind TEXT, n INTEGER NOT NULL, PRIMARY KEY(user_id, day, kind));
`);
// Private tables carry the user they belong to. Rows from before sign-in existed belong to "local", the owner.
const has = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c);
for (const [t, cols] of [['saved', 'job_id, stage, note, saved_at'], ['analyses', 'job_id, profile_hash, data, at']]) {
  const make = `CREATE TABLE IF NOT EXISTS ${t}(${cols.replaceAll(',', ' TEXT,')} TEXT, user_id TEXT NOT NULL DEFAULT 'local', PRIMARY KEY(user_id, job_id))`;
  if (has(t, 'job_id') && !has(t, 'user_id')) db.exec(`BEGIN; ALTER TABLE ${t} RENAME TO ${t}_old; ${make}; INSERT INTO ${t}(${cols}) SELECT ${cols} FROM ${t}_old; DROP TABLE ${t}_old; COMMIT;`);
  else db.exec(make);
}
if (!has('outreach', 'user_id')) db.exec("ALTER TABLE outreach ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'");
/** A record number that two copies of the app will not both pick. It grows with time, so ordering by it still works. */
let lastId = 0;
export const newId = () => lastId = Math.max(lastId + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000));
export const now = () => new Date().toISOString();
export const get = (sql, ...a) => db.prepare(sql).get(...a);
export const all = (sql, ...a) => db.prepare(sql).all(...a);
export const run = (sql, ...a) => db.prepare(sql).run(...a);
export const kv = (k, fallback = null) => { const r = get('SELECT v FROM kv WHERE k=?', k); return r ? JSON.parse(r.v) : fallback; };
export const setKv = (k, v) => run('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v));
export function tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
