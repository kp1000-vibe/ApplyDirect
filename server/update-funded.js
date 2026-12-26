// Rebuilds funded.json: private startups with venture funding. Run with: npm run update-startups
// Two public lists: Wikipedia's current unicorns, and active companies funded by Y Combinator.
import { writeFile } from 'node:fs/promises';
const read = async u => { const r = await fetch(u, { headers: { 'user-agent': 'company-list-builder/1.0' }, signal: AbortSignal.timeout(40000) }); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r.json(); };
const PAGE = 'List_of_unicorn_startup_companies';
const [{ parse }, yc] = await Promise.all([read(`https://en.wikipedia.org/w/api.php?action=parse&page=${PAGE}&prop=wikitext|revid&format=json&formatversion=2`), read('https://yc-oss.github.io/api/companies/all.json')]);
const text = parse.wikitext, current = text.slice(text.search(/==\s*List\s*==/), text.search(/==\s*Former unicorns/));
const names = new Set();
for (const row of current.split(/\n\|-[^\n]*/).slice(1)) {
  const cell = row.trim().split('\n')[0]; if (!/^\|(?![}|])/.test(cell)) continue;
  const n = cell.slice(1).split('||')[0].replace(/<ref[^>]*\/>|<ref.*?(<\/ref>|$)/g, '').replace(/\{\{.*?\}\}/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:\S+ ([^\]]*)\]/g, '$1').replace(/<[^>]+>|'{2,}/g, '').replace(/&amp;/g, '&').trim();
  if (n.length > 1 && !/^\d+(\.\d+)?$/.test(n)) names.add(n);
}
const unicorns = names.size;
// Small startups often share a one-word name with another company, so those count only from 50 people up.
for (const c of yc) if (c.status === 'Active' && !c.nonprofit && c.name?.trim() && c.team_size >= (/[\s\d.]/.test(c.name.trim()) ? 10 : 50)) names.add(c.name.trim());
if (unicorns < 300 || names.size - unicorns < 300) throw new Error(`Only ${unicorns} unicorns and ${names.size - unicorns} other startups were found, so the old list was kept.`);
await writeFile(new URL('./funded.json', import.meta.url), JSON.stringify({ sources: [`https://en.wikipedia.org/wiki/${PAGE}?oldid=${parse.revid}`, 'https://github.com/yc-oss/api'], asOf: new Date().toISOString().slice(0, 10), names: [...names].sort() }).replaceAll('","', '",\n"'));
console.log(`${names.size} startups saved: ${unicorns} unicorns and ${names.size - unicorns} more from Y Combinator`);
