// アイカツ！アンコール 配列サーチ — Worker(収集システム 第1段階)
// /api/* だけがここを通ります(wrangler.jsonc の run_worker_first)。それ以外は静的ファイルを配信します。
// 必要な設定: D1 バインド DB、シークレット OWNER_KEY と CODE_PEPPER(手順は SETUP.md)

const enc = new TextEncoder();
const MAX_BODY = 64 * 1024;       // リクエストの大きさの上限
const MAX_CARDS = 200;            // 1件の最大枚数(筐体の200枚)
const DRAFTS_PER_EDITION = 20;    // 下書きは弾ごとに20件まで
const SUBMITS_PER_DAY = 50;       // 提出は1日50件まで
const IP_WINDOW = 900, IP_MAX_FAILS = 10;   // 15分に10回失敗したら、そのIPを拒否
const ALL_WINDOW = 3600, ALL_MAX_FAILS = 300; // 全体の失敗の記録は、1時間300件まで(無料枠を守る)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 紛らわしい文字(I,L,O,0,1)を除く31文字

class HttpError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra || {}; }
}
const fail = (s, c, m, e) => { throw new HttpError(s, c, m, e); };

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, headers),
  });
}

// ---- 暗号まわり ----
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function safeEqual(a, b) { // 固定時間で比較(それぞれをハッシュして比べる)
  const da = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a))));
  const db = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b))));
  let r = 0;
  for (let i = 0; i < da.length; i++) r |= da[i] ^ db[i];
  return r === 0;
}
function genCode() { // 12文字(約59ビット)。偏りが出ないよう、248未満のバイトだけ使う
  const out = [];
  while (out.length < 12) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    for (const x of bytes) { if (x < 248 && out.length < 12) out.push(ALPHABET[x % 31]); }
  }
  return out.join('');
}
const showCode = c => c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8, 12);
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function need(env) {
  if (!env.DB) fail(503, 'not_configured', 'D1(DB)が接続されていません。手順書の「D1の作成と接続」を確認してください');
  if (!env.CODE_PEPPER || !env.OWNER_KEY) fail(503, 'not_configured', 'シークレット(OWNER_KEY・CODE_PEPPER)が設定されていません');
}

// ---- 試行回数の制限(失敗だけ数える。成功では書き込まない) ----
const windowStart = win => Math.floor(Date.now() / 1000 / win) * win;
async function failCount(env, bucket, win) {
  const r = await env.DB.prepare('SELECT fails FROM auth_attempts WHERE bucket=? AND window_start=?').bind(bucket, windowStart(win)).first();
  return r ? r.fails : 0;
}
async function bumpFail(env, bucket, win) {
  await env.DB.prepare('INSERT INTO auth_attempts(bucket,window_start,fails) VALUES(?,?,1) ON CONFLICT(bucket,window_start) DO UPDATE SET fails=fails+1')
    .bind(bucket, windowStart(win)).run();
}
async function ipBucket(request, env, prefix) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  return prefix + ':' + await hmacHex(env.CODE_PEPPER, 'ip:' + ip);
}
async function recordFailure(env, bucket, win) {
  if (await failCount(env, 'all', ALL_WINDOW) >= ALL_MAX_FAILS) return; // 全体の上限を超えたら、記録の書き込みを止める
  await bumpFail(env, bucket, win);
  await bumpFail(env, 'all', ALL_WINDOW);
  await env.DB.prepare('DELETE FROM auth_attempts WHERE window_start < ?').bind(Math.floor(Date.now() / 1000) - 86400).run();
}
function locked(win) { fail(429, 'locked', '失敗が続いたため、しばらく使えません。時間をおいてからもう一度お試しください', { retry_after: win }); }

async function authUser(request, env) {
  need(env);
  const raw = request.headers.get('X-Access-Code');
  if (!raw) fail(401, 'no_code', 'アクセスコードを入力してください');
  const bucket = await ipBucket(request, env, 'ip');
  if (await failCount(env, bucket, IP_WINDOW) >= IP_MAX_FAILS) locked(IP_WINDOW);
  const code = normCode(raw);
  if (code.length === 12) {
    const hash = await hmacHex(env.CODE_PEPPER, 'code:' + code);
    const u = await env.DB.prepare('SELECT id,label,revoked_at FROM users WHERE code_hash=?').bind(hash).first();
    if (u && !u.revoked_at) return { id: u.id, label: u.label };
  }
  await recordFailure(env, bucket, IP_WINDOW);
  fail(401, 'bad_code', 'アクセスコードが違います');
}
async function authOwner(request, env) {
  need(env);
  const key = request.headers.get('X-Owner-Key');
  if (!key) fail(401, 'no_key', 'オーナーキーを入力してください');
  const bucket = await ipBucket(request, env, 'owner');
  if (await failCount(env, bucket, IP_WINDOW) >= IP_MAX_FAILS) locked(IP_WINDOW);
  if (await safeEqual(key, env.OWNER_KEY)) return true;
  await recordFailure(env, bucket, IP_WINDOW);
  fail(401, 'bad_key', 'オーナーキーが違います');
}

