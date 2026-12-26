// Private startups with venture funding. funded.json is rebuilt by update-funded.js. TheirStack adds others from its own funding data.
import { readFileSync } from 'node:fs';
import { kv, setKv } from './db.js';
import { isListed, light } from './listed.js';

const { names: NAMES } = JSON.parse(readFileSync(new URL('./funded.json', import.meta.url), 'utf8'));
// Startups with free job boards here that the two lists miss or name differently. Checked December 2026.
const ALSO = ['Notion', 'Perplexity', 'Baseten', 'Modal', 'Modal Labs', 'Decagon', 'Linear', 'Mercury', 'Writer', 'Attentive', 'Included Health'];
const KEYS = new Set([...NAMES, ...ALSO].flatMap(n => [light(n), light(n.replace(/\.(com|ai|io|co)$/i, ''))]).filter(k => k.length > 1));
/** TheirStack's funding stages that mean venture money. Loans, grants, crowdfunding, private equity and listed companies are left out. */
export const STAGES = ['pre_seed', 'seed', 'early_vc', 'late_vc', 'growth_equity_vc', 'venture_round_not_specified', 'series_unknown', ...'abcdefghij'.split('').map(x => `series_${x}`)];
export const isStage = s => STAGES.includes(s);
const learned = () => kv('funded', []);
export const learn = names => { const all = new Set([...learned(), ...names.map(light).filter(Boolean)]); setKv('funded', [...all].slice(-5000)); };
/** A company on the stock market is never counted as a startup. */
export const isFunded = (company, more = learned()) => { const k = light(company ?? ''); return !!k && (KEYS.has(k) || more.includes(k)) && !isListed(company); };
