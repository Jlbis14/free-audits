# Free Audits: what it does

Free Audits checks school websites against what the Department for Education expects schools to publish, and against search engine good practice. It reads every page of a school's site, opens its policy documents, scores what it finds and lists exactly what to fix. Every run is saved, so a school's score can be tracked term by term and schools can be compared across a group.

It is free and open source. Anyone can sign up with an email address and audit their own schools, or deploy their own copy.

## In short

- Add a school by name and web address, and put it in a group such as East Sussex
- Press Run audit, or run a whole group at once
- The tool reads about 20 key pages and the policy documents they link to, and runs over 100 checks
- Each school gets an overall score out of 100, a score for each area and a list of results
- Every result says what was found, how to fix it and which pages are affected
- Results can be exported as CSV for reports

## The two modules

### Website Audit

This is the statutory side. It looks for the information schools must publish online and checks it is up to date.

**Statutory content.** For each item the tool finds the page or document, checks the link works and checks the content is current.

| Item | Must be no older than |
| --- | --- |
| Admissions arrangements | 12 months |
| Ofsted report link | Present |
| Exam and performance data | 12 months |
| Curriculum information | 12 months |
| Behaviour policy | 12 months |
| SEND information report | 12 months |
| Pupil premium strategy | 12 months |
| PE and sport premium (primary only) | 12 months |
| Safeguarding and child protection policy | 12 months |
| Complaints procedure | 12 months |
| Charging and remissions policy | 12 months |
| Accessibility plan | 36 months |
| Governance and Trustees information | 12 months |
| Values and ethos | Present |
| Privacy notice | 12 months |
| Cookie policy | Present |
| Equality objectives | 48 months |
| Careers programme (secondary only) | 12 months |
| Relationships and sex education policy | 12 months |
| Term dates | 12 months |
| Financial information | 15 months |

The list, the words used to find each item and the age limits all live in one settings file, so they can be changed without touching the code.

**Document currency.** To decide whether a document is current, the tool looks in this order:

1. A next review date that is still in the future counts as current
2. An academic year in the file or link name, such as 2023-24, older than the current year counts as out of date
3. A review or approval date written inside the document or on the page
4. The date stored inside the PDF file
5. The date the web server reports for the file

If none of these gives an answer, the result is a warning rather than a fail.

**Other checks.** Contact details (address, phone and email), a cookie banner and, in the full version, an automated accessibility scan of key pages using the industry standard axe engine.

### SEO

This is the search engine side. It checks how well the site is set up to be found.

| Area | Checks |
| --- | --- |
| Metadata | Page titles, duplicate titles, meta descriptions, duplicate descriptions |
| Structure | One main heading per page, heading order, image alt text |
| Social tags | Open Graph and Twitter card tags, for link previews on social media |
| Links | Broken internal links |
| Technical | HTTPS, canonical links, pages blocked from search, robots.txt, XML sitemap, school structured data, mobile viewport |
| Performance | Core Web Vitals from Google PageSpeed (needs a free Google key) |

The SEO module can be switched off to give a Website Audit only version.

## How the score works

Every result is a pass, warning, fail or not applicable. A pass earns full points, a warning half and a fail none. Not applicable results are left out.

More serious items count for more: critical items count five times as much as low ones. Each area gets a score out of 100, and the overall score is a weighted average of the areas, with statutory content weighted most heavily.

| Score | Band |
| --- | --- |
| 80 and above | Good (green) |
| 60 to 79 | Fair (amber) |
| Below 60 | Poor (red) |

## Accurate, fresh results

The tool was built to avoid two problems that made earlier audits unreliable.

**Out of date results.** Every request skips caches, so the tool always sees the live page and the latest version of each document. Each run is saved as its own snapshot and nothing is carried over from earlier runs.