// ---- 入力の確認 ----
async function readJson(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) fail(413, 'too_large', '送る内容が大きすぎます');
  const text = await request.text();
  if (text.length > MAX_BODY) fail(413, 'too_large', '送る内容が大きすぎます');
  try { return JSON.parse(text || '{}'); } catch (e) { fail(400, 'bad_json', 'JSONとして読めません'); }
}
function normSubmission(b) {
  if (!b || typeof b !== 'object') fail(400, 'bad_body', '内容が正しくありません');
  if (b.side !== 'left' && b.side !== 'right') fail(400, 'bad_side', '左右(left/right)を指定してください');
  if (!Array.isArray(b.cards) || b.cards.length < 1 || b.cards.length > MAX_CARDS) fail(400, 'bad_cards', `カードは1〜${MAX_CARDS}枚で指定してください`);
  let stars = 0;
  const cards = b.cards.map((c, i) => {
    const n = Number(c && c.n), s = Number(c && c.s) ? 1 : 0;
    if (!Number.isInteger(n) || n < 1 || n > 999) fail(400, 'bad_card', `${i + 1}枚目のカード番号は1〜999の整数で指定してください`);
    if (s) stars++;
    const o = { n, s };
    if (c.name !== undefined && c.name !== null && String(c.name).trim()) o.name = String(c.name).trim().slice(0, 40);
    return o;
  });
  if (stars > 1) fail(400, 'too_many_parallel', 'パラレルは1件に1か所までです');
  if (!Array.isArray(b.gaps) || b.gaps.length !== cards.length - 1 || b.gaps.some(g => !['c', 's', 'u'].includes(g)))
    fail(400, 'bad_gaps', 'カードの間(c=連続 / s=飛ばした / u=不明)は、枚数−1個で指定してください');
  const note = b.note ? String(b.note).slice(0, 200) : null;
  return { side: b.side, cards, gaps: b.gaps, note };
}
async function checkEdition(env, id, forSubmit) {
  const e = await env.DB.prepare('SELECT id,label,status,accepting FROM editions WHERE id=?').bind(String(id)).first();
  if (!e) fail(404, 'no_edition', 'その弾はありません');
  if (forSubmit && !e.accepting) fail(409, 'not_accepting', 'この弾は、いま投稿を受け付けていません');
  return e;
}
async function checkMaster(env, editionId, cards) {
  const rows = (await env.DB.prepare('SELECT card_no,star FROM cards WHERE edition_id=?').bind(editionId).all()).results || [];
  if (!rows.length) return; // カードマスターが無い弾は、番号の存在を確認しない
  const set = new Set(rows.map(r => r.card_no + ':' + r.star));
  const bad = cards.filter(c => !set.has(c.n + ':' + c.s)).map(c => c.n + (c.s ? '★' : ''));
  if (bad.length) fail(400, 'unknown_card', 'この弾のカードに無い番号があります: ' + [...new Set(bad)].join('、'));
}
const rowOut = r => r && ({ ...r, cards: r.cards !== undefined ? JSON.parse(r.cards) : undefined, gaps: r.gaps !== undefined ? JSON.parse(r.gaps) : undefined });

