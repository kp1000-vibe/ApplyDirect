// Pure text helpers: roles, seniority, skills, domains, places, pay. No I/O here.

export const LEVELS = ['Entry', 'Mid', 'Senior', 'Staff', 'Principal', 'Director', 'VP'];

const FAMILIES = [
  ['Sales', /\b(product line sales|partner director|sales (director|specialist)|product partnerships?)\b/i],
  ['Product Marketing', /product marketing/i],
  ['Engineering Management', /\b(engineering manager|manager,? (of )?(software )?engineering|(director|head|vp|vice president)[ ,]+(of )?(\w+ )?engineering|software engineering manager)\b/i],
  ['Technical Program Management', /\b(technical program manager|tpm|technical program management|program manager)\b/i],
  ['Product Management', /\b(product manage(r|ment)|product owner|(director|head|vp|vice president|lead)[ ,]+(of )?(\w+ ){0,2}product(?=\s*($|[,(:\/–—-]|manage|lead|strategy|growth|platform))|chief product officer|group pm|product lead)\b/i],
  ['Product Design', /\b(product designer|ux designer|design (manager|director|lead)|(director|head|vp)[ ,]+(of )?(product )?design)\b/i],
  ['Data Science', /\b(data scien(ce|tist)|applied scientist|decision scientist)\b/i],
  ['Data Engineering', /\b(data engineer(ing)?|analytics engineer)\b/i],
  ['Data Analytics', /\b(data analyst|business intelligence|analytics manager|product analyst)\b/i],
  ['Machine Learning', /\b(machine learning|ml engineer|ai engineer|research engineer|research scientist)\b/i],
  ['Solutions', /\b(solutions? (architect|engineer|consultant)|sales engineer|forward deployed)\b/i],
  ['Software Engineering', /\b(software (development )?engineer|(backend|back-end|frontend|front-end|full[- ]?stack|platform|infrastructure|mobile|ios|android|site reliability|security|systems|principal|staff) engineer|developer|sre|swe)\b/i],
  ['Sales', /\b(account executive|sales (manager|director|representative)|account manager|business development)\b/i],
  ['Marketing', /\bmarketing\b/i],
  ['Customer Success', /\bcustomer success\b/i],
];
export const FAMILY_NAMES = FAMILIES.map(f => f[0]);
const RELATED = {
  'Product Management': ['Technical Program Management', 'Product Marketing'],
  'Technical Program Management': ['Product Management', 'Engineering Management'],
  'Software Engineering': ['Machine Learning', 'Data Engineering', 'Engineering Management', 'Solutions'],
  'Engineering Management': ['Software Engineering', 'Technical Program Management'],
  'Data Science': ['Machine Learning', 'Data Analytics', 'Data Engineering'],
  'Machine Learning': ['Data Science', 'Software Engineering', 'Data Engineering'],
  'Data Engineering': ['Software Engineering', 'Data Analytics', 'Machine Learning'],
  'Data Analytics': ['Data Science', 'Data Engineering'],
};
export const related = (a, b) => !!(RELATED[a]?.includes(b) || RELATED[b]?.includes(a));

export function family(title = '') {
  const t = title.replace(/\bPM\b/g, 'Product Manager');
  return FAMILIES.find(([, re]) => re.test(t))?.[0] ?? null;
}

export function level(title = '') {
  const t = title;
  if (/\b(vp|vice president|chief|head of|svp|evp|c[pt]o)\b/i.test(t)) return 'VP';
  if (/\bdirector\b/i.test(t)) return 'Director';
  if (/\b(principal|distinguished|group (product|technical|engineering|program)|group pm)\b/i.test(t)) return 'Principal';
  if (/\bstaff\b(?! accountant)/i.test(t)) return 'Staff';
  if (/\b(senior|sr\.?|lead|iii)\b/i.test(t)) return 'Senior';
  if (/\b(intern|internship|new grad|graduate|junior|jr\.?|associate|entry|apprentice)\b/i.test(t)) return 'Entry';
  return 'Mid';
}

// Years of experience to the levels that usually fit. Titles differ by company, so each step covers several.
const BY_YEARS = [[12, ['Senior', 'Staff', 'Principal', 'Director']], [8, ['Senior', 'Staff', 'Principal']], [5, ['Senior', 'Staff']], [2, ['Mid', 'Senior']], [0, ['Entry', 'Mid']]];
/** Years in the searched field when it is the person's own, otherwise all their years of work. */
export const yearsFor = (query, who) => family(query.replace(/\bPM\b/gi, 'Product Manager')) === who?.family ? who?.years : who?.total ?? who?.years;
/** Someone searching for "Head of Engineering" may also want the most senior engineer roles, which are a separate field here. */
export const seniorPeer = (query, fam, lvl) => family(query) === 'Engineering Management' && /^(Director|VP)$/.test(level(query)) && fam === 'Software Engineering' && /^(Staff|Principal)$/.test(lvl);
/** Levels to include beside the one named in the search, such as Staff and Principal for "Head of Product". */
export function levelsFor(query, who) {
  const q = query.replace(/\bPM\b/gi, 'Product Manager'), years = yearsFor(q, who);
  if (!(years > 0) || !family(q) || level(q) === 'Mid') return [];
  return BY_YEARS.find(([n]) => years >= n)[1].filter(l => l !== level(q));
}
const NOUN = { 'Product Management': 'Product Manager', 'Technical Program Management': 'Technical Program Manager', 'Product Design': 'Product Designer', 'Data Science': 'Data Scientist', 'Data Engineering': 'Data Engineer', 'Software Engineering': 'Software Engineer', 'Engineering Management': 'Engineering Manager', 'Machine Learning': 'Machine Learning Engineer', 'Data Analytics': 'Data Analyst', 'Solutions': 'Solutions Architect', 'Product Marketing': 'Product Marketing Manager' };
const LEAD = { 'Software Engineering': 'Engineering', 'Engineering Management': 'Engineering' };
/** The same levels as job titles, for searches that match on wording. */
export function titlesFor(query, who) {
  const f = family(query.replace(/\bPM\b/gi, 'Product Manager')); if (!NOUN[f]) return [];
  return levelsFor(query, who).filter(l => /^(Senior|Staff|Principal|Director)$/.test(l)).map(l => l === 'Director' ? `Director of ${LEAD[f] ?? f}` : `${l} ${seniorPeer(query, 'Software Engineering', l) ? NOUN['Software Engineering'] : NOUN[f]}`);
}

// [label, pattern]. Patterns are deliberately strict: a false skill is worse than a missed one.
const SKILLS = [
  ['Python', /\bpython\b/i], ['SQL', /\bsql\b/i], ['Java', /\bjava\b/i], ['JavaScript', /\bjavascript\b/i], ['TypeScript', /\btypescript\b/i],
  ['Go', /\bgolang\b|\bGo\b(?=[,;/)]| and (Python|Java|Rust))/], ['Rust', /\bRust\b/], ['C++', /\bC\+\+/], ['Scala', /\bscala\b/i], ['Ruby', /\bruby\b/i], ['Kotlin', /\bkotlin\b/i], ['Swift', /\bSwift\b/],
  ['React', /\bReact(\.js|JS)?\b/], ['Node.js', /\bnode\.?js\b/i], ['GraphQL', /\bgraphql\b/i], ['APIs', /\bAPIs?\b/], ['Microservices', /\bmicro-?services\b/i], ['Distributed systems', /\bdistributed systems?\b/i],
  ['AWS', /\bAWS\b|amazon web services/i], ['Azure', /\bazure\b/i], ['Google Cloud', /\b(GCP|google cloud)\b/i], ['Kubernetes', /\b(kubernetes|k8s)\b/i], ['Docker', /\bdocker\b/i], ['Terraform', /\bterraform\b/i], ['CI/CD', /\bCI\/CD\b/i],
  ['Snowflake', /\bsnowflake\b/i], ['Databricks', /\bdatabricks\b/i], ['Spark', /\b(apache )?spark\b/i], ['Kafka', /\bkafka\b/i], ['dbt', /\bdbt\b/], ['Airflow', /\bairflow\b/i], ['Tableau', /\btableau\b/i], ['Looker', /\blooker\b/i], ['Power BI', /\bpower ?bi\b/i], ['Salesforce', /\bsalesforce\b/i],
  ['Generative AI', /\b(generative ai|gen ?ai)\b/i], ['LLMs', /\b(llms?|large language models?)\b/i], ['AI agents', /\b(agentic|ai agents?|agent workflows?)\b/i], ['RAG', /\bRAG\b|retrieval[- ]augmented/i], ['Machine learning', /\b(machine learning|ml models?)\b/i], ['Deep learning', /\bdeep learning\b/i], ['NLP', /\b(NLP|natural language processing)\b/i], ['PyTorch', /\bpytorch\b/i], ['Model evaluation', /\b(model evaluation|evals|evaluation frameworks?)\b/i], ['Prompt engineering', /\bprompt engineering\b/i],
  ['Data platforms', /\b(data platforms?|data infrastructure|data lake(house)?s?|data warehous\w+)\b/i], ['Data governance', /\b(data governance|governance)\b/i], ['Data pipelines', /\b(data pipelines?|ETL|ELT)\b/i], ['Analytics', /\banalytics\b/i], ['Experimentation', /\b(a\/b test\w*|experimentation|experiments)\b/i], ['Statistics', /\b(statistic(s|al)|causal inference)\b/i], ['Data modeling', /\bdata model(l)?ing\b/i],
  ['Product strategy', /\bproduct (strategy|vision)\b/i], ['Roadmapping', /\broad-?maps?(ping)?\b/i], ['User research', /\b(user|customer) (research|interviews|discovery)\b/i], ['Go-to-market', /\b(go[- ]to[- ]market|GTM)\b/i], ['Pricing', /\b(pricing|moneti[sz]ation)\b/i], ['Growth', /\b(growth (product|loops?|strategy|initiatives)|product[- ]led growth|PLG)\b/i], ['Platform products', /\bplatform (product|strategy|team|capabilities)|\bdeveloper platforms?\b/i], ['OKRs', /\bOKRs?\b/], ['Agile', /\b(agile|scrum)\b/i], ['Prioritization', /\bprioriti[sz](ation|e|ing)\b/i],
  ['Stakeholder management', /\bstakeholders?\b/i], ['Executive communication', /\b(executive (communication|presentations?|stakeholders?|leadership)|C-suite|c-level)\b/i], ['Cross-functional leadership', /\bcross[- ]functional\b/i], ['People management', /\b(people manage\w+|manag(e|ed|ing) (a |and \w+ )?(team|people|engineers|PMs|product managers)|direct reports|mentor\w*|coach\w*)\b/i],
  ['System design', /\b(system design|software architecture|architectur\w+)\b/i], ['Security', /\b(security|identity and access|IAM)\b/i], ['Figma', /\bfigma\b/i], ['Design systems', /\bdesign systems?\b/i],
];
const DOMAINS = [
  ['Enterprise SaaS', /\b(b2b|saas|enterprise (software|customers?|products?|saas|platform))\b/i], ['Fintech & payments', /\b(fintech|payments?|banking|lending|financial services|credit card|payroll)\b/i], ['Crypto', /\b(crypto\w*|blockchain|web3|stablecoins?)\b/i],
  ['AI & ML products', /\b(ai[- ](native|powered|platform|products?)|generative ai|llms?|machine learning|agentic)\b/i], ['Data & analytics', /\b(data platform|analytics|data warehouse|business intelligence|data products?|lakehouse)\b/i], ['Developer tools', /\b(developer (tools?|experience|platform|productivity)|devtools|SDKs?)\b/i],
  ['Cybersecurity', /\b(cyber ?security|threat|zero trust|security products?|vulnerabilit\w+)\b/i], ['Healthcare', /\b(health ?care|clinical|patients?|EHR|HIPAA|digital health)\b/i], ['E-commerce & retail', /\b(e-?commerce|retail\w*|merchants?|marketplace)\b/i], ['Advertising & martech', /\b(advertis\w+|ad tech|martech|marketing automation)\b/i],
  ['Consumer & social', /\b(consumer (apps?|products?|internet)|social (network|media)|creators?)\b/i], ['Gaming', /\b(gaming|video games?|game (studio|development))\b/i], ['Mobility & autonomous', /\b(autonomous (vehicles?|driving)|robotaxi|rideshar\w+|fleet)\b/i], ['Logistics & supply chain', /\b(logistics|supply chain|freight)\b/i], ['HR tech', /\b(HR tech|human resources software|HRIS|talent platform)\b/i], ['Education', /\b(edtech|education technology|learners)\b/i], ['Travel', /\b(travel|hospitality)\b/i], ['Cloud infrastructure', /\b(cloud (infrastructure|computing|platform)|observability)\b/i],
];
const scan = (table, text) => table.filter(([, re]) => re.test(text)).map(([n]) => n);
export const skillsIn = (t = '') => scan(SKILLS, t);
export const domainsIn = (t = '') => scan(DOMAINS, t);
/** The few domains a posting is really about, by how often it mentions them. */
export function mainDomains(t = '', n = 3) {
  return DOMAINS.map(([name, re]) => [name, [...t.matchAll(new RegExp(re.source, 'gi'))].length]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, n);
}

