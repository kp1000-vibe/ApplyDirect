# ApplyDirect

Finds open jobs that fit your background, explains the match, and helps you identify the right person to contact.

## Run

Needs Node.js 22.13 or later.

    npm install
    npm start

Open http://localhost:4173. The first start downloads about 15,000 openings and takes about half a minute.

## Use

One page, three steps:

1. Search for a role and location. Add a resume (PDF or DOCX) to grade results.
2. Read the list, best match first. Grades: A is 80 or more out of 100, B 65, C 50, D 35, F below that. The A to F scale follows the idea used by career-ops; the scoring is this app's own (`server/score.js`).
   Contract jobs are listed last. "Find hiring managers" looks up the next 5 recent jobs (under 1 cent each with Serper, about $0.05 to $0.20 without) and labels how strong the evidence is. Jobs without a match link to a LinkedIn people search instead.
3. Use "Apply on company site", or "Draft email" for a note to the person named on the job.

The earlier, larger interface is kept in `old-interface/`. Its server routes still exist but the page does not use them.

## Connect Claude (optional)

Without it, resumes are read by built-in rules and emails use a standard layout. With it, Claude reads the resume text and writes the emails.

    ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart

For a key, copy `.env.example` to `.env`, add it there, and restart. API use is billed to your Claude Console organization. The app uses `claude-haiku-5-5`, the lowest-cost model. To change it, edit `MODEL` in `server/ai.js`.

## How it stays honest

- "Verified open" means the employer's own feed (Greenhouse, Lever or Ashby) listed the role at the time shown. Remotive and web results are marked unconfirmed.
- People, profile links and posts are kept only if the web search actually returned that link. "Confirmed hiring manager" needs a source that says so.
- An email address pattern alone is never reported as an identity.
- Fit analysis by Claude keeps only evidence that appears word for word in your resume.
- Nothing is sent to anyone. Drafts are for you to edit and copy.

## Layout

| File | Role |
|---|---|
| `server/jobs.js` | Job sources, sync, dedupe, search |
| `server/profile.js` | PDF and DOCX reading, rules-based profile |
| `server/score.js` | Match factors, weights, reasons and gaps |
| `server/ai.js` | Claude services with JSON schemas and link checks |
| `server/contacts.js` | Search links, outreach templates, email basics |
| `server/text.js` | Title, seniority, skill, location and pay parsing |
| `server/index.js` | HTTP API |
| `public/` | Interface |
| `test/` | `npm test` |

Your resume and results are stored in `data/warmpath.db` on this computer. The server accepts connections from this computer only and serves one person until sign-in is set up (see Sign-in).

## What is listed

The top list has jobs posted in the last 30 days (`RECENT` in `server/index.js`) that have a likely or confirmed hiring manager with a LinkedIn profile. "Find more matched jobs" opens everything else: no manager's profile yet, older than 30 days, undated, or contract work. Postings older than 180 days (`MAX_AGE` in `server/jobs.js`) are never listed.

## TheirStack

Set `THEIRSTACK_API_KEY` in `.env` to find jobs that name who posted them, at one credit per job. "Search jobs" requests up to 25 only when few recent matches at public companies with a named contact are already stored. "Get new jobs" always requests up to 25. Only postings from the last 30 days are requested. Reloading the page uses none. The person is often a recruiter rather than the hiring manager. Jobs that came only from TheirStack should be checked before applying.

Each search fetches up to 25 new jobs. Set `JOBS_PER_SEARCH` in `.env` to a lower number, such as 3, while testing, then restart.

## Public companies first

Results list companies on Nasdaq, NYSE and NYSE American, together with VC-funded startups, first, then other companies, then contract jobs, with the best match leading each group. Penny stocks (under $5 a share) and staffing firms are not in the first group. New searches ask TheirStack for public companies (half of the credits), then VC-funded startups by funding stage, then others. Startups come from `server/funded.json`: Wikipedia's current unicorns (CC BY-SA 4.0) and active Y Combinator companies with 10 or more people (50 for one-word names). Refresh it with `npm run update-startups`. A few more are in `server/funded.js`, and funding stages TheirStack returns are remembered. The list is `server/listed.json`, built from https://github.com/rreichel3/US-Stock-Symbols. Prices change, so rebuild it now and then with `npm run update-companies` and restart. Brands with a different stock market name are in `server/listed.js`.

## Resume builder

Writes a 1 or 2 page resume from the uploaded one, in general or matched to a job, as Word and PDF. `server/cv.js` removes anything the original does not support, then trims to length. It needs Claude, and each build is one request. The layout is one column with standard headings and no tables, which is what applicant tracking systems read best. The PDF fonts cover Western European letters only; the Word file covers all.

## Roles

A title that names a level, such as "Head of Product", also finds the levels that fit the resume's years of work (`BY_YEARS` in `server/text.js`): 12 or more years adds Senior, Staff, Principal and Director. Years in the searched field are used when it is the person's own field, otherwise all their years. "Head of Engineering" also finds Staff and Principal engineers. Without a resume, only the named level is shown.

## Free and Premium

The free plan unlocks 3 new matching jobs a day (`DAILY` in `server/plan.js`), across all searches, best first. Unlocked jobs stay visible. The page only receives the number of hidden jobs, and requests about a hidden job are refused. The day changes at midnight New York time. With Serper and Claude connected, each of the free plan's 3 daily jobs comes with a hiring manager's LinkedIn profile, and a recruiter when one can be found. Names are looked up after the search, for at most 9 jobs a day (`TRIES` in `server/plan.js`), and a job with no findable manager does not use a place. Each month, Free includes 3 verified work emails, and Premium includes 100 plus 150 jobs with lookups and Claude drafts (`MONTHLY` in `server/plan.js`). A job or person counts once and stays available. An address that is not found does not count. Months also change at midnight New York time, and the limits apply to every copy, including your own. There are no payments yet: set `PREMIUM=1` to open a whole copy, or `PREMIUM_EMAILS` for signed-in people.

