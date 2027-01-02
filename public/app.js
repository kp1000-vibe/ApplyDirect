// One page: search, ranked results, apply, draft an email.
// Small template helper: every value is escaped unless it is itself markup made by h``.
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const put = v => v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(put).join('') : esc(v);
const h = (s, ...v) => new Raw(s.reduce((a, x, i) => a + x + (i < v.length ? put(v[i]) : ''), ''));
const $ = (q, r = document) => r.querySelector(q), main = $('#main');

const ROLES = 'Product Manager|Senior Product Manager|Staff Product Manager|Principal Product Manager|Group Product Manager|Associate Product Manager|AI Product Manager|Technical Product Manager|Growth Product Manager|Platform Product Manager|Director of Product|VP of Product|Product Owner|Product Operations Manager|Product Marketing Manager|Program Manager|Technical Program Manager|Project Manager|Business Analyst|Software Engineer|Senior Software Engineer|Staff Software Engineer|Principal Engineer|Frontend Engineer|Backend Engineer|Full Stack Engineer|DevOps Engineer|Security Engineer|Engineering Manager|Director of Engineering|Data Scientist|Data Analyst|Data Engineer|Machine Learning Engineer|Product Designer|UX Researcher|Solutions Architect|Customer Success Manager'.split('|');
const BATCH = 5; // hiring managers looked up per click
// TheirStack is only asked when fewer named public company jobs than this are already known.
const enough = () => Math.min(10, S.theirstack.perSearch);
let restOpen = false; // whether "more matched jobs" is showing
let me = null; // the signed-in user, or null when this copy serves one person
let S = null, last = JSON.parse(sessionStorage.getItem('lastSearch') || 'null'), found = null, turn = 0;

async function api(method, url, body) {
  const file = body instanceof File;
  const r = await fetch('/api/' + url, { method, headers: body && !file ? { 'content-type': 'application/json' } : {}, body: file ? body : body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: 'The server did not respond properly.' }));
  if (d.signIn === true) signInPage((await (await fetch('/api/session')).json()).signIn, 'ended');
  if (!r.ok) throw new Error(d.error); return d;
}
let tt; const toast = m => { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('#toast').textContent = '', 5000); };
const busy = m => h`<p class="busy" role="status">${m}</p>`;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** The logo keeps jumping the queue while a search runs. */
const searching = m => h`<div class="searching" role="status"><svg class="mark" viewBox="0 0 70 58" aria-hidden="true"><path class="leap" pathLength="100" d="M9 48C9 8 54 4 54 44"/><path class="tip" d="M44 36 54 47 64 36"/><circle class="q" cx="24" cy="48" r="5"/><circle class="q" cx="37" cy="48" r="5"/></svg><p>${m}</p></div>`;
const day = d => { if (!d) return 'date not stated'; const n = Math.floor((Date.now() - new Date(d)) / 864e5); return n <= 0 ? 'posted today' : n === 1 ? 'posted yesterday' : `posted ${n} days ago`; };
const pay = c => { if (!c) return null; const f = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: c.currency || 'USD', maximumFractionDigits: 0 }).format(n); return c.min === c.max ? f(c.min) : `${f(c.min)} to ${f(c.max)}`; };
const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const canBuy = () => S.theirstack.ok && S.theirstack.credits > 0 && !S.plan.done;
const cost = () => Math.min(S.theirstack.perSearch, S.theirstack.credits);

// Sign-in. Shown only when a service is set up on the server.
const LOGOS = { google: new Raw('<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>'), linkedin: new Raw('<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect width="24" height="24" rx="3" fill="#0A66C2"/><path fill="#fff" d="M7.1 9.6H4V20h3.1V9.6zM5.55 4.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM20 14c0-3-1.6-4.6-3.9-4.6-1.6 0-2.5.8-3 1.6V9.6H10V20h3.1v-5.6c0-1.4.6-2.3 1.9-2.3 1.2 0 1.9.8 1.9 2.4V20H20v-6z"/></svg>') };
const WHY = { ended: 'You were signed out. Sign in to continue.', expired: 'That sign-in took too long. Try again.', cancelled: 'Sign-in was cancelled.', failed: 'Sign-in did not work. Try again.' };
const steps = grade => h`<ol class="steps"><li><b>Search</b><span class="mute">Pick a role and a location.</span></li><li><b>See the best first</b><span class="mute">${grade}</span></li><li><b>Apply and reach out</b><span class="mute">Apply, then send the hiring manager a note we draft for you.</span></li></ol>`;
function signInPage(services, why) {
  me = null; S = null; found = null; turn++; document.body.classList.remove('found'); document.body.classList.add('out'); $('#account').innerHTML = '';
  $('#signin').innerHTML = put(h`${WHY[why] ? h`<p role="alert">${WHY[why]}</p>` : ''}${services.map(s => h`<a class="btn" href="/auth/${s.id}">${LOGOS[s.id]}Continue with ${s.label}</a>`)}<p class="small">Your resume, grades and email drafts are private to your account.</p>`);
  main.innerHTML = put(steps('Each job is graded A to F against your resume.'));
}

