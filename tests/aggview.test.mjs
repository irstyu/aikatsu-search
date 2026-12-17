// 便C-2: 管理画面「集計・復元」と収集状況ページの確認。実際のWorkerの返り値を、表示部品・画面の操作処理に流す。実行: node --no-warnings tests/aggview.test.mjs (Node 22以上)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import worker from '../worker.js';
const mig = n => fs.readFileSync(new URL('../migrations/' + n, import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
function mkEnv(withAgg) {
  const sql = new DatabaseSync(':memory:');
  ['0001_init.sql', '0002_triggers.sql', '0003_withdrawals.sql', '0005_promo_cards.sql'].forEach(f => sql.exec(mig(f)));
  if (withAgg) { sql.exec(mig('0006_aggregation.sql')); sql.exec(mig('0007_agg_pool.sql')); sql.exec(mig('0007_agg_pool.sql')); } // 0007は2回実行しても壊れない
  sql.exec('PRAGMA foreign_keys=ON');
  const mk = (q, params = []) => ({ bind: (...p) => mk(q, p), first: async () => { const r = sql.prepare(q).get(...params); return r ? { ...r } : null; }, all: async () => ({ results: sql.prepare(q).all(...params).map(r => ({ ...r })) }), run: async () => { const r = sql.prepare(q).run(...params); return { meta: { changes: Number(r.changes) } }; }, _run: () => sql.prepare(q).run(...params) });
  const DB = { prepare: q => mk(q), batch: async a => { sql.exec('BEGIN'); try { a.forEach(s => s._run()); sql.exec('COMMIT'); } catch (e) { sql.exec('ROLLBACK'); throw e; } return []; } };
  return { sql, env: { DB, CODE_PEPPER: 'pepper', OWNER_KEY: 'owner-secret', ASSETS: { fetch: async () => new Response(indexHtml) } } };
}
const bg = []; // 提出時の小さな処理(waitUntil)。テストでは完了を待てるように集めておく
let fails = 0; const T = (n, c, i) => { if (!c) { fails++; console.log('NG', n, JSON.stringify(i || '')); } else console.log('ok', n); };
const mkCall = env => async (method, path, { code, owner, body } = {}) => {
  const h = { 'CF-Connecting-IP': '1.1.1.1' }; if (code) h['X-Access-Code'] = code; if (owner) h['X-Owner-Key'] = owner;
  const r = await worker.fetch(new Request('https://x.test' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil(p) { bg.push(p); } });
  let j = null; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const O = 'owner-secret';

const AggView = createRequire(import.meta.url)('../public/aggview.js');
const pub = f => fs.readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

const { sql, env } = mkEnv(true), call = mkCall(env);
let r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U1' } }); const c1 = r.j.code;
r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U2' } }); const c2 = r.j.code;
let np = 0;
async function post(ed, side, cards) {
  const body = { edition: ed, side, status: 'submitted', cards, gaps: cards.slice(1).map(() => 'c') };
  let x = await call('POST', '/api/submissions', { code: np++ % 2 ? c1 : c2, body });
  if (x.s !== 201) { sql.exec("UPDATE editions SET accepting=1"); x = await call('POST', '/api/submissions', { code: np % 2 ? c1 : c2, body }); }
  if (x.s !== 201) console.log('post fail', ed, side, JSON.stringify(x));
  return x;
}
async function drain() { await Promise.all(bg.splice(0)); for (let i = 0; i < 80; i++) { const x = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!x.j.results[0].ran) return i; } return -1; }

// ---- データ作り ----
// 第2弾・左: 100枠(カード101〜200)が、重なる投稿でそろう → 自動確定
const ARR = []; for (let i = 0; i < 100; i++) ARR.push({ n: 101 + i, s: i === 39 ? 1 : 0 });
const seg = (s, l) => { const a = []; for (let j = 0; j < l; j++) a.push({ ...ARR[(s + j) % 100] }); return a; };
const starts = []; for (let s = 0; s < 100; s += 6) starts.push([s, 20]); for (let s = 2; s < 100; s += 8) starts.push([s, 22]);
for (const [s, l] of starts) await post('2', 'left', seg(s, l));
// 第2弾・右: 15枠目だけ毎回ちがうカード(8種) → 「候補が多すぎる」=要確認(左の配列とは重ならないカードにして、同じプールの中でも別の断片になるようにする)
for (let i = 0; i < 8; i++) { const a = []; for (let j = 0; j < 30; j++) a.push({ n: 301 + j, s: 0 }); a[15] = { n: 400 + i, s: 0 }; await post('2', 'right', a); }
// 第1弾・左: 既知の配列10の40〜49枠。6枚目だけ既知の候補に無いカード → 部分一致の「差分」(同じ報告を2件)
const known = JSON.parse(indexHtml.slice(indexHtml.indexOf('const arrays=') + 13, indexHtml.indexOf(';\n', indexHtml.indexOf('const arrays='))));
const k10 = known['10'].slice(39, 49).map(s => ({ n: s.options[0].id, s: s.options[0].star ? 1 : 0 }));
const odd = 90; if (known['10'][44].options.some(o => o.id === odd)) throw new Error('test data: pick another id');
for (let i = 0; i < 2; i++) { const a = k10.map(c => ({ ...c })); a[5] = { n: odd, s: 0 }; await post('1', 'left', a); }
const dsteps = await drain(); T('drained', dsteps >= 0, dsteps);

const ov = (await call('GET', '/api/admin/agg', { owner: O })).j;
const stL = ov.states.find(s => s.edition === '2'), st1 = ov.states.find(s => s.edition === '1'); // 左右は区別せず、弾ごとに1つのプール
const aL = stL.assemblies.find(a => a.length === 100), aR = stL.assemblies.find(a => a.needs_review), stR = { ...stL, assemblies: [aR] }, stLonly = { ...stL, assemblies: [aL] };
T('data: left confirmed (same pool as right)', stL.assemblies.length === 2 && aL.status === 'confirmed' && ov.states.every(s => s.side === undefined), stL.assemblies.map(a => [a.length, a.status]));
T('data: right needs review', aR && aR.needs_review === true && aR.anomaly.includes('many_options'), stL.assemblies.map(a => [a.length, a.anomaly, a.needs_review]));
T('data: ed1 known diffs', st1.known.length === 1 && st1.known[0].no === '10' && Object.values(st1.known[0].diffs).includes(2), st1.known);

// ---- 表示部品 ----
const ctx = { ed: { 1: '第1弾', 2: '第2弾' }, nm: (ed, k) => 'E' + ed + '-' + parseInt(k, 10) + (/\*$/.test(k) ? '★' : '') + ' テスト名', params: ov.params };
T('jst converts UTC to Japan time', AggView.jst('2026-12-10 00:30:00') === '12/10 09:30' && AggView.jst(null) === '-', AggView.jst('2026-12-10 00:30:00'));
T('escape', AggView.E('<b>"&\'') === '&lt;b&gt;&quot;&amp;&#39;');
const wh = AggView.warnHtml(ov.states, ctx);
T('warn lists review items on top', wh.includes('要確認 1件') && wh.includes('data-id="' + aR.id + '"') && wh.includes('第2弾') && !wh.includes('・右') && !wh.includes('・左') && wh.includes('候補のカードの種類が多すぎる'), wh.slice(0, 300));
T('warn is quiet when none', AggView.warnHtml([stLonly], ctx).includes('要確認の配列候補はありません'));
const cardL = AggView.stateCard(stLonly, ctx), cardR = AggView.stateCard(stR, ctx);
T('state card: confirmed chip + 100枠 + rebuild button', cardL.includes('自動確定') && cardL.includes('周回する100枠') && cardL.includes('data-rb="2"') && !cardL.includes('|left') && cardL.includes('処理済み ' + (starts.length + 8) + '件'), cardL.slice(0, 400));
T('state card: review row is marked', cardR.includes('ag-row rv') && cardR.includes('要確認') && cardR.includes('復元中'), cardR.slice(0, 400));
T('state card: stats text', cardL.includes('投稿 ' + (starts.length + 8) + '件'), AggView.statsText(stL.stats));
const kh = AggView.knownHtml(st1, ctx);
T('known evidence + diff hint', kh.includes('配列10') && kh.includes('★複数の報告') && kh.includes('E1-' + odd) && kh.includes('自動で書き換わることはありません'), kh.slice(0, 500));
T('summary text', AggView.summaryText(ov.states) === '自動確定 1 ・ 仮確定 0 ・ 復元中の断片 1 ・ 要確認 1', AggView.summaryText(ov.states));
const dL = (await call('GET', '/api/admin/agg/items/' + aL.id, { owner: O })).j.item, dR = (await call('GET', '/api/admin/agg/items/' + aR.id, { owner: O })).j.item;
const hL = AggView.detailHtml(dL, ctx), hR = AggView.detailHtml(dR, ctx);
T('detail: 100 slot rows', (hL.match(/class="ag-s[ "]/g) || []).length === 100, (hL.match(/class="ag-s[ "]/g) || []).length);
T('detail: weak slot shows other candidates', hR.includes('ag-s w') && hR.includes('他:') && hR.includes('E2-400'), hR.slice(0, 200));
T('detail: buttons by state', hL.includes('data-st="provisional"') && hL.includes('data-st="ack" disabled') && !hR.includes('data-st="ack" disabled') && hR.includes('data-st="confirmed" disabled') && hL.includes('data-st="confirmed">') && hR.includes('data-st="ack"') && hR.includes('data-st="provisional"'));
const ctxX = { ...ctx, nm: () => '<img src=x onerror=1>' };
T('detail: names are escaped', !AggView.detailHtml(dL, ctxX).includes('<img') && AggView.detailHtml(dL, ctxX).includes('&lt;img'));

