// Understands any US city or state typed as a location, and tests whether a job is there.
// cities.json: 2025 US Census Bureau Gazetteer, places file (public domain): name, state, latitude, longitude, square miles of land,
// and the 2024 population from the Census city estimates (0 for places without a city government, which it does not count).
import { readFileSync } from 'node:fs';
import { abroadOnly, LOCATIONS, matchesPlace } from './text.js';

export const MILES = 25;
export const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
const CODE = Object.fromEntries(Object.entries(STATES).map(([c, n]) => [n.toLowerCase(), c]));
// "St", "Ft" and "Mt" are written out, and punctuation inside names is dropped, on both sides of every comparison.
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’.]/g, '').replace(/[-–—/]/g, ' ').replace(/\bst\b/gi, 'Saint').replace(/\bft\b/gi, 'Fort').replace(/\bmt\b/gi, 'Mount').replace(/\s+/g, ' ').trim();
const key = s => plain(s).toLowerCase();

const CITIES = JSON.parse(readFileSync(new URL('./cities.json', import.meta.url), 'utf8')).map(([name, state, lat, lon, area, people]) => ({ name, state, lat, lon, area, people }));
const byName = new Map(); for (const c of CITIES) { const k = key(c.name); byName.has(k) ? byName.get(k).push(c) : byName.set(k, [c]); }
const SHORT = { nyc: 'New York', 'new york city': 'New York', 'new york ny': 'New York', 'new york city ny': 'New York', manhattan: 'New York', brooklyn: 'New York', queens: 'New York', sf: 'San Francisco', 'san francisco ca': 'San Francisco', la: 'Los Angeles', 'los angeles ca': 'Los Angeles', dc: 'Washington, DC', washington: 'Washington, DC', philly: 'Philadelphia, PA', vegas: 'Las Vegas, NV', nola: 'New Orleans, LA', 'san francisco bay area': 'Bay Area', 'sf bay area': 'Bay Area', 'silicon valley': 'Bay Area', remote: 'Remote (US)', 'united states': '', usa: '', us: '' };
// Shared names where the best-known city is not clearly the largest.
const KNOWN = { cambridge: 'MA', rochester: 'NY', columbus: 'OH', 'kansas city': 'MO', burlington: 'VT', charleston: 'SC', richmond: 'VA', wilmington: 'DE', arlington: 'VA', albany: 'NY', manchester: 'NH', 'saint paul': 'MN' };
/** How prominent a place is. Places without a population count get a modest guess from their area. */
for (const c of CITIES) c.size = Math.max(c.people || Math.min(c.area * 500, 30000), KNOWN[key(c.name)] === c.state ? 100000 : 0);

function edits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const row = [i]; for (let k = 1; k <= b.length; k++) { row[k] = Math.min(one[k] + 1, row[k - 1] + 1, one[k - 1] + (a[i - 1] !== b[k - 1])); if (i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) row[k] = Math.min(row[k], two[k - 2] + 1); } two = one; one = row; }
  return one[b.length];
}
/** The state at the end of what was typed, as "Austin, TX", "austin tx" or "Austin, Texas". */
function splitState(text) {
  const t = text.replace(/,?\s*(usa|u\.s\.a?\.?|united states)$/i, '').trim(), words = plain(t.replace(/,/g, ' ')).split(' ');
  for (const n of [3, 2, 1]) { if (words.length <= n) continue; const tail = words.slice(-n).join(' ').toLowerCase(), code = CODE[tail] ?? (n === 1 && STATES[tail.toUpperCase()] ? tail.toUpperCase() : null); if (code) return [words.slice(0, -n).join(' '), code]; }
  return [t, null];
}
const memo = new Map();
/** What a typed location means: { kind: 'preset' | 'city' | 'state' | 'any' | 'text', label, ... }. */
export function resolve(typed) {
  const raw = String(typed ?? '').trim(), id = raw.toLowerCase(); if (!memo.has(id)) { if (memo.size > 2000) memo.clear(); memo.set(id, work(raw)); }
  return memo.get(id);
}
function work(raw, fixed = false) {
  const k = key(raw.replace(/,/g, ' '));
  if (Object.hasOwn(SHORT, k)) return SHORT[k] ? work(SHORT[k]) : { kind: 'any', label: 'United States' };
  if (!raw) return { kind: 'any', label: '' };
  const preset = LOCATIONS.find(l => l.toLowerCase() === raw.toLowerCase()); if (preset) return { kind: 'preset', label: preset };
  const state = CODE[k.replace(/ state$/, '')] ?? (/^[a-z]{2}$/i.test(raw) && STATES[raw.toUpperCase()] ? raw.toUpperCase() : null); if (state) return { kind: 'state', state, label: STATES[state] };
  const [name, st] = splitState(raw), all = byName.get(key(name)) ?? [], here = (st ? all.filter(c => c.state === st) : [...all]).sort((a, b) => b.size - a.size);
  // London or Dublin alone means the city abroad. With a state, it means the US one.
  if (here.length && !(!st && abroadOnly(raw))) {
    const pick = st ? here[0] : here.find(c => c.state === KNOWN[key(name)]) ?? (here.length === 1 || here[0].size >= 3 * here[1].size ? here[0] : null);
    return pick ? { kind: 'city', name: pick.name, state: pick.state, at: pick, label: `${pick.name}, ${pick.state}`, others: !st && here.some(c => c.state !== pick.state && c.area > 5), fixed } : { kind: 'city', name: here[0].name, state: null, top: here[0].state, label: here[0].name, others: true, fixed };
  }
  // A typo counts only when the first letter is right and one place is clearly nearest. Bigger places win ties.
  if (!fixed && !abroadOnly(raw) && k.length > 4) {
    const want = key(name), max = want.length < 8 ? 1 : 2; let best = null;
    for (const [n, list] of [...LOCATIONS.map(l => [l.toLowerCase(), [{ area: 1e6, size: 1e8, name: l }]]), ...byName]) {
      if (n[0] !== want[0]) continue; const d = edits(want, n, max); if (d > max) continue;
      const c = list.filter(x => !st || x.state === st).sort((a, b) => b.size - a.size)[0]; if (c && (!best || d < best.d || d === best.d && c.size > best.c.size)) best = { d, c };
    }
    if (best && best.c.area > 5) return { ...work(best.c.state ? `${best.c.name}, ${best.c.state}` : best.c.name, true), fixed: true };
  }
  return { kind: 'text', label: raw };
}