const US = /\b(united states|u\.?s\.?a?\.?|usa|north america|americas|alabama|alaska|arizona|california|colorado|connecticut|florida|georgia|hawaii|illinois|maryland|massachusetts|michigan|minnesota|new jersey|new york|nyc|north carolina|ohio|oregon|pennsylvania|tennessee|texas|utah|virginia|washington|wisconsin|san francisco|sf|bay area|seattle|austin|boston|chicago|denver|atlanta|los angeles|palo alto|mountain view|san jose|san mateo|sunnyvale|menlo park|bellevue)\b/i;
const STATE = /[,-]\s?(CA|NY|WA|TX|MA|IL|CO|GA|FL|NC|VA|OR|UT|PA|NJ|DC|AZ|MN|OH|MI|MD|TN|CT)\b/;
const ABROAD = /\b(canada|toronto|vancouver|montreal|ontario|uk|united kingdom|london|england|ireland|dublin|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|netherlands|amsterdam|poland|warsaw|krakow|romania|sweden|stockholm|denmark|norway|finland|switzerland|zurich|italy|israel|tel aviv|india|bengaluru|bangalore|hyderabad|pune|gurugram|mumbai|delhi|singapore|japan|tokyo|korea|seoul|china|beijing|shanghai|taiwan|taipei|hong kong|australia|sydney|melbourne|new zealand|brazil|são paulo|sao paulo|mexico|colombia|argentina|chile|costa rica|emea|apac|latam|europe|serbia|belgrade|czech\w*|prague|hungary|budapest|ukraine|turkey|istanbul|dubai|uae|philippines|manila|indonesia|jakarta|thailand|bangkok|vietnam|malaysia|kuala lumpur|estonia|belgium|austria|vienna|greece|bulgaria|croatia|south africa|nigeria|kenya|egypt|saudi|riyadh)\b/i;
const CITY = {
  'Bay Area': /\b(bay area|san francisco|sf|oakland|berkeley|palo alto|mountain view|menlo park|san mateo|san jose|sunnyvale|santa clara|redwood city|foster city|cupertino|fremont|south san francisco|burlingame|san bruno|emeryville|pleasanton)\b/i,
  'San Francisco': /\b(san francisco|sf)\b/i, 'New York': /\b(new york|nyc|brooklyn|manhattan)\b/i, Seattle: /\b(seattle|bellevue|redmond|kirkland)\b/i,
  Austin: /\baustin\b/i, Boston: /\b(boston|cambridge, ma|somerville)\b/i, 'Los Angeles': /\b(los angeles|santa monica|culver city|venice, ca)\b/i, Chicago: /\bchicago\b/i, Denver: /\b(denver|boulder)\b/i,
};
export const LOCATIONS = ['Remote (US)', 'Remote (anywhere)', ...Object.keys(CITY)];