// ---- 管理画面(manage.html)の操作処理を、疑似の画面で動かす ----
function fakeDom() {
  const els = {};
  const mk = id => {
    const e = { id, style: {}, innerHTML: '', textContent: '', value: '', checked: false, disabled: false, className: '', onclick: null, onchange: null, onkeydown: null,
      classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { (on === undefined ? !this._s.has(c) : on) ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
      querySelectorAll(sel) { const m = /\[(data-[a-z]+)\]/.exec(sel); if (!m) return []; const ck = sel + '|' + this.innerHTML; if (this._ck === ck) return this._btns; this._ck = ck; const out = [], re = new RegExp(m[1] + '="([^"]*)"', 'g'); let x; while ((x = re.exec(this.innerHTML))) { const v = x[1]; out.push({ getAttribute: () => v, onclick: null }); } this._btns = out; return out; },
      querySelector() { return null; }, closest() { return null; }, appendChild() {}, remove() {}, setAttribute() {}, getAttribute() { return null; }, addEventListener() {} };
    return e;
  };
  return { els, get: id => els[id] || (els[id] = mk(id)) };
}
const dom = fakeDom(), toasts = [];
const ownerApi = async (m, p, b) => { const x = await call(m, p, { owner: O, body: b }); if (x.s >= 400 || !x.j || x.j.ok === false) throw new Error(x.j && x.j.error ? x.j.error.message : 'err' + x.s); return x.j; };
const sandbox = { console, setTimeout, clearTimeout, Promise, JSON, Object, Array, String, Number, Math, Date, parseInt, encodeURIComponent, Set, Map, Error, Blob: function () {}, URL: { createObjectURL() { return ''; } },
  document: { getElementById: dom.get, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { appendChild() {} }, createElement: () => dom.get('_tmp') },
  location: { reload() {} }, confirm: () => true, alert() {}, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} },
  fetch: async () => ({ text: async () => indexHtml, json: async () => ({}) }),
  AK: { esc: AggView.E, api: (m, p, b) => ownerApi(m, p, b), ownerKey: () => O, setOwnerKey() {}, clearOwnerKey() {}, purpose: () => ({ title: '', text: '' }), code: () => c1 },
  FX: { run: async fn => fn(), toast: (t, k) => toasts.push([t, k]), swipe: async () => true },
  CardMaster: { load: async ed => ({ cards: ed === '2' ? ARR.map(c => ({ n: c.n, s: c.s, name: 'N' + c.n })) : [] }), no: (ed, n) => 'E' + ed + '-' + n, img: (ed, n, s) => 'e' + ed + '_' + (s ? 'p' : 'n') + '_' + n + '.webp' } };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(pub('aggview.js'), sandbox);
