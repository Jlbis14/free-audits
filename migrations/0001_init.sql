-- Accounts. Used when AUTH_MODE is "accounts". Otherwise every school belongs to owner 0 and is shared.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_login_email ON login_tokens(email, created_at);
CREATE INDEX idx_login_ip ON login_tokens(ip_hash, created_at);

CREATE TABLE schools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT '',
  phase TEXT NOT NULL DEFAULT 'secondary',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_schools_owner_url ON schools(owner_id, url);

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
