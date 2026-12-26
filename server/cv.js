// Resume builder: checks every line against the person's own resume, fits it to 1 or 2 pages, and writes PDF and Word files.
// The layout is what applicant tracking systems read best: one column, standard headings, plain bullets, real text, no tables, images or page headers.
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { skillsIn } from './text.js';

const squash = s => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const wordsOf = s => String(s ?? '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
const numbers = s => (String(s ?? '').match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(n => n.replace(/,/g, ''));
const tidy = s => String(s ?? '').replace(/\s*[│┃｜]\s*/g, ' | ').replace(/\s+/g, ' ').trim();
/** Nearly the same point: most words of the shorter one are in the longer one. */
const alike = (a, b) => { const [s, l] = [a, b].map(t => new Set(wordsOf(t))).sort((x, y) => x.size - y.size); return [...s].filter(w => l.has(w)).length >= s.size * 0.8; };

/** Keeps only what the resume supports. Returns the resume and plain notes about anything taken out. */
export function vet(cv, text, profile = {}) {
  const flat = squash(text), list = ` ${wordsOf(text).join(' ')} `, set = new Set(wordsOf(text)), nums = new Set(numbers(text)), known = new Set(skillsIn(text)), notes = [];
  const within = s => !!squash(s) && flat.includes(squash(s));
  const grounded = s => wordsOf(s).every(w => set.has(w) || flat.includes(w) && w.length > 5) && wordsOf(s).length > 0;
  const honest = (s, from) => numbers(s).every(n => from.has(n)) && skillsIn(s).every(k => known.has(k));
  const years = new Set([...nums, ...[profile.years, profile.relevantYears].filter(Number.isFinite).flatMap(y => [String(Math.floor(y)), String(Math.round(y))])]);
  // A resume read from a PDF breaks sentences across lines, so a quoted line is followed to the end of its sentence.
  const flow = tidy(text), whole = s => { const i = flow.toLowerCase().indexOf(s.toLowerCase()); if (i < 0 || /[.!?]$/.test(s)) return s; const m = flow.slice(i + s.length).match(/^.{0,300}?[.!?](?=\s|$)/); return m && !/•/.test(m[0]) && (s.split('(').length > s.split(')').length || /^\s?[a-z,;)]/.test(m[0])) ? s + m[0] : s; };
  let fixed = 0;
  const bullet = b => {
    const own = whole(tidy(b.source).replace(/^[-•●▪*]\s*/, '')); if (!within(own)) { fixed++; return null; }
    if (honest(b.text, new Set(numbers(own))) && skillsIn(b.text).every(k => skillsIn(own).includes(k))) return tidy(b.text);
    fixed++; return own; // the person's own wording is always safe
  };
  const roles = cv.roles.filter(r => within(r.title) && within(r.company)).map(r => ({
    title: tidy(r.title), company: tidy(r.company), location: grounded(r.location) ? tidy(r.location) : '', dates: grounded(r.dates) ? tidy(r.dates) : '', bullets: r.bullets.map(bullet).filter(Boolean).reduce((kept, t) => { const i = kept.findIndex(k => alike(k, t)); if (i < 0) kept.push(t); else if (t.length > kept[i].length) kept[i] = t; return kept; }, []) }));
  const lines = a => a.map(tidy).filter(grounded);
  const out = {
    name: within(cv.name) ? tidy(cv.name) : tidy(profile.name), contact: cv.contact.flatMap(c => tidy(c).split(' | ')).filter(within),
    summary: (tidy(cv.summary).match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*/g) ?? []).map(s => s.trim()).filter(s => s && honest(s, years) && !/\b(I|he|she|his|her|hers|him|they|their|my)\b/i.test(s)).join(' '),
    skills: cv.skills.flatMap(s => tidy(s).split(/\s*(?:,(?![^(]*\))| \| )\s*/)).filter(s => wordsOf(s).length && list.includes(` ${wordsOf(s).join(' ')} `)).reduce((kept, s) => { if (!kept.some(k => wordsOf(s).every(w => wordsOf(k).includes(w)))) kept.push(s); return kept; }, []),
    roles, education: lines(cv.education), certifications: lines(cv.certifications),
    projects: cv.projects.filter(p => within(p.name)).map(p => { const t = bullet(p); return t && (squash(t).startsWith(squash(p.name)) ? t : `${tidy(p.name)}: ${t}`); }).filter(Boolean),
  };
  const gone = (profile.roles ?? []).filter(r => r.company && !roles.some(x => squash(x.company).includes(squash(r.company)) || squash(r.company).includes(squash(x.company)))).map(r => r.company);
  for (const [k, label] of [['education', 'education'], ['certifications', 'certification'], ['projects', 'project']]) if (out[k].length < cv[k].length) notes.push(`An ${label} line was left out because it did not match your resume.`.replace('An c', 'A c').replace('An p', 'A p'));
  if (gone.length) notes.push(`Check that these jobs are included: ${[...new Set(gone)].join(', ')}.`);
  if (roles.some(r => !r.dates)) notes.push('A job has no dates. Add them if you can.');
  if (!out.contact.some(c => /@/.test(c))) notes.push('No email address was found in your resume. Add one before you apply.');
  if (!out.contact.some(c => numbers(c).join('').length >= 7 && !/linkedin|@/i.test(c))) notes.push('No phone number was found in your resume.');
  if (fixed) notes.push(`${fixed} ${fixed === 1 ? 'line' : 'lines'} went beyond your resume, so your own wording was used or the line was left out.`);
  return { cv: out, notes };
}