// 取り下げ・無効化の表(migrations/0003)。まだ作っていない間も、他の機能が止まらないようにする
let wdState = { ok: null, at: 0 };
const CARD_SEED = [["1",1,0,"オーロラキスキャミソール","PR","cute",0],["1",1,1,"オーロラキスキャミソール","PAR","cute",0],["1",2,0,"オーロラキスドレープスカート","PR","cute",0],["1",2,1,"オーロラキスドレープスカート","PAR","cute",0],["1",3,0,"オーロラキスバレエシューズ","PR","cute",0],["1",3,1,"オーロラキスバレエシューズ","PAR","cute",0],["1",4,0,"オーロラキスリボン","PR","cute",1],["1",4,1,"オーロラキスリボン","PAR","cute",1],["1",5,0,"アイスブルーフリルキャミソール","R","cute",0],["1",6,0,"アイスブルーフリルパニエ","R","cute",0],["1",7,0,"アイスブルーシューズ","R","cute",0],["1",8,0,"ジュエルつきパープルリボン","R","cute",1],["1",9,0,"小花柄イエローワンピ","R","cute",0],["1",10,0,"ドリーミースタートップス","R","cute",0],["1",11,0,"ドリーミースタースカート","R","cute",0],["1",12,0,"ドリーミースターパンプス","R","cute",0],["1",13,0,"チャーミーリボントップス","R","cute",0],["1",14,0,"チャーミーリボンスカート","R","cute",0],["1",15,0,"チャーミーリボンサンダル","R","cute",0],["1",16,0,"チャーミーリボンアクセ","R","cute",1],["1",17,0,"クリアネスイエロートップス","R","cute",0],["1",18,0,"クリアネスイエロースカート","R","cute",0],["1",19,0,"クリアネスイエローパンプス","R","cute",0],["1",20,0,"クリアネスイエローアクセ","R","cute",1],["1",21,0,"ピンクステージベスト","N","cute",0],["1",22,0,"ピンクステージスカート","N","cute",0],["1",23,0,"ピンクステージシューズ","N","cute",0],["1",24,0,"パフスリーブレモンカラーボレロ","N","cute",0],["1",25,0,"ラベンダーフリルスカート","N","cute",0],["1",26,0,"イエロー編み上げブーツ","N","cute",0],["1",27,0,"ピンクブロッサムトップス","N","cute",0],["1",28,0,"ピンクブロッサムスカート","N","cute",0],["1",29,0,"ピンクブロッサムブーツ","N","cute",0],["1",30,0,"オデットスワン","ER","cute",0],["1",30,1,"オデットスワン","PAR","cute",0],["1",31,0,"リルリボンストーリー","ER","cute",0],["1",31,1,"リルリボンストーリー","PAR","cute",0],["1",32,0,"オーロラペガサス","ER","cute",0],["1",32,1,"オーロラペガサス","PAR","cute",0],["1",33,0,"天の川コズミックワンショルダー","PR","cool",0],["1",33,1,"天の川コズミックワンショルダー","PAR","cool",0],["1",34,0,"天の川コズミックスカート","PR","cool",0],["1",34,1,"天の川コズミックスカート","PAR","cool",0],["1",35,0,"天の川コズミックブーツ","PR","cool",0],["1",35,1,"天の川コズミックブーツ","PAR","cool",0],["1",36,0,"天の川コズミックカチューシャ","PR","cool",1],["1",36,1,"天の川コズミックカチューシャ","PAR","cool",1],["1",37,0,"プリズムサイバーグラフィックワンピ","R","cool",0],["1",38,0,"ブラックモダンボレロ","R","cool",0],["1",39,0,"ブラックフューチャーエナメルショートパンツ","R","cool",0],["1",40,0,"ブラックフューチャーブーツ","R","cool",0],["1",41,0,"ブルーステージブラウス","N","cool",0],["1",42,0,"ブルーステージスカート","N","cool",0],["1",43,0,"ブルーステージブーツ","N","cool",0],["1",44,0,"ブラックストライプジャケット","N","cool",0],["1",45,0,"ダイヤモンドチェックスカート","N","cool",0],["1",46,0,"ブルーストラップシューズ","N","cool",0],["1",47,0,"ネイビーブロッサムトップス","N","cool",0],["1",48,0,"ネイビーブロッサムスカート","N","cool",0],["1",49,0,"ネイビーブロッサムブーツ","N","cool",0],["1",50,0,"ドリームエミネンス","ER","cool",0],["1",50,1,"ドリームエミネンス","PAR","cool",0],["1",51,0,"レジェンダリールージュドレス","PR","sexy",0],["1",52,0,"レジェンダリールージュパンプス","PR","sexy",0],["1",53,0,"アゲハレッドコクーンワンピ","R","sexy",0],["1",54,0,"アゲハレッドミュール","R","sexy",0],["1",55,0,"パープルジュエリーワンピ","R","sexy",0],["1",56,0,"ゴールドチェーングラディエーター","R","sexy",0],["1",57,0,"アゲハロゴフリルトップス","R","sexy",0],["1",58,0,"アゲハファーつきスカート","R","sexy",0],["1",59,0,"ブラックシフォンカチューシャ","R","sexy",1],["1",60,0,"パープルステージトップス","N","sexy",0],["1",61,0,"パープルステージスカート","N","sexy",0],["1",62,0,"パープルステージニーハイパンプス","N","sexy",0],["1",63,0,"プッチがらシャイニングトップス","N","sexy",0],["1",64,0,"ブラックウォッシュデニムミニ","N","sexy",0],["1",65,0,"セクシーロゴチューブトップ","N","sexy",0],["1",66,0,"ベルトつきレザースカート","N","sexy",0],["1",67,0,"サイハイレザーブーツ","N","sexy",0],["1",68,0,"パープルブロッサムトップス","N","sexy",0],["1",69,0,"パープルブロッサムスカート","N","sexy",0],["1",70,0,"パープルブロッサムブーツ","N","sexy",0],["1",71,0,"サンシャインスターウェイトップス","PR","pop",0],["1",72,0,"サンシャインスターウェイスカート","PR","pop",0],["1",73,0,"サンシャインスターウェイシューズ","PR","pop",0],["1",74,0,"サンシャインスターウェイカチューシャ","PR","pop",1],["1",75,0,"サンライズスターウェイトップス","PR","pop",0],["1",76,0,"サンライズスターウェイスカート","PR","pop",0],["1",77,0,"サンライズスターウェイシューズ","PR","pop",0],["1",78,0,"サンライズスターウェイカチューシャ","PR","pop",1],["1",79,0,"サンセットスターウェイトップス","PR","pop",0],["1",80,0,"サンセットスターウェイスカート","PR","pop",0],["1",81,0,"サンセットスターウェイシューズ","PR","pop",0],["1",82,0,"サンセットスターウェイカチューシャ","PR","pop",1],["1",83,0,"イエローブロッサムトップス","N","pop",0],["1",84,0,"イエローブロッサムスカート","N","pop",0],["1",85,0,"イエローブロッサムブーツ","N","pop",0],["2",4,0,"スイートレストランシャツ","R","cute",0],["2",5,0,"スイートレストランスカート","R","cute",0],["2",6,0,"スイートレストランシューズ","R","cute",0],["2",7,0,"スイートレストランリボン","R","cute",1],["2",11,0,"レジェンダリーチェックセットアップ","R","cute",0],["2",12,0,"レジェンダリーチェックローファー","R","cute",0],["2",13,0,"ラベンダーティアードワンピース","N","cute",0],["2",14,0,"ラベンダーリボンウェッジソール","N","cute",0],["2",15,0,"ピンクパレードベスト","N","cute",0],["2",16,0,"ピンクパレードスカート","N","cute",0],["2",17,0,"ピンクパレードショートブーツ","N","cute",0],["2",31,0,"ホワイトサイバーノースリーブ","N","cool",0],["2",32,0,"サイバーホットミニ","N","cool",0],["2",33,0,"クロスベルトブーツ","N","cool",0],["2",34,0,"テクノ風ジャージ","N","cool",0],["2",35,0,"サイバープリーツスカート","N","cool",0],["2",36,0,"サイバーラバーブーツ","N","cool",0],["2",37,0,"ブルーパレードトップス","N","cool",0],["2",38,0,"ブルーパレードスカート","N","cool",0],["2",39,0,"ブルーパレードブーツ","N","cool",0],["2",40,1,"スノープリンセス","PAR","cool",0],["2",42,0,"ローズボンボントップス","PR","sexy",0],["2",43,0,"ローズボンボンスカート","PR","sexy",0],["2",44,0,"ローズボンボンブーツ","PR","sexy",0],["2",45,0,"ローズボンボンヘアコサージュ","PR","sexy",1],["2",46,0,"たまごっちプラネッツワンショルダー","PR","sexy",0],["2",47,0,"たまごっちプラネッツスカート","PR","sexy",0],["2",48,0,"たまごっちプラネッツサンダル","PR","sexy",0],["2",55,0,"ルージュベアトップ","N","sexy",0],["2",56,0,"ボルドーひらミニスカート","N","sexy",0],["2",57,0,"スタッズつきブーティー","N","sexy",0],["2",58,0,"ジングルベルのラブリーサンタスカート","N","sexy",0],["2",59,0,"ジングルベルのラブリーサンタブーツ","N","sexy",0],["2",60,0,"ジングルベルのラブリーサンタ帽","N","sexy",1],["2",61,0,"パッションパレードトップス","N","sexy",0],["2",62,0,"パッションパレードスカート","N","sexy",0],["2",63,0,"パッションパレードニーハイブーツ","N","sexy",0],["2",66,0,"トロピカルバスケットワンショルダー","PR","pop",0],["2",67,0,"トロピカルバスケットスカート","PR","pop",0],["2",68,0,"トロピカルバスケットシューズ","PR","pop",0],["2",69,0,"トロピカルバスケットカチューシャ","PR","pop",1],["2",70,0,"たまごっちランドワンピース","PR","pop",0],["2",71,0,"たまごっちランドブーツ","PR","pop",0],["2",72,0,"たまごっちパラダイスカチューシャ","PR","pop",1],["2",79,0,"イエローステージボレロ","N","pop",0],["2",80,0,"イエローステージスカート","N","pop",0],["2",81,0,"イエローステージパンプス","N","pop",0],["2",82,0,"イエローパレードショートベスト","N","pop",0],["2",83,0,"イエローパレードスカート","N","pop",0],["2",84,0,"イエローパレードスニーカー","N","pop",0]];
async function hasWd(env) {
  if (wdState.ok === true || (wdState.ok === false && Date.now() - wdState.at < 30000)) return wdState.ok;
  try { await env.DB.prepare('SELECT 1 FROM withdrawals LIMIT 1').first(); wdState = { ok: true, at: Date.now() }; }
  catch (e) { wdState = { ok: false, at: Date.now() }; }
  return wdState.ok;
}
async function wdMap(env) {
  const m = new Map();
  if (!(await hasWd(env))) return m;
  const rows = (await env.DB.prepare('SELECT submission_id,requested_at,reason,invalidated_at FROM withdrawals').all()).results || [];
  rows.forEach(r => m.set(r.submission_id, r));
  return m;
}
const withWd = (r, m) => r && ({ ...r, wd_requested_at: (m.get(r.id) || {}).requested_at || null, wd_reason: (m.get(r.id) || {}).reason || null, wd_invalidated_at: (m.get(r.id) || {}).invalidated_at || null });
async function countSubmittedToday(env, userId) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS c FROM submissions WHERE user_id=? AND status='submitted' AND submitted_at >= datetime('now','-1 day')").bind(userId).first();
  return r.c;
}