// The top of the page
/** A text box with suggestions. Without a list, they are looked up while typing and there is no arrow. */
const options = (name, list) => list.map((x, i) => h`<li role="option" id="o-${name}-${i}" data-v="${x}">${x}</li>`);
const combo = (name, value, list, hint, required) => h`<span class="combo" ${list ? '' : h`data-live`}><input name="${name}" id="c-${name}" value="${value}" placeholder="${hint}" autocomplete="off" maxlength="100" role="combobox" aria-label="${name === 'place' ? 'Location' : 'Role'}" aria-expanded="false" aria-controls="l-${name}" aria-autocomplete="list" ${required ? h`required` : ''}>${list ? h`<button type="button" class="arrow" tabindex="-1" aria-label="Show choices"></button>` : ''}<ul id="l-${name}" role="listbox" hidden>${options(name, list ?? [])}</ul></span>`;
// Chosen locations show as removable tags under the search boxes
const MAX_PLACES = 5;
let places = [];
const splitPlaces = s => [...new Map((s ?? '').split(';').map(x => x.trim()).filter(Boolean).map(x => [x.toLowerCase(), x])).values()].slice(0, MAX_PLACES);
function drawPlaces() {
  $('#places').innerHTML = put(places.map((p, i) => h`<button type="button" class="tag" data-act="unplace" data-i="${i}" aria-label="Remove ${p}">${p}<span aria-hidden="true">×</span></button>`)); $('#places').hidden = !places.length;
  $('#c-place').placeholder = places.length >= MAX_PLACES ? `Up to ${MAX_PLACES} locations` : places.length ? 'Add another' : 'City or state';
}
/** Moves what is typed into the tags. Returns false when there is no room. */
function addPlace(text) {
  const all = [...new Map([...places, ...text.split(';').map(x => x.trim()).filter(Boolean)].map(x => [x.toLowerCase(), x])).values()];
  if (all.length > MAX_PLACES) { toast(`You can search up to ${MAX_PLACES} locations at once. Remove one first.`); return false; }
  places = all; $('#c-place').value = ''; drawPlaces(); return true;
}
function drawForm() {
  $('#search').innerHTML = put(h`<label>Role${combo('role', last?.role ?? S.profile?.prefs.titles[0] ?? '', ROLES, 'Type or pick a role', true)}</label><label for="c-place">Location${combo('place', '', null, '')}</label><div id="places"></div><button class="send" aria-label="Search jobs" title="Search jobs"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="arrow-up" d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/><circle class="dot" cx="12" cy="12" r="5"/></svg></button>`);
  places = splitPlaces(last?.place); drawPlaces(); typeExamples($('#c-role'));
}
/** Types example roles into the empty role box, as its placeholder only, until someone uses it. */
async function typeExamples(i) {
  const still = i.placeholder, wait = ms => new Promise(r => setTimeout(r, ms)), idle = () => i.isConnected && !i.value && document.activeElement !== i;
  for (let n = 0; !calm.matches && idle(); n++) {
    const word = ['Head of Product', 'Staff Software Engineer', 'Data Scientist', 'Product Designer'][n % 4];
    for (let k = 1; k <= word.length && idle(); k++) { i.placeholder = word.slice(0, k); await wait(55); }
    for (let k = 0; k < 18 && idle(); k++) await wait(100);
  }
  i.placeholder = still;
}
function drawTop() {
  $('#account').innerHTML = me ? put(h`<span title="${me.email ?? ''}">${me.name}</span><button class="plain" data-act="signout">Sign out</button>`) : '';
  $('#resume').innerHTML = put(S.resumeName ? h`<span title="${S.resumeName}">${S.resumeName}</span><button class="plain" data-act="cv">Build ATS resume</button><button class="plain" data-act="resume">Replace</button><button class="plain" data-act="forget">Remove</button>` : h`<button class="add" data-act="resume"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m20 11-8.2 8.2a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.1a1.6 1.6 0 0 1-2.3-2.3l7.6-7.5"/></svg>Add your resume</button><span class="mute small dropnote">or drop a PDF or Word file here</span>`);
  $('#hint').textContent = (!S.lasting ? 'This online copy is temporary, so your resume and drafts can be cleared at any time. ' : '') + (canBuy() ? `A search uses up to ${cost()} of your ${S.theirstack.credits.toLocaleString('en-US')} TheirStack credits, and none if ${enough()} or more recent matches at public companies or VC-funded startups are already saved.` : S.plan.left === 0 ? `You have today's ${S.plan.daily} new jobs. More unlock tomorrow.` : S.plan.done ? 'Today\'s lookups are finished. More new jobs tomorrow.' : S.theirstack.ok ? 'Your TheirStack credits have run out, so only saved jobs are searched.' : `TheirStack is not connected, so few jobs will show. ${S.hosted ? '' : S.theirstack.reason}`);
}
const refresh = async () => { S = await api('GET', 'state'); drawTop(); };

