// Match scoring. Every factor is 0-100; the weights turn them into one score. No AI needed.
import { domainsIn, family, mainDomains, LEVELS, noSponsorship, qualifications, related, reportingLine, skillsIn, yearsRequired } from './text.js';
import { placeTest } from './places.js';

export const DEFAULT_WEIGHTS = { skills: 25, experience: 25, seniority: 20, domain: 15, impact: 10, location: 5 };
export const FACTOR_LABEL = { skills: 'Skills', experience: 'Relevant experience', seniority: 'Seniority and scope', domain: 'Industry and domain', impact: 'Leadership and impact', location: 'Location and preferences' };
export const category = s => s >= 80 ? 'Strong match' : s >= 65 ? 'Good match' : s >= 45 ? 'Stretch opportunity' : 'Low match';
/** Letter grade shown on each result. */
export const grade = s => s >= 80 ? 'A' : s >= 65 ? 'B' : s >= 50 ? 'C' : s >= 35 ? 'D' : 'F';
const clamp = n => Math.max(0, Math.min(100, Math.round(n)));
const low = a => new Set((a ?? []).map(x => x.toLowerCase()));

export function total(factors, weights = DEFAULT_WEIGHTS) {
  const sum = Object.keys(DEFAULT_WEIGHTS).reduce((n, k) => n + (weights[k] ?? 0), 0) || 1;
  return clamp(Object.keys(DEFAULT_WEIGHTS).reduce((n, k) => n + factors[k].score * (weights[k] ?? 0), 0) / sum);
}

