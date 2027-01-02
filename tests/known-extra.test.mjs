// 便D-1: 既知データ(agg_known_extra)の重ね合わせテスト。元の集計のWorker統合テスト。疑似D1(node:sqlite)。実行: node --no-warnings tests/known-extra.test.mjs (Node 22以上)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../worker.js';
const mig = n => fs.readFileSync(new URL('../migrations/' + n, import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
function mkEnv(withAgg, legacyOnly, withExtra) { // withAgg=false: 0006も0007も未実行 / legacyOnly=true: 0006まで(0007の前の状態)
  const sql = new DatabaseSync(':memory:');
  ['0001_init.sql', '0002_triggers.sql', '0003_withdrawals.sql', '0005_promo_cards.sql'].forEach(f => sql.exec(mig(f)));
  if (withAgg || legacyOnly) { sql.exec(mig('0006_aggregation.sql')); sql.exec(mig('0006_aggregation.sql')); } // 2回実行しても壊れない
  if (withAgg) { sql.exec(mig('0007_agg_pool.sql')); sql.exec(mig('0007_agg_pool.sql')); } // 0007も2回実行しても壊れない
  if (withExtra) { sql.exec(mig('0008_known_extra.sql')); sql.exec(mig('0008_known_extra.sql')); } // 2回実行しても壊れない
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
import { applyExtras } from '../worker.js';

// ---- 1. 純粋関数 ----
{
  const mkSlots = () => { const a = []; for (let i = 0; i < 100; i++) a.push({ k: { [(101 + i)]: 3 }, t: 3, s: ['a'] }); return a; };
  const ex = [42, 43, 44, 45].map(id => ({ array_no: 1, slot_no: 96, card_id: id, star: 1 }));
  const A = mkSlots(); A[95] = { k: { '42*': 2 }, t: 2, s: ['a'] };           // 配列1(No.96に42P)
  const B = mkSlots(); B[21] = { k: { '43*': 1 }, t: 1, s: ['b'] };           // 配列6(No.22に43P。同じキーが別の枠に入っている)
  const out = applyExtras([{ id: 'A', slots: A }, { id: 'B', slots: B }], ex);
  T('extras: adds missing candidates to the matching array', out.has('A') && Object.keys(out.get('A')[95].k).sort().join() === '42*,43*,44*,45*' && out.get('A')[95].k['43*'] === 0 && out.get('A')[95].k['42*'] === 2, out.get('A') && out.get('A')[95].k);
  T('extras: original slots not mutated', Object.keys(A[95].k).join() === '42*');
  T('extras: array with the same key in another slot (22) is NOT touched', !out.has('B'), [...out.keys()]);
  const C = mkSlots(); C[10] = { k: { '43*': 1 }, t: 1, s: [] };               // 起点がずれた1つだけの配列は、足す先になる
  T('extras: rotated lone array still matched', applyExtras([{ id: 'C', slots: C }], ex).has('C'));
  T('extras: two ambiguous arrays (none at slot_no) -> nothing added', applyExtras([{ id: 'C', slots: C }, { id: 'D', slots: (() => { const d = mkSlots(); d[11] = { k: { '44*': 1 }, t: 1, s: [] }; return d; })() }], ex).size === 0);
  T('extras: empty / null safe', applyExtras([{ id: 'A', slots: A }], []).size === 0 && applyExtras(null, ex).size === 0);
}

// ---- 2. Worker経由(0008あり) ----
{
  const { sql, env } = mkEnv(true, false, true), call = mkCall(env);
  T('0008 seeds 14 rows', sql.prepare('SELECT COUNT(*) c FROM agg_known_extra').get().c === 14);
  let r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U1' } }); const c1 = r.j.code;
  r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U2' } }); const c2 = r.j.code;
  const ARR = []; for (let i = 0; i < 100; i++) ARR.push({ n: 101 + i, s: 0 }); ARR[95] = { n: 42, s: 1 };
  const mk = (start, len) => { const cards = []; for (let j = 0; j < len; j++) cards.push({ ...ARR[(start + j) % 100] }); return { cards, gaps: cards.slice(1).map(() => 'c') }; };
  let n = 0; const starts = []; for (let s = 0; s < 100; s += 6) starts.push([s, 20]); for (let s = 2; s < 100; s += 8) starts.push([s, 22]);
  for (const [s, l] of starts) { const x = await call('POST', '/api/submissions', { code: n++ % 2 ? c1 : c2, body: { edition: '2', side: 'left', status: 'submitted', ...mk(s, l) } }); if (x.s !== 201) console.log('post fail', JSON.stringify(x)); }
  await Promise.all(bg.splice(0));
  for (let i = 0; i < 60; i++) { const x = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!x.j.results[0].ran) break; }
  const stored = () => sql.prepare("SELECT data FROM agg_pool_items WHERE kind='asm'").all().map(x => x.data).join('|');
  const raw0 = stored();
  r = await call('GET', '/api/fragments?edition=2', { code: c1 });
  const f = r.j.fragments[0], slot = f.slots[95];
  T('fragments: slot 96 has 4 candidates (42 reported + 43,44,45 from source data)', f.len === 100 && slot.length === 4 && slot.map(x => x[0]).sort().join() === '42,43,44,45' && slot.every(x => x[1] === 1), slot);
  T('fragments: reported first (count>0), source-data candidates count 0', slot[0][0] === 42 && slot[0][2] > 0 && slot.slice(1).every(x => x[2] === 0), slot);
  T('fragments: other slots untouched', f.slots[0].length === 1 && f.slots[94].length === 1, f.slots[94]);
  const aid = (await call('GET', '/api/admin/agg', { owner: O })).j.states.find(s => s.edition === '2').assemblies[0].id;
  r = await call('GET', '/api/admin/agg/items/' + aid, { owner: O });
  T('admin detail: slot 96 shows 4 candidates', Object.keys(r.j.item.slots[95].k).length === 4 && r.j.item.slots[95].k['44*'] === 0, r.j.item.slots[95].k);
  T('stored aggregation not rewritten by reads', stored() === raw0);
  // 管理者操作(仮確定→取り消し)や作り直しのあとも、足した候補が保存データに混ざらず、表示には出続ける
  await call('POST', '/api/admin/agg/items/' + aid + '/state', { owner: O, body: { admin_state: 'provisional' } });
  T('admin op does not persist extras', !/44\*/.test(stored()));
  sql.prepare("UPDATE agg_pool_state SET needs_rebuild=1 WHERE edition_id='2'").run();
  for (let i = 0; i < 80; i++) { await Promise.all(bg.splice(0)); const x = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!x.j.results[0].ran) break; }
  r = await call('GET', '/api/fragments?edition=2', { code: c1 });
  const par = fr => fr.slots.find(s => s.some(x => x[1] === 1)); // 作り直しで起点が変わっても、パラレル枠を探す
  T('after rebuild: extras still shown', r.j.fragments.length === 1 && par(r.j.fragments[0]).length === 4, r.j.fragments.map(par));
  // 行を足すだけで反映(今後の既知データ)
  sql.prepare("INSERT INTO agg_known_extra (edition_id,array_no,slot_no,card_id,star,source) VALUES ('2',1,96,99,1,'test')").run();
  r = await call('GET', '/api/fragments?edition=2', { code: c1 });
  T('adding a row is enough', par(r.j.fragments[0]).length === 5, par(r.j.fragments[0]));
  r = await call('GET', '/api/fragments?edition=1', { code: c1 }); T('other edition unaffected', r.s === 200 && r.j.fragments.length === 0);
}
// ---- 3. 0008未実行でも止まらない ----
{
  const { env } = mkEnv(true), call = mkCall(env);
  let r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U' } });
  r = await call('GET', '/api/fragments?edition=2', { code: r.j.code }); T('no 0008: fragments still ok', r.s === 200 && r.j.fragments.length === 0, r);
}
// ---- 第1弾の追加分(管理画面から) ----
{
  const { env } = mkEnv(true, false, true), call = mkCall(env), body = { edition: '1', no: 7, slot: 3, card: 18, star: 0 };
  let r = await call('POST', '/api/admin/known-extra', { body }); T('admin add needs owner key', r.s === 401 || r.s === 403, r);
  r = await call('POST', '/api/admin/known-extra', { owner: O, body }); T('admin add', r.s === 200, r);
  r = await call('GET', '/api/known-extra?edition=1', { owner: O }); T('added item served', r.j.items.length === 1 && r.j.items[0].card_id === 18, r.j);
  r = await call('DELETE', '/api/admin/known-extra', { owner: O, body }); r = await call('GET', '/api/known-extra?edition=1', { owner: O }); T('undo removes it', r.j.items.length === 0, r.j);
}

console.log(fails ? 'FAILED ' + fails : 'ALL OK');
process.exit(fails ? 1 : 0);