/** The resume as a flat list of lines, shared by the page preview, the PDF and the Word file. */
export function blocks(cv) {
  const b = [{ k: 'name', t: cv.name }]; if (cv.contact.length) b.push({ k: 'contact', t: cv.contact.join(' | ') });
  const section = (title, items) => { if (items.length) b.push({ k: 'head', t: title }, ...items); };
  section('Summary', cv.summary ? [{ k: 'text', t: cv.summary }] : []);
  section('Skills', cv.skills.length ? [{ k: 'text', t: cv.skills.join(', ') }] : []);
  section('Experience', cv.roles.flatMap(r => [{ k: 'role', t: r.title, right: r.dates }, { k: 'sub', t: [r.company, r.location].filter(Boolean).join(', ') }, ...r.bullets.map(t => ({ k: 'bullet', t }))]));
  section('Projects', cv.projects.map(t => ({ k: 'bullet', t })));
  section('Education', cv.education.map(t => ({ k: 'text', t })));
  section('Certifications', cv.certifications.map(t => ({ k: 'text', t })));
  return b;
}
const W = 612, H = 792, M = 50, INDENT = 13; // US Letter, in points
const look = (k, size) => ({ name: { size: size + 9, bold: true, before: 0, after: 1 }, contact: { size, before: 0, after: 2 }, head: { size: size + 1.5, bold: true, before: 9, after: 3 }, role: { size: size + 0.5, bold: true, before: 5, after: 0 }, sub: { size, before: 0, after: 1 }, bullet: { size, before: 1.5, after: 0 }, text: { size, before: 1, after: 0 } })[k];
const lead = s => Math.round(s * 1.22 * 20) / 20;

