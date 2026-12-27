// Serper: Google results for the hiring manager lookup. Cheaper than Claude's own web search.
let send = (...a) => fetch(...a);
export function setFetch(f) { send = f; } // for tests
const key = () => process.env.SERPER_API_KEY?.trim();
export const connected = () => !!key();
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

/** The public LinkedIn profile whose title names this person, when the result also mentions the company. */
export async function profileOf(name, company) {
  const flat = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), who = flat(name), co = flat(company).replace(/[,.]? (inc|corp|corporation|company|llc|ltd)\.?$/, '');
  const hits = (await google(`"${name.replace(/"/g, '')}" ${company.replace(/"/g, '')} LinkedIn`)).filter(x => /^https:\/\/([a-z]+\.)?linkedin\.com\/in\//i.test(x.url) && flat(x.title).startsWith(who) && flat(`${x.title} ${x.text}`).includes(co));
  return hits[0] ?? null;
}
const HIRES = /recruit|talent|sourcer|sourcing/i, OTHER = /executive|campus|early career|university|clinical|gtm|sales|business|design|marketing|finance|legal/i;
/** A recruiter at the job's company, taken from public LinkedIn results. Only someone whose own headline says "recruiter at" that company counts, and one who hires for this kind of work comes first. */
export async function recruiterFor(job, field = '') {
  const co = job.company.replace(/"/g, '').replace(/[,.]? (inc|corp|corporation|company|llc|ltd)\.?$/i, '').trim();
  // The company must end there, so "at Block Renovation" is not Block.
  const works = new RegExp(`(?:\\bat|@)\\s*${co.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s*(?:$|[|,.·()!…–-]))`, 'i');
  const fits = [];
  for (const x of await google(`site:linkedin.com/in "${co}" (recruiter OR "talent acquisition") ${field}`.trim())) {
    if (!/^https:\/\/([a-z]+\.)?linkedin\.com\/in\//i.test(x.url)) continue;
    const cut = x.title.replace(/\s*\|\s*LinkedIn\s*$/i, '').match(/^(.+?)\s[-–—]\s(.+)$/); if (!cut) continue;
    let line = cut[2].trim();
    // Google shortens long titles. The preview often starts with the full headline.
    const start = line.replace(/\s*(\.\.\.|…)$/, ''), full = x.text.split(' · ')[0].trim();
    if (start !== line && full.startsWith(start)) line = full;
    const at = line.match(works), role = at && line.slice(0, at.index).split('|').pop().trim();
    if (!role || !HIRES.test(role) || /\b(ex|former|formerly|previously)\b/i.test(role)) continue;
    const has = t => !!field && t.toLowerCase().includes(field.toLowerCase());
    const points = (has(role) ? 3 : 0) + (has(x.text) ? 1 : 0) + (/\btech(nical)?\b/i.test(role) ? 2 : 0) - (OTHER.test(role) && !has(role) ? 3 : 0) - (/^https:\/\/(?!www\.)/i.test(x.url) ? 5 : 0);
    fits.push({ name: cut[1].replace(/\s*\(.*?\)/g, '').replace(/,.*$/, '').trim(), title: `${role} ${line.slice(at.index, at.index + at[0].length)}`.slice(0, 200), url: x.url, source: x.title, points });
  }
  return fits.sort((a, b) => b.points - a.points)[0] ?? null;
}
/** One Google search. Returns the result links with their titles and preview text. */
export async function google(q) {
  let r;
  try { r = await send('https://google.serper.dev/search', { method: 'POST', headers: { 'X-API-KEY': key(), 'content-type': 'application/json' }, body: JSON.stringify({ q, num: 10 }), signal: AbortSignal.timeout(20000) }); }
  catch { throw fail('Serper could not be reached.'); }
  if (!r.ok) {
    const why = String(await r.json().then(d => d.message, () => '') ?? '').slice(0, 150);
    throw /credit/i.test(why) ? fail('Your Serper credits have run out.', 402) : r.status === 401 || r.status === 403 ? fail('Serper rejected the API key. Check it in the .env file.', 401) : r.status === 429 ? fail('Serper asked us to slow down. Try again in a minute.', 429) : fail(`Serper returned an error (${r.status}${why ? `: ${why}` : ''}).`);
  }
  const rows = ((await r.json()).organic ?? []).filter(x => x.link);
  return rows.map(x => ({ url: x.link, title: x.title ?? '', text: x.snippet ?? '', age: x.date ?? null }));
}