const manageHtml = pub('manage.html'), scripts = [...manageHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]), mainJs = scripts.find(s => s.includes('集計・復元(便C-2)'));
T('manage.html has the tab + panel + scripts', !!mainJs && manageHtml.includes('id="b5"') && manageHtml.includes('id="p5"') && manageHtml.includes('src="aggview.js"') && manageHtml.includes('src="cardmaster.js"'));
vm.runInContext(mainJs, sandbox);
await new Promise(res => setTimeout(res, 300)); // enter() の読み込みを待つ
const g = id => dom.get(id);
await g('b5').onclick(); await new Promise(res => setTimeout(res, 100));
T('tab: summary shown', g('agSum').textContent === '自動確定 1 ・ 仮確定 0 ・ 復元中の断片 1 ・ 要確認 1', g('agSum').textContent);
T('tab: warn + state cards rendered', g('agWarn').innerHTML.includes('要確認 1件') && g('agSt').innerHTML.includes('data-rb="2"') && g('agSt').innerHTML.includes('data-rb="1"'), g('agSt').innerHTML.slice(0, 200));
T('tab: tab switched', g('p5').style.display === '' && g('p1').style.display === 'none' && g('b5').className === 'on');
// 行をタップ → 詳細
const rid = aR.id;
await g('p5').onclick({ target: { closest: s => ['[data-rb]', '.ag-sel', '[data-selall]', '[data-bulk]'].includes(s) ? null : { getAttribute: () => rid } } });
await new Promise(res => setTimeout(res, 150)); // 詳細は非同期で開く
T('row tap opens detail overlay', g('ovc').classList.contains('show') && g('pn').innerHTML.includes('配列候補の詳細') && g('pn').innerHTML.includes('N401') === false && g('pn').innerHTML.includes('ag-slots'), g('pn').innerHTML.slice(0, 150));
// 確認済みにする
let btns = g('pn').querySelectorAll('[data-st]'); const ack = btns.find(b => b.getAttribute() === 'ack');
await ack.onclick();
let row = sql.prepare("SELECT admin_state,status FROM agg_pool_items WHERE id=?").get(rid);
T('ack button saves admin_state', row.admin_state === 'ack', row);
T('ack: no longer needs review', !AggView.warnHtml((await call('GET', '/api/admin/agg', { owner: O })).j.states, ctx).includes('要確認 '), 'still flagged');
btns = g('pn').querySelectorAll('[data-st]'); const clr = btns.find(b => b.getAttribute() === 'null'); await clr.onclick();
T('release button clears admin_state', sql.prepare("SELECT admin_state FROM agg_pool_items WHERE id=?").get(rid).admin_state === null);
btns = g('pn').querySelectorAll('[data-st]'); await btns.find(b => b.getAttribute() === 'provisional').onclick();
T('provisional button', sql.prepare("SELECT admin_state FROM agg_pool_items WHERE id=?").get(rid).admin_state === 'provisional');
await g('agDClose').onclick(); T('close hides overlay', !g('ovc').classList.contains('show'));
// 今すぐ再計算(未処理なし)
toasts.length = 0; await g('agRun').onclick(); T('run button: nothing pending', toasts.some(t => t[0].includes('未処理の投稿はありません')), toasts);
// 作り直す
await g('p5').onclick({ target: { closest: s => s === '[data-rb]' ? { getAttribute: () => '2' } : null } });
T('rebuild button flags the state', sql.prepare("SELECT needs_rebuild FROM agg_pool_state WHERE edition_id='2'").get().needs_rebuild === 1);
toasts.length = 0; await g('agRun').onclick(); T('run button: continues rebuild', toasts.some(t => t[0].includes('件を取り込みました')), toasts);