// Results
const intro = () => { document.body.classList.remove('found'); main.innerHTML = put(h`${steps(S.resumeName ? 'Each job is graded A to F against your resume.' : h`<button class="plain" data-act="resume">Add your resume</button> to grade each job A to F.`)}${S.resumeName ? '' : readBy()}${S.alert.fresh.length ? h`<p><button data-act="shownew">Show ${plural(S.alert.fresh.length, 'new job')} from your alert</button></p>` : ''}`); };
const readBy = () => h`<p class="mute small">${me ? `Your resume is stored in your private ApplyDirect account.${S.ai.ok ? ' Its text is sent to the Claude API to be read.' : ''}` : S.ai.ok ? 'Your resume is stored on this computer. Its text is sent to the Claude API to be read.' : 'Your resume is stored and read on this computer.'}</p>`;
const BOARDS = /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter|dice|monster|builtin|wellfound|remotive|simplyhired|talent|jooble|adzuna|google)\.[a-z.]+$/i;
const onBoard = u => { try { return BOARDS.test(new URL(u).hostname); } catch { return true; } };
const short = t => { const s = t.split('|').map(x => x.trim()).filter(Boolean)[0] ?? t; return s.length > 70 ? s.slice(0, s.lastIndexOf(' ', 68)) + '…' : s; };
const person = c => h`${c.linkedinUrl ? h`<a href="${c.linkedinUrl}" target="_blank" rel="noopener">${c.name}</a>` : h`<b>${c.name}</b>`}${c.title && c.title !== 'Title not listed' ? `, ${short(c.title)}` : ''}`;
/** Who the email goes to: the likely manager, else whoever posted the job, else nobody by name. */
const target = ({ who: w }) => w.manager && (w.manager.linkedinUrl || w.manager.confidence !== 'Low') ? w.manager : w.poster ?? w.manager;
/** Everyone the email can go to, each once. */
const recipients = ({ who: w }) => [['Hiring manager', w.manager], ['Recruiter', w.recruiter], ['Posted by', w.manager?.alsoPosted ? null : w.poster]].filter(([, c], i, l) => c && l.findIndex(x => x[1]?.id === c.id) === i);
function people({ who: w, company }) {
  const m = w.manager, r = w.recruiter, mail = c => h` <span class="address" data-id="${c.id}" aria-live="polite">${address(c, w.emails[c.id])}</span>`;
  const look = t => h`<a href="${w.searchUrl}" target="_blank" rel="noopener">${t}</a>`;
  return h`<p><b>Hiring manager:</b> ${m ? h`${person(m)}${m.linkedinUrl ? '' : h` <a href="https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${m.name} ${company}`)}" target="_blank" rel="noopener">Search LinkedIn</a>`}${mail(m)}`
    : w.agency ? h`<span class="mute">not available, because a staffing firm posted this for another company</span>`
    : h`${w.reportsTo ? `the ${w.reportsTo}, name not found` : w.researched ? 'not found on public pages' : 'not looked up yet'}. ${look('Search LinkedIn')}`}</p>
    ${r ? h`<p><b>Recruiter:</b> ${person(r)}${mail(r)}</p>` : ''}
    ${w.poster && w.poster.id !== r?.id && !m?.alsoPosted ? h`<p><b>Posted by:</b> ${person(w.poster)}${mail(w.poster)}</p>` : ''}`;
}
function row(j) {
  const f = j.fit, why = f?.good.filter(g => g.label !== 'Results to lead with').slice(0, 2) ?? [];
  return h`<article class="job ${f ? '' : 'plainrow'}" data-id="${j.id}">
    ${f ? h`<div class="grade ${f.grade}" role="img" aria-label="Grade ${f.grade}, ${f.score} out of 100" title="${f.score} out of 100"><svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="27"/><circle class="arc" cx="30" cy="30" r="27" pathLength="100" stroke-dasharray="${f.score} 100"/></svg>${f.grade}</div>` : ''}
    <div class="info"><h3>${j.title}${mine() && isNew(j) ? h` <span class="new">New</span>` : ''}</h3><p>${j.company}, ${j.location}</p>
      <p class="mute small">${[j.startup && 'VC-funded startup', j.who.contract && 'Contract', pay(j.comp), day(j.posted_at), j.status === 'verified' ? 'open on the company site' : 'check that it is still open'].filter(Boolean).join(' · ')}</p>
      ${why.length || f?.gap ? h`<div class="why small">${why.map(g => h`<p><b>${g.label}:</b> ${g.text}</p>`)}${f.gap ? h`<p class="mute"><b>Gap:</b> ${f.gap.label.toLowerCase()} (${f.gap.text})</p>` : ''}</div>` : ''}
      <div class="why small">${people(j)}</div></div>
    <div class="acts"><a class="btn pri" href="${j.url}" target="_blank" rel="noopener">${onBoard(j.url) ? 'Open job posting' : 'Apply on company site'}</a><button data-act="mail" aria-expanded="false">Draft email</button><button data-act="cv">Build resume</button></div>
  </article>`;
}
const lacking = () => found.results.filter(j => j.recent && !j.who.contract && !j.who.agency && (!j.who.manager && !j.who.researched || j.who.askRecruiter)).sort((a, b) => !!a.who.manager - !!b.who.manager).slice(0, BATCH);
function managersBar() {
  const b = S.bulk, n = found ? lacking().length : 0;
  if (found?.locked?.auto) return ''; // the free plan looks names up by itself
  if (b.running) return busy(`Looking for hiring managers${S.serper ? ' and recruiters' : ''}: ${b.done} of ${b.total} done`);
  return h`${b.error ? h`<p class="bad small">The lookup stopped: ${b.error}</p>` : ''}${n && S.ai.ok && S.plan.jobs?.left === 0 ? h`<p class="mute small">You have used this month's ${S.plan.jobs.limit} jobs with lookups and drafts. More on ${S.plan.resets}.</p>` : n && S.ai.ok ? h`<div class="row"><button data-act="managers">Find hiring managers${S.serper ? ' and recruiters' : ''}</button><span class="mute small">Looks up the ${n === 1 ? 'next recent job' : `next ${n} recent jobs`} ${S.serper ? 'with Google results and Claude, usually under 1 cent' : 'with Claude, about $0.05 to $0.20'} each.${S.plan.jobs ? ` ${S.plan.jobs.left} of ${S.plan.jobs.limit} jobs left this month.` : ''}</span></div>` : ''}`;
}
/** Follows a running lookup, then reloads the list from what is stored. */
async function follow() {
  for (;;) {
    await new Promise(r => setTimeout(r, 2500)); await refresh();
    if (!S.bulk.running) break;
    if ($('#managers')) $('#managers').innerHTML = put(managersBar());
  }
  const b = S.bulk; if (last) await search('local');
  if (!b.error) toast(`Of ${plural(b.total, 'job')}: ${b.named} with a hiring manager${S.serper ? `, ${b.recruiters} with a recruiter` : ''}`);
}
const GRADES = [['A', '80 to 100', 'strong'], ['B', '65 to 79', 'good'], ['C', '50 to 64', 'a stretch'], ['D', '35 to 49', 'weak'], ['F', 'under 35', 'poor']];
const legend = () => h`<div class="legend small"><b>Grades: how well your resume fits the job</b><ul>${GRADES.map(([g, range, means]) => h`<li><span class="grade ${g}" aria-hidden="true">${g}</span><span><span class="sr">${g}: </span>${means}<span class="mute"> (${range})</span></span></li>`)}</ul></div>`;
const when = (d, time) => new Date(d).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(time && { hour: 'numeric', minute: '2-digit' }) });
const samePlaces = (a, b) => { const k = s => splitPlaces(s?.toLowerCase()).sort().join(';'); return k(a) === k(b); };
const same = (a, b) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
const mine = () => S.alert.every && last && same(S.alert.role, last.role) && samePlaces(S.alert.place, last.place);
const isNew = j => S.alert.fresh.some(id => id === j.id || j.also?.some(x => x.id === id));
function alertBox() {
  const a = S.alert, on = mine() ? a.every : 'off', n = a.fresh.length;
  const text = !a.every ? 'Get an alert when new jobs match this search.'
    : !mine() ? `Your ${a.every} alert is for ${a.role}${a.place ? ` in ${splitPlaces(a.place).join('; ')}` : ''}. Choosing Daily or Weekly here replaces it.`
    : `${n ? `${plural(n, 'new job')} found ${when(a.foundAt)}, marked New. ` : ''}Next check: ${when(a.nextAt, true)}. ${a.mail ? `New jobs are emailed to ${a.mail}.` : 'New jobs are marked here. Email is not set up yet.'}${me ? '' : ' If ApplyDirect is closed then, it checks when you next start it.'}`;
  return h`<div class="row"><b id="al">Job alerts</b><div class="seg" role="group" aria-labelledby="al">${['off', 'daily', 'weekly'].map(x => h`<button data-act="alert" data-every="${x}" aria-pressed="${x === on}">${x[0].toUpperCase() + x.slice(1)}</button>`)}</div>${n && !mine() ? h`<button data-act="shownew">Show ${plural(n, 'new job')}</button>` : ''}</div><p class="mute small">${text}</p>${a.error && mine() ? h`<p class="bad small">The last email was not sent. ${a.error}</p>` : ''}`;
}
const groups = list => [['Public companies and VC-funded startups', j => j.listed && !j.who.contract], ['Other companies', j => !j.listed && !j.who.contract], ['Contract jobs', j => j.who.contract]].map(([name, test]) => { const l = list.filter(test); return l.length ? h`<h3 class="group">${name}</h3>${l.map(row)}` : ''; });
/** What the free plan leaves out. Only numbers reach the page, never the hidden jobs. */
function premiumCard() {
  const { count, strong, good } = found.locked, left = S.plan.left ?? 0, best = [strong && `${strong} graded A`, good && `${good} graded B`].filter(Boolean).join(' and ');
  return h`<section class="premium"><h3>${plural(count, 'more matching job')} with Premium</h3>${best ? h`<p>That includes ${best}.</p>` : ''}<p class="small">The free plan unlocks ${S.plan.daily} new jobs a day, each with its hiring manager and a recruiter when one can be found. They stay unlocked. ${left ? `You have ${left} left today.` : `You have today's ${S.plan.daily}. More unlock tomorrow.`}</p><p class="small">Premium will include ${S.plan.offer.job} jobs a month with the hiring manager, recruiter and email drafts${S.emails ? `, and ${S.plan.offer.email} verified work emails instead of ${S.plan.emails.limit}` : ''}. <b>Coming soon.</b></p></section>`;
}
function draw(note = '') {
  document.body.classList.add('found');
  const top = found.results.filter(j => j.ready), rest = found.results.filter(j => !j.ready), free = !!found.locked;
  main.innerHTML = put(h`<div class="head"><h2>${top.length ? `${plural(top.length, 'recent job')} with a hiring manager to contact` : 'No recent jobs with a hiring manager to contact yet'}</h2>
    <p class="mute small">Posted in the last 30 days, with the hiring manager's LinkedIn profile. Names come from public pages, so check the profile before you write.${S.profile ? '' : ' Add your resume to grade jobs A to F.'}</p>
    ${found.also ? h`<p class="small">${found.also}</p>` : ''}${found.place ? h`<p class="small">${found.place}</p>` : ''}${note ? h`<p>${note}</p>` : ''}${S.profile ? legend() : readBy()}${S.hosted ? '' : h`<div id="alerts">${alertBox()}</div>`}<div id="managers">${managersBar()}</div></div>
    ${groups(top)}
    <section class="rest">${rest.length ? h`<button data-act="rest" aria-expanded="${restOpen}">${restOpen ? 'Hide' : 'Find'} more matched jobs (${rest.length})</button><p class="mute small">Jobs with no hiring manager's LinkedIn yet, older than 30 days, or contract work.${!free && found.count > found.results.length ? ` The best ${found.results.length} of ${found.count.toLocaleString('en-US')} matches are listed.` : ''}</p>` : top.length ? free ? '' : h`<p class="mute">That is everything found so far.</p>` : h`<p class="mute">${found.locked?.count ? 'No jobs are unlocked for this search yet.' : 'Nothing matched. Try another role or a wider location.'}</p>`}</section>
    ${restOpen ? groups(rest) : ''}
    ${found.locked?.count ? premiumCard() : ''}
    ${canBuy() ? h`<div class="more"><button data-act="more">Get new jobs</button><p class="mute small">Uses up to ${cost()} TheirStack credits.</p></div>` : ''}`);
}
/** mode: 'local' never spends credits, 'auto' spends them only when few jobs are known, 'more' always does. */
async function search(mode) {
  const v = ++turn, q = { titles: [last.role], places: splitPlaces(last.place), everything: true, recentOnly: true };
  const form = $('#search'), open = () => { document.body.classList.add('found'); main.innerHTML = put(searching('Searching open jobs')); };
  form.classList.add('going');
  // The search box glides to the top the first time; after that it is already there.
  if (document.startViewTransition && !calm.matches && !document.hidden && !document.body.classList.contains('found')) { const t = document.startViewTransition(open); t.ready.catch(() => {}); t.finished.catch(() => {}); await t.updateCallbackDone.catch(open); } else open();
  if (v !== turn) return;
  let note = '';
  try {
    const buy = canBuy() && mode !== 'local';
    let r = await api('POST', 'search', { ...q, ...(buy && { hold: mode === 'more' ? 1e9 : enough() }) });
    if (v !== turn) return;
    if (buy && (mode === 'more' || r.known.first < enough())) {
      main.innerHTML = put(searching('Finding jobs that name who posted them'));
      try { r = await api('POST', 'theirstack', { ...q, listedOnly: mode === 'auto' && r.known.named >= enough() }); const i = r.imported; note = i.returned ? `Added ${plural(i.shown, 'job')} and used ${plural(i.returned, 'credit')}.${i.problem ? ` The search stopped early: ${i.problem}` : ''}` : 'TheirStack had no new jobs for this search.'; }
      catch (e) { note = `No new jobs were added. ${e.message}`; if (r.locked) r = await api('POST', 'search', q); }
    }
    // The free plan's jobs each come with a hiring manager, so names are looked up until today's places are filled.
    for (let n = 0; r.locked?.todo && n < 9; n++) {
      if (v !== turn) return;
      const text = `Finding the hiring manager and recruiter for today's ${S.plan.daily} jobs`;
      // Jobs that are ready can be used while the rest are looked up.
      if (!r.results.some(j => j.ready)) main.innerHTML = put(searching(text)); else { if (!n) { await refresh(); if (v !== turn) return; found = r; draw(note); } $('#managers').innerHTML = put(busy(text)); }
      try { r = await api('POST', 'daily', q); if (r.problem) note = `The name lookup stopped: ${r.problem}`; } catch (e) { note = `The name lookup stopped: ${e.message}`; break; }
    }
    await refresh();
    if (v !== turn) return;
    if (r.locked?.short && !note) note = `${S.plan.daily - r.locked.short} of today's ${S.plan.daily} new jobs ${S.plan.daily - r.locked.short === 1 ? 'has' : 'have'} been found with a hiring manager. ${S.plan.done ? 'More tomorrow.' : 'Try another role or location for the rest.'}`;
    // An open draft is not closed under the person writing it.
    if (found && $('.mail')) { $('#managers').innerHTML = put(h`<button data-act="again">Show today's new jobs</button>`); return; }
    found = r; draw(note); main.classList.add('fresh'); setTimeout(() => main.classList.remove('fresh'), 1400);
  } catch (e) { if (v === turn) main.innerHTML = put(h`<div class="empty"><h2>The search did not finish</h2><p class="bad">${e.message}</p><button data-act="again">Try again</button></div>`); }
  finally { if (v === turn) form.classList.remove('going'); }
}