const doc = await PDFDocument.create(), REG = await doc.embedFont(StandardFonts.Helvetica), BOLD = await doc.embedFont(StandardFonts.HelveticaBold), OK = new Set(REG.getCharacterSet());
/** The standard PDF fonts cover Western European letters only. Others lose their accent, and what is left is reported. */
const safe = s => [...String(s).replace(/[\u2010-\u2012\u2212]/g, '-').replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ').replace(/[\u200b-\u200f\ufeff]/g, '')].map(c => OK.has(c.codePointAt(0)) ? c : [...c.normalize('NFKD')].filter(x => OK.has(x.codePointAt(0))).join('')).join('');
const lost = s => [...String(s)].some(c => /\p{L}/u.test(c) && !safe(c));

/** Width as drawn: letter by letter, because the file does not tighten pairs such as "AV". */
const wide = (font, s, size) => { let n = 0; for (const c of s) n += font.widthOfTextAtSize(c, size); return n; };
function wrap(text, font, size, width, first = width) {
  const out = []; let line = '';
  for (let w of safe(text).split(/\s+/).filter(Boolean)) {
    const room = () => out.length ? width : first;
    if (line && wide(font, `${line} ${w}`, size) > room()) { out.push(line); line = ''; }
    while (!line && wide(font, w, size) > room()) { let n = w.length - 1; while (n > 1 && wide(font, w.slice(0, n), size) > room()) n--; out.push(w.slice(0, n)); w = w.slice(n); } // a very long link
    line = line ? `${line} ${w}` : w;
  }
  return line ? [...out, line] : out;
}
/** Places every line on a page. Headings stay with the lines below them. */
function layout(cv, size) {
  const items = blocks(cv).map(b => {
    const s = look(b.k, size), font = s.bold ? BOLD : REG, x = b.k === 'bullet' ? M + INDENT : M, right = b.right ? safe(b.right) : '', rw = right ? wide(REG, right, size) : 0;
    const lines = wrap(b.t, font, s.size, W - M - x, W - M - x - (rw ? rw + 12 : 0)); return { b, s, font, x, right, rw, lines, h: s.before + lines.length * lead(s.size) + s.after };
  });
  const placed = []; let page = 0, y = H - M;
  items.forEach((it, i) => {
    let need = it.s.before + lead(it.s.size) * Math.min(2, it.lines.length);
    for (let n = i; ['head', 'role', 'sub'].includes(items[n].b.k) && items[n + 1]; n++) need += items[n + 1].s.before + lead(items[n + 1].s.size);
    if (y - need < M) { page++; y = H - M; } else y -= it.s.before;
    it.lines.forEach((t, n) => { if (y - lead(it.s.size) < M) { page++; y = H - M; } y -= lead(it.s.size); placed.push({ t, page, x: it.x, y: y + it.s.size * 0.24, size: it.s.size, font: it.font, bullet: it.b.k === 'bullet' && !n, right: n ? '' : it.right, rw: it.rw, body: size, rule: it.b.k === 'head' }); });
    y -= it.s.after;
  });
  return { placed, pages: page + 1, used: page + (H - M - y) / (H - 2 * M) };
}
const SLACK = 0.02; // Word breaks lines slightly differently, so a little room is left on the last page
const fits = (cv, size, pages) => layout(cv, size).used <= pages - SLACK;
/** Fits the resume to the chosen length: smaller text first, then the least important points of the oldest jobs. */
export function fit(full, pages) {
  const cv = structuredClone(full); let cut = 0;
  for (const size of [11, 10.5, 10]) if (fits(cv, size, pages)) return { cv, size, cut };
  const pop = () => {
    for (const [recent, old, projects] of [[5, 2, 3], [4, 1, 3], [4, 1, 2], [3, 1, 2], [2, 1, 1], [1, 0, 0]]) { if (cv.projects.length > projects) return cv.projects.pop(); for (let i = cv.roles.length - 1; i >= 0; i--) if (cv.roles[i].bullets.length > (i < 2 ? recent : old)) return cv.roles[i].bullets.pop(); }
    return (cv.skills.length > 8 ? cv.skills.pop() : null);
  };
  while (!fits(cv, 10, pages) && pop()) cut++;
  return { cv, size: 10, cut };
}
export const pagesOf = (cv, size) => { const l = layout(cv, size); return { pages: l.pages, used: l.used }; };

export async function pdf(cv, size) {
  const all = blocks(cv).map(b => b.t + (b.right ?? '')).join(' ');
  if (lost(all)) throw Object.assign(new Error('Your resume uses letters the PDF cannot show. Download the Word file instead.'), { status: 400 });
  const d = await PDFDocument.create(), reg = await d.embedFont(StandardFonts.Helvetica), bold = await d.embedFont(StandardFonts.HelveticaBold), l = layout(cv, size), pages = Array.from({ length: l.pages }, () => d.addPage([W, H]));
  d.setTitle(`${safe(cv.name)} Resume`); d.setAuthor(safe(cv.name)); d.setCreator('ApplyDirect'); d.setLanguage('en-US');
  for (const p of l.placed) {
    const g = pages[p.page];
    if (p.bullet) g.drawText('•', { x: M + 3, y: p.y, size: p.size, font: reg });
    g.drawText(p.t, { x: p.x, y: p.y, size: p.size, font: p.font === BOLD ? bold : reg });
    if (p.right) g.drawText(p.right, { x: W - M - p.rw, y: p.y, size: p.body, font: reg });
    if (p.rule) g.drawLine({ start: { x: M, y: p.y - 4 }, end: { x: W - M, y: p.y - 4 }, thickness: 0.6 });
  }
  return Buffer.from(await d.save());
}

const x = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** A Word file with real heading and list styles, using Arial, which has the same letter widths as the PDF. */
export async function docx(cv, size) {
  const tw = n => Math.round(n * 20), half = n => Math.round(n * 2), kinds = { name: 'Title', contact: 'Contact', head: 'Heading1', role: 'Heading2', sub: 'Company', bullet: 'ListBullet', text: 'Normal' };
  const para = b => `<w:p><w:pPr><w:pStyle w:val="${kinds[b.k]}"/></w:pPr><w:r><w:t xml:space="preserve">${x(b.t)}</w:t></w:r>${b.right ? `<w:r><w:rPr><w:b w:val="0"/><w:sz w:val="${half(size)}"/></w:rPr><w:tab/><w:t>${x(b.right)}</w:t></w:r>` : ''}</w:p>`;
  const style = (k, id, name, extra = '') => { const s = look(k, size); return `<w:style w:type="paragraph" ${id === 'Normal' ? 'w:default="1" ' : ''}w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:qFormat/><w:pPr>${extra.includes('keep') ? '<w:keepNext/>' : ''}${k === 'bullet' ? '<w:numPr><w:numId w:val="1"/></w:numPr>' : ''}${k === 'head' ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="000000"/></w:pBdr>' : ''}${k === 'role' ? `<w:tabs><w:tab w:val="right" w:pos="${tw(W - 2 * M)}"/></w:tabs>` : ''}<w:spacing w:before="${tw(s.before)}" w:after="${tw(s.after)}" w:line="${tw(lead(s.size))}" w:lineRule="exact"/>${k === 'bullet' ? `<w:ind w:left="${tw(INDENT)}" w:hanging="${tw(INDENT - 3)}"/>` : ''}${k === 'head' ? '<w:outlineLvl w:val="0"/>' : k === 'role' ? '<w:outlineLvl w:val="1"/>' : ''}</w:pPr><w:rPr>${s.bold ? '<w:b/>' : ''}<w:sz w:val="${half(s.size)}"/><w:szCs w:val="${half(s.size)}"/></w:rPr></w:style>`; };
  const z = new JSZip();
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  z.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  z.file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(cv.name)} Resume</dc:title><dc:creator>${x(cv.name)}</dc:creator></cp:coreProperties>`);
  z.file('word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`);
  z.file('word/numbering.xml', `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${tw(INDENT)}" w:hanging="${tw(INDENT - 3)}"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
  z.file('word/styles.xml', `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault></w:docDefaults>${style('text', 'Normal', 'Normal')}${style('name', 'Title', 'Title')}${style('contact', 'Contact', 'Contact')}${style('head', 'Heading1', 'heading 1', 'keep')}${style('role', 'Heading2', 'heading 2', 'keep')}${style('sub', 'Company', 'Company', 'keep')}${style('bullet', 'ListBullet', 'List Bullet')}</w:styles>`);
  z.file('word/document.xml', `${HEAD}<w:document ${NS}><w:body>${blocks(cv).map(para).join('')}<w:sectPr><w:pgSz w:w="${tw(W)}" w:h="${tw(H)}"/><w:pgMar w:top="${tw(M)}" w:right="${tw(M)}" w:bottom="${tw(M)}" w:left="${tw(M)}" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
