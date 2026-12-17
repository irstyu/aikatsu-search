// 集計(便C)のWorker統合テスト。疑似D1(node:sqlite)。実行: node --no-warnings tests/agg-worker.test.mjs (Node 22以上)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../worker.js';
const mig = n => fs.readFileSync(new URL('../migrations/' + n, import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
function mkEnv(withAgg, legacyOnly) { // withAgg=false: 0006も0007も未実行 / legacyOnly=true: 0006まで(0007の前の状態)
  const sql = new DatabaseSync(':memory:');
  ['0001_init.sql', '0002_triggers.sql', '0003_withdrawals.sql', '0005_promo_cards.sql'].forEach(f => sql.exec(mig(f)));
  if (withAgg || legacyOnly) { sql.exec(mig('0006_aggregation.sql')); sql.exec(mig('0006_aggregation.sql')); } // 2回実行しても壊れない
  if (withAgg) { sql.exec(mig('0007_agg_pool.sql')); sql.exec(mig('0007_agg_pool.sql')); } // 0007も2回実行しても壊れない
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

// ---- 0. 準備前(0006・0007未実行)でも、他の機能は止まらない ----
{
  const { env } = mkEnv(false), call = mkCall(env);
  let r = await call('GET', '/api/admin/agg', { owner: O }); T('no migration: not ready', r.s === 200 && r.j.ready === false, r);
  r = await call('POST', '/api/admin/agg/run', { owner: O, body: {} }); T('no migration: run is idle', r.s === 200 && r.j.results[0].reason === 'no_migration', r);
  r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'A' } }); const code = r.j.code;
  r = await call('GET', '/api/stats', { code }); T('no migration: stats ok', r.s === 200 && r.j.agg && Object.keys(r.j.agg).length === 0, r);
  r = await call('GET', '/api/fragments?edition=2', { code }); T('no migration: fragments empty', r.s === 200 && r.j.fragments.length === 0, r);
}
{ // 0006だけ(0007の前)でも、他の機能は止まり、集計は「準備前」の扱いになる(先に0007を実行する手順の確認)
  const { env } = mkEnv(false, true), call = mkCall(env);
  let r = await call('GET', '/api/admin/agg', { owner: O }); T('0006 only: not ready (needs 0007)', r.s === 200 && r.j.ready === false && /0007/.test(r.j.message), r);
}

const { sql, env } = mkEnv(true), call = mkCall(env);
let r = await call('GET', '/api/admin/agg'); T('admin agg needs key 401', r.s === 401, r);
r = await call('GET', '/api/fragments?edition=2'); T('fragments needs code 401', r.s === 401, r);
r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U1' } }); const c1 = r.j.code;
r = await call('POST', '/api/admin/users', { owner: O, body: { label: 'U2' } }); const c2 = r.j.code;
r = await call('GET', '/api/fragments?edition=2', { code: c1 }); T('fragments empty at start', r.s === 200 && r.j.fragments.length === 0, r);

