// Resume file to text, and a rules-based profile used when AI is not connected.
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { domainsIn, family, level, LEVELS, skillsIn } from './text.js';

export async function readResume(name, buf) {
  const pdf = buf.subarray(0, 5).toString() === '%PDF-', zip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (!pdf && !(zip && /\.docx$/i.test(name))) throw Object.assign(new Error('Upload a PDF or DOCX file.'), { status: 400 });
  let text;
  try {
    if (pdf) text = (await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: false })).text.join('\n');
    else text = (await mammoth.extractRawText({ buffer: buf })).value;
  } catch { throw Object.assign(new Error('That file could not be read. It may be damaged or password-protected.'), { status: 400 }); }
  text = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length < 200) throw Object.assign(new Error('Almost no text was found. If this is a scanned resume, export a text-based PDF or DOCX.'), { status: 400 });
  return text;
}

const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DATE = String.raw`(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,? ?|(\d{1,2})\/)?((?:19|20)\d\d)`;
const RANGE = new RegExp(`${DATE}\\s*(?:-|–|—|to)\\s*(?:${DATE}|(present|current|now))`, 'i');
const month = (m, n, y, end) => +y * 12 + (m ? MON.indexOf(m.toLowerCase()) : n ? +n - 1 : end ? 11 : 0);
export const emptyPrefs = () => ({ titles: [], locations: [], companies: [], industries: [], levels: [], minComp: null, employment: '', workplaces: [], sponsorship: false, notes: '' });

export function ruleProfile(text, today = new Date()) {
  const nowM = today.getFullYear() * 12 + today.getMonth();
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const eduAt = lines.findIndex(l => /^(education|academic)/i.test(l));
  const roles = [];
  lines.forEach((l, i) => {
    const m = l.match(RANGE);
    if (!m || (eduAt >= 0 && i > eduAt && !lines.slice(eduAt, i).some(x => /^(professional |work )?experience/i.test(x))) || /university|college|b\.?s\.?c?\b|bachelor|master of|mba/i.test(l)) return;
    const start = month(m[1], m[2], m[3]), end = m[7] ? nowM : Math.min(nowM, month(m[4], m[5], m[6], true));
    if (end < start) return;
    const rest = l.replace(RANGE, '').replace(/[|•,()\s–—-]+$/, '').trim();
    const near = [rest, lines[i - 1], lines[i + 1]].filter(x => x && x.length < 110 && !/^[-•●▪]/.test(x));
    const title = near.find(x => family(x));
    if (!title) return;
    const parts = title.split(/\s+[|•–—]\s+|\s+at\s+|\t/).map(x => x.trim()).filter(Boolean);
    const t = parts.find(p => family(p)) ?? title;
    const company = parts.find(p => p !== t) ?? near.find(x => x !== title && !RANGE.test(x)) ?? '';
    roles.push({ title: t, company: company.split(/\s+[|•]\s+/)[0], start, end });
  });
  const months = rs => { let total = 0, last = -1; for (const r of [...rs].sort((a, b) => a.start - b.start)) { const s = Math.max(r.start, last); if (r.end > s) total += r.end - s; last = Math.max(last, r.end); } return Math.round(total / 12); };
  const recent = [...roles].sort((a, b) => b.end - a.end || b.start - a.start);
  const fam = recent[0] ? family(recent[0].title) : family(lines.slice(0, 6).join(' '));
  const bullets = lines.map(l => l.replace(/^[-•●▪*]\s*/, ''));
  const achievements = bullets.filter(l => l.length > 35 && l.length < 420 && !RANGE.test(l) && /(\$\s?\d|\d+(\.\d+)?\s?%|\b\d+(\.\d+)?[xX]\b|\b\d[\d,.]*\+?\s?([MBK]\b|million|billion|users|customers|teams))/.test(l)).slice(0, 12);
  const leadership = bullets.filter(l => l.length > 25 && l.length < 420 && /\b(led|managed|mentored|hired|built (a|the) team|direct reports|cross-functional|coached)\b/i.test(l)).slice(0, 8);
  const level_ = recent[0] ? level(recent[0].title) : 'Mid';
  const skills = skillsIn(text), domains = domainsIn(text), years = months(roles);
  const gaps = [];
  if (!roles.length) gaps.push('No dated roles were recognised. Add your titles and years below.');
  if (achievements.length < 3) gaps.push('Few measurable results were found. Numbers make matching and outreach stronger.');
  if (LEVELS.indexOf(level_) >= 5 && !/\b(managed|direct reports|hired|team of)\b/i.test(text)) gaps.push('People-management scope is not explicit.');
  const nameLine = lines.slice(0, 4).find(l => /^[A-Z][\p{L}'.-]+( [A-Z][\p{L}'.-]*){1,3}$/u.test(l) && !family(l)) ?? '';
  return {
    name: nameLine, headline: recent[0] ? `${recent[0].title}${recent[0].company ? ` at ${recent[0].company}` : ''}` : '',
    roles: recent.map(r => ({ title: r.title, company: r.company, years: +(Math.max(1, r.end - r.start) / 12).toFixed(1) })),
    years, relevantYears: fam ? months(roles.filter(r => family(r.title) === fam)) : years, family: fam, level: level_,
    skills, domains, achievements, leadership, specialization: [fam, ...domains.slice(0, 2)].filter(Boolean).join(', '),
    strengths: [...achievements].sort((a, b) => (/\$/.test(b) ? 1 : 0) - (/\$/.test(a) ? 1 : 0)).slice(0, 3), gaps, parsedBy: 'rules',
  };
}