// The email draft
const advice = c => !c ? 'Nobody is named on this job, so the email is addressed to the hiring team. Look for the manager on LinkedIn first if you can.' : ({ confirmed_hiring_manager: 'They are hiring for this role, so ask for a short call.', likely_decision_maker: c.alsoPosted ? 'They posted this job, so ask for a short call.' : 'Ask if they are the right person for this role.' })[c.relationship] ?? (c.relationship === 'recruiter' || /recruit|talent|people|human|staffing|sourcer|\bHR\b/i.test(c.title ?? '') ? 'Ask them to pass your note to the hiring manager.' : 'They posted this job, so ask for a short call or who to speak to.');
async function openMail(b) {
  const el = b.closest('.job'), open = $('.mail', el);
  if (open) { open.remove(); b.textContent = 'Draft email'; b.setAttribute('aria-expanded', false); return; }
  const j = found.results.find(x => x.id === el.dataset.id), c = target(j), who = recipients(j), box = document.createElement('section');
  box.className = 'mail'; box.setAttribute('aria-label', 'Email draft'); el.append(box);
  b.textContent = 'Close email'; b.setAttribute('aria-expanded', true);
  if (!S.profile) { box.innerHTML = put(h`<p>The email uses real results from your resume, so add that first.</p><div><button class="pri" data-act="resume">Add your resume</button></div>${readBy()}`); return; }
  box.innerHTML = put(h`${who.length > 1 ? h`<div class="row"><b id="to-${j.id}">Write to</b><div class="seg" role="group" aria-labelledby="to-${j.id}">${who.map(([role, p]) => h`<button data-act="to" data-to="${p.id}" aria-pressed="${p.id === c?.id}">${role}: ${p.name.split(' ')[0]}</button>`)}</div></div>` : ''}<div class="draft"></div>`);
  await writeTo(j, c, box);
}
/** The verified work email, shown once a draft to that person has been opened. */
const address = (c, x) => x?.email ? h`<a href="mailto:${x.email}">${x.email}</a> <button class="plain" data-act="copyaddress" data-email="${x.email}">Copy</button>${x.note ? h` <span class="bad">${x.note}</span>` : ''}` : x ? h`<span class="mute">No verified work email found.</span>` : '';
const finding = new Map(); // lookups under way, so one person is never paid for twice
/** Looks up one person's work email and shows it beside their name. */
function findEmail(j, c) {
  if (!finding.has(c.id)) finding.set(c.id, lookUp(j, c).finally(() => finding.delete(c.id)));
  return finding.get(c.id);
}
async function lookUp(j, c) {
  const spots = () => [...document.querySelectorAll('.job .address')].map(el => { const o = found.results.find(x => x.id === el.closest('.job').dataset.id); return [el, o, recipients(o).find(([, p]) => String(p.id) === el.dataset.id)?.[1]]; }).filter(x => x[2]);
  const here = () => spots().filter(([, o, p]) => o === j && p.id === c.id).map(x => x[0]);
  for (const el of here()) el.innerHTML = put(h`<span class="mute">Looking for ${c.name.split(' ')[0]}'s work email…</span>`);
  try {
    const { plan, ...x } = await api('POST', 'people/email', { jobId: j.id, personId: c.id }); S.plan = plan;
    // The same person can be named on several jobs at the company.
    for (const o of found.results) if (o.company === j.company) for (const [, p] of recipients(o)) if (p.name === c.name && p.linkedinUrl === c.linkedinUrl) o.who.emails[p.id] = x;
    j.who.emails[c.id] = x; if (x.email) toast(`Work email found. ${plan.emails.left} of ${plan.emails.limit} left this month.`);
  } catch (e) { for (const el of here()) el.innerHTML = put(h`<span class="bad">${e.message}</span>`); throw e; }
  for (const [el, o, p] of spots()) if (o.who.emails[p.id]) el.innerHTML = put(address(p, o.who.emails[p.id]));
}
/** Web mail pages that open with a message filled in. The person sends it themselves. */
const MAIL = {
  gmail: ['Gmail', (t, s, b) => `https://mail.google.com/mail/?view=cm&fs=1&to=${t}&su=${s}&body=${b}`],
  outlook: ['Outlook', (t, s, b) => `https://outlook.live.com/mail/0/deeplink/compose?to=${t}&subject=${s}&body=${b}`],
  yahoo: ['Yahoo', (t, s, b) => `https://compose.mail.yahoo.com/?to=${t}&subject=${s}&body=${b}`],
  app: ['Email app', (t, s, b) => `mailto:${t}?subject=${s}&body=${b}`],
};
async function writeTo(j, c, el) {
  const to = c?.name ?? 'the hiring team', box = $('.draft', el), choices = [...el.querySelectorAll('[data-to]')];
  // One draft is written at a time, so none is paid for twice.
  for (const x of choices) { x.setAttribute('aria-pressed', x.dataset.to === String(c?.id)); x.setAttribute('aria-disabled', true); }
  box.innerHTML = put(busy(`Writing to ${to}`));
  // Their address is found while the draft is written. A problem shows beside the name.
  if (c && S.emails && !j.who.emails[c.id]) findEmail(j, c).catch(() => {});
  try {
    const known = await api('GET', `job?id=${encodeURIComponent(j.id)}`);
    let o = known.outreach.find(x => x.personId === (c?.id ?? null)), note = '';
    if (!o) {
      const ask = ai => api('POST', 'outreach', { jobId: j.id, personId: c?.id ?? null, ai });
      try { o = (await ask(S.ai.ok)).outreach; } catch (e) { if (!S.ai.ok) throw e; o = (await ask(false)).outreach; note = `Claude could not write this one (${e.message}) so it uses a standard layout.`; }
    }
    const lead = j.fit?.good.find(g => g.label === 'Results to lead with')?.text.split(' / ')[0];
    box.innerHTML = put(h`<p><b>Suggested approach:</b> ${advice(c)}${lead ? ` Lead with this result: ${lead}` : ''}</p>${note ? h`<p class="small mute">${note}</p>` : ''}
      <label>Subject<input data-k="emailSubject" data-draft="${o.id}" value="${o.emailSubject}"></label>
      <label>Email to ${to}<textarea data-k="emailBody" data-draft="${o.id}">${o.emailBody}</textarea></label>
      <div class="row openin"><b>Open in</b>${Object.entries(MAIL).map(([k, [name]]) => h`<a class="btn ${k === 'gmail' ? 'pri' : ''}" href="#" data-act="openin" data-in="${k}" data-id="${c?.id ?? ''}" ${k === 'app' ? '' : h`target="_blank" rel="noopener noreferrer"`}>${name}</a>`)}<span class="mute small wait" role="status">Finding the email address…</span></div>
      <div class="row"><button data-act="copy">Copy email</button>${c?.linkedinUrl ? h`<a class="btn" href="${c.linkedinUrl}" target="_blank" rel="noopener">Open ${c.name.split(' ')[0]}'s LinkedIn</a>` : ''}<span class="mute small">Check it before you send it.</span></div>`);
    // The mail links wait for the address, so the To line is never left out by clicking early.
    const row = $('.openin', box), busyNow = finding.get(c?.id); if (busyNow) { row.inert = true; busyNow.catch(() => {}).then(() => { row.inert = false; }); }
  } catch (e) { box.innerHTML = put(h`<p class="bad">${e.message}</p>`); }
  for (const x of choices) x.removeAttribute('aria-disabled');
}

// The resume builder: general from the top of the page, or matched to one job from its row
let cv = null;
const cvFile = type => `/api/cv/file?type=${type}&pages=${cv.pages}${cv.job ? `&job=${encodeURIComponent(cv.job.id)}` : ''}`;
function cvLines(blocks) {
  const out = []; let list = [];
  const flush = () => { if (list.length) out.push(h`<ul>${list}</ul>`); list = []; };
  for (const b of blocks) {
    if (b.k === 'bullet') { list.push(h`<li>${b.t}</li>`); continue; }
    flush(); out.push(b.k === 'name' ? h`<h3>${b.t}</h3>` : b.k === 'head' ? h`<h4>${b.t}</h4>` : b.k === 'role' ? h`<p class="role"><b>${b.t}</b><span>${b.right}</span></p>` : h`<p>${b.t}</p>`);
  }
  flush(); return out;
}
function drawCv() {
  const { job, pages, made, state, error } = cv, size = pages === 1 ? '1 page' : '2 pages', going = state === 'busy';
  $('#cv').innerHTML = put(h`<div class="cvtop"><h2 id="cvt">ATS-friendly resume</h2><button class="plain" data-act="cvclose">Close</button></div>
    <p class="mute">${job ? `Matched to ${job.title} at ${job.company}, using only what is in your resume.` : 'A clean version of your resume that hiring software can read, using only what is in it.'}</p>
    ${S.profile ? h`<div class="row"><b id="cvl">Length</b><div class="seg" role="group" aria-labelledby="cvl">${[1, 2].map(n => h`<button data-act="cvpages" data-n="${n}" aria-pressed="${n === pages}" ${going ? h`disabled` : ''}>${n === 1 ? '1 page' : '2 pages'}</button>`)}</div>${made || going || state === 'load' ? '' : h`<button class="pri" data-act="cvbuild">Build ${size}</button>`}</div>`
      : h`<p>Add your current resume first. The new one is written from it.</p><div><button class="pri" data-act="resume">Add your resume</button></div>`}
    ${error ? h`<p class="bad" role="alert">${error}</p>` : ''}${going ? busy(`Writing your resume for ${size}. This can take up to a minute.`) : ''}
    ${made && !going ? h`<div class="row"><a class="btn pri" href="${cvFile('docx')}" download>Download Word</a><a class="btn" href="${cvFile('pdf')}" download>Download PDF</a><button data-act="cvbuild">Write it again</button></div>
      <p class="small">${made.pages > pages ? `This runs to ${made.pages} pages. Shorten it in Word.` : pages === 2 && made.used < 1.3 ? 'Your experience fills a little over 1 page or less, so the 1 page version may look better.' : `Fits ${size}.`} Read it before you send it. Edit the Word file if anything needs changing.</p>
      ${made.notes.length || made.missing.length ? h`<ul class="cvnotes small">${made.missing.length ? h`<li><b>Not in your resume, so not added:</b> the job also mentions ${made.missing.slice(0, 8).join(', ')}. Add any you really have.</li>` : ''}${made.notes.map(n => h`<li>${n}</li>`)}</ul>` : ''}
      <article class="paper" aria-label="Resume preview">${cvLines(made.blocks)}</article>` : ''}`);
}
async function loadCv(pages) {
  const mine = cv = { ...cv, pages, made: null, error: null, state: 'load' }; drawCv(); if (!S.profile) return;
  const r = await api('GET', `cv?pages=${pages}${cv.job ? `&job=${encodeURIComponent(cv.job.id)}` : ''}`).catch(e => ({ e }));
  if (cv !== mine) return; cv = { ...cv, state: null, made: r.cv ?? null, error: r.e?.message }; drawCv();
}

const acts = {
  unplace(b) { places.splice(+b.dataset.i, 1); drawPlaces(); $('#c-place').focus(); },
  cv(b) { const id = b.closest('.job')?.dataset.id, j = id && found.results.find(x => x.id === id); cv = { job: j || null }; $('#cv').showModal(); return loadCv(1); },
  cvclose: () => $('#cv').close(),
  async cvpages(b) { const n = +b.dataset.n; await loadCv(n); $(`#cv [data-n="${n}"]`)?.focus(); },
  async cvbuild() {
    const mine = cv = { ...cv, state: 'busy', error: null }; drawCv();
    const r = await api('POST', 'cv', { pages: cv.pages, jobId: cv.job?.id }).catch(e => ({ e }));
    if (cv !== mine) return; cv = { ...cv, state: null, made: r.cv ?? cv.made, error: r.e?.message }; drawCv();
  },
  async alert(b) {
    const every = b.dataset.every; if (every === 'off' && !mine()) return;
    S.alert = (await api('PUT', 'alert', { every, role: last.role, place: last.place })).alert; $('#alerts').innerHTML = put(alertBox()); $(`[data-every=${every}]`).focus();
    toast(every === 'off' ? 'Alert turned off' : `${every[0].toUpperCase() + every.slice(1)} alert is on`);
  },
  shownew() { last = { role: S.alert.role, place: S.alert.place }; sessionStorage.setItem('lastSearch', JSON.stringify(last)); restOpen = true; drawForm(); return search('local'); },
  async alertoff(b) { await api('POST', `alert/off?token=${encodeURIComponent(b.dataset.token)}`); main.innerHTML = put(h`<div class="empty"><h2>The alert is off</h2><p>You will get no more emails from it.</p><a href="/">Open ApplyDirect</a></div>`); },
  async signout() { await api('POST', 'signout'); sessionStorage.removeItem('lastSearch'); location.href = '/'; },
  resume: () => $('#file').click(),
  async forget() { if (!confirm('Remove your resume from ApplyDirect? Grades will disappear until you add one again.')) return; await api('DELETE', 'profile'); await refresh(); last ? search('local') : intro(); },
  more: () => search('more'),
  rest() { restOpen = !restOpen; draw(); $('[data-act=rest]').focus(); },
  again: () => search('local'),
  async managers(b) { b.disabled = true; try { await api('POST', 'people/bulk', { ids: lacking().map(j => j.id), quick: true }); await refresh(); $('#managers').innerHTML = put(managersBar()); follow(); } catch (e) { b.disabled = false; throw e; } },
  mail: openMail,
  // A plain link, so no browser blocks it. It is filled in at the click, with any edits made to the draft.
  openin(b) {
    const m = b.closest('.mail'), j = found.results.find(x => x.id === b.closest('.job').dataset.id), x = j.who.emails[b.dataset.id], [name, link] = MAIL[b.dataset.in], to = x?.email ?? '';
    b.href = link(...[to, $('[data-k=emailSubject]', m).value, $('[data-k=emailBody]', m).value.replace(/\r?\n/g, '\r\n')].map(encodeURIComponent));
    const where = b.dataset.in === 'app' ? 'your email app' : name; toast(to ? `Opening ${where}. Check the email, then send it.` : `Opening ${where} without an address${x ? ', because no verified work email was found' : ''}.`);
  },
  async copyaddress(b) { await navigator.clipboard.writeText(b.dataset.email); toast('Address copied'); },
  to(b) {
    if (b.getAttribute('aria-disabled') || b.getAttribute('aria-pressed') === 'true') return;
    const j = found.results.find(x => x.id === b.closest('.job').dataset.id);
    return writeTo(j, recipients(j).find(([, p]) => String(p.id) === b.dataset.to)[1], b.closest('.mail'));
  },
  async copy(b) { const m = b.closest('.mail'); await navigator.clipboard.writeText(`Subject: ${$('[data-k=emailSubject]', m).value}\n\n${$('[data-k=emailBody]', m).value}`); toast('Email copied'); },
};
async function upload(file) {
  if (!file) return; if ($('#cv').open) $('#cv').close(); toast('Reading your resume');
  $('#resume').innerHTML = put(h`<span>Reading your resume…</span>`);
  try { const r = await api('POST', `resume?name=${encodeURIComponent(file.name)}&ai=${S.ai.ok ? 1 : ''}`, file); await refresh(); toast(r.note ?? 'Resume added'); if (last && found) search('local'); else { drawForm(); intro(); } }
  catch (e) { drawTop(); toast(e.message); }
}

document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) Promise.resolve(acts[b.dataset.act](b)).catch(x => toast(x.message)); });
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target; f.role.value = correct(f.role.value.trim(), ROLES); if (!addPlace(f.place.value)) return; restOpen = false; last = { role: f.role.value, place: places.join('; ') }; if (!last.role) return f.role.focus(); sessionStorage.setItem('lastSearch', JSON.stringify(last)); document.querySelectorAll('.combo').forEach(closeCombo); search('auto'); });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'file') { upload(t.files[0]); t.value = ''; }
  if (t.dataset.draft) api('PUT', 'outreach', { id: t.dataset.draft, [t.dataset.k]: t.value }).catch(x => toast(x.message));
});

