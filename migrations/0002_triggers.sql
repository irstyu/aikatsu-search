-- 提出済みの投稿は、変更も削除もできないようにする(Worker側でも同じ確認をしています。二重の守りです)
-- D1のコンソールで1つずつ実行してください。エラーになっても、Worker側の確認があるので動作には影響しません
CREATE TRIGGER IF NOT EXISTS sub_no_update BEFORE UPDATE ON submissions WHEN OLD.status='submitted' BEGIN SELECT RAISE(ABORT,'submitted is immutable'); END;
CREATE TRIGGER IF NOT EXISTS sub_no_delete BEFORE DELETE ON submissions WHEN OLD.status='submitted' BEGIN SELECT RAISE(ABORT,'submitted is immutable'); END;