// ---- 収集状況ページ(collect.html) ----
const call2 = async (m, p) => { const x = await call(m, p, { code: c1 }); if (x.s >= 400) throw new Error('err' + x.s); return x.j; };
const collectJs = [...pub('collect.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('var E=AK.esc'));
async function runCollect() {
  const cdom = fakeDom();
  const csb = { console, setTimeout, Promise, JSON, Object, Array, Number, Math, parseInt, Error,
    document: { getElementById: cdom.get }, AK: { esc: AggView.E, api: call2, code: () => c1, purpose: () => ({ title: 'T', text: 'X' }) },
    fetch: async () => ({ text: async () => indexHtml }) };
  csb.window = csb; vm.createContext(csb);
  vm.runInContext(collectJs, csb); await new Promise(res => setTimeout(res, 300));
  return { st: cdom.get('st').innerHTML, cfm: String(cdom.get('cfm').textContent), txt: cdom.get('st').innerHTML.replace(/<[^>]+>/g, '|') };
}
// 仮確定を解除した状態: 第2弾は 自動確定1 + 復元中の断片1(要確認の右)
await ownerApi('POST', '/api/admin/agg/items/' + rid + '/state', { admin_state: null });
let cc = await runCollect(); const done = await call('GET', '/api/stats', { code: c1 });
T('collect: counts come from /api/stats agg', done.j.agg['2'].confirmed === 1 && done.j.agg['2'].fragments === 1 && done.j.agg['2'].provisional === 0, done.j.agg);
T('collect: big number = latest edition only', cc.cfm === '1', cc.cfm);
T('collect: ed2 shows confirmed + fragments', cc.st.includes('確定した配列: 1件 ・ 復元中の断片 1件'), cc.txt.slice(0, 400));
T('collect: confirmed non-latest edition shows 確定 N件 and hides the post count', cc.st.includes('確定 12件') && !cc.st.includes('投稿 0件') && cc.st.includes('投稿 38件'), cc.txt.slice(0, 300));
// 管理者が仮確定にした状態: 確定した配列に数える(うち仮確定 を出す)
await ownerApi('POST', '/api/admin/agg/items/' + rid + '/state', { admin_state: 'provisional' });
cc = await runCollect();
T('collect: provisional is counted and labelled', cc.cfm === '2' && cc.st.includes('確定した配列: 2件(うち仮確定 1件)') && !cc.st.includes('復元中の断片'), cc.txt.slice(0, 400));

console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
