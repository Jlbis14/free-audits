# Setup reference

Everything the Worker needs, in one place.

## Bindings

| Name | Type | Required | Purpose |
| --- | --- | --- | --- |
| `DB` | D1 database | Yes | Schools, runs, pages, results and scores |
| `AUDIT_WORKFLOW` | Workflow | No | Runs audits in the background. Without it the dashboard pages move each run along |
| `BROWSER` | Browser Rendering | No | Accessibility scan with axe-core |

## Variables

| Name | Default | Purpose |
| --- | --- | --- |
| `AUTH_MODE` | empty | `accounts` for public sign up with email links. Empty for one private workspace behind Cloudflare Access |
| `EMAIL_FROM` | empty | Sender of sign in emails, from a domain verified with your email provider. Public accounts only |
| `EMAIL_API_URL` | Resend | Address of an email API that accepts the Resend format |
| `DEV_LOGIN_LINKS` | `false` | `true` shows sign in links on screen instead of emailing them. Local testing only |
| `SOURCE_URL` | this repository | Where users can download the source of the version being run. Shown as the footer's Source link (AGPL section 13) |
| `RESPECT_ROBOTS` | `true` | `false` ignores robots.txt Disallow rules. Only for sites you are responsible for |
| `ALLOW_PRIVATE_HOSTS` | `false` | `true` allows localhost and private addresses as schools. Local testing only |
| `ACCESS_TEAM_DOMAIN` | empty | Cloudflare Access team domain, for example `yourteam.cloudflareaccess.com` |
| `ACCESS_AUD` | empty | Audience tag of the Access application |
| `ALLOW_UNAUTHENTICATED` | `false` | `true` turns off the login. Local testing only |
| `MAX_PAGES` | `2000` | Pages crawled per run. Never more than 2000. Lower it for quicker audits |
| `AI_URL` | `https://api.openai.com/v1/chat/completions` | Chat completions address. Any service with an OpenAI compatible API works |
| `AI_MODEL` | `gpt-4o-mini` | Model name sent with each request |

## Secrets

Set with `npx wrangler secret put NAME`, or as type Secret in the dashboard. For local development put them in `.dev.vars`.

| Name | Required | Purpose |
| --- | --- | --- |
| `PSI_API_KEY` | No | Google PageSpeed Insights key for Core Web Vitals. Without it those checks show N/A |
| `AI_KEY` | No | API key for the AI review. Without it the review is skipped |
| `EMAIL_API_KEY` | For public accounts | Email API key used to send sign in links |

## Public accounts

With `AUTH_MODE = "accounts"` anyone can sign up. Each account has its own private schools, runs and results; nobody else can see them, through the dashboard or the API.

- **Sign in.** Enter an email address and a one-time link is emailed. The link opens a page with a Continue button, so email security scanners that follow links cannot use it up. It works once and expires after 15 minutes
- **Sessions** last 30 days in an HttpOnly, Secure cookie. Only SHA-256 hashes of links and session cookies are stored
- **Abuse limits.** Three links per email address every 15 minutes and ten per network address every hour. There are no limits on schools or audits, but each school runs one audit at a time
- **Privacy.** The only personal data stored is the email address. Deleting an account from the Account page removes it with every school, run and result it owns
- **Addresses.** Local, private and bare IP addresses are refused as schools

## AI review

When `AI_KEY` is set, documents the rules could not date are sent to the model with the text of their page, up to 8 per run. The model returns current, stale or unknown. Current becomes a pass and stale becomes a fail, both marked "Checked by AI". Unknown, errors and timeouts keep the original result, so an audit never fails because of the AI.

To use a different provider, set `AI_URL` to its chat completions address and `AI_MODEL` to one of its models.

## Fresh results and blocked sites

Every request skips caches: Cloudflare's cache is switched off for the request and a throwaway `_cb` parameter is added to the address, then removed before anything is stored. Each run saves its own snapshot, so nothing carries over between runs.

The audit always identifies itself as `SchoolWebsiteAudit/2.0` with a link to `AUDIT_INFO_URL` (set this to a page that explains the audit and how to opt out). It reads one page a second per site, one at a time, and backs off on 429 and 503, honouring `Retry-After`. In the full build, pages a plain request could not read (refused, 503, or built by script) are loaded in real Chrome through Browser Rendering. To stop auditing a site, add its host to the `opt_out` table. Pages that the site's robots.txt asks tools not to visit are skipped (set `RESPECT_ROBOTS` to `false` to audit only sites you are responsible for). Anything still refused is marked blocked: it is not counted as broken and statutory items behind it show as N/A rather than fail. The school page shows how many pages were blocked.

PDFs are read in full (up to 5 MB). Review dates written inside the document take priority over the file's own date, and a future next review date counts as current.

## Database schema

Applied by `migrations/0001_init.sql`. The paste build creates these tables itself on first use.

```sql
CREATE TABLE schools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  group_name TEXT NOT NULL DEFAULT '',
  phase TEXT NOT NULL DEFAULT 'secondary',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  pages_crawled INTEGER NOT NULL DEFAULT 0,
  overall_score REAL,
  error TEXT,
  state TEXT,
  lock_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_runs_school ON runs(school_id, id DESC);

CREATE TABLE pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX idx_pages_run ON pages(run_id);

CREATE TABLE results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  check_id TEXT NOT NULL,
  module TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  fix TEXT NOT NULL DEFAULT '',
  urls TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX idx_results_run ON results(run_id);

CREATE TABLE scores (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  score REAL NOT NULL,
  PRIMARY KEY (run_id, category)
);
```
