# School Audit: technical guide

This guide explains how the engine works internally: how a run moves through its stages, how every request is made, what happens when a site refuses us, how documents are read and how results are scored. It is for anyone maintaining or extending the code. For setup see [setup.md](setup.md). For a plain English summary see [overview.md](overview.md).

## 1. The run engine

Everything an audit does lives in `src/engine.ts`. The engine is a state machine stored in D1, so a run can be paused, resumed or retried at any point without losing work.

### State

Each row in `runs` holds:

- `status`: queued, running, done or failed
- `state`: a JSON document with the current phase, the crawl queue, the addresses already seen, the documents read so far, the sitemap and robots.txt findings and the slow mode flag
- `lock_until`: a timestamp used as a lease, so only one worker can advance a run at a time

### One step at a time

`advance(env, runId)` does one slice of work and returns. It:

1. Takes the lease with a single conditional `UPDATE ... WHERE lock_until < now`. If another worker holds it, the call does nothing. The lease lasts 90 seconds, so a worker that crashes cannot block a run for long.
2. Loads the state, does the work for the current phase, saves the state and releases the lease.

Keeping each step small means no single request runs for long, which matters on Cloudflare where each request has a CPU budget.

### Phases

| Phase | What happens | Size of one step |
| --- | --- | --- |
| discover | Reads robots.txt, every sitemap it lists plus `/sitemap.xml` and `/sitemap_index.xml`, and checks HTTPS and redirects. Sitemap addresses on the same site join the queue | One step |
| crawl | Fetches pages from the queue, parses them, saves them and adds newly found same-site links to the queue | 25 pages, or 8 in slow mode |
| documents | Downloads and reads the policy documents linked from the pages that match statutory items | 5 documents, or 3 in slow mode |
| vitals | Asks Google PageSpeed Insights for Core Web Vitals on the home page, if a key is set | One step |
| accessibility | Runs axe-core in real Chrome on key pages (full build only) | One step |
| evaluate | Runs every check, the optional AI review and the scoring, then saves results and scores | One step |
| done | The run is finished | |

Limits: at most 2,000 pages per run (`MAX_PAGES`, which can be lowered but never raised above 2,000) and a queue cap of 3,000 addresses. Pages are stored short (the start and end of each page, plus its main content) and read back in slices of 200, so a large crawl fits in a Worker's memory.

### Two ways of driving the engine

**Workflows (full deploy).** Starting a run creates a Cloudflare Workflow instance. `src/workflows/audit.ts` calls `advance` inside `step.do` up to 80 times. Each step retries twice with exponential back-off and has a five minute timeout. Workflows survive restarts and need no open browser.

**Tick mode (paste build).** With no Workflow binding the dashboard drives the run. While a run is active the page refreshes after one second to `/runs/:id/tick`, which calls `advance` once and redirects back. Closing the tab pauses the run and reopening it carries on. The lease stops two open tabs advancing the same run twice.

Both modes call the same `advance`, so behaviour and results are identical.

## 2. How every request is made

All fetching goes through `src/crawler/fetch.ts`.

### Cache busting

Every request is built to defeat caches between us and the school's server:

- A throwaway query parameter, `_cb` with a random value, is added to every page and document address
- `cf: { cacheTtl: 0, cacheEverything: false }` tells Cloudflare not to answer from, or store into, its own cache
- `Cache-Control: no-cache` and `Pragma: no-cache` ask any other cache in the chain for a fresh copy

`_cb` is removed again before anything is stored. Redirect targets are cleaned the same way, in case a server echoes the parameter back. Results, links and CSV exports never contain it.

Each run also saves its own snapshot of pages and results. Nothing is read from an earlier run, so stale data cannot carry over.

### Redirects

Redirects are followed by hand, up to five hops, so the tool can record the first status code, the final address and the number of hops. Those feed the HTTPS and redirects check. Each request times out after 15 seconds, or 30 for documents.

## 3. Browser identity cycling

Some school hosts block automated visitors. The tool handles this in layers, cheapest first.

### Layer 1: identity retry, per request

The first attempt always uses the honest identity `SchoolAuditBot/0.1 (website audit for schools)`. If the response looks like a block, the same request is retried with ordinary browser identities:

| Attempt | Identity | Pause before |
| --- | --- | --- |
| 1 | SchoolAuditBot | none |
| 2 | Chrome 131 on Windows | 0.8 seconds |
| 3 | Safari 18 on macOS | 2 seconds |

A response counts as a block when:

- the status is 403, 406, 429 or 503, or
- the page is HTML and its title reads like a challenge page: "Just a moment", "Attention Required", "Access denied", "Request rejected" or "Security check". This catches firewalls that answer 200 with a challenge instead of the real page

An ordinary 404 or 500 is never retried. It is a real result.

A third browser identity (Firefox) is defined in the code but not used by default. Firewalls rarely distinguish between browsers, so a third retry adds delay without improving the odds. Adding a value to `DEFAULT_DELAYS` turns it on.