// 合成配列: 100枠(カード101〜200、40枠目がパラレル)。第2弾に、重なるランをたくさん投稿する(まず左だけ。右は、あとの「左右統合」のテストで)
const ARR = []; for (let i = 0; i < 100; i++) ARR.push({ n: 101 + i, s: i === 39 ? 1 : 0 });
const mk = (start, len) => { const cards = []; for (let j = 0; j < len; j++) cards.push({ ...ARR[(start + j) % 100] }); return { cards, gaps: cards.slice(1).map(() => 'c') }; };
let posted = 0; const ids = [];
async function post(code, ed, side, sub) { const x = await call('POST', '/api/submissions', { code, body: { edition: ed, side, status: 'submitted', ...sub } }); if (x.s !== 201) console.log('post fail', JSON.stringify(x)); posted++; ids.push(x.j && x.j.id); return x; }
const starts = []; for (let s = 0; s < 100; s += 6) starts.push([s, 20]); for (let s = 2; s < 100; s += 8) starts.push([s, 22]);
let n = 0; for (const [s, l] of starts) await post(n++ % 2 ? c1 : c2, '2', 'left', mk(s, l));
const before = sql.prepare("SELECT id,cards,gaps FROM submissions ORDER BY id").all().map(x => ({ ...x }));
async function drain() { await Promise.all(bg.splice(0)); let steps = 0; for (; steps < 60; steps++) { const x = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!x.j.results[0].ran) return steps; } return -1; }
const steps = await drain(); T('drained', steps >= 0 && steps < 60, steps);
const ov = (await call('GET', '/api/admin/agg', { owner: O })).j;
const sL = ov.states.find(s => s.edition === '2');
T('one pool per edition (no side)', ov.states.every(s => s.side === undefined) && ov.states.filter(s => s.edition === '2').length === 1, ov.states.map(s => [s.edition, s.side]));
T('pool: one cyclic confirmed assembly', sL.assemblies.length === 1 && sL.assemblies[0].length === 100 && sL.assemblies[0].cyclic && sL.assemblies[0].status === 'confirmed', sL.assemblies.map(a => [a.length, a.status, a.anomaly, a.contra, a.min_support]));
T('pool: nothing pending', sL.pending === 0 && sL.processed === starts.length, [sL.pending, sL.processed]);
T('stats row', sL.stats && sL.stats.subs === starts.length && sL.stats.rejected_par === 0, sL.stats);
const after = sql.prepare("SELECT id,cards,gaps FROM submissions ORDER BY id").all().map(x => ({ ...x }));
T('submissions untouched', JSON.stringify(before) === JSON.stringify(after));
r = await call('GET', '/api/stats', { code: c1 }); T('stats counts confirmed', r.j.agg['2'] && r.j.agg['2'].confirmed === 1, r.j.agg);
r = await call('GET', '/api/fragments?edition=2', { code: c1 }); T('fragments served', r.j.fragments.length === 1 && r.j.fragments[0].len === 100 && r.j.fragments[0].side === undefined && r.j.params.frag_min === 10, r.j.params);
r = await call('GET', '/api/fragments?edition=2&min_len=500', { code: c1 }); T('min_len clamps to 100', r.j.params.min_len === 100 && r.j.fragments.length === 1, r.j.params);
r = await call('GET', '/api/fragments?edition=1', { code: c1 }); T('other edition has none yet', r.j.fragments.length === 0, r.j.fragments.length);
r = await call('GET', '/api/fragments?edition=x', { code: c1 }); T('bad edition 400', r.s === 400, r);
const aid = sL.assemblies[0].id;
r = await call('GET', '/api/admin/agg/items/' + aid, { owner: O }); T('detail has slots', r.j.item.slots.length === 100 && r.j.item.top[0] === '101', r.j.item && r.j.item.top.slice(0, 3));
r = await call('POST', '/api/admin/agg/items/' + aid + '/state', { owner: O, body: { admin_state: 'provisional' } }); T('admin provisional', r.j.item.status === 'provisional' && r.j.item.auto_status === 'confirmed', r.j);
r = await call('POST', '/api/admin/agg/items/' + aid + '/state', { owner: O, body: { admin_state: 'confirmed' } }); T('admin manual confirm', r.j.item.status === 'confirmed' && r.j.item.admin_state === 'confirmed', r.j);
r = await call('GET', '/api/stats', { code: c1 }); T('manual confirm counted as confirmed', r.j.agg['2'].confirmed === 1 && r.j.agg['2'].provisional === 0, r.j.agg);
r = await call('POST', '/api/admin/agg/items/bulk-state', { owner: O, body: { ids: [aid, 'nope'], admin_state: null } }); T('bulk cancel manual confirm', r.j.done.length === 1 && r.j.skipped[0].reason === 'not_found', r.j);
r = await call('POST', '/api/admin/agg/items/bulk-state', { owner: O, body: { ids: [aid], admin_state: 'confirmed' } }); T('bulk confirm', r.j.done[0] === aid, r.j);
r = await call('POST', '/api/admin/agg/items/bulk-state', { owner: O, body: { ids: [aid], admin_state: 'provisional' } }); T('bulk bad state 400', r.s === 400, r);
r = await call('POST', '/api/admin/agg/items/' + aid + '/state', { owner: O, body: { admin_state: 'provisional' } });
r = await call('POST', '/api/admin/agg/items/' + aid + '/state', { owner: O, body: { admin_state: 'bogus' } }); T('bad admin_state 400', r.s === 400, r);