// ---- 投稿者向け ----
let statsCache = { at: 0, data: null };
async function userRoutes(request, env, path, method, url) {
  const user = await authUser(request, env);

  if (path === '/api/auth/check' && method === 'POST') {
    const eds = (await env.DB.prepare('SELECT id,label,status,accepting FROM editions ORDER BY CAST(id AS INTEGER)').all()).results;
    return json({ ok: true, user, editions: eds });
  }
  if (path === '/api/editions' && method === 'GET') {
    const eds = (await env.DB.prepare('SELECT id,label,status,side_mode,min_display,accepting FROM editions ORDER BY CAST(id AS INTEGER)').all()).results;
    return json({ ok: true, editions: eds });
  }
  if (path === '/api/cards' && method === 'GET') {
    const ed = url.searchParams.get('edition');
    const rows = (await env.DB.prepare('SELECT card_no AS n,star AS s,name,rarity,type,landscape FROM cards WHERE edition_id=? ORDER BY card_no,star').bind(String(ed)).all()).results;
    return json({ ok: true, edition: ed, cards: rows });
  }
  if (path === '/api/stats' && method === 'GET') {
    if (!statsCache.data || Date.now() - statsCache.at > 60000) {
      const ex = (await hasWd(env)) ? " AND id NOT IN (SELECT submission_id FROM withdrawals WHERE invalidated_at IS NOT NULL)" : '';
      const rows = (await env.DB.prepare("SELECT edition_id, side, COUNT(*) AS c FROM submissions WHERE status='submitted'" + ex + " GROUP BY edition_id, side").all()).results;
      const eds = (await env.DB.prepare('SELECT id,label,status,accepting FROM editions ORDER BY CAST(id AS INTEGER)').all()).results;
      statsCache = { at: Date.now(), data: rows, editions: eds };
    }
    return json({ ok: true, stats: statsCache.data, editions: statsCache.editions });
  }
  if (path === '/api/me/submissions' && method === 'GET') {
    const ed = url.searchParams.get('edition');
    const q = 'SELECT id,edition_id,side,status,parent_id,card_count,note,created_at,updated_at,submitted_at FROM submissions WHERE user_id=?' + (ed ? ' AND edition_id=?' : '') + ' ORDER BY updated_at DESC LIMIT 100';
    const rows = (await (ed ? env.DB.prepare(q).bind(user.id, String(ed)) : env.DB.prepare(q).bind(user.id)).all()).results;
    const wm = await wdMap(env);
    return json({ ok: true, submissions: rows.map(r => withWd(r, wm)) });
  }
  let m = path.match(/^\/api\/me\/submissions\/([\w-]+)$/);
  if (m && method === 'GET') {
    const r = await env.DB.prepare('SELECT * FROM submissions WHERE id=? AND user_id=?').bind(m[1], user.id).first();
    if (!r) fail(404, 'not_found', '見つかりません');
    return json({ ok: true, submission: withWd(rowOut(r), await wdMap(env)) });
  }
  if (path === '/api/submissions' && method === 'POST') {
    const b = await readJson(request);
    const e = await checkEdition(env, b.edition, true);
    const s = normSubmission(b);
    const status = b.status === 'submitted' ? 'submitted' : 'draft';
    await checkMaster(env, e.id, s.cards);
    if (b.parent_id) {
      const p = await env.DB.prepare("SELECT id,edition_id,side,status FROM submissions WHERE id=? AND user_id=?").bind(String(b.parent_id), user.id).first();
      if (!p || p.status !== 'submitted' || p.edition_id !== e.id || p.side !== s.side) fail(400, 'bad_parent', '追記の元になる投稿(自分の提出済み・同じ弾・同じ左右)が見つかりません');
    }
    if (status === 'draft') {
      const d = await env.DB.prepare("SELECT COUNT(*) AS c FROM submissions WHERE user_id=? AND edition_id=? AND status='draft'").bind(user.id, e.id).first();
      if (d.c >= DRAFTS_PER_EDITION) fail(429, 'too_many_drafts', `下書きは、この弾で${DRAFTS_PER_EDITION}件までです。不要な下書きを削除してください`);
    } else if (await countSubmittedToday(env, user.id) >= SUBMITS_PER_DAY) fail(429, 'daily_limit', `提出は1日${SUBMITS_PER_DAY}件までです`);
    const id = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO submissions (id,user_id,edition_id,side,status,parent_id,cards,gaps,card_count,note,submitted_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,${status === 'submitted' ? "datetime('now')" : 'NULL'})`)
      .bind(id, user.id, e.id, s.side, status, b.parent_id ? String(b.parent_id) : null, JSON.stringify(s.cards), JSON.stringify(s.gaps), s.cards.length, s.note).run();
    return json({ ok: true, id, status }, 201);
  }
  m = path.match(/^\/api\/submissions\/([\w-]+)$/);
  if (m && method === 'PUT') {
    const cur = await env.DB.prepare('SELECT id,edition_id,status FROM submissions WHERE id=? AND user_id=?').bind(m[1], user.id).first();
    if (!cur) fail(404, 'not_found', '見つかりません');
    if (cur.status !== 'draft') fail(409, 'immutable', '提出済みの投稿は変更できません。追記は新しい投稿として送ってください');
    const b = await readJson(request), s = normSubmission(b);
    await checkMaster(env, cur.edition_id, s.cards);
    await env.DB.prepare("UPDATE submissions SET side=?,cards=?,gaps=?,card_count=?,note=?,updated_at=datetime('now') WHERE id=? AND status='draft'")
      .bind(s.side, JSON.stringify(s.cards), JSON.stringify(s.gaps), s.cards.length, s.note, cur.id).run();
    return json({ ok: true, id: cur.id });
  }
  if (m && method === 'DELETE') {
    const cur = await env.DB.prepare('SELECT id,status FROM submissions WHERE id=? AND user_id=?').bind(m[1], user.id).first();
    if (!cur) fail(404, 'not_found', '見つかりません');
    if (cur.status !== 'draft') fail(409, 'immutable', '提出済みの投稿は削除できません');
    await env.DB.prepare("DELETE FROM submissions WHERE id=? AND status='draft'").bind(cur.id).run();
    return json({ ok: true });
  }
  m = path.match(/^\/api\/submissions\/([\w-]+)\/submit$/);
  if (m && method === 'POST') {
    const cur = await env.DB.prepare('SELECT s.id,s.status,s.edition_id,e.accepting FROM submissions s JOIN editions e ON e.id=s.edition_id WHERE s.id=? AND s.user_id=?').bind(m[1], user.id).first();
    if (!cur) fail(404, 'not_found', '見つかりません');
    if (cur.status !== 'draft') fail(409, 'immutable', 'すでに提出済みです');
    if (!cur.accepting) fail(409, 'not_accepting', 'この弾は、いま投稿を受け付けていません');
    if (await countSubmittedToday(env, user.id) >= SUBMITS_PER_DAY) fail(429, 'daily_limit', `提出は1日${SUBMITS_PER_DAY}件までです`);
    await env.DB.prepare("UPDATE submissions SET status='submitted',submitted_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='draft'").bind(cur.id).run();
    return json({ ok: true, id: cur.id, status: 'submitted' });
  }
  // 取り下げ申請(提出済みの投稿だけ。元のデータは消さず、管理者が無効化すると集計から外れる)
  m = path.match(/^\/api\/submissions\/([\w-]+)\/withdraw$/);
  if (m && (method === 'POST' || method === 'DELETE')) {
    if (!(await hasWd(env))) fail(503, 'migration_needed', '取り下げの準備がまだ済んでいません(管理者の設定待ちです)');
    const cur = await env.DB.prepare('SELECT id,status FROM submissions WHERE id=? AND user_id=?').bind(m[1], user.id).first();
    if (!cur) fail(404, 'not_found', '見つかりません');
    if (cur.status !== 'submitted') fail(409, 'not_submitted', '取り下げ申請は、提出済みの投稿だけできます(下書きは削除できます)');
    const w = await env.DB.prepare('SELECT requested_at,invalidated_at FROM withdrawals WHERE submission_id=?').bind(cur.id).first();
    if (method === 'POST') {
      if (w && w.invalidated_at) fail(409, 'already_invalid', 'この投稿は、すでに無効になっています');
      const b = await readJson(request).catch(() => ({}));
      const reason = b && b.reason ? String(b.reason).trim().slice(0, 200) : null;
      if (w) await env.DB.prepare("UPDATE withdrawals SET requested_at=COALESCE(requested_at,datetime('now')),reason=COALESCE(?,reason) WHERE submission_id=?").bind(reason, cur.id).run();
      else await env.DB.prepare("INSERT INTO withdrawals (submission_id,requested_at,reason) VALUES (?,datetime('now'),?)").bind(cur.id, reason).run();
      return json({ ok: true, id: cur.id, requested: true });
    }
    if (w && w.invalidated_at) fail(409, 'already_invalid', 'この投稿は、すでに無効になっています');
    await env.DB.prepare('DELETE FROM withdrawals WHERE submission_id=? AND invalidated_at IS NULL').bind(cur.id).run();
    return json({ ok: true, id: cur.id, requested: false });
  }
  fail(404, 'not_found', 'そのAPIはありません');
}

// ---- 管理者向け ----
async function adminRoutes(request, env, path, method, url) {
  await authOwner(request, env);

  if (path === '/api/admin/check' && method === 'POST') return json({ ok: true });

  if (path === '/api/admin/users' && method === 'POST') {
    const b = await readJson(request);
    const label = String(b.label || '').trim().slice(0, 40);
    if (!label) fail(400, 'bad_label', '呼び名(ラベル)を入力してください');
    const code = genCode(), id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO users (id,label,code_hash) VALUES (?,?,?)').bind(id, label, await hmacHex(env.CODE_PEPPER, 'code:' + code)).run();
    return json({ ok: true, id, label, code: showCode(code), note: 'このコードは今回だけ表示されます。控えてください' }, 201);
  }
  if (path === '/api/admin/users' && method === 'GET') {
    const rows = (await env.DB.prepare("SELECT u.id,u.label,u.created_at,u.revoked_at,(SELECT COUNT(*) FROM submissions s WHERE s.user_id=u.id AND s.status='submitted') AS submitted FROM users u ORDER BY u.created_at").all()).results;
    return json({ ok: true, users: rows });
  }
  let m = path.match(/^\/api\/admin\/users\/([\w-]+)\/revoke$/);
  if (m && method === 'POST') {
    const r = await env.DB.prepare("UPDATE users SET revoked_at=datetime('now') WHERE id=? AND revoked_at IS NULL").bind(m[1]).run();
    return json({ ok: true, changed: r.meta ? r.meta.changes : undefined });
  }
  if (path === '/api/admin/submissions' && method === 'GET') {
    const p = url.searchParams, where = [], args = [];
    if (p.get('edition')) { where.push('s.edition_id=?'); args.push(p.get('edition')); }
    if (p.get('side') === 'left' || p.get('side') === 'right') { where.push('s.side=?'); args.push(p.get('side')); }
    where.push("s.status='submitted'"); // 他人の下書きは、管理画面では扱わない
    const wdm = await wdMap(env), wf = p.get('wd'); // wd=requested(取り下げ申請中) / invalid(無効) / valid(有効)
    if (wf === 'requested' || wf === 'invalid' || wf === 'valid') {
      const ids = [...wdm.values()].filter(x => wf === 'requested' ? (x.requested_at && !x.invalidated_at) : x.invalidated_at).map(x => x.submission_id);
      if (wf === 'valid') { if (ids.length) { where.push('s.id NOT IN (' + ids.map(() => '?').join(',') + ')'); args.push(...ids); } }
      else if (ids.length) { where.push('s.id IN (' + ids.map(() => '?').join(',') + ')'); args.push(...ids); } else where.push('0');
    }
    if (p.get('user')) { where.push('s.user_id=?'); args.push(p.get('user')); }
    if (/^\d{1,3}$/.test(p.get('card') || '')) { where.push('s.cards LIKE ?'); args.push('%"n":' + p.get('card') + ',"s":%'); }
    if (p.get('from')) { where.push('s.created_at >= ?'); args.push(p.get('from')); }
    if (p.get('to')) { where.push('s.created_at <= ?'); args.push(p.get('to') + ' 23:59:59'); }
    const limit = Math.min(200, Math.max(1, Number(p.get('limit')) || 50)), offset = Math.max(0, Number(p.get('offset')) || 0);
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = (await env.DB.prepare(`SELECT COUNT(*) AS c FROM submissions s ${w}`).bind(...args).first()).c;
    const rows = (await env.DB.prepare(`SELECT s.id,s.user_id,u.label AS user_label,s.edition_id,s.side,s.status,s.parent_id,s.cards,s.gaps,s.card_count,s.note,s.created_at,s.updated_at,s.submitted_at
      FROM submissions s JOIN users u ON u.id=s.user_id ${w} ORDER BY s.created_at DESC LIMIT ? OFFSET ?`).bind(...args, limit, offset).all()).results;
    return json({ ok: true, total, limit, offset, submissions: rows.map(r => withWd(rowOut(r), wdm)) });
  }
  m = path.match(/^\/api\/admin\/submissions\/([\w-]+)$/);
  if (m && method === 'GET') {
    const r = await env.DB.prepare('SELECT s.*,u.label AS user_label FROM submissions s JOIN users u ON u.id=s.user_id WHERE s.id=?').bind(m[1]).first();
    if (!r) fail(404, 'not_found', '見つかりません');
    return json({ ok: true, submission: withWd(rowOut(r), await wdMap(env)) });
  }
  // 管理者による完全削除(テスト投稿の掃除用。投稿者側からは消せない)
  m = path.match(/^\/api\/admin\/submissions\/([\w-]+)$/);
  if (m && method === 'DELETE') {
    // 提出済みは sub_no_delete トリガーで削除禁止が原則。管理者の明示操作の時だけ一時的に外し、必ず戻す
    await env.DB.prepare('DROP TRIGGER IF EXISTS sub_no_delete').run();
    try {
      await env.DB.prepare('DELETE FROM withdrawals WHERE submission_id=?').bind(m[1]).run();
      const r = await env.DB.prepare('DELETE FROM submissions WHERE id=?').bind(m[1]).run();
      if (!r.meta || !r.meta.changes) fail(404, 'not_found', '見つかりません');
    } finally {
      await env.DB.prepare("CREATE TRIGGER IF NOT EXISTS sub_no_delete BEFORE DELETE ON submissions WHEN OLD.status='submitted' BEGIN SELECT RAISE(ABORT,'submitted is immutable'); END").run();
    }
    return json({ ok: true });
  }
  // 無効化 / 有効に戻す(投稿そのものは書き換えない。無効の投稿は集計から外れる)
  m = path.match(/^\/api\/admin\/submissions\/([\w-]+)\/invalidate$/);
  if (m && method === 'POST') {
    if (!(await hasWd(env))) fail(503, 'migration_needed', '無効化の準備がまだ済んでいません(migrations/0003_withdrawals.sql を実行してください)');
    const b = await readJson(request), on = b.invalid !== false;
    const s0 = await env.DB.prepare("SELECT id FROM submissions WHERE id=? AND status='submitted'").bind(m[1]).first();
    if (!s0) fail(404, 'not_found', '提出済みの投稿が見つかりません');
    if (on) {
      const w = await env.DB.prepare('SELECT submission_id FROM withdrawals WHERE submission_id=?').bind(s0.id).first();
      if (w) await env.DB.prepare("UPDATE withdrawals SET invalidated_at=datetime('now') WHERE submission_id=?").bind(s0.id).run();
      else await env.DB.prepare("INSERT INTO withdrawals (submission_id,invalidated_at) VALUES (?,datetime('now'))").bind(s0.id).run();
    } else await env.DB.prepare('UPDATE withdrawals SET invalidated_at=NULL WHERE submission_id=?').bind(s0.id).run();
    statsCache = { at: 0, data: null };
    return json({ ok: true, id: s0.id, invalid: on });
  }
  m = path.match(/^\/api\/admin\/editions\/(\d{1,3})$/);
  if (m && method === 'DELETE') {
    const sub = await env.DB.prepare('SELECT COUNT(*) AS c FROM submissions WHERE edition_id=?').bind(m[1]).first();
    const crd = await env.DB.prepare('SELECT COUNT(*) AS c FROM cards WHERE edition_id=?').bind(m[1]).first();
    if ((sub && sub.c) || (crd && crd.c)) fail(409, 'has_data', '投稿やカードが登録されている弾は削除できません');
    const r = await env.DB.prepare('DELETE FROM editions WHERE id=?').bind(m[1]).run();
    if (!r.meta || !r.meta.changes) fail(404, 'not_found', '見つかりません');
    return json({ ok: true });
  }
  m = path.match(/^\/api\/admin\/editions\/(\d{1,3})$/);
  if (m && method === 'PUT') {
    const b = await readJson(request), sets = [], args = [];
    if (b.label !== undefined) { const l = String(b.label).trim().slice(0, 30); if (!l) fail(400, 'bad_label', '名前が空です'); sets.push('label=?'); args.push(l); }
    if (b.status !== undefined) { if (!['collecting', 'provisional', 'confirmed'].includes(b.status)) fail(400, 'bad_status', '状態が正しくありません'); sets.push('status=?'); args.push(b.status); }
    if (b.side_mode !== undefined) { if (!['separate', 'shared'].includes(b.side_mode)) fail(400, 'bad_side_mode', '左右の扱いが正しくありません'); sets.push('side_mode=?'); args.push(b.side_mode); }
    if (b.min_display !== undefined) { const n = Number(b.min_display); if (!Number.isInteger(n) || n < 1 || n > 100) fail(400, 'bad_min', '表示最小数は1〜100です'); sets.push('min_display=?'); args.push(n); }
    if (b.accepting !== undefined) { sets.push('accepting=?'); args.push(b.accepting ? 1 : 0); }
    if (!sets.length) fail(400, 'nothing', '変更する項目がありません');
    const r = await env.DB.prepare(`UPDATE editions SET ${sets.join(',')} WHERE id=?`).bind(...args, m[1]).run();
    if (r.meta && r.meta.changes === 0) fail(404, 'no_edition', 'その弾はありません');
    return json({ ok: true });
  }
  if (path === '/api/admin/editions' && method === 'GET') {
    const rows = (await env.DB.prepare("SELECT e.id,e.label,e.status,e.side_mode,e.min_display,e.accepting,(SELECT COUNT(*) FROM submissions s WHERE s.edition_id=e.id AND s.status='submitted') AS submitted,(SELECT COUNT(*) FROM cards c WHERE c.edition_id=e.id) AS cards FROM editions e ORDER BY CAST(e.id AS INTEGER)").all()).results;
    return json({ ok: true, editions: rows });
  }
  if (path === '/api/admin/cards' && method === 'GET') {
    const ed = url.searchParams.get('edition');
    const rows = (await env.DB.prepare('SELECT card_no,star,name,rarity,type,landscape FROM cards WHERE edition_id=? ORDER BY card_no,star').bind(String(ed)).all()).results;
    return json({ ok: true, edition: ed, cards: rows });
  }
  if (path === '/api/admin/cards/seed' && method === 'POST') {
    for (let k = 0; k < CARD_SEED.length; k += 50) {
      const stmts = CARD_SEED.slice(k, k + 50).map(r => env.DB.prepare('INSERT OR REPLACE INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES (?,?,?,?,?,?,?)').bind(r[0], r[1], r[2], r[3], r[4], r[5], r[6]));
      await env.DB.batch(stmts);
    }
    return json({ ok: true, count: CARD_SEED.length });
  }
  if (path === '/api/admin/editions' && method === 'POST') {
    const b = await readJson(request), id = String(b.id || ''), label = String(b.label || '').trim().slice(0, 30);
    if (!/^\d{1,3}$/.test(id) || !label) fail(400, 'bad_edition', '弾の番号(数字)と名前を指定してください');
    try { await env.DB.prepare('INSERT INTO editions (id,label) VALUES (?,?)').bind(id, label).run(); }
    catch (e) { fail(409, 'exists', 'その弾はすでにあります'); }
    return json({ ok: true, id }, 201);
  }
  if (path === '/api/admin/cards' && method === 'PUT') {
    const b = await readJson(request), ed = String(b.edition || '');
    await checkEdition(env, ed, false);
    if (!Array.isArray(b.cards) || !b.cards.length || b.cards.length > 500) fail(400, 'bad_cards', 'カードは1〜500件で指定してください');
    const st = b.cards.map((c, i) => {
      const n = Number(c.n);
      if (!Number.isInteger(n) || n < 1 || n > 999 || !String(c.name || '').trim()) fail(400, 'bad_card', `${i + 1}件目: 番号(1〜999)と名前が必要です`);
      return env.DB.prepare('INSERT INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES (?,?,?,?,?,?,?) ON CONFLICT(edition_id,card_no,star) DO UPDATE SET name=excluded.name,rarity=excluded.rarity,type=excluded.type,landscape=excluded.landscape')
        .bind(ed, n, Number(c.s) ? 1 : 0, String(c.name).trim().slice(0, 60), c.rarity ? String(c.rarity).slice(0, 4) : null, c.type ? String(c.type).slice(0, 8) : null, Number(c.landscape) ? 1 : 0);
    });
    for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
    return json({ ok: true, count: st.length });
  }
  if (path === '/api/admin/export' && method === 'GET') {
    const ed = url.searchParams.get('edition');
    const wm = await wdMap(env);
    const subs = (await (ed ? env.DB.prepare("SELECT * FROM submissions WHERE status='submitted' AND edition_id=? ORDER BY created_at").bind(String(ed)) : env.DB.prepare("SELECT * FROM submissions WHERE status='submitted' ORDER BY created_at")).all()).results.map(r => withWd(rowOut(r), wm));
    const users = (await env.DB.prepare('SELECT id,label,created_at,revoked_at FROM users ORDER BY created_at').all()).results;
    const editions = (await env.DB.prepare('SELECT * FROM editions ORDER BY CAST(id AS INTEGER)').all()).results;
    return json({ ok: true, exported_at: new Date().toISOString(), edition: ed || 'all', editions, users, submissions: subs }, 200,
      { 'content-disposition': `attachment; filename="aikatsu_export_${new Date().toISOString().slice(0, 10)}.json"` });
  }
  fail(404, 'not_found', 'そのAPIはありません');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (!path.startsWith('/api/')) {
      // html_handling: "none" では「/」が見つからないため、トップは index.html を配信する
      if (url.pathname === '/') { url.pathname = '/index.html'; return env.ASSETS.fetch(url.toString()); }
      return env.ASSETS.fetch(request);
    }
    try {
      const method = request.method;
      if (path.startsWith('/api/admin/')) return await adminRoutes(request, env, path, method, url);
      return await userRoutes(request, env, path, method, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ ok: false, error: { code: e.code, message: e.message, ...e.extra } }, e.status, e.status === 429 && e.extra.retry_after ? { 'retry-after': String(e.extra.retry_after) } : {});
      console.error(e);
      return json({ ok: false, error: { code: 'server_error', message: 'サーバーでエラーが起きました' } }, 500);
    }
  },
};