### Layer 2: slow mode, per run

The first time a crawl batch contains a blocked page the run switches to slow mode for the rest of its life:

- pages are fetched one at a time instead of five at once
- there is a 1.5 second pause between pages
- crawl batches drop from 25 to 8 pages so each step stays short
- documents are read one at a time with the same pause, three per step
- the pages that were refused go back to the front of the queue for a second attempt, and are not saved as blocked yet

Most blocks on school sites come from rate limiting, so slowing down clears them. In testing against a site that refused any request made while another was in flight, the site refused the tool 12 times but every page came through in the end.

### Layer 3: real Chrome, full build only

Pages still refused in slow mode are loaded in real Chrome through Cloudflare Browser Rendering (`src/crawler/render.ts`), up to 10 per batch. Chrome uses a desktop browser identity, British English language headers and the same cache busting, and waits for the page content to load with a 30 second limit. A real browser passes most JavaScript challenges and fingerprint checks that a plain request cannot. Pages rescued this way are marked `rendered`.

The renderer is registered through a hook (`src/crawler/render-hook.ts`) in `src/index.ts` only, so the paste build carries no browser code.

### Layer 4: honest labelling

Anything still refused is saved with `blocked: true`. Then:

- it is not counted as a broken link
- a statutory item whose page is blocked shows as not applicable ("Blocked"), not fail
- if more than 20% of the crawled pages are blocked, items that were not found show as not applicable rather than fail, because they may be behind the block
- the school page shows how many pages were blocked, for example "120 pages / 4 blocked"

The aim is that a block can never pass for a problem the school does not have.

### Being a good visitor

The crawl only follows links on the school's own site, starts from the sitemap and stops at 2,000 pages. Slow mode means it backs off as soon as a site shows strain.

robots.txt rules are obeyed (`src/crawler/robots.ts`), following RFC 9309: a group addressed to `SchoolAuditBot` wins over the general `*` group, the longest matching rule decides, Allow wins a tie, and `*` and `$` wildcards are supported. Disallowed pages are not queued and disallowed documents are not downloaded. If the home page itself is disallowed the run stops with a clear message. A school or trust auditing only its own sites can set `RESPECT_ROBOTS` to `false`.

## 4. Pages

`src/crawler/parse.ts` turns HTML into a `PageData` record: title, meta description, canonical, robots meta, headings, subheadings, links with their text, images with alt text, Open Graph and Twitter tags, JSON-LD types, visible text, cookie banner signs and contact details. JSON-LD is read before scripts are stripped. Pages are stored as JSON in the `pages` table, one row each.

## 5. Documents

### Finding them

For each statutory item, `src/checks/audit/matcher.ts` scores every crawled page against the item's keywords:

| Where the keyword appears | Points |
| --- | --- |
| Page title | 2 |
| Main heading | 2 |
| Address path | 1 |
| A subheading | 1 |

Keywords are matched as whole words, so "mission" does not match "admissions". Links to other sites only count when their host is listed in the item's `linkHosts`. The best scoring page wins and the documents it links to become candidates.

### Reading them

Each candidate is downloaded in full, up to 5 MB. The file is checked by its first bytes (`%PDF`), not by its content type, because many school servers label PDFs as generic downloads. Then:

- the date stored in the PDF's own information is read from the start or end of the file
- the visible text is extracted by `src/crawler/pdf-text.ts`, which needs no libraries. It handles compressed streams, object streams and font maps (ToUnicode), which covers almost every PDF a school website publishes. If the text looks unreadable it returns nothing rather than rubbish
- the first 2,500 and last 1,500 characters are kept, because review dates usually sit at the start or the end

Scanned PDFs have no text layer. They fall back to the file date.

### Deciding if a document is current

`src/checks/audit/freshness.ts` checks, in order:

1. A next review date in the future on the page or in the document counts as current
2. An academic year in the file or link name, or early in the text, that is older than the current academic year counts as out of date. The newest year found across names and text is used
3. A review or approval date written on the page or in the document is compared with the item's age limit
4. The PDF's own date
5. The server's Last-Modified header

If none of these gives a date, the result is a warning.

## 6. AI review

Optional, in `src/ai/`. When `AI_KEY` is set, up to eight document results that ended as "no readable date" are sent to the model with the page text (up to 6,000 characters) and the text of up to three linked documents. The request uses the OpenAI chat completions format with temperature 0 and a JSON response. The model must answer current, stale or unknown, and is told to judge the newest document and never guess.

- current becomes a pass, stale becomes a fail, both labelled "Checked by AI"
- unknown, an error or a timeout leaves the rule-based result untouched

Any provider with an OpenAI compatible endpoint works by setting `AI_URL` and `AI_MODEL`.

## 7. Checks and scoring

Every check implements one interface (`src/types.ts`): an id, module, category, title, severity and a `run(ctx)` function that returns pass, warn, fail or not applicable with a summary, a fix and the affected addresses. `src/checks/runner.ts` runs them all and isolates failures, so one broken check cannot stop a run.

