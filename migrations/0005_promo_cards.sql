-- 便B: プロモーションカードをカードマスタ(D1)へ移す。既存のデータは書き換えません(INSERT OR IGNORE)。
-- 弾「P」(プロモーション)は投稿を受け付けず(accepting=0)、投稿・収集状況・弾の選択には出ません(worker.js 側で数字の弾だけを出す)。
-- 実行: D1 のコンソールにそのまま貼って実行(何度実行しても同じ結果になります)
INSERT OR IGNORE INTO editions (id,label,status,accepting) VALUES ('P','プロモーション','confirmed',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',1,0,'ピンクステージベスト＆スカート','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',2,0,'レジェンダリールージュティアラ','PR','sexy',1);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',3,0,'エメラルドコクーンワンピ','N','sexy',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',4,0,'エメラルドアゲハミュール','N','sexy',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',5,0,'ピンクシフォンカチューシャ','N','sexy',1);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',6,0,'ピンクリボンつきフリルシャツ','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',7,0,'ピンクアーガイルカーデ','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',8,0,'ピンクプリーツスカート','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',9,0,'ガーリーローファー','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',10,0,'ピンクリボンカチューシャ','N','cute',1);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',11,0,'スターライト学園ピンクジャージ','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',12,0,'スターライト学園ブルージャージ','N','cool',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',13,0,'スターライト学園パープルジャージ','N','sexy',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',14,0,'スターライト学園オレンジジャージ','N','pop',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',15,0,'スターライト学園スニーカー','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',16,0,'ブラックダイヤモンドジュエリーワンピ','N','sexy',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',17,0,'ピンクの小花柄ワンピ','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',18,0,'編み上げラベンダーブーツ','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',19,0,'エンジェリーベアフリルトップス','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',20,0,'エンジェリーベアパステルスカート','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',21,0,'エンジェリーベアスニーカー','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',22,0,'エンジェリーベアリボン','N','cute',1);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',29,0,'スターライト学園制服','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',30,0,'スターライト学園ブーツ','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',31,0,'ガーリーデビルトップス','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',32,0,'ガーリーデビルスカート','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',33,0,'ガーリーデビルパンプス','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',34,0,'モンスターキャットトップス','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',35,0,'モンスターキャットスカート','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',36,0,'モンスターキャットファーブーツ','R','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',37,0,'エンブレムつきセーラーマリントップス＆スカート','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',38,0,'ブルーワークブーツ','N','cute',0);
INSERT OR IGNORE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES ('P',42,0,'たまごっちパラダイスカチューシャ','PR','pop',1);
