-- Engine v2: every result is traceable to a school (URN), an engine version and a check version.

-- Schools from GIAS. urn is NULL for schools added by hand.
ALTER TABLE schools ADD COLUMN urn INTEGER;
ALTER TABLE schools ADD COLUMN la_code TEXT NOT NULL DEFAULT '';
ALTER TABLE schools ADD COLUMN type TEXT NOT NULL DEFAULT '';
ALTER TABLE schools ADD COLUMN trust_uid TEXT NOT NULL DEFAULT '';
-- The trust's own website, where trust-wide policies may live.
ALTER TABLE schools ADD COLUMN trust_url TEXT NOT NULL DEFAULT '';
-- 'maintained', 'academy' or 'all' (not known).
ALTER TABLE schools ADD COLUMN sector TEXT NOT NULL DEFAULT 'all';
-- The website exactly as GIAS gives it, before it was cleaned up.
ALTER TABLE schools ADD COLUMN gias_website TEXT NOT NULL DEFAULT '';
-- Several URNs on one website (federations, trusts): audited once, results attached to each.
ALTER TABLE schools ADD COLUMN shared_site INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX idx_schools_owner_urn ON schools(owner_id, urn) WHERE urn IS NOT NULL;

-- One national (or county) run is one batch.
CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  engine_version TEXT NOT NULL DEFAULT '',
  gias_extract_date TEXT NOT NULL DEFAULT '',
  random_seed TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);

ALTER TABLE runs ADD COLUMN engine_version TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN batch_id TEXT;
-- ok, redirect_offsite, dns_fail, tls_error, timeout, connect_error, http_4xx, http_5xx, blocked,
-- robots_disallow, robots_unreachable, parked, no_website, opted_out. Empty until classified.
ALTER TABLE runs ADD COLUMN reach_status TEXT NOT NULL DEFAULT '';
-- JSON: every attempt with its HTTP code, error text and final address.
ALTER TABLE runs ADD COLUMN reach_evidence TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN pages_attempted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN pages_ok INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN pages_failed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN user_agent TEXT NOT NULL DEFAULT '';
-- SHA-256 of the sorted list of page addresses, so two runs can be compared.
ALTER TABLE runs ADD COLUMN page_list_hash TEXT NOT NULL DEFAULT '';
-- JSON: which key page slots were filled, and which were not found.
ALTER TABLE runs ADD COLUMN key_pages TEXT NOT NULL DEFAULT '';
-- Builder or CMS detected on the home page.
ALTER TABLE runs ADD COLUMN builder TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_runs_batch ON runs(batch_id);

ALTER TABLE pages ADD COLUMN fetch_error TEXT NOT NULL DEFAULT '';
-- Which key page slot the page fills, for example 'home' or 'policies'.
ALTER TABLE pages ADD COLUMN slot TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_pages_run_url ON pages(run_id, url);

ALTER TABLE results ADD COLUMN check_version INTEGER NOT NULL DEFAULT 1;
-- found, not_found, not_determined or partial for statutory items, empty for other checks.
ALTER TABLE results ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
ALTER TABLE results ADD COLUMN confidence TEXT NOT NULL DEFAULT '';
-- school, trust, la, gov or other.
ALTER TABLE results ADD COLUMN found_on TEXT NOT NULL DEFAULT '';
ALTER TABLE results ADD COLUMN evidence TEXT NOT NULL DEFAULT '';
-- Page level checks: the home page value and the share of key pages that have it.
ALTER TABLE results ADD COLUMN home_value TEXT;
ALTER TABLE results ADD COLUMN pages_checked INTEGER;
ALTER TABLE results ADD COLUMN pages_present INTEGER;
ALTER TABLE results ADD COLUMN rate_all_pages REAL;
-- 0 for checks that never count towards the score (social presence, optional heavy checks).
ALTER TABLE results ADD COLUMN scored INTEGER NOT NULL DEFAULT 1;
CREATE INDEX idx_results_check ON results(check_id, status);

-- Hand verification of a random sample after every batch (brief P1.5).
CREATE TABLE verification (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  urn INTEGER,
  run_id INTEGER,
  check_id TEXT NOT NULL,
  engine_status TEXT NOT NULL,
  hand_status TEXT NOT NULL DEFAULT '',
  reviewer TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  checked_at TEXT
);
CREATE INDEX idx_verification_batch ON verification(batch_id, check_id);

-- Sites that asked not to be audited. Matched on host, without www.
CREATE TABLE opt_out (
  host TEXT PRIMARY KEY,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