Scoring (`src/scoring/score.ts`, weights in `config/scoring.json`):

- status points: pass 1, warn 0.5, fail 0. Not applicable is ignored
- severity weights: critical 5, high 3, medium 2, low 1
- category score = sum of (points × severity weight) ÷ sum of severity weights × 100
- overall score = weighted average of category scores. Statutory content carries weight 4, the heaviest
- bands: 80 and above good, 60 to 79 fair, below 60 poor

## 8. Security

- **Login.** With public accounts, sign in uses one-time email links (section 9). Otherwise every request needs a valid Cloudflare Access token. It is verified in the Worker with WebCrypto: RS256 only, issuer and audience checked, expiry and not-before checked, keys fetched from the team's `/cdn-cgi/access/certs` and cached. If Access is not configured the app refuses everything, unless `ALLOW_UNAUTHENTICATED` is explicitly true
- **Forms.** Every form post must come from the app's own origin
- **Pages.** Every page carries a strict Content Security Policy. Output is escaped by a tagged template, so text from school websites cannot inject markup
- **CSV.** Cells that start with `=`, `+`, `-` or `@` are neutralised so exports cannot run formulas in Excel
- **Addresses.** Only http and https school addresses are accepted, reduced to their origin
- **Secrets.** Keys are Worker secrets, never in code. `.dev.vars` is ignored by git
- **Data.** Only public web pages are read. No personal data is collected

## 9. Accounts

`src/api/accounts.ts`, used when `AUTH_MODE` is `accounts`. Otherwise every school belongs to owner 0, a single shared workspace behind Cloudflare Access.

- `POST /login` validates the email, applies the rate limits (3 per email per 15 minutes, 10 per network address per hour, counted in `login_tokens`), stores the SHA-256 of a random 256-bit token and emails `/login/verify?token=...`
- `GET /login/verify` only shows a Continue button. Link-checking robots in email systems open links automatically; this stops them consuming the token
- `POST /login/verify` claims the token atomically (`UPDATE ... WHERE used = 0 AND expires_at > now RETURNING`), creates the user if new and sets a 30 day session cookie. The database keeps only the cookie's hash
- Every query that touches schools, runs or results is filtered by the viewer's id. A school id from another account returns not found, in the dashboard and the API
- `POST /account/delete` removes the user, their sessions and login tokens and every school they own; runs, pages, results and scores follow through the database's cascades
- Schools are unique per owner, so two accounts can audit the same school separately
- Addresses that point at this machine, private networks, internal names or bare IP addresses are refused (`privateHost` in `src/api/handlers.ts`)

## 10. Data model

| Table | Holds |
| --- | --- |
| users | Email address and creation date, for public accounts |
| sessions | Hashed session cookies with an expiry |
| login_tokens | Hashed sign in links, their expiry and use, and rate limit counts |
| schools | Owner, name, address, group, phase (primary, secondary or all), active flag |
| runs | One row per audit: status, timings, pages crawled, overall score, error, engine state, lease |
| pages | One row per crawled page, with the parsed page as JSON |
| results | One row per check per run: status, summary, fix, addresses |
| scores | One row per category per run |

Deleting a school removes its runs and everything under them.

## 11. Builds

| Build | Entry | Includes |
| --- | --- | --- |
| Full deploy | `src/index.ts` | Workflows, accessibility scan, real Chrome fallback |
| `release/worker.js` | `src/index.paste.ts` | SEO and Website Audit, tick mode, creates its own tables |
| `release/worker-audit.js` | `src/index.paste.ts` | Website Audit only, chosen at build time with `ONLY_MODULE` |

`npm run release` rebuilds both single files. The automatic tests on GitHub fail if they are out of date with the code.

## 12. Limits and known gaps

- 2,000 pages per run
- Reading large PDFs uses CPU. On Cloudflare's free plan a step can hit the per-request CPU limit (error 1102). The Workers Paid plan removes this. Documents are already spread over several steps to reduce the risk
- Scanned PDFs need OCR to read dates inside them, which is not included
- Core Web Vitals come from Google and need a key
- A site that blocks real Chrome as well cannot be audited, and says so

---

School Audit was created by Juan Bishop. Free and open source under the GNU AGPL-3.0.

## 10. Viewing evidence inside the app

Evidence links open in a side panel instead of a new tab. The app fetches the page or document itself at `/runs/<id>/view?u=<address>` and shows it in a frame, so the school's own frame blocking does not get in the way.

- Only addresses on the school's own site, or ones listed as evidence in that audit, can be shown. Anything else returns Not available, so the route cannot be used to fetch the wider internet.
- PDFs are returned as they are and open in the browser's own PDF reader.
- Web pages are returned with their scripts removed and a `sandbox` security policy, so nothing on them can run or reach the app. Pictures and styles still load from the school's site.
- Other file types, missing files and refusals show a short message with a link to the original.
- App pages allow one inline script, marked with a fresh nonce on every response.
