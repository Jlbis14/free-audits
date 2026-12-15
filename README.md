# Free Audits

Free and open source. Created by Juan Bishop. Licensed under the [GNU AGPL-3.0](LICENSE) with an attribution term: see [NOTICE](NOTICE.md).

Audits school websites for SEO and for the content a school in England is expected to publish. It runs on Cloudflare Workers and stores every run so results can be compared over time.

Anyone can use it for free: sign up with an email address on a hosted copy, or deploy your own from this repository.

## Modules

**SEO** checks each crawled page and the site as a whole:

- Titles and meta descriptions: presence, length and duplicates
- One H1 per page and heading order
- Canonical links and robots meta
- Open Graph and Twitter tags
- Image alt text
- Broken internal links
- School and EducationalOrganization structured data
- sitemap.xml, robots.txt, HTTPS and redirects, mobile viewport
- Core Web Vitals from the PageSpeed Insights API

**Website Audit** checks statutory and expected content, driven by `config/audit-items.json`:

- Whether each item is published and the link works
- Whether the document is current: a review date older than the item allows, or last year's academic year in the file name or text
- Contact details and a cookie banner
- Automated accessibility checks with axe-core

Each audit item produces two results, one for presence and one for currency. Add or edit items in the JSON file with no code change.

## Architecture

There is one audit engine and three ways to run it. They all read a site the same way and score it with the same checks. The difference is where the progress and the results are kept.

```mermaid
flowchart TB
  subgraph run[" Ways to run it "]
    direction LR
    full["<b>Full app</b><br/>src/index.ts<br/>Sign in, dashboard, API<br/>Workflow runs each audit"]
    paste["<b>Paste-in file</b><br/>release/worker.js<br/>Same dashboard, no build<br/>Open page moves each run on"]
    quick["<b>Stateless audit</b><br/>src/quick.ts<br/>Your own front end<br/>Caller holds the progress"]
  end

  subgraph engine[" Audit engine "]
    direction LR
    discover["1. Discover<br/>robots.txt, sitemap, HTTPS"] --> crawl["2. Crawl<br/>pages in batches"] --> docs["3. Documents<br/>headers and PDF dates"] --> speed["4. PageSpeed<br/>home page"] --> axe["5. Accessibility<br/>axe-core, up to 5 pages"] --> checks["6. Checks and scores<br/>optional AI review"]
  end

  full --> engine
  paste --> engine
  quick --> engine

  engine -- "full app and paste-in file" --> d1[("D1<br/>every run kept,<br/>compare over time")]
  engine -- "stateless audit" --> report["Report returned<br/>nothing stored"]
```

| | Full app | Paste-in file | Stateless audit |
|---|---|---|---|
| Entry point | `src/index.ts` | `release/worker.js` | `src/quick.ts` |
| Who moves the run on | `AuditWorkflow` | The open dashboard page | Your code, in three calls |
| Results kept | Yes, in D1 | Yes, in D1 | No |
| Sign in | Email accounts or Cloudflare Access | Email accounts or Cloudflare Access | Up to you |
| Accessibility scan | Yes (Browser Rendering) | No | No |
| Pages read | About 20 key pages (2,000 with `DEEP_CRAWL`) | About 20 key pages (2,000 with `DEEP_CRAWL`) | About 20 key pages (more with `maxPages`) |

The engine lives in `src/engine.ts`. A full run crawls in batches of 25 pages, saving each page to D1, then reads the documents that audit items point to, runs PageSpeed Insights on the home page and axe-core on up to five pages. Finally it runs every check and stores the scores. When `AI_KEY` is set, results the rules could not settle get a second look from the AI review before scoring.

Each run reads about 20 key pages in a fixed order (home, key information, policies, admissions and so on), plus up to 60 statutory documents, opened in rounds so each item gets its best candidate first. Set `DEEP_CRAWL` to `true` to read the rest of the site too, up to `MAX_PAGES` (never above 2,000). The stateless audit runs the same steps without D1 or Browser Rendering: `quickStart` discovers, `quickCrawl` reads a few pages per call, and `quickFinish` reads documents, runs PageSpeed, checks and scores.

## Folder structure

```
src/
  index.ts            Worker entry
  types.ts            Shared types
  workflows/          AuditWorkflow
  crawler/            Fetching, parsing, sitemap, dates, PageSpeed, axe
  checks/
    types and helpers
    seo/              One file per SEO check
    audit/            Audit item engine and special checks
    registry.ts       Collects every check
  scoring/            Scores and bands
  api/                Handlers and Access token check
  dashboard/          Server rendered pages and CSV
  db/                 D1 queries
migrations/           D1 schema
config/               Audit items, scoring weights, seed data
tests/                Vitest tests and HTML fixtures
docs/                 Further notes
```

## Local setup

Requires Node 20 or later.

