# Free Audits: technical guide

This guide explains how the engine works internally: how a run moves through its stages, how every request is made, what happens when a site refuses us, how documents are read and how results are scored. It is for anyone maintaining or extending the code. For setup see [setup.md](setup.md). For a plain English summary see [overview.md](overview.md).

## 1. The run engine

Everything an audit does lives in `src/engine.ts`. The engine is a state machine stored in D1, so a run can be paused, resumed or retried at any point without losing work.

### State

Each row in `runs` holds:

- `status`: queued, running, done or failed
- `state`: a JSON document with the current phase, the key pages chosen, the crawl queue, the documents read so far, the robots.txt and sitemap findings and the reachability attempts
- `lock_until`: a timestamp used as a lease, so only one worker can advance a run at a time
- what the run is, so every figure can be traced: `engine_version` (git commit, or for the single-file builds the package version plus a hash of the source), `batch_id`, `user_agent`, `reach_status` with `reach_evidence`, `pages_attempted`, `pages_ok`, `pages_failed`, `key_pages`, `page_list_hash` and `builder`

### One step at a time

`step(env, runId)` does one slice of work and returns `{ done, waitMs }` (`advance` is the same, returning only `done`). It:

1. Takes the lease with a single conditional `UPDATE ... WHERE lock_until < now`. If another worker holds it, the call does nothing. The lease lasts 90 seconds, so a worker that crashes cannot block a run for long.
2. Loads the state, does the work for the current phase, saves the state and releases the lease.

Every write is safe to repeat. A page is stored only if the run does not already have that address, and results are cleared before they are written, so a Workflow step that is retried after it saved cannot store anything twice. `pages_crawled` is always the number of page rows.

### Phases

| Phase | What happens |
| --- | --- |
| reach | Classifies the site before anything else (section 3). Sites that are not `ok` finish here with a reach status and no score |
| discover | Reads robots.txt, the sitemap and HTTPS. Picks the key pages from the home page and the sitemap (section 4) |
| crawl | Reads the key pages in their fixed order, one at a time. With `DEEP_CRAWL` it then reads the rest of the site in a fixed order, up to `MAX_PAGES` |
| documents | Opens every candidate page and document for each statutory item that was not already crawled, in rounds, up to 60 a site (section 5) |
| vitals | Core Web Vitals for the home page, only if a PageSpeed Insights key is set |
| accessibility | axe-core on the home page in real Chrome (full build only) |
| evaluate | Runs every check, the optional AI review and the scoring, then saves results, scores and page counts |

### Two ways of driving the engine

**Workflows (full deploy).** Starting a run creates a Cloudflare Workflow instance. `src/workflows/audit.ts` calls `step` inside `step.do`, and sleeps with `step.sleep` when the engine asks it to wait (between reachability attempts). Each step retries twice with exponential back-off and has a five minute timeout.

**Tick mode (paste build).** With no Workflow binding the dashboard drives the run. While a run is active the page refreshes after one second to `/runs/:id/tick`, which calls `advance` once and redirects back.

Both modes call the same `step`, so behaviour and results are identical.

## 2. How every request is made

All fetching goes through `src/crawler/fetch.ts`.

### Identity

Every request says who it is: `SchoolWebsiteAudit/2.0 (+<page>)`, where the page is `AUDIT_INFO_URL` (or `SOURCE_URL`) and explains the audit and how to opt out. The engine never retries in disguise as a browser. robots.txt groups for `SchoolWebsiteAudit` and for the old name `SchoolAuditBot` are both obeyed.

### Pace and back-off

- one request at a time to each host, at least one second apart
- 429 and 503 are retried twice (three tries in all), waiting for `Retry-After` when the site gives one (up to 20 seconds) and otherwise 2 then 4 seconds. Then the answer is recorded as it is
- a network failure is retried once. DNS and certificate failures are not retried within a run: the reachability step retries those over ten minutes
- when no answer comes back the reason is kept: `dns`, `tls`, `timeout` or `network`, with the error text. Pages store it in `pages.fetch_error`

### Cache busting

