-- 便C-3a2: 集計の左右統合(D1のコンソールに貼って実行。何度実行しても同じ結果になります)
-- 弾ごとに1つのプールにします(左右の区別をなくす)。同じ配列が、店によって左にも右にも入っている場合でも、証拠が左右に割れません。
-- 投稿(submissions)の原文には一切触れません。投稿が左か右かは、これまでどおり投稿に残ります(1件の投稿の中で左右が混ざることはありません)。
-- 旧い表(agg_state / agg_items / agg_seen)は、そのまま残して使いません(戻したい時のため。不要になったら、あとで消せます)。
-- 先にこのファイルを実行してから、新しいWorkerをデプロイしてください。実行前の旧いWorkerは、旧い表のまま動き続けます。

CREATE TABLE IF NOT EXISTS agg_pool_state (
  edition_id TEXT NOT NULL PRIMARY KEY,
  live_gen INTEGER NOT NULL DEFAULT 1,
  build_gen INTEGER,
  needs_rebuild INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  last_error TEXT
);
CREATE TABLE IF NOT EXISTS agg_pool_items (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL,
  gen INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asm','known','stats')),
  length INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'fragment',
  admin_state TEXT,
  flags TEXT NOT NULL DEFAULT '{}',
  data TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agg_pool_items ON agg_pool_items (edition_id, gen, kind);
CREATE TABLE IF NOT EXISTS agg_pool_seen (
  edition_id TEXT NOT NULL,
  gen INTEGER NOT NULL,
  submission_id TEXT NOT NULL,
  PRIMARY KEY (edition_id, gen, submission_id)
);

-- 引き継ぎ1: 弾ごとの状態を作る。すぐに作り直し(needs_rebuild=1)を始め、左右の投稿を1つに集計し直す。
-- すでにWorkerが動かした弾(last_run_at が入っている)は、何もしない(2回目以降の実行で壊さないため)。
INSERT OR IGNORE INTO agg_pool_state (edition_id, live_gen, needs_rebuild)
  SELECT DISTINCT edition_id, 1, 1 FROM agg_state;

-- 引き継ぎ2: これまでの断片・確定・管理者の操作(仮確定・確認済み)を、作り直しが終わるまでの「いまの結果」としてそのまま見せる。
-- 作り直しが終わると新しい結果に切り替わり、管理者の操作は並びが重なる断片へ自動で引き継がれる。
-- (既知配列の証拠と処理の集計は、作り直しの中で作られるので、写さない)
INSERT OR IGNORE INTO agg_pool_items (id, edition_id, gen, kind, length, status, admin_state, flags, data, runs, created_at, updated_at, confirmed_at)
  SELECT i.id, i.edition_id, 1, 'asm', i.length, i.status, i.admin_state, i.flags, i.data, i.runs, i.created_at, i.updated_at, i.confirmed_at
  FROM agg_items i
  WHERE i.kind = 'asm'
    AND EXISTS (SELECT 1 FROM agg_pool_state p WHERE p.edition_id = i.edition_id AND p.live_gen = 1 AND p.last_run_at IS NULL);