## Locations

Any US city or state can be typed, with or without the state, and up to 5 can be searched together (`MAX_PLACES`). City searches include jobs within 25 miles (`MILES` in `server/places.js`) when the job names its state. The list is `server/cities.json`, from the 2025 US Census Bureau Gazetteer and the 2024 Census city populations. Suggestions list the largest places first.

## Job alerts

Each person can have one alert, for one search, checked daily at 8:00 or on Mondays at 8:00 on the server's clock. A new job is one that was not listed at the last check, was posted in the last 30 days and is not contract work. Checks read only the free company job boards, so they use no credits, and they miss jobs that only TheirStack has. The app must be running; a missed check runs after the next start. Set `RESEND_API_KEY` to send emails. Without a verified domain, Resend delivers only to the address of your own Resend account.

## Sign-in

Sign-in is off until a service is set up in `.env`. Then everyone must sign in, and each person has their own resume, grades and drafts. Jobs and hiring managers found are shared. The verified `OWNER_EMAIL` opens the data already stored here.

| Service | Where to create it | Redirect address to register |
|---|---|---|
| Google | https://console.cloud.google.com/auth/clients (type: Web application) | `http://localhost:4173/auth/google/callback` |
| LinkedIn | https://www.linkedin.com/developers/apps (add "Sign In with LinkedIn using OpenID Connect") | `http://localhost:4173/auth/linkedin/callback` |

Put each client ID and secret in `.env` and restart. Online, set `APP_URL` to the https address and register the same paths there. Daily limits per person and in total are `LIMITS` in `server/auth.js`.

## Serper

Set `SERPER_API_KEY` in `.env` and restart to make "Find hiring managers" use Google results from [serper.dev](https://serper.dev) instead of Claude's web search. Each job uses 4 to 6 Serper searches. One of them looks for a recruiter whose public LinkedIn headline says they recruit at the company. They are shown next to the hiring manager and marked "may not handle this job", unless they posted it. It sends the company, job title and function, never your resume.

Set `MONID_API_KEY` in `.env` (or in Vercel) to add "Find work email" to the email draft. It runs only on a click and asks [Monid](https://monid.ai) for an address that Anymail Finder has checked, about $0.02 each and nothing when none is found. It sends the person's LinkedIn link, or their name and company, and nothing about you. Answers are saved, so the same person is not paid for twice. The daily limit is `addresses` in `server/auth.js`.

## Vercel

A private copy for one person can run on Vercel. Import the GitHub repository there and add `APP_PASSWORD` (at least 12 characters) as an environment variable. The browser asks for it, with any user name, and nothing opens without it.

Vercel has no lasting disk, so private data is kept in Supabase:

1. Create a Supabase project and run `supabase/schema.sql` in its SQL editor.
2. In Vercel, add `SUPABASE_URL` (`https://<project>.supabase.co`) and `SUPABASE_SECRET_KEY` (Supabase, Project settings, API keys, Secret keys), then deploy again.

Each request first loads newer rows into the fast local database, and saves changed rows before it answers (`server/store.js`). If Supabase cannot be reached, the request fails instead of losing data. The secret key opens everything, so set it only in Vercel. Public keys can reach nothing. Jobs from company boards are not kept, because they are free to fetch again. Every new instance loads all saved rows, which suits a small number of users; load per user before growing much larger.

Without both settings the copy is temporary, and it says so under the search box. Then keep `THEIRSTACK_API_KEY` out of it, because paid jobs would be lost and bought again. Job alerts are off online.

## Before shipping to real users

- [ ] Remove the line under the search box: "A search uses up to N of your N TheirStack credits, and none if..." (`drawTop` in `public/app.js`)
- [ ] Remove "TheirStack had no new jobs for this search." (`search` in `public/app.js`)
- [ ] Decide on the other cost messages: "Uses up to N TheirStack credits", "Added N jobs and used N credits", and the price beside "Find hiring managers"
- [ ] Raise the test limit `JOBS_PER_SEARCH=3` in `.env`
- [x] Add sign-in and separate storage for each user
- [ ] Create the Google and LinkedIn sign-in keys, and publish the Google app so anyone can use it
- [ ] Put the app online at an https address and set `APP_URL`
- [ ] Add a privacy policy and a way for people to delete their account
- [ ] Turn on email alerts: set `RESEND_API_KEY`, verify a domain at Resend and set `ALERT_FROM`, so alerts can reach other people
- [ ] Send alerts at 8:00 in each person's own time zone
- [ ] Add payments and a way to buy Premium, and replace "Premium is coming soon" (`premiumCard` in `public/app.js`). The free limit of 3 new jobs a day is built. Suggested, not confirmed: $19 a month or $45 for 3 months. The monthly limits are built (`MONTHLY` in `server/plan.js`)
- [ ] Check that TheirStack's terms allow showing its job data to paying customers
- [ ] Test the price with the first 10 to 20 users
- [ ] Review the daily limits (`LIMITS` in `server/auth.js`)
- [ ] Say in the privacy policy that work emails are looked up through Monid, let people ask for theirs to be removed