Every request carries a throwaway `_cb` parameter, `cf: { cacheTtl: 0 }` and `Cache-Control: no-cache`, so no cache between us and the school answers. `_cb` is removed before anything is stored.

### Redirects

Redirects are followed by hand, up to five hops, so the tool can record the first status code, the final address and the number of hops. Each request times out after 15 seconds, or 30 for documents.

### Real Chrome, full build only

A page that a plain request could not read properly (refused, 503, no answer, or built by script so its text is almost empty) is loaded again in real Chrome through Cloudflare Browser Rendering, up to 10 per step. Chrome keeps its own user agent and adds ours. Pages rescued this way are marked `rendered`.

## 3. Reachability

`src/crawler/reach.ts` gives every site one `reach_status` before any check runs:

| Status | Meaning |
| --- | --- |
| ok | The home page loads and robots.txt allows us |
| redirect_offsite | The home page sends visitors to another site (a trust or council page). The final address is stored |
| dns_fail, tls_error, timeout, connect_error | No answer, with the error text |
| http_4xx, http_5xx | The home page answers with an error |
| blocked | 403, 429 or a challenge page (Cloudflare, Sucuri), also in a browser |
| robots_disallow | robots.txt asks us not to visit |
| robots_unreachable | robots.txt did not answer, or answered 5xx. RFC 9309 says to treat that as a temporary full disallow, so the site is not crawled. The home page is still tried once, so the evidence shows whether the site itself is up |
| parked | A domain parking or for-sale page |
| no_website | No address (blank in GIAS) |
| opted_out | The host is on the `opt_out` list |

robots.txt is read first, so a site that disallows us is never fetched. A site that fails a plain request is tried in a browser before it is called down. `timeout`, `connect_error`, `dns_fail`, `http_5xx`, `blocked` and `robots_unreachable` are tried three times, five minutes apart (ten minutes from first to last). Each attempt is stored in `runs.reach_evidence` with the HTTP code, robots.txt code, error text and final address.

Sites that are not `ok` get no results, so they are left out of every percentage. Count them by status and publish the counts alongside.

## 4. Pages

### Key pages

Instead of crawling everything, a run reads about 20 key pages in a fixed order (`src/crawler/key-pages.ts`): home, key or statutory information, policies, admissions, curriculum, SEND, safeguarding, pupil premium, PE and sport premium (primaries), governance, Ofsted and performance, contact, term dates, equality, accessibility plan, complaints, charging, careers (secondaries), privacy, news, and about or values.

Each slot is filled from the home page's menu, header and footer first, then other links on the home page, then the sitemap. Ties go to the shallowest address, then alphabetical order. News stories and dated addresses are never picked for any slot but news. The choice depends only on the home page and the sitemap, so the same site on the same day gives the same page set. Which slots were filled is stored in `runs.key_pages`, and each page row carries its `slot`.

### Reading a page

`src/crawler/parse.ts` turns HTML into a `PageData` record: title, meta description, canonical, robots meta, headings, links with their text and where they sit (header, menu, footer or body), embedded frames, images with alt text, Open Graph and Twitter tags, JSON-LD types, visible text, the page's own content without menus and footers, cookie banner signs and the website builder. H1 headings inside menus, hidden panels, off-canvas mobile menus and `aria-hidden` blocks are left out, and repeated copies count once.

### Page level checks: two levels

Title, meta description, H1, canonical, viewport, image alt text, Twitter card and each Open Graph tag (og:image, og:title and og:description separately) are reported twice: whether the home page has it, and the share of key pages that do. Each result stores `home_value`, `pages_checked`, `pages_present` and `rate_all_pages`.

- pass: on the home page and on at least 90% of key pages
- warn: on the home page but on fewer pages, or poor on the home page (for example a two-character title)
- fail: only when the home page lacks it

So a national summary can say both "X% of home pages" and "Y% of sites on every key page".

### Social media

