-- 便D-1: 第2弾パラレル4枠の複数候補(PDF照合で確定した「元データ」)。D1のコンソールに貼って実行(何度実行しても同じ結果)
-- 集計(agg_pool_items)は作り直しで世代ごとに作り直されるため、元データは別の表に置き、表示のときに重ねます(集計の中身は書き換えません)。
-- 今後増える既知データも、この表に行を足すだけで反映されます(source に出どころを書く)。
-- 照合のしかた: 同じ弾の配列候補のうち、「枠番号(slot_no)の枠」に、この枠の候補(card_id+star)のどれかが入っているものに、足りない候補を重ねます。
CREATE TABLE IF NOT EXISTS agg_known_extra (
  edition_id TEXT NOT NULL,
  array_no INTEGER NOT NULL,
  slot_no INTEGER NOT NULL,
  card_id INTEGER NOT NULL,
  star INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'pdf',
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (edition_id, array_no, slot_no, card_id, star)
);
INSERT OR IGNORE INTO agg_known_extra (edition_id, array_no, slot_no, card_id, star, source, note) VALUES
('2',1,96,42,1,'pdf','ローズボンボントップス'),
('2',1,96,43,1,'pdf','ローズボンボンスカート'),
('2',1,96,44,1,'pdf','ローズボンボンブーツ'),
('2',1,96,45,1,'pdf','ローズボンボンヘアコサージュ'),
('2',5,54,64,1,'pdf','ローズガラスプリンセス'),
('2',5,54,65,1,'pdf','羽衣プリンセス'),
('2',5,54,85,1,'pdf','クララキャロル'),
('2',9,22,66,1,'pdf','トロピカルバスケットワンショルダー'),
('2',9,22,67,1,'pdf','トロピカルバスケットスカート'),
('2',9,22,68,1,'pdf','トロピカルバスケットシューズ'),
('2',9,22,69,1,'pdf','トロピカルバスケットカチューシャ'),
('2',11,35,18,1,'pdf','エンジェルアリス'),
('2',11,35,40,1,'pdf','スノープリンセス'),
('2',11,35,41,1,'pdf','ソウルマリオネット');