export function score(p, job, weights = DEFAULT_WEIGHTS) {
  const text = job.description ?? '', prefs = p.prefs ?? {}, f = {}, good = [], gaps = [], missing = [];
  const { required, preferred } = qualifications(text);
  const blind = !text;
  if (blind) missing.push('The full description could not be loaded, so skills and domain are scored as unknown.');

  const mine = low(p.skills), all = skillsIn(text), inReq = skillsIn(required.join('\n'));
  const must = inReq.length >= 3 ? inReq : all;
  const has = s => mine.has(s.toLowerCase());
  const hit = must.filter(has), miss = must.filter(s => !has(s)), nice = skillsIn(preferred.join('\n')).filter(s => !must.includes(s));
  if (must.length < 3) { f.skills = { score: 50, known: false, why: 'The posting names too few specific skills to compare.' }; missing.push('Specific required skills'); }
  else {
    const extra = nice.length ? nice.filter(has).length / nice.length : hit.length / must.length;
    f.skills = { score: clamp(100 * (.8 * hit.length / (must.length + 1) + .2 * extra)), known: true, why: `${hit.length} of ${must.length} ${inReq.length >= 3 ? 'required' : 'mentioned'} skills the app recognized are in your profile.` };
    if (hit.length) good.push({ label: 'Skills that transfer', text: hit.slice(0, 8).join(', ') });
    if (miss.length) gaps.push({ label: inReq.length >= 3 ? 'Required skills not in your profile' : 'Mentioned skills not in your profile', text: miss.slice(0, 8).join(', ') });
  }

  const jf = job.family ?? family(job.title), pf = p.family ?? family(p.roles?.[0]?.title ?? '');
  const need = yearsRequired(text), have = p.relevantYears ?? p.years ?? 0;
  const kin = !jf || !pf ? .5 : jf === pf ? 1 : related(jf, pf) ? .6 : .2;
  const ratio = need ? Math.min(1, have / need) : have ? .8 : .4;
  f.experience = { score: clamp(100 * kin * (.35 + .65 * ratio)), known: !!(jf && pf), why: `${kin === 1 ? `Your background is in ${jf.toLowerCase()}` : jf && pf ? `This is a ${jf.toLowerCase()} role; your background is ${pf.toLowerCase()}` : 'The job function could not be compared'}. ${need ? `Asks for ${need}+ years; you show about ${have}.` : 'No years requirement was found.'}` };
  if (kin === 1 && have) good.push({ label: 'Relevant experience', text: `About ${have} years in ${jf.toLowerCase()}${need ? ` against ${need}+ asked` : ''}` });
  if (need && have < need) gaps.push({ label: 'Experience', text: `The posting asks for ${need}+ years and your profile shows about ${have}` });
  if (kin < 1 && jf && pf) gaps.push({ label: 'Job function', text: `${jf} rather than ${pf}` });
  if (!need) missing.push('Years of experience required');

  const d = LEVELS.indexOf(job.level) - LEVELS.indexOf(p.level ?? 'Mid');
  f.seniority = { score: d === 0 ? 100 : d < 0 ? [75, 45, 25][Math.min(2, -d - 1)] : [65, 35, 10][Math.min(2, d - 1)], known: true, why: d === 0 ? `Both are ${job.level} level by title.` : `The title reads as ${job.level}; your current level reads as ${p.level}.` };
  if (d === 0) good.push({ label: 'Seniority', text: `${job.level} level matches your current level` });
  else gaps.push({ label: 'Seniority', text: d > 0 ? `A step up from ${p.level} to ${job.level}` : `${job.level} is below your current ${p.level} level` });

  const main = mainDomains(text), jd = main.map(x => x[0]), mentions = main.reduce((n, x) => n + x[1], 0), md = low([...(p.domains ?? []), ...(prefs.industries ?? [])]), shared = jd.filter(x => low(p.domains).has(x.toLowerCase()));
  if (!jd.length) { f.domain = { score: 50, known: false, why: 'The posting does not make its industry clear.' }; missing.push('Industry or domain focus'); }
  else {
    f.domain = { score: shared.length ? clamp(25 + 70 * main.filter(x => shared.includes(x[0])).reduce((n, x) => n + x[1], 0) / (mentions + 1)) : jd.some(x => md.has(x.toLowerCase())) ? 35 : 20, known: true, why: shared.length ? `Shared: ${shared.join(', ')}.` : `Focus on ${jd.slice(0, 3).join(', ')} is not in your background.` };
    if (shared.length) good.push({ label: 'Domain advantage', text: shared.join(', ') });
    const lacking = jd.filter(x => !shared.includes(x));
    if (lacking.length) gaps.push({ label: 'Domain knowledge', text: lacking.join(', ') });
  }

  const wantsPeople = all.includes('People management'), leads = (p.leadership ?? []).length, wins = (p.achievements ?? []).length;
  f.impact = { score: clamp(Math.min(60, wins * 12) + (leads ? 40 : 0) - (wantsPeople && !has('People management') ? 30 : 0)), known: true, why: `${wins} measurable result${wins === 1 ? '' : 's'} and ${leads} leadership example${leads === 1 ? '' : 's'} in your profile.` };
  if (wantsPeople && !has('People management')) gaps.push({ label: 'People management', text: 'The posting mentions managing or coaching people; your profile does not show it' });
  const proof = achievementsFor(p, job, 2);
  if (proof.length) good.unshift({ label: 'Results to lead with', text: proof.join(' / ') });

  const wants = prefs.locations ?? [], mode = prefs.workplaces ?? [];
  let ls = 50, lw = 'You have not set location preferences.';
  if (wants.length || mode.length) {
    const okPlace = !wants.length || wants.some(w => placeTest(w)(job)), okMode = !mode.length || !job.workplace || mode.includes(job.workplace);
    ls = okPlace && okMode ? 100 : okPlace || okMode ? 40 : 0;
    lw = okPlace ? okMode ? 'Fits your location preferences.' : `Listed as ${job.workplace}, which is not one you chose.` : `${job.location} is outside your preferred locations.`;
    if (ls < 100) gaps.push({ label: 'Location', text: lw });
  }
  if (prefs.minComp) {
    if (!job.comp) missing.push('Pay range');
    else if (job.comp.currency === 'USD' && job.comp.max < prefs.minComp) { ls = Math.min(ls, 30); gaps.push({ label: 'Pay', text: `Top of the posted range is below your $${prefs.minComp.toLocaleString('en-US')} target` }); }
  } else if (!job.comp) missing.push('Pay range');
  if (prefs.sponsorship) {
    if (noSponsorship(text)) { ls = 0; gaps.push({ label: 'Visa sponsorship', text: 'The posting appears to rule out sponsorship' }); }
    else missing.push('Whether visa sponsorship is offered');
  }
  f.location = { score: ls, known: !!(wants.length || mode.length), why: lw };
  if (!reportingLine(text)) missing.push('Who the role reports to');

  // A different job function should never look like a good match on keywords alone.
  let s = total(f, weights);
  if (kin <= .2) s = Math.min(s, 44); else if (kin < 1 && jf && pf) s = Math.min(s, 64);
  return { score: s, category: category(s), factors: f, good, gaps, missing: [...new Set(missing)], by: 'rules' };
}

export function achievementsFor(p, job, n = 2) {
  const want = new Set([...skillsIn(`${job.title}\n${job.description ?? ''}`), ...domainsIn(job.description ?? '')]);
  return (p.achievements ?? []).map((a, i) => ({ a, r: [...skillsIn(a), ...domainsIn(a)].filter(x => want.has(x)).length * 2 + (/\$/.test(a) ? 1 : 0) - i / 100 })).sort((x, y) => y.r - x.r).slice(0, n).map(x => x.a);
}
