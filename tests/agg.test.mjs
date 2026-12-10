// 集計エンジン(agg.js)の単体テスト。実行: node --no-warnings tests/agg.test.mjs
import fs from 'node:fs';
import { AGG, newState, processSubmission, buildKnown, runsOf, evaluate } from '../agg.js';
let fails = 0; const T = (name, cond, info) => { if (!cond) { fails++; console.log('NG', name, JSON.stringify(info || '')); } else console.log('ok', name); };
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
let idn = 0; const ctx = { newId: () => 'a' + (++idn) };
const W = { n: 0 };
// 合成配列: 100枠、カードは重複なし(101〜200)、40枠目(0始まり39)がパラレル
const ARR = []; for (let i = 0; i < 100; i++) ARR.push({ n: 101 + i, s: i === 39 ? 1 : 0 });
let sc = 0;
function sub(start, len, opt = {}) {
  const cards = []; for (let j = 0; j < len; j++) { const c = { ...ARR[(start + j) % 100] }; cards.push(c); }
  if (opt.swap !== undefined) cards[opt.swap] = { n: 900 + (sc % 7), s: 0 };
  const gaps = cards.slice(1).map((_, i) => (opt.gapAt === i ? (opt.gap || 'u') : 'c'));
  return { id: 'sub' + (++sc) + '-xxxxxxxx', cards, gaps };
}
// 1) 重なりのあるランが集まると、周回する100枠が1つ組み上がり、各枠2件以上で自動確定する
{
  const st = newState();
  for (let s = 0; s < 100; s += 7) processSubmission(st, sub(s, 20), null, ctx, AGG, W); // 重なり13枚ずつ
  for (let s = 3; s < 100; s += 9) processSubmission(st, sub(s, 22), null, ctx, AGG, W);
  for (let s = 5; s < 100; s += 11) processSubmission(st, sub(s, 18), null, ctx, AGG, W);
  const a = st.asms; 
  T('one assembly', a.length === 1, a.map(x => [x.slots.length, x.cyclic]));
  T('cyclic 100', a[0].cyclic && a[0].slots.length === 100, [a[0].slots.length, a[0].cyclic]);
  T('confirmed', a[0].status === 'confirmed', { st: a[0].status, anomaly: a[0].anomaly, min: a[0].minSupport, contra: a[0].flags });
  T('no rejects', st.stats.rejected_par === 0 && st.stats.rejected_conflict === 0, st.stats);
}
// 2) 一部だけの時は断片のまま(確定しない)
{
  const st = newState();
  processSubmission(st, sub(0, 20), null, ctx, AGG, W); processSubmission(st, sub(12, 20), null, ctx, AGG, W);
  T('fragment joined', st.asms.length === 1 && st.asms[0].slots.length === 32 && st.asms[0].status === 'fragment', st.asms.map(x => x.slots.length));
}
// 3) 重ならないランは別の断片。後から橋渡しのランが来ると1つにつながる
{
  const st = newState();
  processSubmission(st, sub(0, 15), null, ctx, AGG, W); processSubmission(st, sub(30, 15), null, ctx, AGG, W);
  T('two fragments', st.asms.length === 2, st.asms.length);
  processSubmission(st, sub(10, 25), null, ctx, AGG, W); // 10〜34: 両方と5枚ずつ以上重なる
  T('bridged', st.asms.length === 1 && st.asms[0].slots.length === 45, st.asms.map(x => x.slots.length));
  const bridged = st.asms[0]; T('bridge slot content', bridged.slots[0].k['101'] === 1 && bridged.slots[44].k['145'] === 1, bridged.slots.map(s => Object.keys(s.k).join('/')).slice(40));
}
// 4) 食い違うカード(パラレルでない枠)は捨てずに候補として併記され、重なりの一致率が保たれる
{
  const st = newState();
  processSubmission(st, sub(0, 20), null, ctx, AGG, W);
  processSubmission(st, sub(5, 20, { swap: 4 }), null, ctx, AGG, W); // 9枠目だけ別のカード(重なり15枚中1枚違い=93%)
  T('variant kept', st.asms.length === 1 && Object.keys(st.asms[0].slots[9].k).length === 2, st.asms[0].slots[9].k);
}
// 5) 一致率が足りない(80%未満)ランは連結しない
{
  const st = newState();
  processSubmission(st, sub(0, 20), null, ctx, AGG, W);
  const bad = sub(5, 10, { swap: 1 }); bad.cards[3] = { n: 950, s: 0 }; bad.cards[5] = { n: 951, s: 0 }; // 10枚中3枚違い
  processSubmission(st, bad, null, ctx, AGG, W);
  T('low rate not joined', st.asms.length === 2, st.asms.map(x => x.slots.length));
}
// 6) 3枚未満のランは数えるだけ。飛ばした(s)・不明(u)の所でランが切れる
{
  const st = newState();
  const s1 = sub(0, 8, { gapAt: 3, gap: 'u' }); // 4枚+4枚
  T('runsOf split', JSON.stringify(runsOf(s1).map(r => r.length)) === '[4,4]');
  const s2 = sub(50, 5, { gapAt: 1, gap: 's' }); // 2枚+3枚
  processSubmission(st, s2, null, ctx, AGG, W);
  T('short counted', st.stats.short === 1 && st.asms.length === 1, st.stats);
}
// 7) パラレル枠が2か所になる置き方は矛盾として連結しない
{
  const st = newState();
  processSubmission(st, sub(30, 20), null, ctx, AGG, W); // 40枠目(★)を含む
  const other = sub(30, 20); other.cards[9] = { n: 777, s: 1 }; // 同じ位置に別の★(同じ枠なら候補併記でOK)
  processSubmission(st, other, null, ctx, AGG, W);
  T('same slot par variant ok', st.asms.length === 1 && Object.keys(st.asms[0].slots[9].k).length === 2, st.asms[0].slots[9].k);
  const other2 = sub(30, 20); other2.cards[3] = { n: 778, s: 1 }; // 別の枠に★ → 2か所目
  processSubmission(st, other2, null, ctx, AGG, W);
  T('second parallel rejected', st.stats.rejected_par === 1 && st.asms[0].slots[3].k['134'] >= 1 && !st.asms[0].slots[3].k['778*'], st.stats);
}
// 8) 100枠を超えて、先頭と食い違うと「全体が100枠を超える」の矛盾(連結は残るが確定しない)
{
  const st = newState();
  for (let s = 0; s < 100; s += 10) processSubmission(st, sub(s, 20), null, ctx, AGG, W); // 0〜99 まで(終端は周回して100枠に届く)
  // 周回の先頭と食い違う内容を持つ延長ラン(90〜104相当だが、周回部分が別カード)
  const run = []; for (let j = 0; j < 15; j++) run.push(j < 10 ? { ...ARR[90 + j] } : { n: 600 + j, s: 0 });
  const bad = { id: 'subbad-xxxxxxxx', cards: run, gaps: run.slice(1).map(() => 'c') };
  processSubmission(st, bad, null, ctx, AGG, W);
  const a = st.asms.find(x => x.slots.length > 100 || x.flags.over100 || x.cyclic);
  T('over100 flagged or folded', !!a, st.asms.map(x => [x.slots.length, x.cyclic, x.flags]));
}
// 9) 既知配列への当てはめ(実データ): 配列1の連続20枚は、既知の証拠になり、組み立てには入らない
{
  const t = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const i = t.indexOf('const arrays='), j = t.indexOf(';\n', i), arrays = JSON.parse(t.slice(i + 13, j));
  const known = buildKnown(arrays);
  const first = arrays['1'].slice(10, 30).map(s => ({ n: s.options[0].id, s: s.options[0].star ? 1 : 0 }));
  const st = newState();
  processSubmission(st, { id: 'k1-xxxxxxxx', cards: first, gaps: first.slice(1).map(() => 'c') }, known, ctx, AGG, W);
  T('known evidence', st.stats.known_runs === 1 && st.asms.length === 0 && st.known['1'] && st.known['1'].cont === 1 && st.known['1'].slots[10] === 1, [st.stats, Object.keys(st.known)]);
  // 既知のどれにも合わない並びは、組み立てに入る(カード番号だけ別の組み合わせ)
  const odd = [{ n: 1, s: 0 }, { n: 60, s: 0 }, { n: 2, s: 0 }, { n: 59, s: 0 }, { n: 3, s: 0 }, { n: 58, s: 0 }];
  const st2 = newState();
  processSubmission(st2, { id: 'k2-xxxxxxxx', cards: odd, gaps: odd.slice(1).map(() => 'c') }, known, ctx, AGG, W);
  T('unknown goes to assembly', st2.stats.known_runs === 0 && st2.asms.length === 1, st2.stats);
}
console.log(fails ? 'FAILED ' + fails : 'ALL OK');
process.exit(fails ? 1 : 0);