export const abroadOnly = loc => ABROAD.test(loc) && !US.test(loc) && !STATE.test(loc);
export function matchesPlace(job, place) {
  const loc = job.location || '';
  if (!place) return true;
  if (/^remote \(anywhere\)$/i.test(place)) return job.workplace === 'remote';
  if (/^remote/i.test(place)) return job.workplace === 'remote' && !abroadOnly(loc);
  const known = Object.keys(CITY).find(c => c.toLowerCase() === place.toLowerCase());
  return known ? CITY[known].test(loc) : loc.toLowerCase().includes(place.toLowerCase());
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•', hellip: '…', middot: '·' };
export const unescapeHtml = (s = '') => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
/** HTML to plain text; "## " marks headings and "- " marks list items. */
export function htmlToText(html = '') {
  return unescapeHtml(html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ').replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<(p|div)[^>]*>\s*<(strong|b)>([^<]{3,80})<\/\2>\s*:?\s*<\/\1>/gi, '\n\n## $3\n')
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/^- *\n+/gm, '- ').replace(/\n{3,}/g, '\n\n').trim();
}

/** Split a description into required and preferred bullets using its own headings. */
export function qualifications(text = '') {
  const out = { required: [], preferred: [] };
  let mode = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = line.startsWith('## ') || (/:$/.test(line) && line.length < 90) || (!line.startsWith('- ') && line.length < 60 && !/[.]$/.test(line));
    if (heading) {
      if (/(nice[- ]to[- ]have|preferred|bonus|plus(es)?\b|extra credit|even better|stand out)/i.test(line)) mode = 'preferred';
      else if (/(require|qualification|you have|you.ll need|you bring|looking for|must[- ]have|who you are|about you|experience|we.d love|you might be|what you need|ideal candidate)/i.test(line)) mode = 'required';
      else mode = null;
    } else if (mode && line.startsWith('- ')) out[mode].push(line.slice(2));
  }
  return out;
}