const RANKED = [...CITIES].sort((a, b) => b.size - a.size).map(c => ({ k: key(c.name), state: c.state, label: `${c.name}, ${c.state}` }));
const OTHERS = [...['Remote (US)', 'Remote (anywhere)', 'Bay Area'].map(l => [l]), ...Object.values(STATES).map(l => [/^(New York|Washington)$/.test(l) ? `${l} state` : l])].map(([label]) => ({ k: key(label), label, twin: / state$/.test(label) }));
/** Places that start with what has been typed so far, best known first. Falls back to the nearest spelling. */
export function suggest(typed, n = 6) {
  const raw = String(typed ?? '').trim().slice(0, 100), k = key(raw.replace(/,/g, ' ')); if (!k) return [];
  // "fremont, c" and "fremont ca" narrow by state as well.
  const cut = raw.includes(',') ? [key(raw.split(',')[0]), key(raw.split(',').slice(1).join(' '))] : (([a, st]) => st ? [key(a), st.toLowerCase()] : null)(splitState(raw));
  const inState = c => c.state.toLowerCase().startsWith(cut[1]) || STATES[c.state].toLowerCase().startsWith(cut[1]);
  const out = OTHERS.filter(o => k.length > 1 && !o.twin && o.k.startsWith(k)).slice(0, 3).map(o => o.label);
  if (Object.hasOwn(SHORT, k) && SHORT[k]) { const [name, st] = splitState(SHORT[k]), hit = RANKED.find(c => c.k === key(name) && (!st || c.state === st)); out.unshift(hit?.label ?? SHORT[k]); }
  for (const c of RANKED) { if (out.length >= n) break; if ((c.k.startsWith(k) || cut && (raw.includes(',') ? c.k === cut[0] : c.k.startsWith(cut[0])) && inState(c)) && !out.includes(c.label)) out.push(c.label); }
  const twin = OTHERS.find(o => k.length > 1 && o.twin && o.k.startsWith(k)); if (twin) out.splice(1, 0, twin.label); // the city of the same name comes first
  if (!out.length) { const p = resolve(raw); if (p.fixed) out.push(p.label); }
  return [...new Set(out)].slice(0, n);
}

