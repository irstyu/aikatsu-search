-- 便C: サーバー側の集計・自動復元(D1のコンソールに貼って実行。何度実行しても同じ結果になります)
-- 投稿(submissions)の原文には一切触れません。集計の結果は、ここで作る別の表(派生物)にだけ保存します。
-- 作り直し(再計算)の時は、新しい世代(gen)として別に作り、できあがってから切り替えます。作っている間も、いまの結果が見え続けます。

-- 弾×左右ごとの処理の進み具合(作り直しの有無・処理中の印)
CREATE TABLE IF NOT EXISTS agg_state (
  edition_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('left','right')),
  live_gen INTEGER NOT NULL DEFAULT 1,      -- 利用者・管理画面に見せている世代
  build_gen INTEGER,                        -- 作り直し中の世代(無ければ NULL)
  needs_rebuild INTEGER NOT NULL DEFAULT 0, -- 1 なら次の処理で作り直しを始める(投稿の無効化など)
  lease_until INTEGER NOT NULL DEFAULT 0,   -- 処理中の印(同時に2つ動かさないため。UNIX秒)
  processed INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  last_error TEXT,
  PRIMARY KEY (edition_id, side)
);

-- 集計の結果。kind: asm=組み立てた配列候補(断片・確定) / known=既知配列への当てはめの証拠 / stats=処理の集計
CREATE TABLE IF NOT EXISTS agg_items (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('left','right')),
  gen INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asm','known','stats')),
  length INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'fragment',  -- fragment=断片 / confirmed=自動確定
  admin_state TEXT,                         -- 管理者の操作: provisional=仮確定 / ack=要確認を確認済み
  flags TEXT NOT NULL DEFAULT '{}',         -- 矛盾・要確認の印
  data TEXT NOT NULL,                       -- 枠ごとの候補と票数(JSON)
  runs INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agg_items ON agg_items (edition_id, side, gen, kind);

-- どの投稿を、どの世代の集計に取り込んだか(同じ投稿を2回数えない・取りこぼさないための記録)
CREATE TABLE IF NOT EXISTS agg_seen (
  edition_id TEXT NOT NULL,
  side TEXT NOT NULL,
  gen INTEGER NOT NULL,
  submission_id TEXT NOT NULL,
  PRIMARY KEY (edition_id, side, gen, submission_id)
);