// A resume can be dropped anywhere on the page.
const carries = e => S && [...e.dataTransfer?.types ?? []].includes('Files'), dropping = on => document.body.classList.toggle('dropping', on);
document.addEventListener('dragover', e => { if (carries(e)) { e.preventDefault(); dropping(true); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) dropping(false); });
document.addEventListener('drop', e => {
  if (!carries(e)) return; e.preventDefault(); dropping(false);
  const f = e.dataTransfer.files[0]; /\.(pdf|docx)$/i.test(f?.name ?? '') ? upload(f) : toast('Drop a PDF or Word (.docx) file.');
});

// Dropdown behavior: opens on click or arrow key, filters only while typing.
const words = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).flatMap(w => ({ sr: ['senior'], pm: ['product', 'manager'], tpm: ['technical', 'program', 'manager'], swe: ['software', 'engineer'], sf: ['san', 'francisco'], nyc: ['new', 'york'] })[w] ?? [w]);
/** Letters that must be added, dropped, changed or swapped to turn a into b. */
function edits(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let k = 0; k <= b.length; k++) d[0][k] = k;
  for (let i = 1; i <= a.length; i++) for (let k = 1; k <= b.length; k++) {
    d[i][k] = Math.min(d[i - 1][k] + 1, d[i][k - 1] + 1, d[i - 1][k - 1] + (a[i - 1] !== b[k - 1]));
    if (i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) d[i][k] = Math.min(d[i][k], d[i - 2][k - 2] + 1);
  }
  return d[a.length][b.length];
}
const slack = w => w.length < 4 ? 0 : w.length < 8 ? 1 : 2;
const starts = (typed, choice) => words(typed).every(w => words(choice).some(c => c.startsWith(w)));
/** Every typed word must start, or nearly match, a word of the choice. Small typos are allowed. */
const fits = (typed, choice) => words(typed).every(w => words(choice).some(c => c.startsWith(w) || slack(w) && (edits(w, c) <= slack(w) || edits(w, c.slice(0, w.length)) <= 1)));
/** Corrects a typo when what was typed is clearly one of the choices. */
function correct(typed, list) {
  const t = words(typed), same = list.find(c => words(c).join(' ') === t.join(' ')); if (same) return same;
  const near = list.filter(c => { const k = words(c); return k.length === t.length && k.every((w, i) => edits(t[i], w) <= slack(t[i])); });
  return near.length === 1 ? near[0] : typed;
}
const boxOf = e => e.target.closest?.('.combo');
let asking = 0;
async function openLive(c) {
  const i = $('input', c), l = $('ul', c), q = i.value.trim(), n = ++asking; if (!q) return closeCombo(c);
  const { places: found } = await api('GET', `places?q=${encodeURIComponent(q)}`).catch(() => ({ places: [] }));
  if (n !== asking || document.activeElement !== i) return; // typed on, or moved away
  const left = found.filter(p => !places.some(x => x.toLowerCase() === p.toLowerCase())); if (!left.length) return closeCombo(c);
  l.innerHTML = put(options(i.name, left)); l.hidden = false; i.setAttribute('aria-expanded', 'true'); i.removeAttribute('aria-activedescendant');
}
function openCombo(c, filter = '') {
  if ('live' in c.dataset) return openLive(c);
  const i = $('input', c), l = $('ul', c);
  const test = [...l.children].some(o => starts(filter, o.dataset.v)) ? starts : fits; // typos only when nothing matches as typed
  for (const o of l.children) { o.hidden = !!filter && !test(filter, o.dataset.v); o.setAttribute('aria-selected', i.value.trim() === o.dataset.v); o.classList.remove('at'); }
  l.hidden = ![...l.children].some(o => !o.hidden); i.setAttribute('aria-expanded', !l.hidden); i.removeAttribute('aria-activedescendant');
}
function closeCombo(c) { if ('live' in c.dataset) asking++; $('ul', c).hidden = true; $('input', c).setAttribute('aria-expanded', 'false'); }
function pick(c, v) { const i = $('input', c); closeCombo(c); if ('live' in c.dataset) addPlace(v); else i.value = v; i.focus(); }
document.addEventListener('mousedown', e => {
  const c = boxOf(e); for (const x of document.querySelectorAll('.combo')) if (x !== c) closeCombo(x);
  if (!c) return;
  const o = e.target.closest('[role=option]');
  if (o) { e.preventDefault(); pick(c, o.dataset.v); }
  else if (e.target.closest('.arrow')) { e.preventDefault(); $('ul', c).hidden ? openCombo(c) : closeCombo(c); $('input', c).focus(); }
  else if (e.target.matches('input')) { openCombo(c); if (document.activeElement !== e.target) { e.preventDefault(); e.target.focus(); e.target.select(); } } // typing replaces the old value
});
document.addEventListener('click', e => { if (boxOf(e) && !e.target.matches('input')) e.preventDefault(); });
document.addEventListener('focusout', e => { const c = boxOf(e); if (c && !c.contains(e.relatedTarget)) closeCombo(c); });
document.addEventListener('input', e => { const c = boxOf(e); if (c) openCombo(c, e.target.value.trim()); });
document.addEventListener('keydown', e => {
  const c = boxOf(e); if (!c) return;
  if (e.key === 'Backspace' && 'live' in c.dataset && !e.target.value && places.length) { places.pop(); drawPlaces(); return; }
  const l = $('ul', c), vis = [...l.children].filter(o => !o.hidden), at = vis.findIndex(o => o.classList.contains('at'));
  if (e.key === 'Escape' && !l.hidden) { e.preventDefault(); closeCombo(c); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); if (l.hidden) return openCombo(c);
    const n = vis[(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + vis.length) % vis.length]; vis[at]?.classList.remove('at'); n.classList.add('at'); n.scrollIntoView({ block: 'nearest' }); e.target.setAttribute('aria-activedescendant', n.id);
  } else if (e.key === 'Enter' && !l.hidden && at >= 0) { e.preventDefault(); pick(c, vis[at].dataset.v); }
});

try {
  const s = await api('GET', 'session'), why = new URLSearchParams(location.search).get('signin'), off = new URLSearchParams(location.search).get('alertoff'); me = s.user;
  if (location.search) history.replaceState(null, '', '/');
  if (off) { document.body.classList.add('out'); main.innerHTML = put(h`<div class="empty"><h2>Turn off this job alert?</h2><p>You can turn it on again from any search.</p><button class="pri" data-act="alertoff" data-token="${off}">Turn off alert</button></div>`); }
  else if (s.signIn.length && !me) signInPage(s.signIn, why);
  else { await refresh(); drawForm(); last ? search('local') : intro(); if (S.bulk.running) follow(); }
} catch (e) { main.innerHTML = put(h`<div class="empty"><h2>ApplyDirect is not running</h2><p>${e.message}</p></div>`); }
