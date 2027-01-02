// アイカツ！アンコール 配列サーチ — Worker(収集システム 第1段階)
// /api/* だけがここを通ります(wrangler.jsonc の run_worker_first)。それ以外は静的ファイルを配信します。
// 必要な設定: D1 バインド DB、シークレット OWNER_KEY と CODE_PEPPER(手順は SETUP.md)

import { AGG, newState, newAsm, processSubmission, buildKnown, evaluate, fragmentOut, matchKnown } from './agg.js';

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

// ---- カード情報の取り込み(便B) ----
const IMPORT_MAX = 200;                       // 1回に送る件数の上限(リクエストの大きさ 64KB に収まる量)
const RARITIES = ['N', 'R', 'PR', 'ER', 'PAR'], TYPES = ['cute', 'cool', 'sexy', 'pop'];
const bool01 = x => (x === true || x === 1 || x === '1') ? 1 : (x === false || x === 0 || x === '0') ? 0 : null;
// 1件を確かめる。正しければ整えた値、まちがいがあれば理由の文字列を返す
function checkCardRow(c, eds) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return '形式がちがいます(1件ずつ { } で書いてください)';
  const miss = ['edition_id', 'card_no', 'star', 'name', 'rarity'].filter(k => c[k] === undefined || c[k] === null || c[k] === '');
  if (miss.length) return '必須項目がありません: ' + miss.join('、');
  const ed = String(c.edition_id).trim();
  if (!eds.has(ed)) return `弾「${ed}」がありません(先に弾を追加してください)`;
  const n = Number(c.card_no);
  if (!Number.isInteger(n) || n < 1 || n > 999) return 'card_no は1〜999の整数で指定してください';
  const s = bool01(c.star);
  if (s === null) return 'star は 0 か 1 で指定してください';
  const name = String(c.name).trim();
  if (!name || name.length > 60) return 'name は1〜60文字で指定してください';
  const r = String(c.rarity).trim().toUpperCase();
  if (!RARITIES.includes(r)) return 'rarity は ' + RARITIES.join(' / ') + ' のどれかです';
  if ((r === 'PAR') !== (s === 1)) return s ? 'star が 1(パラレル)のときは rarity を PAR にしてください' : 'rarity が PAR のときは star を 1 にしてください';
  let t = null;
  if (c.type !== undefined && c.type !== null && c.type !== '') { t = String(c.type).trim().toLowerCase(); if (!TYPES.includes(t)) return 'type は ' + TYPES.join(' / ') + ' のどれか(または空)です'; }
  let l = 0;
  if (c.landscape !== undefined && c.landscape !== null && c.landscape !== '') { l = bool01(c.landscape); if (l === null) return 'landscape は 0 か 1 で指定してください'; }
  return { edition_id: ed, card_no: n, star: s, name, rarity: r, type: t, landscape: l };
}

// 取り下げ・無効化の表(migrations/0003)。まだ作っていない間も、他の機能が止まらないようにする
let wdState = { ok: null, at: 0 };
// カード情報は、管理画面の「カード情報のJSON取り込み」(POST /api/admin/cards/import)で登録する(便B)。暫定の CARD_SEED は削除しました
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

// ---- カード情報(便B)。アクセスコード、またはオーナーキーで読める ----
async function cardRoutes(env, path, method, url) {
  if (path === '/api/cards' && method === 'GET') {
    const ed = url.searchParams.get('edition');
    const rows = (await env.DB.prepare('SELECT card_no AS n,star AS s,name,rarity,type,landscape FROM cards WHERE edition_id=? ORDER BY card_no,star').bind(String(ed)).all()).results;
    return json({ ok: true, edition: ed, cards: rows });
  }
  // カードリスト用: すべての弾(プロモを含む)のカード情報をまとめて返す
  if (path === '/api/cards/all' && method === 'GET') {
    const eds = (await env.DB.prepare("SELECT id,label FROM editions ORDER BY (id GLOB '[0-9]*') DESC, CAST(id AS INTEGER), id").all()).results;
    const rows = (await env.DB.prepare('SELECT edition_id AS e,card_no AS n,star AS s,name,rarity,type,landscape FROM cards ORDER BY edition_id,card_no,star').all()).results;
    return json({ ok: true, editions: eds, cards: rows });
  }
  fail(404, 'not_found', 'そのAPIはありません');
}

// 便C: 復元できた断片(100枠そろう前のものも含む)。検索画面が、入力した並びとの一致を見るために読む。アクセスコード、またはオーナーキーで読める
async function fragmentRoute(env, url) {
  const ed = String(url.searchParams.get('edition') || ''), ml = Math.min(100, Math.max(1, parseInt(url.searchParams.get('min_len'), 10) || AGG.FRAG_MIN));
  if (!/^\d{1,3}$/.test(ed)) fail(400, 'bad_edition', '弾を指定してください');
  let frs = [];
  if (await hasAgg(env)) {
    const rows = (await env.DB.prepare(`SELECT i.* FROM agg_pool_items i ${LIVE_JOIN} WHERE i.edition_id=? AND i.kind='asm' AND i.length>=? ORDER BY i.length DESC,i.id`).bind(ed, ml).all()).results;
    const ex = await loadExtras(env, ed);
    const asms = rows.map(r => rowToAsm(r)), ov = applyExtras(asms.map(a => ({ id: a.id, slots: a.slots })), ex);
    const lab = await labelItems(env, ed, rows.filter(r => r.length >= 100)); // 便D-3: 100枠そろった配列だけ、既知配列の番号(配列①など)を付ける
    frs = asms.map(a => { if (ov.has(a.id)) a.slots = ov.get(a.id); const o = fragmentOut(a, AGG, Infinity), l = lab.get(a.id); if (l && l.no >= 1) o.no = l.no; return o; }); // 候補は切り詰めず、全部返す(元データ由来の候補を含む)
  }
  return json({ ok: true, edition: ed, params: { min_len: ml, frag_min: AGG.FRAG_MIN, part_th: AGG.FRAG_PART_TH }, fragments: frs });
}