**Sites that block automated visitors.** Some school website hosts turn away tools like this one. When that happens the tool pauses and tries again as an ordinary web browser, then slows down to one page at a time. In the full version it can also open the page in a real copy of Chrome. Anything still refused is marked as blocked, not broken, and does not count against the school's score.

**Reading documents properly.** Policy PDFs are read in full, so a review date written inside the document is found even when the file itself is old or named badly.

**Optional AI review.** If an AI service is connected, documents the rules could not date are sent to it for a second opinion. Its answers are marked "Checked by AI". If it is unsure or unavailable, the original result stands, so the AI can never break an audit. Any service with an OpenAI compatible API can be used.

## Using it

**Home.** Every school appears as a card with its score ring and the change since its last run. Groups can be filtered with the tabs at the top, and a whole group can be run at once.

**School page.** The overall score, a bar for each area and the list of results, fails first. Results can be filtered by status and by module. Past runs are listed underneath so progress can be followed.

**Statutory checklist.** One row per statutory item showing whether it was found, whether it is up to date, the date found and a link to the page or document it was judged on. It can be exported as its own CSV, ready for a Headteacher or Trustees.

**Result page.** What was found, how to fix it and the addresses involved.

**While a run is in progress** the school's card and page show the stage (crawling pages, reading documents, scoring) and a progress bar.

**Light and dark.** A switch at the top of every page. Each person's choice is remembered.

**Export.** One CSV of all schools, or a CSV of any single run.

## Security and privacy

- Each account is private. Nobody else can see your schools or results
- Sign in uses one-time email links, so there are no passwords to steal. The only personal data stored is your email address, and deleting your account removes everything
- A school or trust can instead run its own private copy behind Cloudflare Access
- It only reads public web pages and respects each site's robots.txt rules. It stores no pupil information
- Keys for Google and the AI service are stored as encrypted secrets, never in the code
- Forms are protected against cross-site requests and every page carries a strict content security policy

## How it is built

| Part | Purpose |
| --- | --- |
| Cloudflare Workers | Runs the app and the dashboard |
| Cloudflare D1 | Database of schools, runs, pages, results and scores |
| Cloudflare Workflows | Runs audits in the background so no browser needs to stay open |
| Cloudflare Browser Rendering | Real Chrome for the accessibility scan and blocked pages |
| Cloudflare Access | Login |
| Google PageSpeed Insights | Core Web Vitals (optional) |
| Any OpenAI compatible AI service | Document review (optional) |

Each check is a small self-contained module with its own tests. There are 103 automated tests, run on every change. Adding a check means writing one file and registering it, as described in CONTRIBUTING.md.

There is also a REST API for every action in the dashboard, so audits can be started and results pulled from other systems.

## Two ways to run it

**Quick test.** The release folder holds two single files. Paste one into a Worker in the Cloudflare dashboard, link a database and it works. The browser tab moves each run along, so it must stay open, and there is no accessibility scan.

- worker.js: SEO and Website Audit
- worker-audit.js: Website Audit only

**Full deploy.** Deployed from the code with Cloudflare's Wrangler tool. Runs in the background, includes the accessibility scan and real browser fallback, and is the version to use day to day. The README has the steps and docs/setup.md lists every setting.

## Limits to know

- About 20 key pages and up to 60 documents per school per run (up to 2,000 pages with a deep crawl)
- Scanned PDFs with no text layer fall back to the file date
- A site that blocks every request, including a real browser, cannot be audited and is reported as blocked
- The tool checks that information is published and current. It does not judge whether a policy's content is compliant

## Free and open source

Free Audits is licensed under the GNU AGPL-3.0. Anyone can use it, change it and share it. Anyone who runs a changed version for others must publish their changes, and the credit "Free Audits by Juan Bishop" must stay on every page.

## Ideas for later

- Scheduled runs at the start of each term
- Pages added and removed between runs
- Per-school settings, such as marking an item as not applicable
- An email summary after a group run

---

Free Audits was created by Juan Bishop. Free and open source under the GNU AGPL-3.0.