// ---- 無効化 → 作り直し。作り直しの間も、いまの結果が見え続け、できあがると切り替わる。管理者の仮確定は引き継がれる ----
r = await call('POST', '/api/admin/submissions/' + ids[0] + '/invalidate', { owner: O, body: { invalid: true } }); T('invalidate', r.s === 200, r);
let st = sql.prepare("SELECT needs_rebuild FROM agg_pool_state WHERE edition_id='2'").get(); T('rebuild flagged', st.needs_rebuild === 1, st);
r = await call('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } });
T('one step is small (split run)', r.j.results[0].processed_now <= 3 && r.j.results[0].drained === false, r.j.results[0]);
st = sql.prepare("SELECT live_gen,build_gen,needs_rebuild FROM agg_pool_state WHERE edition_id='2'").get();
T('building: live still visible', st.build_gen === 2 && st.live_gen === 1 && st.needs_rebuild === 0, st);
r = await call('GET', '/api/fragments?edition=2', { code: c1 }); T('fragments visible during rebuild', r.j.fragments.length === 1 && r.j.fragments[0].len === 100, r.j.fragments.length);
await drain();
st = sql.prepare("SELECT live_gen,build_gen,processed FROM agg_pool_state WHERE edition_id='2'").get();
T('swapped to new generation', st.live_gen === 2 && st.build_gen === null && st.processed === starts.length - 1, st);
T('old generation removed', sql.prepare("SELECT COUNT(*) c FROM agg_pool_items WHERE edition_id='2' AND gen=1").get().c === 0);
const ov2 = (await call('GET', '/api/admin/agg', { owner: O })).j.states.find(s => s.edition === '2');
T('provisional carried over', ov2.assemblies.length === 1 && ov2.assemblies[0].status === 'provisional', ov2.assemblies.map(a => [a.status, a.admin_state, a.length]));
// 再有効化でも作り直し
r = await call('POST', '/api/admin/submissions/' + ids[0] + '/invalidate', { owner: O, body: { invalid: false } }); await drain();
st = sql.prepare("SELECT live_gen,processed FROM agg_pool_state WHERE edition_id='2'").get(); T('revalidate rebuilds', st.live_gen === 3 && st.processed === starts.length, st);

// ---- 第1弾: 既知配列(index.html)に当てはまるランは証拠に、当てはまらないランは組み立てに ----
const t = indexHtml, i0 = t.indexOf('const arrays='), arrays = JSON.parse(t.slice(i0 + 13, t.indexOf(';\n', i0)));
const known = arrays['1'].slice(10, 30).map(s => ({ n: s.options[0].id, s: s.options[0].star ? 1 : 0 }));
await post(c1, '1', 'right', { cards: known, gaps: known.slice(1).map(() => 'c') });
const odd = [{ n: 1, s: 0 }, { n: 60, s: 0 }, { n: 2, s: 0 }, { n: 59, s: 0 }, { n: 3, s: 0 }, { n: 58, s: 0 }];
await post(c1, '1', 'right', { cards: odd, gaps: odd.slice(1).map(() => 'c') });
await drain();
const s1 = (await call('GET', '/api/admin/agg', { owner: O })).j.states.find(s => s.edition === '1');
T('ed1: known evidence recorded', s1.known.length === 1 && s1.known[0].no === '1' && s1.known[0].cont === 1, s1.known);
T('ed1: unknown run assembled', s1.assemblies.length === 1 && s1.assemblies[0].length === 6, s1.assemblies.map(a => a.length));
T('ed1: stats', s1.stats.known_runs === 1 && s1.stats.runs === 2, s1.stats);
// 既知配列が読めない時は、第1弾だけ止まる(誤って全部を「未知」にしない)
{
  const bad = { ...env, ASSETS: { fetch: async () => new Response('<html></html>') } };
  await call('POST', '/api/admin/agg/rebuild', { owner: O, body: { edition: '1' } });
  const x = await worker.fetch(new Request('https://x.test/api/admin/agg/run', { method: 'POST', headers: { 'X-Owner-Key': O, 'CF-Connecting-IP': '1.1.1.1' }, body: '{}' }), bad, { waitUntil() {} });
  await Promise.all(bg.splice(0)); const j = await x.json(); T('ed1 stops when known unavailable', j.results[0].error === 'known_unavailable', j);
}
// 処理中の印(lease): 別の処理が動いている間は動かさない
sql.prepare("UPDATE agg_pool_state SET lease_until=?").run(Math.floor(Date.now() / 1000) + 300);
r = await call('POST', '/api/admin/agg/run', { owner: O, body: {} }); T('lease blocks parallel run', r.j.results[0].ran === false, r.j);
sql.prepare("UPDATE agg_pool_state SET lease_until=0").run();
await drain();
T('ed1 resumes after lease', (await call('GET', '/api/admin/agg', { owner: O })).j.states.find(s => s.edition === '1').pending === 0);
// 手動の作り直し
r = await call('POST', '/api/admin/agg/rebuild', { owner: O, body: { edition: '2' } }); T('manual rebuild', r.s === 200 && r.j.edition === '2' && r.j.sides === undefined, r);
r = await call('POST', '/api/admin/agg/rebuild', { owner: O, body: { edition: 'zz' } }); T('manual rebuild bad edition', r.s === 400, r);
r = await call('POST', '/api/admin/agg/rebuild', { body: { edition: '2' } }); T('rebuild needs owner key', r.s === 401, r);

// ---- 左右統合(便C-3a2): 左の投稿と右の投稿は、同じ弾の1つのプールで、重なる並びだけがつながる ----
{
  const { sql: sq, env: e2 } = mkEnv(true), c = mkCall(e2);
  let x = await c('POST', '/api/admin/users', { owner: O, body: { label: 'LR' } }); const code = x.j.code;
  const run = (from, len) => { const cards = []; for (let i = 0; i < len; i++) cards.push({ n: from + i, s: 0 }); return { cards, gaps: cards.slice(1).map(() => 'c') }; };
  const put = async (side, sub) => { const y = await c('POST', '/api/submissions', { code, body: { edition: '2', side, status: 'submitted', ...sub } }); if (y.s !== 201) console.log('post fail', JSON.stringify(y)); return y; };
  await put('left', run(101, 20)); await put('right', run(111, 20)); // 左の101〜120 と 右の111〜130 は10枠重なる
  await put('left', run(151, 20)); await put('right', run(181, 18)); // どれとも重ならない並び(左右にまたがって、つながらない)
  const bad = await c('POST', '/api/submissions', { code, body: { edition: '2', side: 'both', status: 'submitted', ...run(101, 5) } });
  T('one submission is one side (both rejected)', bad.s === 400, bad);
  const drain2 = async () => { await Promise.all(bg.splice(0)); for (let i = 0; i < 40; i++) { const y = await c('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!y.j.results[0].ran) return i; } return -1; };
  T('lr: drained', (await drain2()) >= 0);
  x = await c('GET', '/api/fragments?edition=2&min_len=1', { code });
  const lens = x.j.fragments.map(f => f.len).sort((a, b) => b - a);
  T('lr: left+right overlap joined into one fragment', lens[0] === 30, lens);
  T('lr: non-overlapping left/right runs stay separate', lens.length === 3 && lens[1] === 20 && lens[2] === 18, lens);
  T('lr: fragments carry no side', x.j.fragments.every(f => f.side === undefined), x.j.fragments[0]);
  const ov = (await c('GET', '/api/admin/agg', { owner: O })).j, st = ov.states.find(y => y.edition === '2');
  T('lr: one pool, all 4 submissions counted', ov.states.filter(y => y.edition === '2').length === 1 && st.processed === 4 && st.stats.subs === 4, [st.processed, st.stats]);
  const sides = sq.prepare("SELECT side, COUNT(*) AS c FROM submissions GROUP BY side ORDER BY side").all().map(r => ({ ...r }));
  T('lr: submissions keep their own side', JSON.stringify(sides) === JSON.stringify([{ side: 'left', c: 2 }, { side: 'right', c: 2 }]), sides);
  // 左の投稿を無効化しても、この弾のプール全体が作り直される(右の投稿は残る)
  const sub = sq.prepare("SELECT id,cards FROM submissions WHERE side='left'").all().find(r => r.cards.includes('101')).id; // 左の101〜120の投稿
  await c('POST', '/api/admin/submissions/' + sub + '/invalidate', { owner: O, body: { invalid: true } }); await drain2();
  x = await c('GET', '/api/fragments?edition=2&min_len=1', { code });
  T('lr: invalidate rebuilds the pool, right side evidence stays', x.j.fragments.map(f => f.len).sort((a, b) => b - a).join() === '20,20,18', x.j.fragments.map(f => f.len));
}

// ---- migration 0007: 0006 のときの断片・管理者の操作が、新しいプールへ引き継がれる(第1弾の1件=D-003 相当) ----
{
  const { sql: sq, env: e3a } = mkEnv(false, true), c0 = mkCall(e3a);
  let x = await c0('POST', '/api/admin/users', { owner: O, body: { label: 'D003' } }); const code = x.j.code;
  const odd = [{ n: 1, s: 0 }, { n: 60, s: 0 }, { n: 2, s: 0 }, { n: 59, s: 0 }, { n: 3, s: 0 }, { n: 58, s: 0 }];
  x = await c0('POST', '/api/submissions', { code, body: { edition: '1', side: 'left', status: 'submitted', cards: odd, gaps: odd.slice(1).map(() => 'c') } });
  T('legacy: submission accepted before 0007', x.s === 201, x);
  // 0006 のWorkerが作っていた形の断片を、左右に1つずつ置く(左は管理者が仮確定、右は確認済み)
  const slots = ids => JSON.stringify({ slots: ids.map(i => ({ k: { [i]: 1 }, t: 1, s: [] })), cyclic: false });
  sq.exec("INSERT INTO agg_state (edition_id,side,live_gen,processed) VALUES ('1','left',1,1),('1','right',3,0)");
  const ins = sq.prepare("INSERT INTO agg_items (id,edition_id,side,gen,kind,length,status,admin_state,flags,data,runs) VALUES (?,?,?,?,'asm',?,'fragment',?,'{}',?,1)");
  ins.run('aL1_x', '1', 'left', 1, 6, 'provisional', slots([1, 60, 2, 59, 3, 58]));
  ins.run('aR3_y', '1', 'right', 3, 3, 'ack', slots([40, 41, 42]));
  sq.exec(mig('0007_agg_pool.sql')); sq.exec(mig('0007_agg_pool.sql')); // 2回実行しても壊れない
  const e3 = { ...e3a, DB: { prepare: e3a.DB.prepare, batch: e3a.DB.batch } }, c = mkCall(e3); // 「準備前」の記憶(30秒)を使わない新しい接続で、実行後のWorkerを再現
  const ps = sq.prepare("SELECT live_gen,needs_rebuild FROM agg_pool_state WHERE edition_id='1'").get();
  T('migrated: one pool state, rebuild flagged', ps.live_gen === 1 && ps.needs_rebuild === 1 && sq.prepare("SELECT COUNT(*) c FROM agg_pool_state WHERE edition_id='1'").get().c === 1, ps);
  x = await c('GET', '/api/fragments?edition=1&min_len=1', { code });
  T('migrated: old left+right fragments visible right away', x.j.fragments.length === 2 && x.j.fragments.some(f => f.len === 6 && f.status === 'provisional') && x.j.fragments.some(f => f.len === 3), x.j.fragments.map(f => [f.len, f.status]));
  for (let i = 0; i < 40; i++) { await Promise.all(bg.splice(0)); const y = await c('POST', '/api/admin/agg/run', { owner: O, body: { steps: 1 } }); if (!y.j.results[0].ran) break; }
  x = await c('GET', '/api/fragments?edition=1&min_len=1', { code });
  T('migrated: rebuilt from the real submission, provisional carried over', x.j.fragments.length === 1 && x.j.fragments[0].len === 6 && x.j.fragments[0].status === 'provisional', x.j.fragments.map(f => [f.len, f.status]));
  const ps2 = sq.prepare("SELECT live_gen,build_gen FROM agg_pool_state WHERE edition_id='1'").get();
  T('migrated: swapped to the new generation', ps2.live_gen === 2 && ps2.build_gen === null, ps2);
  sq.exec(mig('0007_agg_pool.sql')); // 切り替えのあとに再実行しても、古い断片は戻ってこない
  x = await c('GET', '/api/fragments?edition=1&min_len=1', { code });
  T('migrated: rerun after swap is harmless', x.j.fragments.length === 1 && sq.prepare("SELECT COUNT(*) c FROM agg_pool_items WHERE edition_id='1' AND gen=1").get().c === 0, x.j.fragments.length);
  T('migrated: legacy tables left untouched', sq.prepare("SELECT COUNT(*) c FROM agg_items").get().c === 2);
  T('migrated: submissions untouched', sq.prepare("SELECT COUNT(*) c FROM submissions").get().c === 1);
}

console.log(fails ? 'FAILED ' + fails : 'ALL OK');
process.exit(fails ? 1 : 0);