// 第1弾の内蔵12配列に重ねる追加分
async function knownExtraRoute(env, url) {
  if (url.searchParams.get('edition') !== '1') fail(400, 'bad_edition', '第1弾だけです');
  return json({ ok: true, items: await loadExtras(env, '1') });
}

// ---- 投稿者向け ----
let statsCache = { at: 0, data: null };
async function userRoutes(request, env, path, method, url) {
  // カード情報と断片の読み取りだけは、アクセスコードを持たない管理者の端末(オーナーキーのみ)からもできる
  const readOnly = path === '/api/cards' || path === '/api/cards/all' || (path === '/api/fragments' && method === 'GET') || (path === '/api/known-extra' && method === 'GET');
  if (readOnly && !request.headers.get('X-Access-Code') && request.headers.get('X-Owner-Key')) {
    await authOwner(request, env);
    return path === '/api/known-extra' ? knownExtraRoute(env, url) : path === '/api/fragments' ? fragmentRoute(env, url) : cardRoutes(env, path, method, url);
  }
  const user = await authUser(request, env);

  if (path === '/api/auth/check' && method === 'POST') {
    const eds = (await env.DB.prepare("SELECT id,label,status,accepting FROM editions WHERE id GLOB '[0-9]*' ORDER BY CAST(id AS INTEGER)").all()).results;
    return json({ ok: true, user, editions: eds });
  }
  if (path === '/api/editions' && method === 'GET') {
    const eds = (await env.DB.prepare("SELECT id,label,status,side_mode,min_display,accepting FROM editions WHERE id GLOB '[0-9]*' ORDER BY CAST(id AS INTEGER)").all()).results;
    return json({ ok: true, editions: eds });
  }
  if (path === '/api/cards' || path === '/api/cards/all') return cardRoutes(env, path, method, url);
  if (path === '/api/stats' && method === 'GET') {
    if (!statsCache.data || Date.now() - statsCache.at > 60000) {
      const ex = (await hasWd(env)) ? " AND id NOT IN (SELECT submission_id FROM withdrawals WHERE invalidated_at IS NOT NULL)" : '';
      const rows = (await env.DB.prepare("SELECT edition_id, side, COUNT(*) AS c FROM submissions WHERE status='submitted'" + ex + " GROUP BY edition_id, side").all()).results;
      const eds = (await env.DB.prepare("SELECT id,label,status,accepting FROM editions WHERE id GLOB '[0-9]*' ORDER BY CAST(id AS INTEGER)").all()).results;
      let agg = {};
      if (await hasAgg(env)) { // 便C: 弾ごとの、確定した配列(自動確定+仮確定)・断片の数
        const ar = (await env.DB.prepare(`SELECT i.edition_id AS e,i.status,i.admin_state AS a,(i.length>=100) AS full,COUNT(*) AS c FROM agg_pool_items i ${LIVE_JOIN} WHERE i.kind='asm' GROUP BY i.edition_id,i.status,i.admin_state,full`).all()).results;
        ar.forEach(r => { const o = agg[r.e] || (agg[r.e] = { confirmed: 0, provisional: 0, fragments: 0 }); if (!r.full) o.fragments += r.c; else if (r.a === 'provisional') o.provisional += r.c; else if (r.status === 'confirmed') o.confirmed += r.c; else o.fragments += r.c; });
      }
      statsCache = { at: Date.now(), data: rows, editions: eds, agg };
    }
    return json({ ok: true, stats: statsCache.data, editions: statsCache.editions, agg: statsCache.agg || {} });
  }
  if (path === '/api/fragments' && method === 'GET') return fragmentRoute(env, url);
  if (path === '/api/known-extra' && method === 'GET') return knownExtraRoute(env, url);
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
    if (status === 'submitted') kickAgg(env);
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
    kickAgg(env);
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
  let m;

  if (path === '/api/admin/check' && method === 'POST') return json({ ok: true });

  // ---- 便C: 集計・自動復元の管理 ----
  // 第1弾の追加分: 管理画面で確認して足す / 取り消す(取り消せるのは、ここから足した行だけ)
  if (path === '/api/admin/known-extra' && (method === 'POST' || method === 'DELETE')) {
    const b = await readJson(request), int = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
    if (b.edition !== '1' || !int(b.no, 12) || !int(b.slot, 100) || !int(b.card, 999) || (b.star !== 0 && b.star !== 1)) fail(400, 'bad_extra', '追加する内容が正しくありません');
    const q = method === 'POST'
      ? "INSERT OR IGNORE INTO agg_known_extra (edition_id,array_no,slot_no,card_id,star,source) VALUES ('1',?,?,?,?,'admin')"
      : "DELETE FROM agg_known_extra WHERE edition_id='1' AND array_no=? AND slot_no=? AND card_id=? AND star=? AND source='admin'";
    try { await env.DB.prepare(q).bind(b.no, b.slot, b.card, b.star).run(); }
    catch (e) { fail(503, 'migration_needed', 'migrations/0008_known_extra.sql をD1で実行してください'); }
    return json({ ok: true });
  }
  if (path === '/api/admin/agg' && method === 'GET') {
    if (!(await hasAgg(env))) return json({ ok: true, ready: false, message: 'migrations/0006_aggregation.sql と 0007_agg_pool.sql を、この順にD1で実行してください' });
    const states = (await env.DB.prepare('SELECT * FROM agg_pool_state ORDER BY CAST(edition_id AS INTEGER)').all()).results, wdOn = await hasWd(env);
    const out = [];
    for (const st of states) {
      const pend = await aggPending(env, st, st.build_gen !== null ? st.build_gen : st.live_gen, 0, wdOn, true);
      const items = (await env.DB.prepare('SELECT * FROM agg_pool_items WHERE edition_id=? AND gen=? ORDER BY length DESC,id').bind(st.edition_id, st.live_gen).all()).results;
      const stats = items.filter(r => r.kind === 'stats').map(r => JSON.parse(r.data))[0] || null;
      const asmRows = items.filter(r => r.kind === 'asm'), lab = await labelItems(env, st.edition_id, asmRows);
      out.push({ edition: st.edition_id, live_gen: st.live_gen, building: st.build_gen !== null, needs_rebuild: !!st.needs_rebuild, pending: pend, processed: st.processed, last_run_at: st.last_run_at, last_error: st.last_error,
        stats, assemblies: asmRows.map(r => ({ ...aggOut(r), link: lab.get(r.id) || null })),
        known: items.filter(r => r.kind === 'known').map(r => { const d = JSON.parse(r.data); return { no: d.no, runs: d.runs, cont: d.cont, ord: d.ord, part: d.part, diffs: d.diffs }; }) });
    }
    const one = out.find(s => String(s.edition) === '1');
    if (one) { try { one.extras = (await env.DB.prepare("SELECT array_no,slot_no,card_id,star FROM agg_known_extra WHERE edition_id='1' AND source='admin' ORDER BY array_no,slot_no,card_id").all()).results; } catch (e) { one.extras = []; } }
    return json({ ok: true, ready: true, params: AGG, states: out });
  }
  m = path.match(/^\/api\/admin\/agg\/items\/([\w-]+)$/);
  if (m && method === 'GET') {
    const r = await env.DB.prepare("SELECT * FROM agg_pool_items WHERE id=? AND kind='asm'").bind(m[1]).first();
    if (!r) fail(404, 'not_found', '見つかりません');
    const it = aggOut(r, true), ex = await loadExtras(env, r.edition_id);
    it.link = (await labelItems(env, r.edition_id, [r])).get(r.id) || null;
    if (ex.length) { // 同じ弾の他の配列候補も見て、足す先を決める(足すのは表示だけ)
      const sib = (await env.DB.prepare("SELECT id,data FROM agg_pool_items i " + LIVE_JOIN + " WHERE i.edition_id=? AND i.kind='asm'").bind(r.edition_id).all()).results.map(x => ({ id: x.id, slots: JSON.parse(x.data).slots }));
      const ov = applyExtras(sib, ex); if (ov.has(r.id)) it.slots = ov.get(r.id);
    }
    return json({ ok: true, item: it });
  }
  m = path.match(/^\/api\/admin\/agg\/items\/([\w-]+)\/link$/);
  if (m && method === 'POST') { // 便D-2: 既知配列への手動の紐づけ(1〜12 / 0=紐づけなし / null=手動を外す)
    const b = await readJson(request), v = b.array_no === undefined ? null : b.array_no;
    if (v !== null && !(Number.isInteger(v) && v >= 0 && v <= 12)) fail(400, 'bad_link', 'array_no は 1〜12 / 0(紐づけなし) / null(外す) のどれかです');
    const r = await env.DB.prepare("SELECT * FROM agg_pool_items WHERE id=? AND kind='asm'").bind(m[1]).first();
    if (!r) fail(404, 'not_found', '見つかりません');
    if (!(await hasLinkTable(env))) fail(409, 'no_table', 'migrations/0009_known_link.sql をD1で実行してください');
    const sig = sigOf(rowToAsm(r)), mine = new Set(sig);
    const del = (await loadLinks(env, r.edition_id)).filter(l => [...l.sig].some(x => mine.has(x)));
    const stm = del.map(l => env.DB.prepare('DELETE FROM agg_known_link WHERE id=?').bind(l.id)); // この並びに重なる、いまの手動・固定は外す(入れ替え)
    if (v !== null) stm.push(env.DB.prepare("INSERT INTO agg_known_link (id,edition_id,array_no,source,sig) VALUES (?,?,?,'manual',?)").bind(crypto.randomUUID(), r.edition_id, v, JSON.stringify(sig)));
    if (stm.length) await env.DB.batch(stm);
    const item = aggOut(r); item.link = (await labelItems(env, r.edition_id, [r])).get(r.id) || null;
    return json({ ok: true, item });
  }
  m = path.match(/^\/api\/admin\/agg\/items\/([\w-]+)\/state$/);
  if (m && method === 'POST') { // 仮確定(固定の閾値なし)/ 要確認を確認済みにする / 解除
    const b = await readJson(request), v = b.admin_state === undefined ? null : b.admin_state;
    if (v !== null && !['provisional', 'ack', 'confirmed'].includes(v)) fail(400, 'bad_state', 'admin_state は provisional / ack / confirmed / null のどれかです');
    const r = await env.DB.prepare("SELECT * FROM agg_pool_items WHERE id=? AND kind='asm'").bind(m[1]).first();
    if (!r) fail(404, 'not_found', '見つかりません');
    const a = rowToAsm(r); a.admin_state = v; evaluate(a, AGG);
    await asmStmt(env, r.edition_id, r.gen, a).run();
    statsCache = { at: 0, data: null };
    return json({ ok: true, item: aggOut(await env.DB.prepare('SELECT * FROM agg_pool_items WHERE id=?').bind(m[1]).first()) });
  }
  if (path === '/api/admin/agg/items/bulk-state' && method === 'POST') { // 一括: 確定にする / 確定を取り消す(confirmed → null)
    const b = await readJson(request), v = b.admin_state === undefined ? null : b.admin_state, ids = Array.isArray(b.ids) ? b.ids.slice(0, 100) : [];
    if (v !== 'confirmed' && v !== null) fail(400, 'bad_state', '一括で変えられるのは confirmed / null だけです');
    const done = [], skipped = [];
    for (const id of ids) {
      const r = await env.DB.prepare("SELECT * FROM agg_pool_items WHERE id=? AND kind='asm'").bind(String(id)).first();
      if (!r) { skipped.push({ id, reason: 'not_found' }); continue; }
      const a = rowToAsm(r);
      if (v === null && a.admin_state !== 'confirmed') { skipped.push({ id, reason: 'not_manual' }); continue; } // 取り消しは手動確定だけ(仮確定・確認済みは触らない)
      a.admin_state = v; evaluate(a, AGG);
      await asmStmt(env, r.edition_id, r.gen, a).run(); done.push(id);
    }
    statsCache = { at: 0, data: null };
    return json({ ok: true, done, skipped });
  }
  if (path === '/api/admin/agg/run' && method === 'POST') { // 今すぐ再計算(少しずつ。steps回まで)
    const b = await readJson(request).catch(() => ({})), steps = Math.min(5, Math.max(1, Number(b && b.steps) || 1)), res = [];
    for (let i = 0; i < steps; i++) { const r = await aggStep(env); res.push(r); if (!r.ran) break; }
    return json({ ok: true, results: res });
  }
  if (path === '/api/admin/agg/rebuild' && method === 'POST') { // 作り直し(投稿の原文は変えず、集計を最初から)。できあがるまで、いまの結果が見え続ける
    if (!(await hasAgg(env))) fail(503, 'migration_needed', 'migrations/0006_aggregation.sql と 0007_agg_pool.sql を、この順に実行してください');
    const b = await readJson(request), ed = String(b.edition || '');
    if (!/^\d{1,3}$/.test(ed)) fail(400, 'bad_edition', '弾を指定してください');
    await env.DB.prepare('INSERT OR IGNORE INTO agg_pool_state (edition_id) VALUES (?)').bind(ed).run(); await markRebuild(env, ed); // 左右は区別しない(弾ごとに1つ)
    return json({ ok: true, edition: ed });
  }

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
  m = path.match(/^\/api\/admin\/users\/([\w-]+)\/revoke$/);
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
    const gone = await env.DB.prepare('SELECT edition_id,side FROM submissions WHERE id=?').bind(m[1]).first();
    // 提出済みは sub_no_delete トリガーで削除禁止が原則。管理者の明示操作の時だけ一時的に外し、必ず戻す
    await env.DB.prepare('DROP TRIGGER IF EXISTS sub_no_delete').run();
    try {
      await env.DB.prepare('DELETE FROM withdrawals WHERE submission_id=?').bind(m[1]).run();
      const r = await env.DB.prepare('DELETE FROM submissions WHERE id=?').bind(m[1]).run();
      if (!r.meta || !r.meta.changes) fail(404, 'not_found', '見つかりません');
    } finally {
      await env.DB.prepare("CREATE TRIGGER IF NOT EXISTS sub_no_delete BEFORE DELETE ON submissions WHEN OLD.status='submitted' BEGIN SELECT RAISE(ABORT,'submitted is immutable'); END").run();
    }
    if (gone) await markRebuild(env, gone.edition_id);
    return json({ ok: true });
  }
  // 無効化 / 有効に戻す(投稿そのものは書き換えない。無効の投稿は集計から外れる)
  m = path.match(/^\/api\/admin\/submissions\/([\w-]+)\/invalidate$/);
  if (m && method === 'POST') {
    if (!(await hasWd(env))) fail(503, 'migration_needed', '無効化の準備がまだ済んでいません(migrations/0003_withdrawals.sql を実行してください)');
    const b = await readJson(request), on = b.invalid !== false;
    const s0 = await env.DB.prepare("SELECT id,edition_id,side FROM submissions WHERE id=? AND status='submitted'").bind(m[1]).first();
    if (!s0) fail(404, 'not_found', '提出済みの投稿が見つかりません');
    if (on) {
      const w = await env.DB.prepare('SELECT submission_id FROM withdrawals WHERE submission_id=?').bind(s0.id).first();
      if (w) await env.DB.prepare("UPDATE withdrawals SET invalidated_at=datetime('now') WHERE submission_id=?").bind(s0.id).run();
      else await env.DB.prepare("INSERT INTO withdrawals (submission_id,invalidated_at) VALUES (?,datetime('now'))").bind(s0.id).run();
    } else await env.DB.prepare('UPDATE withdrawals SET invalidated_at=NULL WHERE submission_id=?').bind(s0.id).run();
    statsCache = { at: 0, data: null };
    await markRebuild(env, s0.edition_id); // 集計は、この弾を作り直す(投稿の原文はそのまま)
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
  if (path === '/api/admin/editions' && method === 'POST') {
    const b = await readJson(request), id = String(b.id || ''), label = String(b.label || '').trim().slice(0, 30);
    if (!/^\d{1,3}$/.test(id) || !label) fail(400, 'bad_edition', '弾の番号(数字)と名前を指定してください');
    try { await env.DB.prepare('INSERT INTO editions (id,label) VALUES (?,?)').bind(id, label).run(); }
    catch (e) { fail(409, 'exists', 'その弾はすでにあります'); }
    return json({ ok: true, id }, 201);
  }
  // カード情報のJSON取り込み(便B)。主キー(edition_id,card_no,star)で upsert。dry_run なら書き込まずに件数だけ返す
  if (path === '/api/admin/cards/import' && method === 'POST') {
    const b = await readJson(request);
    if (!Array.isArray(b.cards) || !b.cards.length || b.cards.length > IMPORT_MAX) fail(400, 'bad_cards', `カードは1〜${IMPORT_MAX}件ずつ送ってください`);
    const offset = Number.isInteger(b.offset) && b.offset >= 0 ? b.offset : 0;
    const eds = new Set(((await env.DB.prepare('SELECT id FROM editions').all()).results || []).map(r => String(r.id)));
    const errors = [], ok = [], seen = new Map();
    b.cards.forEach((c, i) => {
      const row = offset + i + 1, v = checkCardRow(c, eds);
      if (typeof v === 'string') { errors.push({ row, message: v }); return; }
      const k = v.edition_id + ':' + v.card_no + ':' + v.star;
      if (seen.has(k)) { errors.push({ row, message: `${seen.get(k)}件目と同じカード(弾・番号・★)が重複しています` }); return; }
      seen.set(k, row); ok.push(v);
    });
    const cur = new Map();
    for (const e of new Set(ok.map(v => v.edition_id))) {
      const rows = (await env.DB.prepare('SELECT card_no,star,name,rarity,type,landscape FROM cards WHERE edition_id=?').bind(e).all()).results || [];
      rows.forEach(r => cur.set(e + ':' + r.card_no + ':' + r.star, r));
    }
    const per = {}, tot = { added: 0, updated: 0, unchanged: 0 };
    ok.forEach(v => {
      const o = cur.get(v.edition_id + ':' + v.card_no + ':' + v.star), p = per[v.edition_id] || (per[v.edition_id] = { added: 0, updated: 0, unchanged: 0 });
      const kind = !o ? 'added' : (o.name === v.name && (o.rarity || null) === v.rarity && (o.type || null) === v.type && Number(o.landscape) === v.landscape ? 'unchanged' : 'updated');
      v.kind = kind; p[kind]++; tot[kind]++;
    });
    const dry = b.dry_run === true;
    if (!dry) {
      const st = ok.filter(v => v.kind !== 'unchanged').map(v => env.DB.prepare('INSERT INTO cards (edition_id,card_no,star,name,rarity,type,landscape) VALUES (?,?,?,?,?,?,?) ON CONFLICT(edition_id,card_no,star) DO UPDATE SET name=excluded.name,rarity=excluded.rarity,type=excluded.type,landscape=excluded.landscape')
        .bind(v.edition_id, v.card_no, v.star, v.name, v.rarity, v.type, v.landscape));
      for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
    }
    return json({ ok: true, dry_run: dry, ...tot, error_count: errors.length, errors, editions: per });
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


// ---- 便C: サーバー側の集計・自動復元 ----
// 投稿の原文は読むだけ。結果は agg_pool_items(派生物。弾ごとに1つのプールで、左右は区別しない)に保存する。1回の処理は少量(AGG.BATCH_SUBS 件・比較 AGG.WORK_BUDGET 回まで)で、
// 提出時の小さな処理と、定期実行(Cron)と、管理画面の「今すぐ再計算」から呼ばれる。無料枠を超えて止まっても、次に動いた時に続きから処理する
let CTX = null;
const aggOkMap = new WeakMap(); // 接続(DB)ごとに覚える
async function hasAgg(env) {
  const c = aggOkMap.get(env.DB);
  if (c && (c.ok === true || Date.now() - c.at < 30000)) return c.ok;
  let ok = false;
  try { await env.DB.prepare('SELECT 1 FROM agg_pool_state LIMIT 1').first(); await env.DB.prepare('SELECT 1 FROM agg_pool_items LIMIT 1').first(); ok = true; } catch (e) { ok = false; }
  aggOkMap.set(env.DB, { ok, at: Date.now() });
  return ok;
}
const KNOWN_EDITIONS = new Set(['1']); // 既知配列(index.html 内蔵)がある弾
const knownCache = new WeakMap(); // 静的ファイル(ASSETS)ごとに10分覚える
async function loadKnown(env) {
  const kc = knownCache.get(env.ASSETS);
  if (kc && Date.now() - kc.at < 600000) return kc.data;
  try {
    let res = await env.ASSETS.fetch(new Request('https://assets.local/index.html'));
    for (let i = 0; i < 2 && res.status >= 300 && res.status < 400; i++) {
      const loc = res.headers.get('location'); if (!loc) break;
      res = await env.ASSETS.fetch(new Request(new URL(loc, 'https://assets.local/').toString()));
    }
    if (!res.ok) return null;
    const t = await res.text(), i = t.indexOf('const arrays=');
    if (i < 0) return null;
    const j = t.indexOf(';\n', i);
    const data = buildKnown(JSON.parse(t.slice(i + 13, j)));
    knownCache.set(env.ASSETS, { at: Date.now(), data });
    return data;
  } catch (e) { return null; }
}
async function aggPending(env, st, gen, limit, wdOn, count) {
  const ex = wdOn ? ' AND s.id NOT IN (SELECT submission_id FROM withdrawals WHERE invalidated_at IS NOT NULL)' : '';
  const where = `FROM submissions s WHERE s.edition_id=? AND s.status='submitted' AND NOT EXISTS (SELECT 1 FROM agg_pool_seen a WHERE a.edition_id=s.edition_id AND a.gen=? AND a.submission_id=s.id)${ex}`;
  if (count) return (await env.DB.prepare('SELECT COUNT(*) AS c ' + where).bind(st.edition_id, gen).first()).c;
  const rows = (await env.DB.prepare('SELECT s.id,s.cards,s.gaps,s.submitted_at ' + where + ' ORDER BY s.submitted_at, s.id LIMIT ?').bind(st.edition_id, gen, limit).all()).results || [];
  return rows.map(r => ({ id: r.id, cards: JSON.parse(r.cards), gaps: JSON.parse(r.gaps), submitted_at: r.submitted_at }));
}
const rowToAsm = r => { const d = JSON.parse(r.data), f = JSON.parse(r.flags || '{}'), a = newAsm(r.id);
  return Object.assign(a, { slots: d.slots, cyclic: !!d.cyclic, runs: r.runs, flags: { contra: f.contra || 0, over100: !!f.over100 }, admin_state: r.admin_state, status: r.status, confirmed_at: r.confirmed_at, length: r.length }); };
function asmStmt(env, ed, gen, a) {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const conf = a.status === 'confirmed' ? (a.confirmed_at || now) : null;
  const flags = JSON.stringify({ contra: a.flags.contra || 0, over100: !!a.flags.over100, anomaly: a.anomaly || [], complete: !!a.complete, min: a.minSupport || 0 });
  return env.DB.prepare("INSERT OR REPLACE INTO agg_pool_items (id,edition_id,gen,kind,length,status,admin_state,flags,data,runs,created_at,updated_at,confirmed_at) VALUES (?,?,?,'asm',?,?,?,?,?,?,COALESCE((SELECT created_at FROM agg_pool_items WHERE id=?),datetime('now')),datetime('now'),?)")
    .bind(a.id, ed, gen, a.slots.length, a.status, a.admin_state || null, flags, JSON.stringify({ slots: a.slots, cyclic: a.cyclic }), a.runs, a.id, conf);
}
export const gramsOf = a => { const top = a.slots.map(s => { let b = null, c = -1; for (const k in s.k) if (s.k[k] > c) { b = k; c = s.k[k]; } return b; }), n = top.length, g = new Set(), m = a.cyclic ? n : Math.max(0, n - 4);
  for (let i = 0; i < m; i++) { const t = []; for (let j = 0; j < 5; j++) t.push(top[(i + j) % n]); if (n >= 5) g.add(t.join(',')); } return g; };

async function aggProcess(env, st, maxSubs, wdOn) {
  const ed = st.edition_id;
  let live = st.live_gen, build = st.build_gen, processed = st.processed, startedBuild = false;
  if (st.needs_rebuild && build === null) { build = live + 1; processed = 0; startedBuild = true; }
  const gen = build !== null ? build : live;
  let known = null;
  if (KNOWN_EDITIONS.has(ed)) {
    known = await loadKnown(env);
    if (!known) { await env.DB.prepare("UPDATE agg_pool_state SET lease_until=0,last_error='既知配列を読めませんでした(index.html)' WHERE edition_id=?").bind(ed).run(); return { ran: true, error: 'known_unavailable', edition: ed }; }
  }
  const state = newState();
  (await env.DB.prepare('SELECT * FROM agg_pool_items WHERE edition_id=? AND gen=?').bind(ed, gen).all()).results.forEach(r => {
    if (r.kind === 'asm') state.asms.push(rowToAsm(r));
    else if (r.kind === 'known') { const d = JSON.parse(r.data); state.known[d.no] = d; }
    else if (r.kind === 'stats') Object.assign(state.stats, JSON.parse(r.data));
  });
  const subs = await aggPending(env, st, gen, maxSubs, wdOn);
  const W = { n: 0 }, ctx = { newId: () => 'a' + gen + '_' + crypto.randomUUID().slice(0, 8) };
  let done = 0;
  const seen = [];
  for (const s of subs) {
    processSubmission(state, s, known, ctx, AGG, W);
    seen.push(env.DB.prepare('INSERT OR IGNORE INTO agg_pool_seen (edition_id,gen,submission_id) VALUES (?,?,?)').bind(ed, gen, s.id)); processed++; done++;
    if (W.n > AGG.WORK_BUDGET) break;
  }
  const drained = done === subs.length && subs.length < maxSubs;
  const stm = seen.slice();
  state.removed.forEach(id => stm.push(env.DB.prepare('DELETE FROM agg_pool_items WHERE id=?').bind(id)));
  state.asms.forEach(a => { if (state.touched.has(a.id)) stm.push(asmStmt(env, ed, gen, a)); });
  state.knownTouched.forEach(no => { const e = state.known[no];
    stm.push(env.DB.prepare("INSERT OR REPLACE INTO agg_pool_items (id,edition_id,gen,kind,length,status,flags,data,runs,updated_at) VALUES (?,?,?,'known',0,'fragment','{}',?,?,datetime('now'))").bind(`${ed}:k${no}:${gen}`, ed, gen, JSON.stringify(e), e.runs)); });
  if (done || startedBuild) stm.push(env.DB.prepare("INSERT OR REPLACE INTO agg_pool_items (id,edition_id,gen,kind,length,status,flags,data,runs,updated_at) VALUES (?,?,?,'stats',0,'fragment','{}',?,0,datetime('now'))").bind(`${ed}:stats:${gen}`, ed, gen, JSON.stringify(state.stats)));
  let swapped = false;
  if (build !== null && drained) { // 作り直しが終わった: 新しい世代に切り替える(管理者の操作は、並びが重なる断片へ引き継ぐ)
    const olds = (await env.DB.prepare("SELECT * FROM agg_pool_items WHERE edition_id=? AND gen=? AND kind='asm' AND admin_state IS NOT NULL").bind(ed, live).all()).results;
    if (olds.length) {
      const og = olds.map(r => ({ st: r.admin_state, g: gramsOf(rowToAsm(r)) }));
      state.asms.forEach(a => { if (a.admin_state) return; const g = gramsOf(a), hit = og.find(o => [...g].some(x => o.g.has(x))); if (hit) { a.admin_state = hit.st; evaluate(a, AGG); stm.push(asmStmt(env, ed, gen, a)); } });
    }
    stm.push(env.DB.prepare('DELETE FROM agg_pool_items WHERE edition_id=? AND gen<?').bind(ed, build));
    stm.push(env.DB.prepare('DELETE FROM agg_pool_seen WHERE edition_id=? AND gen<?').bind(ed, build));
    live = build; build = null; swapped = true;
  }
  stm.push(env.DB.prepare("UPDATE agg_pool_state SET live_gen=?,build_gen=?,needs_rebuild=CASE WHEN ? THEN 0 ELSE needs_rebuild END,processed=?,last_run_at=datetime('now'),last_error=NULL,lease_until=0 WHERE edition_id=?")
    .bind(live, build, startedBuild ? 1 : 0, processed, ed));
  await env.DB.batch(stm);
  if (swapped || state.asms.some(a => state.touched.has(a.id))) statsCache = { at: 0, data: null };
  return { ran: true, edition: ed, processed_now: done, drained, swapped, work: W.n };
}
async function aggStep(env, opts = {}) {
  if (!(await hasAgg(env))) return { ran: false, reason: 'no_migration' };
  const maxSubs = opts.maxSubs || AGG.BATCH_SUBS;
  const eds = (await env.DB.prepare("SELECT id FROM editions WHERE id GLOB '[0-9]*' ORDER BY CAST(id AS INTEGER)").all()).results.map(r => String(r.id));
  let states = (await env.DB.prepare('SELECT * FROM agg_pool_state').all()).results;
  const have = new Set(states.map(s => s.edition_id)), add = [];
  eds.forEach(e => { if (!have.has(e)) add.push(env.DB.prepare('INSERT OR IGNORE INTO agg_pool_state (edition_id) VALUES (?)').bind(e)); });
  if (add.length) { await env.DB.batch(add); states = (await env.DB.prepare('SELECT * FROM agg_pool_state').all()).results; }
  const wdOn = await hasWd(env), now = Math.floor(Date.now() / 1000);
  for (const st of states) {
    if (!eds.includes(st.edition_id) || st.lease_until > now) continue;
    if (!st.needs_rebuild && st.build_gen === null && !(await aggPending(env, st, st.live_gen, 1, wdOn)).length) continue;
    const got = await env.DB.prepare('UPDATE agg_pool_state SET lease_until=? WHERE edition_id=? AND lease_until<=?').bind(now + 60, st.edition_id, now).run();
    if (!got.meta || got.meta.changes !== 1) continue; // 別の処理が動いている
    try { return await aggProcess(env, st, maxSubs, wdOn); }
    catch (e) {
      console.error(e);
      await env.DB.prepare('UPDATE agg_pool_state SET lease_until=0,last_error=? WHERE edition_id=?').bind(String(e && e.message || e).slice(0, 200), st.edition_id).run().catch(() => {});
      return { ran: true, error: 'failed', edition: st.edition_id };
    }
  }
  return { ran: false, reason: 'idle' };
}
function kickAgg(env) { if (CTX && CTX.waitUntil) CTX.waitUntil(aggStep(env, { maxSubs: 1 }).catch(e => console.error(e))); }
async function markRebuild(env, ed) { // 無効化・完全削除のあと、その弾の集計を作り直す(左右は区別しない)
  try { if (await hasAgg(env)) await env.DB.prepare('UPDATE agg_pool_state SET needs_rebuild=1 WHERE edition_id=?').bind(String(ed)).run(); } catch (e) { console.error(e); }
}
const aggOut = (r, full) => { const d = JSON.parse(r.data), f = JSON.parse(r.flags || '{}'),
  top = d.slots ? d.slots.map(s => { let b = null, c = -1; for (const k in s.k) if (s.k[k] > c || (s.k[k] === c && parseInt(k, 10) < parseInt(b, 10))) { b = k; c = s.k[k]; } return b; }) : [];
  return { id: r.id, edition: r.edition_id, length: r.length, status: r.admin_state === 'provisional' ? 'provisional' : r.status, auto_status: r.status, admin_state: r.admin_state, cyclic: !!d.cyclic, runs: r.runs,
    anomaly: f.anomaly || [], contra: f.contra || 0, over100: !!f.over100, min_support: f.min || 0, needs_review: !!(f.anomaly && f.anomaly.length) && !r.admin_state, confirmed_at: r.confirmed_at, updated_at: r.updated_at, top, ...(full ? { slots: d.slots } : {}) }; };

// 便D-2: 既知配列への紐づけ(表示用のラベル)。集計の中身は書き換えない。
// 手動(manual)・固定(fixed)の紐づけは agg_known_link に「並びの目印(5枚の並びの短い指紋)」で持つ。集計が作り直されて配列候補のidが変わっても、並びが重なれば同じ配列候補に付く。
// 自動(auto)は、第1弾だけ、index.html 内蔵の既知配列12個と並びを突き合わせる(連続→順番(間が近い)→部分)。手動・固定があれば、自動より優先する
export const gramHash = g => { let h = 2166136261; for (let i = 0; i < g.length; i++) { h ^= g.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); };
export const sigOf = a => [...gramsOf(a)].map(gramHash);
async function hasLinkTable(env) { try { await env.DB.prepare('SELECT 1 FROM agg_known_link LIMIT 1').first(); return true; } catch (e) { return false; } }
async function loadLinks(env, ed) {
  try { return ((await env.DB.prepare('SELECT id,array_no,source,sig FROM agg_known_link WHERE edition_id=?').bind(String(ed)).all()).results || []).map(r => ({ id: r.id, no: r.array_no, source: r.source, sig: new Set(JSON.parse(r.sig || '[]')) })); }
  catch (e) { return []; } // 表が無い(0009未実行)時は、紐づけなし
}
export function autoLink(known, a) {
  const run = a.slots.map(s => { let b = null, c = -1; for (const k in s.k) if (s.k[k] > c) { b = k; c = s.k[k]; } return b; }).filter(x => x !== null);
  if (run.length < 3) return null;
  const m = matchKnown(known, run, AGG, { n: 0 });
  if (m.cont.length === 1) return { no: Number(m.cont[0].no), source: 'auto', kind: 'cont' };
  if (m.cont.length > 1) return null; // 複数に当たる時は決めない
  const near = m.ord.filter(x => x.gaps <= AGG.ORD_NEAR).sort((x, y) => x.gaps - y.gaps);
  if (near.length && (near.length === 1 || near[0].gaps < near[1].gaps)) return { no: Number(near[0].no), source: 'auto', kind: 'ord' };
  const part = m.part.slice().sort((x, y) => y.m - x.m);
  if (!near.length && part.length && (part.length === 1 || part[0].m > part[1].m)) return { no: Number(part[0].no), source: 'auto', kind: 'part' };
  return null;
}
async function labelItems(env, ed, rows) {
  const out = new Map(); if (!rows.length) return out;
  const links = await loadLinks(env, ed);
  const known = KNOWN_EDITIONS.has(String(ed)) ? await loadKnown(env) : null;
  for (const r of rows) {
    const a = rowToAsm(r); let hit = null;
    if (links.length) {
      const g = new Set(sigOf(a)), sc = links.map(l => { let c = 0; g.forEach(x => { if (l.sig.has(x)) c++; }); return { l, c }; }).filter(x => x.c > 0).sort((x, y) => y.c - x.c);
      if (sc.length && (sc.length === 1 || sc[0].c > sc[1].c || sc[0].l.no === sc[1].l.no)) hit = { no: sc[0].l.no, source: sc[0].l.source };
    }
    if (!hit && known) hit = autoLink(known, a);
    if (hit) out.set(r.id, hit);
  }
  return out;
}

// 便D-1: 既知データ(agg_known_extra)の重ね合わせ。集計の原文(agg_pool_items)は書き換えず、表示のときだけ候補を足す(件数0=報告ではなく元データ由来)
async function loadExtras(env, ed) {
  try { return (await env.DB.prepare('SELECT array_no,slot_no,card_id,star FROM agg_known_extra WHERE edition_id=? ORDER BY array_no,slot_no,card_id,star').bind(String(ed)).all()).results || []; }
  catch (e) { return []; } // 表が無い(0008未実行)時は、何も足さない
}
// items: [{id, slots}] (同じ弾の配列候補すべて)。返り値: Map(id -> 候補を足した slots)。足す先が決まらないもの・足す必要のないものは入らない
// どの配列候補に足すか: 候補の「パラレル枠」(1配列に1つだけ)に、この枠の候補のどれかが入っているもの。
//  - 複数の配列候補が当てはまる時は、枠番号(slot_no)の位置にあるものを選ぶ。それでも1つに決まらなければ、間違って足さないよう、何もしない
//  - 投稿が1番から始まっていれば枠番号と位置は一致する。作り直しで周回の起点がずれた時は、当てはまる配列候補が1つだけなら、そこに足す
export function applyExtras(items, extras) {
  const out = new Map();
  if (!extras || !extras.length || !items || !items.length) return out;
  const groups = new Map();
  extras.forEach(x => { const g = x.array_no + ':' + x.slot_no; if (!groups.has(g)) groups.set(g, { slot: x.slot_no, keys: [] }); groups.get(g).keys.push(x.card_id + (x.star ? '*' : '')); });
  const starIdx = it => { let r = -1; (it.slots || []).forEach((s, i) => { if (Object.keys(s.k).some(k => k.charCodeAt(k.length - 1) === 42)) r = r === -1 ? i : -2; }); return r; };
  const idx = items.map(it => ({ it, p: starIdx(it) }));
  groups.forEach(g => {
    const hit = idx.filter(x => x.p >= 0 && g.keys.some(k => x.it.slots[x.p].k[k]));
    if (!hit.length) return;
    const exact = hit.filter(x => x.p === g.slot - 1);
    const pick = exact.length === 1 ? exact[0] : (!exact.length && hit.length === 1 ? hit[0] : null);
    if (!pick) return;
    const cur = out.get(pick.it.id) || pick.it.slots, s = cur[pick.p], k = { ...s.k };
    g.keys.forEach(key => { if (!(key in k)) k[key] = 0; });
    const next = cur.slice(); next[pick.p] = { ...s, k }; out.set(pick.it.id, next);
  });
  return out;
}
const LIVE_JOIN = 'JOIN agg_pool_state s ON s.edition_id=i.edition_id AND s.live_gen=i.gen';

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(aggStep(env).catch(e => console.error(e))); },
  async fetch(request, env, ctx) {
    CTX = ctx || null;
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
