// Search links, outreach templates and email lookup that work without AI.
import { all } from './db.js';
import { achievementsFor } from './score.js';
import { norm } from './text.js';

const g = q => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
export const FUNC = { 'Product Management': 'product', 'Engineering Management': 'engineering', 'Software Engineering': 'engineering', 'Product Design': 'design', 'Data Science': 'data science', 'Machine Learning': 'machine learning', 'Data Engineering': 'data engineering', 'Data Analytics': 'analytics', 'Technical Program Management': 'program management', 'Product Marketing': 'product marketing' };
/** Ready-made searches. These are places to look, not findings. */
export function searchLinks(job) {
  const f = FUNC[job.family] ?? job.family?.toLowerCase() ?? '', c = job.company;
  const li = k => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(k)}`;
  return [
    { label: `Heads and directors of ${f || 'the team'}`, url: g(`site:linkedin.com/in "${c}" ("director" OR "head" OR "VP") ${f}`) },
    { label: 'Recruiters at the company', url: g(`site:linkedin.com/in "${c}" (recruiter OR "talent acquisition") ${f}`) },
    { label: 'Public hiring posts', url: g(`site:linkedin.com/posts "${c}" hiring ${f}`) },
    { label: 'LinkedIn people search', url: li(`${c} ${f} director`) },
    { label: 'Leadership page', url: g(`"${c}" leadership team ${f}`) },
  ];
}

/** A LinkedIn people search for whoever likely runs the team. A place to look, not a finding. */
export const managerSearch = (job, reportsTo) => {
  const f = FUNC[job.family] ?? job.family?.toLowerCase() ?? '';
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent([job.company, reportsTo || `head of ${f}`].join(' ').trim())}`;
};

const first = n => (n ?? '').split(/\s+/)[0];
const cut = (s, n) => s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n - 1)).replace(/[,;:\s]+$/, '') + '…';
export function templateOutreach(p, job, person) {
  const [a, b] = achievementsFor(p, job, 2), hi = person ? `Hi ${first(person.name)},` : 'Hello,', me = p.name || '[Your name]';
  const role = p.headline || p.specialization || 'my background', confirmed = person?.relationship === 'confirmed_hiring_manager';
  const poster = ['job_poster', 'recruiter'].includes(person?.relationship);
  const link = poster ? `${person.relationship === 'job_poster' ? 'I saw that you posted this role' : `I saw that you recruit at ${job.company}`}. If someone else is hiring for it, could you pass this on to them?` : confirmed ? 'I understand you are hiring for this role.' : person ? 'You may not be the right person for this role, but your work looks close to it.' : '';
  const post = person?.posts?.[0];
  const highlights = [a, b].filter(Boolean).map(x => `- ${x}`).join('\n') || '- [Add a result from your resume]\n- [Add a second result]';
  return {
    connection: cut(`${hi} I'm applying for the ${job.title} role at ${job.company}. ${p.roles?.[0]?.title ? `I'm currently ${/^[aeiou]/i.test(p.roles[0].title) ? 'an' : 'a'} ${p.roles[0].title} and would` : 'I would'} value connecting with you.`, 290),
    message: `${hi}\n\nI'm applying for the ${job.title} role at ${job.company}. ${link}${post ? ` I also read your public post (${post.url}).` : ''}\n\n${a ? `One relevant result from my work: ${a}` : 'My experience: ' + role}\n\nWould you be open to a short conversation, or could you point me to the right person?\n\n${me}`.replace(/ +\n/g, '\n'),
    emailSubject: `${job.title} at ${job.company}: ${me}`,
    emailBody: `${hi}\n\nI'm writing about the ${job.title} role at ${job.company}. ${link ? link + ' ' : ''}My background: ${role}.\n\nTwo results that relate to the role:\n${highlights}\n\n[Add one sentence on why this team interests you.]\n\nWould you have 15 minutes for a conversation in the next week or two?\n\nThank you,\n${me}`,
    by: 'template',
  };
}

const FREE = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|me|aol|proton|protonmail|gmx|mail|zoho|yandex)\./i;
export function emailBasics(email) {
  const m = String(email).trim().toLowerCase().match(/^[a-z0-9._%+'-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/);
  if (!m) throw Object.assign(new Error('Enter a full email address, such as name@company.com.'), { status: 400 });
  const domain = m[1], personal = FREE.test(domain), core = domain.replace(/\.(co|com|ac)\.\w\w$|\.\w+$/, '').split('.').pop();
  const company = personal ? null : all('SELECT DISTINCT company, slug FROM jobs').find(c => norm(c.company).replace(/ /g, '') === core || c.slug === core)?.company ?? null;
  return { email: m[0], domain, personal, company, core };
}