const ESC = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), NAMES = Object.values(STATES).sort((a, b) => b.length - a.length).join('|');
const AFTER = new RegExp(`^(?: city| metro| area| office| hq)?\\s*,?\\s*\\(?(?:(${Object.keys(STATES).join('|')})\\b|(${NAMES})\\b(?!,? DC))`), BEFORE = new RegExp(`\\b(${Object.keys(STATES).join('|')}) $`);
/** The state written beside a city name in a job's location, if there is one. */
function stateBeside(loc, from, to) {
  const m = loc.slice(to).match(AFTER), b = loc.slice(0, from).match(BEFORE);
  return m ? m[1] ?? CODE[m[2].toLowerCase()] : b && /\bUS [A-Z]{2} $/.test(loc.slice(0, from)) ? b[1] : null;
}
const miles = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return 3959 * Math.hypot(x, y); };
const tests = new Map();
/** Returns a test for "this job is in the typed place". Kept, because building one is slow and it is run on every job. */
export function placeTest(typed) {
  const k = String(typed ?? '').trim().toLowerCase(); if (!tests.has(k)) { if (tests.size > 200) tests.clear(); tests.set(k, makeTest(typed)); }
  return tests.get(k);
}
function makeTest(typed) {
  const p = resolve(typed);
  if (p.kind === 'any') return () => true;
  if (p.kind === 'preset' || p.kind === 'text') return j => matchesPlace(j, p.label);
  if (p.kind === 'state') { const full = new RegExp(`\\b${ESC(STATES[p.state])}\\b`, 'i'), code = new RegExp(`(?:,\\s*|\\bUS |\\()${p.state}\\b`), clash = { VA: /\bWest Virginia\b/gi, WA: /\bWashington,? D\.?C\b\.?/gi, NY: /\bNew York City\b/gi, KS: /\bArkansas\b/gi }[p.state];
    return j => { const l = plain(j.location ?? ''), t = clash && p.state !== 'NY' ? l.replace(clash, ' ') : l; return !abroadOnly(j.location ?? '') && (full.test(t) || code.test(t)); }; }
  const own = new RegExp(`(?<![\\w])${ESC(plain(p.name))}(?![\\w])`, 'gi');
  const near = p.at ? CITIES.filter(c => c !== p.at && Math.abs(c.lat - p.at.lat) < 0.5 && miles(c, p.at) <= MILES) : [], states = new Map();
  for (const c of near) states.set(key(c.name), (states.get(key(c.name)) ?? new Set()).add(c.state));
  const around = near.length ? new RegExp(`(?<![\\w])(?:${[...new Set(near.map(c => ESC(plain(c.name))))].sort((a, b) => b.length - a.length).join('|')})(?![\\w])`, 'gi') : null;
  return j => {
    const loc = plain(j.location ?? ''); if (!loc) return false;
    for (const m of loc.matchAll(own)) {
      const st = stateBeside(loc, m.index, m.index + m[0].length); if (st ? !p.state || st === p.state : false) return true;
      // Without a state beside it, the name counts unless that part of the location is in another country.
      if (!st && !abroadOnly(loc.slice(m.index).split(/[;|•]/)[0]) && !/^(?: city)?\s*,?\s*(UK|England|Canada|Ontario|Australia|Ireland)\b/i.test(loc.slice(m.index + m[0].length))) return true;
    }
    // A nearby town counts only with its state, because many towns share a name.
    if (around) for (const m of loc.matchAll(around)) { const st = stateBeside(loc, m.index, m.index + m[0].length); if (st && states.get(key(m[0]))?.has(st)) return true; }
    return false;
  };
}
export const MAX_PLACES = 5;
/** Several locations are stored as one line: "Baltimore, MD; Fremont, CA". */
export const splitPlaces = s => [...new Map(String(s ?? '').split(';').map(x => x.trim().slice(0, 100)).filter(Boolean).map(x => [x.toLowerCase(), x])).values()].slice(0, MAX_PLACES);
/** One line about how all the locations were read. */
export function placesNote(list) {
  if (list.length < 2) return placeNote(list[0]);
  const read = list.map(resolve), cities = read.some(p => p.kind === 'city' && p.state), vague = read.filter(p => p.kind === 'city' && !p.state).map(p => p.name), odd = read.filter(p => p.kind === 'text' && !abroadOnly(p.label)).map(p => `"${p.label}"`);
  return `Showing jobs in ${orList(read.map(p => p.label))}${cities ? `, including places within ${MILES} miles of each city` : ''}.${vague.length ? ` Several states have a ${orList(vague)}, so add the state to narrow it.` : ''}${odd.length ? ` ${orList(odd)} is not a US city or state we know.` : ''}`;
}
export const orList = a => a.length < 2 ? a.join('') : a.length === 2 ? a.join(' or ') : `${a.slice(0, -1).join('; ')}; or ${a.at(-1)}`;
/** A short line for the results page about how the location was read. */
export function placeNote(typed) {
  const p = resolve(typed); if (!typed || p.kind !== 'city' && !p.fixed) return p.kind === 'text' && typed ? abroadOnly(p.label) ? `Showing jobs that mention ${p.label}. For a US city with that name, add its state.` : `"${p.label}" is not a US city or state we know, so jobs that mention it are shown.` : null;
  if (p.kind !== 'city') return `Showing ${p.label}.`;
  if (!p.state) return `Several states have a ${p.name}. Add the state, such as ${p.name}, ${p.top}, to narrow it.`;
  return `Showing jobs within ${MILES} miles of ${p.label}.${p.others ? ` For another ${p.name}, add its state.` : ''}`;
}
