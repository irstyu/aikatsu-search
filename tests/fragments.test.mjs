// 便C-3b: 断片の照合(public/fragments.js)。実行: node --no-warnings tests/fragments.test.mjs (Node 22以上)
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../worker.js';
const F = createRequire(import.meta.url)('../public/fragments.js');
let fails = 0; const T = (n, c, i) => { if (!c) { fails++; console.log('NG', n, JSON.stringify(i ?? '')); } else console.log('ok', n); };
const card = (id, star = false, extra = {}) => ({ id, star, name: '', ...extra });
const frag = (ids, o = {}) => ({ id: 'f', status: 'fragment', len: ids.length, cyclic: false, slots: ids.map(x => Array.isArray(x) ? x.map(y => [y, 0, 1]) : [[x, 0, 1]]), ...o });
const run = (fr, input, th = 60, minLen = 10) => F.classify([].concat(fr), input, { th, minLen });
const kinds = r => [r.cont.length, r.ord.length, r.part.length].join();
const A = frag([101,102,103,104,105,106,107,108,109,110]);

// 入力枚数に下限なし
T('1 card input works', kinds(run(A, [card(105)])) === '1,0,0');
T('1 card miss shows nothing', kinds(run(A, [card(999)])) === '0,0,0');
// 連続 / 順番 / 部分
T('contiguous', run(A, [103,104,105].map(n => card(n))).cont[0].last === 4);
let r = run(A, [101,104,110].map(n => card(n))); T('ordered with gaps', kinds(r) === '0,1,0' && r.ord[0].gaps === 7, r.ord);
// しきい値と分母(入力枚数。断片の長さではない)
const of = (good, bad) => [...Array(good)].map((_, i) => card(101 + i)).concat([...Array(bad)].map((_, i) => card(900 + i)));
T('6/10 = 60% shown', run(A, of(6, 4)).part[0]?.pct === 60);
T('5/10 = 50% hidden', kinds(run(A, of(5, 5))) === '0,0,0');
T('threshold 50% shows 5/10', run(A, of(5, 5), 50).part[0]?.matched === 5);
T('2/3 of input (not of fragment)', run(A, of(2, 1)).part[0]?.pct === 67);
T('one matched card is not partial', kinds(run(A, of(1, 1), 40)) === '0,0,0');
// 長い入力は、はみ出した分が不一致
const long = n => [...Array(n)].map((_, i) => card(101 + i));
r = run(A, long(16)); T('10 of 16 = 63% shown, beyond the end', r.part[0]?.matched === 10 && r.part[0].beyond && r.part[0].last === 15, r.part);
T('10 of 20 = 50% hidden', kinds(run(A, long(20))) === '0,0,0');
r = run(A, [card(901), card(902), ...long(5)]); T('overhang before the start counts as miss', r.part[0]?.matched === 5 && r.part[0].total === 7 && r.part[0].miss.every(m => m.slot === null), r.part);
// 最低の長さ
const nine = frag([101,102,103,104,105,106,107,108,109]);
T('9-slot fragment hidden at min 10', kinds(run(nine, [card(101)])) === '0,0,0');
T('9-slot fragment shown at min 9', kinds(run(nine, [card(101)], 60, 9)) === '1,0,0');
// 周回
const ring = frag([...Array(100)].map((_, i) => 101 + i), { cyclic: true });
T('closed 100 wraps', run(ring, [199,200,101].map(n => card(n))).cont[0]?.last === 0);
T('linear does not wrap', kinds(run(A, [109,110,101].map(n => card(n)), 90)) === '0,0,0');
// 逆順は照合しない
T('reverse does not match', kinds(run(A, [105,104,103].map(n => card(n)))) === '0,0,0');
// ★の区別・名前は見ない
const P = frag([101,102,103,104,105,106,107,108,109,110]); P.slots[4] = [[105, 1, 1]];
T('normal does not match star slot', kinds(run(P, [card(105)])) === '0,0,0');
T('star matches star slot', kinds(run(P, [card(105, true)])) === '1,0,0');
T('unknown or different name still matches', kinds(run(A, [card(103, false, { name: '未登録の名前' }), card(104)])) === '1,0,0');
// レアリティは参考だけ
const rar = n => (n >= 900 || n <= 110 ? 'N' : '');
const inp = of(5, 5); r = run(A, inp, 50);
T('same rarity is reference only', r.part[0].matched === 5 && r.part[0].pct === 50 && F.sameRarity(r.part[0], inp, rar) === 5);
T('same rarity alone never creates a match', kinds(run(A, [card(901), card(902), card(903)], 30)) === '0,0,0');
T('unknown rarity is not counted', F.sameRarity(r.part[0], inp, () => '') === 0);
// 長さの設定
const mem = () => { const m = new Map(); return { m, getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; };
let st = mem();
T('default 10 / follows server setting', F.getMin(st) === 10 && F.getMin(st, 8) === 8);
F.setMin(st, 25); T('user setting wins', F.getMin(st, 8) === 25);
T('clamped to 3..100', F.setMin(st, 1) === 3 && F.setMin(st, 500) === 100);
// 端末への保存: 通信の不調では使う。認証できないときは返さない。失効は消す
const ok = { ok: true, status: 200, json: async () => ({ ok: true, params: { frag_min: 10 }, fragments: [A] }) };
const ng = (s, c) => ({ ok: false, status: s, json: async () => ({ ok: false, error: { code: c } }) });
const store = () => { const s = mem(); s.removeItem = k => s.m.delete(k); s.key = i => [...s.m.keys()][i] ?? null; Object.defineProperty(s, 'length', { get: () => s.m.size }); return s; };
let urls = []; const io = (res, code = 'c', ownerKey = '') => ({ storage: st, code, ownerKey, now: () => 111, fetch: async (u, o) => { urls.push(u); const x = typeof res === 'function' ? res(o.headers) : res; if (!x) throw new Error('offline'); return x; } });
st = store(); st.setItem('other', '1');
let x = await F.load('2', io(ok)); T('load saves', x.from === 'net' && x.at === 111 && st.m.has('aikatsu_fragments_v1:2') && urls[0].includes('min_len=1'));
await F.load('1', io(ok));
for (const [name, res, reason] of [['offline', null, 'network'], ['server error', ng(500), 'server']]) {
  x = await F.load('2', io(res));
  T(name + ': cached data and date are shown', x.from === 'cache' && x.reason === reason && x.at === 111 && x.fragments.length === 1, x);
}
x = await F.load('2', io(ok, '')); T('no code: cache is not returned', x.from === 'none' && !x.fragments.length);
x = await F.load('2', io(ng(429, 'locked'))); T('locked out: not shown, not deleted', x.from === 'none' && st.m.has('aikatsu_fragments_v1:2'));
x = await F.load('2', io(h => h['X-Owner-Key'] ? ok : ng(401, 'bad_code'), 'c', 'o')); T('owner key still works when the code is revoked', x.from === 'net' && x.fragments.length === 1);
x = await F.load('2', io(ng(401, 'bad_code')));
T('revoked: nothing returned, every edition deleted', x.from === 'none' && x.reason === 'auth' && !x.fragments.length && !st.m.has('aikatsu_fragments_v1:2') && !st.m.has('aikatsu_fragments_v1:1'));
T('revoked: other data untouched', st.getItem('other') === '1');
x = await F.load('2', io(null)); T('revoked then offline: nothing to show', x.from === 'none' && !x.fragments.length);

// 既知配列の判定(index.html の実物の関数)と、同じ結果になることの確認
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const i0 = html.indexOf('const arrays=') + 13, arrays = JSON.parse(html.slice(i0, html.indexOf(';\n', i0)));
const fn = (from, to) => html.slice(html.indexOf(from), html.indexOf(to));
const ex = new Function(fn('function matchSlot', 'function nextRare') + fn('function partialBest', 'function partTh') + 'return {bestMatch,partialBest}')();
let seed = 7; const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
let diff = 0, count = 0; const seen = { cont: 0, ord: 0, part: 0, none: 0 };
for (const slots of Object.values(arrays)) {
  const conv = { len: 100, cyclic: true, slots: slots.map(s => s.options.map(o => [o.id, 0, 1])) };
  const known = slots.map(s => ({ options: s.options.map(o => ({ id: o.id, name: String(o.id) })) }));
  for (let k = 0; k < 150; k++) {
    const n = 1 + rnd(6), start = rnd(100), step = k % 3 === 0 ? 4 : 1, ids = [];
    for (let j = 0, p = start; j < n; j++, p += 1 + rnd(step)) { const o = slots[p % 100].options; ids.push(o.length && !(k % 3 === 1 && rnd(3) === 0) ? o[rnd(o.length)].id : 1 + rnd(85)); }
    const h = ids.map(id => ({ id, name: String(id) }));
    const bm = ex.bestMatch(known, h), pm = bm ? null : ex.partialBest(known, h);
    const want = bm ? [bm.gaps ? 'ord' : 'cont', bm.gaps, bm.last, n] : pm && pm.matched === n ? ['cont', 0, pm.last, n] : pm && pm.matched >= 2 && pm.matched * 100 >= 60 * n ? ['part', 0, pm.last, pm.matched] : null;
    const g = F.judge(conv, h, 60), got = g ? [g.kind, g.gaps, g.last, g.matched] : null;
    count++; seen[want ? want[0] : 'none']++;
    if (JSON.stringify(want) !== JSON.stringify(got)) { if (!diff++) console.log(ids, want, got); }
  }
}
T(`same result as the existing functions (${count} cases ${JSON.stringify(seen)})`, diff === 0, diff);

// API: 同じ枠の候補が多くても、切り詰めずに返る
const mig = n => fs.readFileSync(new URL('../migrations/' + n, import.meta.url), 'utf8');
const sql = new DatabaseSync(':memory:');
['0001_init.sql', '0002_triggers.sql', '0003_withdrawals.sql', '0005_promo_cards.sql', '0006_aggregation.sql', '0007_agg_pool.sql'].forEach(f => sql.exec(mig(f)));
const mk = (q, p = []) => ({ bind: (...a) => mk(q, a), first: async () => sql.prepare(q).get(...p) ?? null, all: async () => ({ results: sql.prepare(q).all(...p).map(o => ({ ...o })) }), run: async () => ({ meta: { changes: Number(sql.prepare(q).run(...p).changes) } }), _run: () => sql.prepare(q).run(...p) });
const env = { DB: { prepare: q => mk(q), batch: async a => { a.forEach(s => s._run()); return []; } }, CODE_PEPPER: 'p', OWNER_KEY: 'o', ASSETS: { fetch: async () => new Response(html) } };
const bg = [];
const call = async (method, path, h = {}, body) => (await worker.fetch(new Request('https://x.test' + path, { method, headers: { 'CF-Connecting-IP': '1.1.1.1', ...h }, body: body && JSON.stringify(body) }), env, { waitUntil: p => bg.push(p) })).json();
const code = (await call('POST', '/api/admin/users', { 'X-Owner-Key': 'o' }, { label: 'u' })).code;
for (let v = 0; v < 9; v++) {
  const cards = [...Array(12)].map((_, i) => ({ n: i === 5 ? 501 + v : 201 + i, s: 0 }));
  await call('POST', '/api/submissions', { 'X-Access-Code': code }, { edition: '2', side: 'left', status: 'submitted', cards, gaps: Array(11).fill('c') });
  await Promise.all(bg.splice(0));
}
for (let i = 0; i < 20; i++) await call('POST', '/api/admin/agg/run', { 'X-Owner-Key': 'o' }, { steps: 5 });
const api = await call('GET', '/api/fragments?edition=2&min_len=1', { 'X-Access-Code': code });
const s5 = api.fragments[0]?.slots[5] || [];
T('API returns all 9 candidates of a slot', api.fragments.length === 1 && s5.length === 9, s5.length);
T('the 9th candidate can be matched', F.judge(api.fragments[0], [card(205), card(509), card(207)], 60)?.kind === 'cont');

// 認証: オーナーキーは読み取りだけ。鍵が無い・違うときは読めず、利用者は管理の操作ができない
const st_ = async (method, path, h = {}) => (await worker.fetch(new Request('https://x.test' + path, { method, headers: { 'CF-Connecting-IP': '2.2.2.2', ...h } }), env, { waitUntil() {} })).status;
const Q = '/api/fragments?edition=2';
T('owner key can read fragments', await st_('GET', Q, { 'X-Owner-Key': 'o' }) === 200);
T('no credential is refused', await st_('GET', Q) === 401);
T('wrong owner key is refused', await st_('GET', Q, { 'X-Owner-Key': 'x' }) === 401);
T('owner key does not open other methods', await st_('POST', Q, { 'X-Owner-Key': 'o' }) === 401);
T('user code cannot use admin API', await st_('GET', '/api/admin/agg', { 'X-Access-Code': code }) === 401);

// 失効と投稿データの削除は別の操作
const subs = () => sql.prepare('SELECT COUNT(*) c FROM submissions').get().c;
const before = subs();
const uid = sql.prepare('SELECT id FROM users').get().id;
await call('POST', '/api/admin/users/' + uid + '/revoke', { 'X-Owner-Key': 'o' }, {});
for (let i = 0; i < 5; i++) await call('POST', '/api/admin/agg/run', { 'X-Owner-Key': 'o' }, { steps: 5 });
T('revoke keeps the submissions', before === 9 && subs() === 9, [before, subs()]);
T('revoked code cannot read', await st_('GET', Q, { 'X-Access-Code': code }) === 401);
const own = await call('GET', Q + '&min_len=1', { 'X-Owner-Key': 'o' });
T('owner still reads the same fragments', own.fragments.length === 1 && own.fragments[0].slots[5].length === 9);
const sid = sql.prepare('SELECT id FROM submissions LIMIT 1').get().id;
await call('DELETE', '/api/admin/submissions/' + sid, { 'X-Owner-Key': 'o' });
T('owner can delete one submission by hand', subs() === 8, subs());
T('deleting one marks the edition for rebuild', sql.prepare("SELECT needs_rebuild n FROM agg_pool_state WHERE edition_id='2'").get().n === 1);

// 便D-1: 元データ由来の候補(件数0)も、報告された候補と同じ扱いで一致する(第2弾パラレル枠の複数候補)
{
  const ids = [...Array(10)].map((_, i) => 101 + i);
  const PF = { id: 'p', status: 'confirmed', len: 10, cyclic: true, slots: ids.map((x, i) => i === 4 ? [[42, 1, 3], [43, 1, 0], [44, 1, 0], [45, 1, 0]] : [[x, 0, 3]]) };
  for (const n of [42, 43, 44, 45]) { const rr = run(PF, [card(103), card(104), card(n, true)]); T('parallel candidate ' + n + ' matches (count 0 too)', rr.cont.length === 1 && rr.cont[0].last === 4, kinds(rr)); }
  T('non-parallel same number does not match', kinds(run(PF, [card(103), card(104), card(43, false)], 100)) === '0,0,0');
  T('other number in the parallel slot does not match', kinds(run(PF, [card(103), card(104), card(46, true)], 100)) === '0,0,0');
}

console.log(fails ? 'FAILED ' + fails : 'ALL OK');
process.exit(fails ? 1 : 0);
