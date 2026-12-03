-- 収集システム 第1段階: テーブルの作成(D1のコンソールに貼って実行)
CREATE TABLE IF NOT EXISTS editions (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting','provisional','confirmed')),
  side_mode TEXT NOT NULL DEFAULT 'separate' CHECK (side_mode IN ('separate','shared')),
  min_display INTEGER NOT NULL DEFAULT 10,
  accepting INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO editions (id,label,status) VALUES ('1','第1弾','confirmed');
INSERT OR IGNORE INTO editions (id,label,status) VALUES ('2','第2弾','collecting');

CREATE TABLE IF NOT EXISTS cards (
  edition_id TEXT NOT NULL REFERENCES editions(id),
  card_no INTEGER NOT NULL,
  star INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  rarity TEXT,
  type TEXT,
  landscape INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (edition_id, card_no, star)
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  edition_id TEXT NOT NULL REFERENCES editions(id),
  side TEXT NOT NULL CHECK (side IN ('left','right')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted')),
  parent_id TEXT REFERENCES submissions(id),
  cards TEXT NOT NULL,
  gaps TEXT NOT NULL,
  card_count INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  submitted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sub_ed ON submissions (edition_id, side, status);
CREATE INDEX IF NOT EXISTS idx_sub_user ON submissions (user_id, edition_id);

CREATE TABLE IF NOT EXISTS auth_attempts (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  fails INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);
