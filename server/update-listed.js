// Rebuilds listed.json: companies on Nasdaq, NYSE and NYSE American, without penny stocks. Run with: npm run update-companies
import { writeFile } from 'node:fs/promises';
const REPO = 'rreichel3/US-Stock-Symbols', PENNY = 5; // a penny stock is commonly defined as one priced under $5
const read = async u => { const r = await fetch(u, { signal: AbortSignal.timeout(40000) }); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r.json(); };
const [{ sha, commit }] = await read(`https://api.github.com/repos/${REPO}/commits?per_page=1`);
const rows = (await Promise.all(['nasdaq', 'nyse', 'amex'].map(x => read(`https://raw.githubusercontent.com/${REPO}/${sha}/${x}/${x}_full_tickers.json`)))).flat();
const NOT_SHARES = /\b(warrants?|rights?|units?|preferred|preference|notes?|debentures?|bonds?|etfs?|etns?|funds?|subordinated|convertible|depositary shares?,? each representing (a |an )?1\/|perpetual)\b/i;
const tidy = n => n.replace(/\s+/g, ' ').replace(/[\s,-]+((class|series) [a-z]\b.*|(new )?(common|ordinary|capital|subordinate|registered|american|voting|limited voting|depositary|sponsored) (stock|shares?|units?|depositary|deposit|voting|subordinate|registry).*|\(?(adrs?|ads)\b.*|common stock.*|shares of beneficial.*|n\.?y\.? registry.*)$/i, '').replace(/\s*\((the|de|new|canada|ireland|delaware|holding company)\)/gi, '').replace(/[\s,]+$/, '');
const names = new Set();
for (const r of rows) {
  const price = +String(r.lastsale).replace(/[$,]/g, '');
  if (!(price >= PENNY) || !(+r.marketCap > 0) || /blank checks/i.test(r.industry ?? '') || NOT_SHARES.test(r.name)) continue;
  const n = tidy(r.name); if (n.length > 1) names.add(n);
}
if (names.size < 2000) throw new Error(`Only ${names.size} companies were found, so the old list was kept.`);
await writeFile(new URL('./listed.json', import.meta.url), JSON.stringify({ source: `https://github.com/${REPO}`, revision: sha, asOf: commit.committer.date.slice(0, 10), minimumPrice: PENNY, names: [...names].sort() }, null, 0).replaceAll('","', '",\n"'));
console.log(`${names.size} companies saved, prices as of ${commit.committer.date.slice(0, 10)}`);