const num = (s, k) => { const n = parseFloat(s.replace(/,/g, '')); return k || n < 1000 ? n * 1000 : n; };
export function payIn(text = '') {
  const m = text.match(/\$\s?(\d{2,3}(?:,\d{3})|\d{2,3}(?:\.\d+)?(?=\s?k))\s?(k)?(?:\.\d\d)?(?:\s?USD)?\s*(?:-|–|—|to|and)\s*(?:USD\s?)?\$?\s?(\d{2,3}(?:,\d{3})|\d{2,3}(?:\.\d+)?(?=\s?k))\s?(k)?/i);
  if (!m) return null;
  const min = num(m[1], m[2]), max = num(m[3], m[4]);
  return min >= 30000 && max >= min && max < 2e6 ? { min, max, currency: 'USD', from: 'description' } : null;
}
export function yearsRequired(text = '') {
  const found = [...text.matchAll(/(\d{1,2})\s?(?:\+|(?:-|–|to)\s?\d{1,2}\+?)?\s*(?:or more\s)?years?['’]?(?: of)?(?=[^.\n]{0,80}(experience|product|engineering|manag|software|data|design|building|working|leading))/gi)].map(m => +m[1]).filter(n => n > 0 && n <= 20);
  return found.length ? Math.max(...found.slice(0, 4)) : null;
}
/** Sentences where the posting itself states who the role reports to. */
export function reportingLine(text = '') {
  const m = text.match(/[^.\n]*\breport(?:s|ing)?\s+(?:directly\s+)?(?:in)?to\s+(?:our\s+|the\s+|a\s+)?([^.\n;]{3,90})[^.\n]*/i);
  if (!m || !/(vp|vice president|director|head|chief|manager|lead|officer|c[a-z]o\b|founder)/i.test(m[1])) return null;
  const parts = m[1].split(/,| who | you | and (?:is|are|will|work|own|partner|collaborate|be|lead|help|drive|build)\b/i).map(x => (x ?? '').trim());
  // "the VP, Legal" needs its second half; "the VP of Legal, you will" does not.
  const bare = /^(s?vp|(senior )?(vice president|director|manager)|head|lead)$/i.test(parts[0]) && parts[1] && parts[1].length < 40;
  return { quote: m[0].trim().replace(/^[-#]+ */, '').slice(0, 260), title: bare ? `${parts[0]}, ${parts[1]}` : parts[0] };
}
export const noSponsorship = (t = '') => /(not|unable to|cannot|can't|won't|do(es)? not)\s+(\w+\s+){0,4}(sponsor|provide (visa|immigration))/i.test(t) || /without (the need for )?(\w+ ){0,4}sponsorship/i.test(t);
export const norm = (s = '') => s.toLowerCase().replace(/\b(sr)\b\.?/g, 'senior').replace(/[^a-z0-9]+/g, ' ').trim();
