-- 便A: 第1弾の投稿受付をONにする(D1のコンソールで実行)。確定済みでも、受付がONなら投稿できます。
UPDATE editions SET accepting = 1 WHERE id = '1';
SELECT id, label, status, accepting FROM editions ORDER BY CAST(id AS INTEGER);
