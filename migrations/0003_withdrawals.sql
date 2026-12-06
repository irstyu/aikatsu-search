-- 便A: 取り下げ申請と、管理者による無効化(D1のコンソールに貼って実行)
-- 提出済みの投稿は書き換えない原則のため、投稿の行には触れず、別の表に記録します。
-- 無効化した投稿は、集計(収集状況の件数・照合)から外れます。元のデータは残ります。
CREATE TABLE IF NOT EXISTS withdrawals (
  submission_id TEXT PRIMARY KEY REFERENCES submissions(id),
  requested_at TEXT,
  reason TEXT,
  invalidated_at TEXT
);
