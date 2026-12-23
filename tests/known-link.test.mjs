// 便D-2: 既知配列への紐づけ(agg_known_link)のテスト。疑似D1(node:sqlite)。実行: node --no-warnings tests/known-link.test.mjs (Node 22以上)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../worker.js';
const mig = n => fs.readFileSync(new URL('../migrations/' + n, import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
function mkEnv(withAgg, legacyOnly, withExtra, withLink) { // withAgg=false: 0006も0007も未実行 / legacyOnly=true: 0006まで(0007の前の状態)
  const sql = new DatabaseSync(':memory:');
  ['0001_init.sql', '0002_triggers.sql', '0003_withdrawals.sql', '0005_promo_cards.sql'].forEach(f => sql.exec(mig(f)));
  if (withAgg || legacyOnly) { sql.exec(mig('0006_aggregation.sql')); sql.exec(mig('0006_aggregation.sql')); } // 2回実行しても壊れない
  if (withAgg) { sql.exec(mig('0007_agg_pool.sql')); sql.exec(mig('0007_agg_pool.sql')); } // 0007も2回実行しても壊れない
  if (withExtra) { sql.exec(mig('0008_known_extra.sql')); sql.exec(mig('0008_known_extra.sql')); } // 2回実行しても壊れない
  if (withLink) { sql.exec(mig('0009_known_link.sql')); sql.exec(mig('0009_known_link.sql')); } // 2回実行しても壊れない
  sql.exec('PRAGMA foreign_keys=ON');
  const mk = (q, params = []) => ({ bind: (...p) => mk(q, p), first: async () => { const r = sql.prepare(q).get(...params); return r ? { ...r } : null; }, all: async () => ({ results: sql.prepare(q).all(...params).map(r => ({ ...r })) }), run: async () => { const r = sql.prepare(q).run(...params); return { meta: { changes: Number(r.changes) } }; }, _run: () => sql.prepare(q).run(...params) });
  const DB = { prepare: q => mk(q), batch: async a => { sql.exec('BEGIN'); try { a.forEach(s => s._run()); sql.exec('COMMIT'); } catch (e) { sql.exec('ROLLBACK'); throw e; } return []; } };
  return { sql, env: { DB, CODE_PEPPER: 'pepper', OWNER_KEY: 'owner-secret', ASSETS: { fetch: async () => new Response(indexHtml) } } };
}
const bg = [];
let fails = 0; const T = (n, c, i) => { if (!c) { fails++; console.log('NG', n, JSON.stringify(i || '')); } else console.log('ok', n); };
const mkCall = env => async (method, path, { code, owner, body } = {}) => {
  const h = { 'CF-Connecting-IP': '1.1.1.1' }; if (code) h['X-Access-Code'] = code; if (owner) h['X-Owner-Key'] = owner;
  const r = await worker.fetch(new Request('https://x.test' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil(p) { bg.push(p); } });
  let j = null; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const O = 'owner-secret';
import { sigOf, autoLink } from '../worker.js';
import { newAsm, buildKnown } from '../agg.js';


// ---- 1. 自動(第1弾の既知配列との突き合わせ。純粋関数) ----
{
  const mk = (base, o = {}) => { const a = newAsm('t'); a.cyclic = !!o.cyc; a.slots = Array.from({ length: o.len || 100 }, (_, i) => ({ k: { [(base + i)]: 2 }, t: 2, s: [] })); return a; };
  const arrays = {}; for (let n = 1; n <= 12; n++) arrays[n] = Array.from({ length: 100 }, (_, i) => ({ options: [{ id: n * 1000 + i, star: false }] }));
  const known = buildKnown(arrays);
  const a5 = mk(5000, { len: 30 });
  let r = autoLink(known, a5); T('auto: continuous match -> array 5', r && r.no === 5 && r.source === 'auto' && r.kind === 'cont', r);
  T('auto: no match -> null', autoLink(known, mk(90000, { len: 30 })) === null);
  T('auto: too short -> null', autoLink(known, mk(5000, { len: 2 })) === null);
  const dup = { ...arrays, 7: arrays[5] }; T('auto: ambiguous (two arrays equal) -> null', autoLink(buildKnown(dup), a5) === null);
}

// ---- 2. Worker経由 ----
{
  const { sql, env } = mkEnv(true, false, false, true), call = mkCall(env);
  const rows = sql.prepare('SELECT array_no,source FROM agg_known_link ORDER BY array_no').all();
  T('0009 seeds 12 fixed rows for edition 2 (idempotent)', rows.length === 12 && rows.every((x, i) => x.array_no === i + 1 && x.source === 'fixed'), rows.length);
  sql.exec('DELETE FROM agg_known_link'); // 本物の指紋は使わず、下で作る配列の指紋を入れる
  let r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U1' } }); const c1 = r.j.code;
  const X = [...Array(100)].map((_, i) => ({ n: 101 + i, s: 0 })), Y = [...Array(100)].map((_, i) => ({ n: 301 + i, s: 0 }));
  for (const arr of [X, Y]) { const x = await call('POST', '/api/submissions', { code: c1, body: { edition: '2', side: 'left', status: 'submitted', cards: arr.map(c => ({ ...c })), gaps: arr.slice(1).map(() => 'c') } }); if (x.s !== 201) console.log('post fail', JSON.stringify(x)); }
  await Promise.all(bg.splice(0));
  for (let i = 0; i < 60; i++) { const x = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!x.j.results[0].ran) break; }
  const list = async () => (await call('GET', '/api/admin/agg', { owner: O })).j.states.find(s => s.edition === '2').assemblies;
  const find = async first => (await list()).find(a => a.top && true && a.id && a.first === first);
  let asm = await list(); T('two arrays built', asm.length === 2 && asm.every(a => a.link === null), asm.map(a => a.link));
  // どちらがXか: 詳細のカードで判定
  const which = async id => { const d = (await call('GET', '/api/admin/agg/items/' + id, { owner: O })).j.item; return Object.keys(d.slots[0].k)[0] < 300 ? 'X' : 'Y'; };
  const ids = {}; for (const a of asm) ids[await which(a.id)] = a.id;
  // 固定(第2弾の配列③としてXを登録)
  const asmX = newAsm('x'); asmX.cyclic = true; asmX.slots = X.map(c => ({ k: { [String(c.n)]: 1 }, t: 1, s: [] }));
  sql.prepare("INSERT INTO agg_known_link (id,edition_id,array_no,source,sig) VALUES ('f3','2',3,'fixed',?)").run(JSON.stringify(sigOf(asmX)));
  asm = await list(); const lx = asm.find(a => a.id === ids.X).link, ly = asm.find(a => a.id === ids.Y).link;
  T('fixed link shows on X only', lx && lx.no === 3 && lx.source === 'fixed' && ly === null, { lx, ly });
  r = await call('GET', '/api/admin/agg/items/' + ids.X, { owner: O }); T('detail has the link', r.j.item.link && r.j.item.link.no === 3, r.j.item.link);
  r = await call('GET', '/api/fragments?edition=2&min_len=1', { code: c1 }); // 便D-3: 100枠そろった配列には、既知配列の番号(no)が付く(利用者向けAPI)
  { const fx = r.j.fragments.find(f => f.slots[0].some(o => o[0] === 101)), fy = r.j.fragments.find(f => f.slots[0].some(o => o[0] === 301));
    T('fragments API: linked array has no=3, unlinked has none', fx && fx.no === 3 && fy && fy.no === undefined, [fx && fx.no, fy && fy.no]); }
  // 手動で入れ替え
  r = await call('POST', '/api/admin/agg/items/' + ids.X + '/link', { owner: O, body: { array_no: 5 } });
  T('manual link replaces fixed', r.s === 200 && r.j.item.link.no === 5 && r.j.item.link.source === 'manual', r.j);
  T('only one row for X after replace', sql.prepare("SELECT COUNT(*) c FROM agg_known_link").get().c === 1);
  r = await call('POST', '/api/admin/agg/items/' + ids.Y + '/link', { owner: O, body: { array_no: 0 } });
  T('"no link" is a manual choice', r.j.item.link.no === 0 && r.j.item.link.source === 'manual', r.j);
  // 作り直しのあとも残る
  sql.prepare("UPDATE agg_pool_state SET needs_rebuild=1 WHERE edition_id='2'").run();
  for (let i = 0; i < 80; i++) { await Promise.all(bg.splice(0)); const x = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!x.j.results[0].ran) break; }
  asm = await list(); const byFirst = {}; for (const a of asm) byFirst[await which(a.id)] = a.link;
  T('manual links survive a rebuild (new ids)', asm.length === 2 && byFirst.X && byFirst.X.no === 5 && byFirst.Y && byFirst.Y.no === 0, byFirst);
  // 外す
  const nx = asm.find(a => a.link && a.link.no === 5).id;
  r = await call('POST', '/api/admin/agg/items/' + nx + '/link', { owner: O, body: { array_no: null } });
  T('removing the manual link clears the label', r.s === 200 && r.j.item.link === null, r.j);
  // 入力チェック・権限
  r = await call('POST', '/api/admin/agg/items/' + nx + '/link', { owner: O, body: { array_no: 13 } }); T('array_no 13 rejected', r.s === 400, r);
  r = await call('POST', '/api/admin/agg/items/' + nx + '/link', { owner: O, body: { array_no: 'a' } }); T('array_no string rejected', r.s === 400, r);
  r = await call('POST', '/api/admin/agg/items/' + nx + '/link', { body: { array_no: 1 } }); T('no owner key -> 401', r.s === 401, r.s);
  r = await call('POST', '/api/admin/agg/items/' + nx + '/link', { owner: 'wrong', body: { array_no: 1 } }); T('wrong owner key -> 401', r.s === 401, r.s);
  r = await call('POST', '/api/admin/agg/items/zzz/link', { owner: O, body: { array_no: 1 } }); T('unknown item 404', r.s === 404, r.s);
  // 利用者向けAPIには出ない
  r = await call('GET', '/api/fragments?edition=2', { code: c1 }); T('link detail (source etc.) not exposed to users', !JSON.stringify(r.j).includes('"link"') && !JSON.stringify(r.j).includes('source'));
}
// ---- 2b. 表示(aggview.js) ----
{
  const { createRequire } = await import('node:module'); const AV = createRequire(import.meta.url)('../public/aggview.js');
  T('label: edition 1 auto renumbered', AV.chips({ edition: '1', status: 'fragment', link: { no: 5, source: 'auto' } }).includes('配列⑫ 自動'));
  T('label: edition 2 fixed renumbered', AV.chips({ edition: '2', status: 'confirmed', link: { no: 3, source: 'fixed' } }).includes('配列⑨ 固定'));
  T('label: manual "no link"', AV.chips({ edition: '1', status: 'fragment', link: { no: 0, source: 'manual' } }).includes('紐づけなし 手動'));
  T('dispNo: edition1 map', [4,1,8,6,9,12,2,10,3,11,7,5].map(n=>AV.dispNo('1',n)).join(',')==='1,2,3,4,5,6,7,8,9,10,11,12');
  T('dispNo: edition2 map', [7,6,9,2,11,4,5,12,3,8,10,1].map(n=>AV.dispNo('2',n)).join(',')==='1,2,3,4,5,6,7,8,9,10,11,12');
  T('dispNo: unknown edition/no unchanged', AV.dispNo('3',5)===5 && AV.dispNo('1',0)===0);
  { const dh=AV.detailHtml({edition:'2',length:100,cyclic:true,status:'provisional',admin_state:null,anomaly:[],min_support:2,runs:1,contra:0,link:{no:1,source:'fixed'},slots:[]},{ed:{2:'第2弾'},params:{}});
    const opts=[...dh.matchAll(/<option value="(\d+)"( selected)?>(配列.)<\/option>/g)].map(m=>[m[1],m[3],!!m[2]]);
    T('link select: new-number order, internal values, selected kept', opts.map(o=>o[2]?'*'+o[0]+o[1]:o[0]+o[1]).join(' ')==='7配列① 6配列② 9配列③ 2配列④ 11配列⑤ 4配列⑥ 5配列⑦ 12配列⑧ 3配列⑨ 8配列⑩ 10配列⑪ *1配列⑫', opts); }
  { const kh=AV.knownHtml({edition:'1',known:[{no:'5',runs:1,diffs:{}},{no:'4',runs:1,diffs:{}}]},{});
    T('knownHtml: renumbered labels sorted by new number', kh.indexOf('配列①')>=0 && kh.indexOf('配列①')<kh.indexOf('配列⑫'), kh); }
  T('label: none -> no chip', !AV.chips({ edition: '1', status: 'fragment', link: null }).includes('ag-chip l'));
}
// ---- 3. 0009未実行でも止まらない ----
{
  const { env } = mkEnv(true), call = mkCall(env);
  const r = await call('GET', '/api/admin/agg', { owner: O }); T('no 0009: list still ok', r.s === 200 && r.j.ready === true, r.s);
}
console.log(fails ? 'FAILED ' + fails : 'ALL OK');
process.exit(fails ? 1 : 0);