```
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

Open http://localhost:8787. Browser Rendering and PageSpeed Insights are skipped locally, so the accessibility and Core Web Vitals checks report not applicable.

Run the tests and the type check:

```
npm test
npm run typecheck
```

## Sign in

Choose one with `AUTH_MODE`:

- **Public accounts** (`AUTH_MODE = "accounts"`): anyone can sign up with an email address and gets a private workspace. Sign in uses one-time email links, so no passwords are stored. Needs an email sending service (see below).
- **Private, shared workspace** (default): one workspace behind Cloudflare Access, for a school or trust running its own copy.

### Email for public accounts

Sign in links are sent through any email API that accepts the Resend format (`POST` with `from`, `to`, `subject`, `text`). Set:

- `EMAIL_API_KEY` as a secret
- `EMAIL_FROM`, for example `Free Audits <audit@yourdomain.org>`, from a domain verified with the provider
- `EMAIL_API_URL` only if your provider is not Resend

## Deploy

1. Create the database: `npx wrangler d1 create school-audit` and paste the returned id into `wrangler.toml`
2. Apply migrations: `npm run db:migrate:remote`
3. Set the secrets: `npx wrangler secret put PSI_API_KEY` and, for the optional AI review, `npx wrangler secret put AI_KEY`
4. For public accounts: set `AUTH_MODE = "accounts"` and `EMAIL_FROM` in `wrangler.toml`, then `npx wrangler secret put EMAIL_API_KEY`. For a private workspace instead: create a Cloudflare Access application for the Worker route and set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`
5. If you changed the code, set `SOURCE_URL` to where your version can be downloaded (see Licence)
6. Deploy: `npm run deploy`

Every binding, variable, secret and table is listed in [docs/setup.md](docs/setup.md).

Without public accounts, the Worker refuses every request unless a valid Access token is present. `ALLOW_UNAUTHENTICATED` exists for local development only and must stay `false` in production.

The crawler obeys each site's robots.txt Disallow rules. A school or trust auditing only its own sites can set `RESPECT_ROBOTS = "false"`.

## Quick test without Workflows

The `release` folder holds two ready-made single files, so no build tools are needed:

- `worker.js`: SEO and Website Audit together
- `worker-audit.js`: Website Audit only

Download one, paste it into a new Worker in the Cloudflare dashboard and deploy. Then add a D1 binding called `DB`. For public accounts add `AUTH_MODE` = `accounts`, `EMAIL_FROM` and the secret `EMAIL_API_KEY`. For a quick private test instead, add `ALLOW_UNAUTHENTICATED` = `true` and delete it afterwards. The tables are created on first use. In this mode the dashboard pages move each run along one step at a time, so keep the page open while a run is in progress. The accessibility scan is not included.

After changing the code, run `npm run release` to rebuild both files.

## Stateless audit

`src/quick.ts` runs the same audit without a database, as three steps that a caller drives and holds the progress for: `quickStart` (robots.txt, sitemap and HTTPS), `quickCrawl` (a few pages per call) and `quickFinish` (documents, checks and scores). Use it to build your own front end that stores nothing. The key pages are read by default; a larger `maxPages` adds a deeper crawl.

## Documentation

- [docs/overview.md](docs/overview.md): what the tool does, in plain English
- [docs/technical.md](docs/technical.md): how the engine works, including reachability, key pages, politeness, statutory evidence matching, dates and security
- [docs/setup.md](docs/setup.md): every binding, variable, secret and database table, how blocked sites and caching are handled, and the AI review
- [docs/scoring.md](docs/scoring.md): how scores are worked out
- [docs/audit-items.md](docs/audit-items.md): the statutory items checked and how to change them
- [CONTRIBUTING.md](CONTRIBUTING.md): how to work on the code

## Add a school

From the dashboard, use the form on the home page. From a script:

```
curl -X POST https://your-worker/api/schools \
  -H 'content-type: application/json' \
  -d '{"name":"Example School","url":"https://example.sch.uk","group":"East Sussex","phase":"primary"}'
```

Phase is `primary`, `secondary` or `all` and decides which audit items apply. To audit one school, use the Run button or `POST /api/runs` with `{"schoolId": 1}`. To audit a group, send `{"group": "Example Trust"}`. To audit every school, send `{"all": true}`.

## Add a check

1. Create `src/checks/seo/my-check.ts` (or under `audit/`) exporting an object that satisfies `Check`: an id, module, category, title, severity and a `run(ctx)` function that returns a status, a summary and optionally a fix and a list of addresses
2. Add it to the array in `src/checks/seo/index.ts` or `src/checks/audit/index.ts`
3. Make sure its category exists in `config/scoring.json`
4. Add a fixture under `tests/fixtures` and tests under `tests/checks`

A check receives a context with the crawled pages, robots and sitemap data, document details and the audit items. It never touches the database.

To add a statutory content item, add an entry to `config/audit-items.json` with keywords, an optional review period in months and the fix text.

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/schools` | Schools with their latest score |
| `POST /api/schools` | Add a school |
| `DELETE /api/schools/:id` | Remove a school from the list |
| `GET /api/schools/:id/runs` | Runs for a school |
| `POST /api/runs` | Start a run for a school, a group or all schools |
| `GET /api/runs/:id` | Run status and category scores |
| `GET /api/runs/:id/results` | Results, filtered with `status` and `category` |
| `GET /api/runs/:id/compare?with=:otherId` | Checks whose status changed between two runs |
| `GET /api/runs/:id/export.csv` | Results as CSV |

## Roadmap

Planned work is tracked in the repository's issues and milestones. Ideas include:

- Scheduled runs each term
- Sitemap and crawl comparison between runs
- Per-school check overrides
- Email summary after a batch run

## Licence

Free Audits is free software, licensed under the [GNU Affero General Public License, version 3](LICENSE).

- You can use, study, change and share it, including commercially
- If you run a changed version for other people over a network, you must offer them its source code. The footer's Source link does this: point `SOURCE_URL` at your version
- You must keep the credit "Free Audits by Juan Bishop" in the footer and keep [NOTICE](NOTICE.md). This is an additional term under section 7(b)

Created by Juan Bishop.
