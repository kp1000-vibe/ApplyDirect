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