`src/checks/social/` reports, for YouTube, Facebook, X, Instagram, LinkedIn and TikTok, whether the site links to the school's own channel, page or profile, and separately whether it embeds the platform's videos or posts. Share buttons, intent links and login links never count. Links are looked for in the home page header and footer first, then the home page body, then the other key pages, and the result says where. These checks are never scored.

## 5. Statutory items

### Candidates

For each item in `config/audit-items.json`, `src/checks/audit/matcher.ts` collects every candidate:

- crawled pages whose title, main heading, address or a subheading match the item's keywords
- links anywhere on the crawled pages whose text or address match, and every document linked from a page about the item (even if the link only says "Download")
- pages whose own text carries the detail, such as the length of the school week or the SENCO's name

A candidate whose title, link text, address or opening words match the item's `negative` patterns is turned down: an exams complaints policy is not the complaints procedure, an anti-bullying page is not the behaviour policy.

Off-site candidates count only where they belong. Each is labelled `found_on`: `school` (the school's own site, or a file host such as Google Drive or OneDrive linked from it), `trust` (the trust's site, from the school record's `trust_url` or a link on the home page naming a trust or federation), `gov` (GOV.UK services listed for the item, such as financial benchmarking or Ofsted), `la` (a council site, only for items that allow it, such as admissions and the local offer) or `other`, which never counts. A county council email bulletin is `other`.

### Opening them

The documents phase opens candidates that were not crawled as pages, up to 60 a site, in rounds: first the best candidate for every item, most important items first, then the next candidate only for items still not found (at most 4 per item). Once every item is settled, what is left of the cap goes on the remaining candidates, so broken old copies are still noticed. A DfE row that cannot be decided says why: robots.txt, a refused request, unreadable text, or not opened. Opened HTML pages are followed one click further: a link on them that names the item, or the only document on a page about the item, becomes a candidate in the next round. That is how a trust's policy list (often linked as trust-policies/#whistleblowing) leads to the policy itself. A link to a section of a page counts as the page, so it is opened once. Exam versions of policies ("Whistleblowing Policy (Exams)") are ruled out for the main policy. Items marked `wholeSchool` (the curriculum) count a page or document about one subject only as partial. Trust websites are recognised from the school record, from home page links that name a trust, and from any link to a host whose own name says trust or federation. PDF text is read without libraries (including files protected with an empty user password, the "permissions only" protection many converters add: RC4, AES-128 and AES-256; fonts are matched page by page, and lines in a font that cannot be mapped are left out rather than guessed), Word (.docx) files are unzipped and read, HTML pages are parsed, and Google Drive and Docs links are opened through their download or text export address. Robots.txt is read for each other host before its documents are fetched. A page built by script, or a refused page, is tried again in Chrome. The whole text is checked against every item before it is shortened for storage.

### The verdict

A candidate is accepted when its text contains the item's `content` patterns (all of them). Items that are a link to an official service (Ofsted, benchmarking) are accepted on the link alone. The best accepted candidate wins: highest confidence, then strongest title match, then the school's own site, then newest. Every statutory result stores:

- `outcome`: `found`, `not_found`, `not_determined` (blocked, unreadable, not opened) or `partial` (the SENCO's email with no name)
- `confidence`: high (text confirmed), medium (text confirmed, weak title match) or low (title only, text unreadable: never enough to call it found)
- `found_on`, and `evidence` with the matched address, title and phrase, plus every candidate turned down and why

A dead link fails an item only if nothing else works. Otherwise the item passes and the dead link is listed by `audit.broken-policy-links`. `not_determined` is never reported as missing.

### Deciding if a document is current

`src/checks/audit/freshness.ts` dates only the matched page or document, in this order: an explicit next review date, a stated adopted or approved date, the academic year in the file or link name, the PDF's own date, the server's last-modified date (ignored when three or more documents share it, a bulk upload), then years and dates in the text. The source is stored as `date_source`. No date is ever assumed: if none is read the result is a warning with `date_source = none`. A bare year ("Updated 2018") is shown as the year, never as 1 January.

## 6. AI review

Optional, in `src/ai/`. When `AI_KEY` is set, up to eight document results that ended as "no readable date" are sent to the model with the page text (up to 6,000 characters) and the text of up to three linked documents. The request uses the OpenAI chat completions format with temperature 0 and a JSON response. The model must answer current, stale or unknown, and is told to judge the newest document and never guess.

- current becomes a pass, stale becomes a fail, both labelled "Checked by AI"
- unknown, an error or a timeout leaves the rule-based result untouched

Any provider with an OpenAI compatible endpoint works by setting `AI_URL` and `AI_MODEL`.

## 7. Checks and scoring

Every check implements one interface (`src/types.ts`): an id, module, category, title, severity and a `run(ctx)` function that returns pass, warn, fail or not applicable with a summary, a fix and the affected addresses. `src/checks/runner.ts` runs them all and isolates failures, so one broken check cannot stop a run.

Scoring (`src/scoring/score.ts`, weights in `config/scoring.json`):

- status points: pass 1, warn 0.5, fail 0. Not applicable is ignored
- checks marked `scored: false` are reported but never scored, on any run: social media presence, Core Web Vitals and the accessibility scan (they only run when a key or a browser is available, so counting them would make scores depend on the setup)
- every check has a `version`, stored with each result as `check_version`. It is bumped whenever a check's logic changes, so old and new results are never mixed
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
| schools | Owner, name, address, group, phase, active flag; URN, LA code, type, sector, trust id and trust website from GIAS, the raw GIAS website and whether the site is shared by several URNs |
| batches | One national or county run: label, engine version, GIAS extract date, random seed for the hand check sample |
| runs | One row per audit: status, timings, page counts, overall score, error, engine state, lease, engine version, batch, user agent, reach status and evidence, key pages, page list hash, builder |
| pages | One row per page, with the parsed page as JSON, its key page slot and why it could not be fetched |
| results | One row per check per run: status, summary, fix, addresses, check version, outcome, confidence, found_on, evidence, home value, page counts and rate, and whether it is scored |
| scores | One row per category per run |
| verification | Hand check results next to engine results, per batch, URN and check |
| opt_out | Hosts that asked not to be audited |

Deleting a school removes its runs and everything under them.

## 11. Builds

| Build | Entry | Includes |
| --- | --- | --- |
| Full deploy | `src/index.ts` | Workflows, accessibility scan, real Chrome fallback |
| `release/worker.js` | `src/index.paste.ts` | SEO and Website Audit, tick mode, creates its own tables |
| `release/worker-audit.js` | `src/index.paste.ts` | Website Audit only, chosen at build time with `ONLY_MODULE` |

`npm run release` rebuilds both single files. The automatic tests on GitHub fail if they are out of date with the code.

## 12. Limits and known gaps

- About 20 key pages per run, or up to 2,000 with `DEEP_CRAWL`
- At most 30 statutory documents and pages opened per site
- Reading large PDFs uses CPU. On Cloudflare's free plan a step can hit the per-request CPU limit (error 1102). The Workers Paid plan removes this. Documents are already spread over several steps to reduce the risk
- Scanned PDFs need OCR, which is not included. A scanned policy is `not_determined`, not found
- Documents in OneDrive or SharePoint viewers are tried with a download link; many still cannot be read
- Core Web Vitals come from Google and need a key
- A site that blocks real Chrome as well cannot be audited, and says so

---

Free Audits was created by Juan Bishop. Free and open source under the GNU AGPL-3.0.

## 10. Viewing evidence inside the app

Evidence links open in a side panel instead of a new tab. The app fetches the page or document itself at `/runs/<id>/view?u=<address>` and shows it in a frame, so the school's own frame blocking does not get in the way.

- Only addresses on the school's own site, or ones listed as evidence in that audit, can be shown. Anything else returns Not available, so the route cannot be used to fetch the wider internet.
- PDFs are returned as they are and open in the browser's own PDF reader.
- Web pages are returned with their scripts removed and a `sandbox` security policy, so nothing on them can run or reach the app. Pictures and styles still load from the school's site.
- Other file types, missing files and refusals show a short message with a link to the original.
- App pages allow one inline script, marked with a fresh nonce on every response.
