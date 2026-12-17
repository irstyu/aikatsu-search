// 便C: 集計・自動復元エンジン(純粋関数。Worker からも、テストからも使う。D1や通信には触れません)
// 考え方
//  1. 投稿を「間=連続(c)」でつながった並び(ラン)に分ける。飛ばした(s)・不明(u)の所でランは切れる
//  2. 既知配列がある弾では、ランをまず既知配列に当てはめる(判定の定義は検索画面・管理画面と同じ)。
//     「判定あり」(連続一致/間20枠以内の順番一致/部分一致)のランは、既知配列の証拠として記録する
//  3. それ以外のランは、ラン同士の重なり(最低3枚・一致率80%以上)で位置合わせして連結し、配列候補(断片)を組み立てる
//  4. 枠ごとに報告を集め、支持の多いカードをその枠のカードとする。食い違うカードは候補として併記する
//  5. 矛盾(パラレル枠が2か所以上/全体が100枠を超える/重なりが食い違う)は、連結せず記録する

// ---- 定数(あとから変えられるよう、ここに集めています) ----
export const AGG = {
  MIN_RUN: 3,                 // ランの最低枚数＝重なりの最低枚数
  MATCH_RATE: 0.8,            // ラン同士の重なりの一致率の目安(80%)
  PART_TH: 60,                // 既知配列への部分一致の割合(%)。現行の部分一致と同じ
  ORD_NEAR: 20,               // 順番一致で「近い」とみなす間の枠数(これを超えると「一致なし」扱い)
  SLOTS: 100,                 // 1つの配列の枠数
  CONFIRM_MIN_SUPPORT: 2,     // 自動確定: 各枠を支持する投稿の数(別々の投稿)
  CONTRA_BLOCK: 3,            // 自動確定を止める矛盾の件数(連結を断った回数)
  ANOMALY_MAX_OPTIONS: 5,     // 余程おかしい: パラレル以外の枠の候補の種類がこれを超える
  ANOMALY_MAX_PAR_OPTIONS: 20,// 余程おかしい: パラレル枠の候補の種類がこれを超える
  SID_CAP: 6,                 // 枠ごとに覚えておく投稿の数の上限(確定判定には2あれば足りる)
  WORK_BUDGET: 120000,        // 1回の処理で行う比較の回数の目安(無料枠のCPU制限10ms対策。超えたら、その投稿で止めて続きは次回)
  BATCH_SUBS: 3,              // 1回の処理で扱う投稿の数
  FRAG_MIN: 10,               // 利用者に見せる断片の最小の長さ(枚)の初期値
  FRAG_PART_TH: 60,           // 検索画面で、入力が断片に何%一致したら出すか(初期値)
};

const keyOf = c => c.n + (c.s ? '*' : '');
const isStar = k => k.charCodeAt(k.length - 1) === 42; // '*'

// ---- ラン ----
export function runsOf(sub) {
  const out = [];
  let cur = [];
  sub.cards.forEach((c, i) => {
    cur.push(keyOf(c));
    if (i === sub.cards.length - 1 || sub.gaps[i] !== 'c') { out.push(cur); cur = []; }
  });
  return out;
}

// ---- 既知配列への当てはめ ----
// known: { '配列番号': [ Set(カードのキー), ... 100枠 ] }
export function buildKnown(arrays) {
  const k = {};
  Object.keys(arrays).forEach(no => { k[no] = arrays[no].map(s => new Set(s.options.map(o => o.id + (o.star ? '*' : '')))); });
  return k;
}

// 順番一致: 順番どおりに並んでいる(間は飛んでよい)。間の枠数が最小の並びを返す(同点は最後の位置が小さい方)
function orderedPos(sets, run, W) {
  const S = sets.length, m = run.length;
  let layer = new Map();
  for (let i = 0; i < S; i++) { W.n++; if (sets[i].has(run[0])) layer.set(i, { g: 0, prev: null, i }); }
  for (let j = 1; j < m; j++) {
    if (!layer.size) return null;
    const nxt = new Map();
    let best = null;
    for (let i = 0; i < S; i++) {
      W.n++;
      if (best && sets[i].has(run[j])) nxt.set(i, { g: best.g + (i - best.i - 1), prev: best, i });
      const nd = layer.get(i);
      if (nd && (!best || nd.g - nd.i < best.g - best.i)) best = nd;
    }
    layer = nxt;
  }
  if (!layer.size) return null;
  let r = null;
  layer.forEach(nd => { if (!r || nd.g < r.g || (nd.g === r.g && nd.i < r.i)) r = nd; });
  const pos = [];
  for (let nd = r; nd; nd = nd.prev) pos.unshift(nd.i);
  return { gaps: r.g, pos };
}
// 部分一致: 入力と同じ長さの窓を配列上でずらし(100枠→1枠の周回も含む)、一致枚数が最大の位置を返す
function windowed(sets, run, W) {
  const n = run.length, S = sets.length;
  let best = null;
  for (let s = 0; s < S; s++) {
    let m = 0;
    for (let j = 0; j < n; j++) { W.n++; if (sets[(s + j) % S].has(run[j])) m++; }
    if (m && (!best || m > best.m)) best = { m, start: s };
  }
  return best;
}
// 1つのランを全既知配列に当てはめる。判定の定義は manage.html の judgeRun と同じ
export function matchKnown(known, run, cfg, W) {
  const cont = [], ord = [], part = [], n = run.length;
  Object.keys(known).forEach(no => {
    const sets = known[no], o = orderedPos(sets, run, W);
    if (o) { (o.gaps === 0 ? cont : ord).push({ no, gaps: o.gaps, pos: o.pos }); return; }
    const w = windowed(sets, run, W);
    if (!w) return;
    const S = sets.length;
    if (w.m === n) { cont.push({ no, gaps: 0, pos: run.map((_, j) => (w.start + j) % S), wrap: true }); return; }
    if (w.m >= 2 && w.m * 100 >= cfg.PART_TH * n) {
      const pos = [], miss = [];
      for (let j = 0; j < n; j++) { const p = (w.start + j) % S; if (sets[p].has(run[j])) pos.push(p); else miss.push({ slot: p, key: run[j] }); }
      part.push({ no, m: w.m, pos, miss });
    }
  });
  const near = cont.length > 0 || ord.some(x => x.gaps <= cfg.ORD_NEAR);
  return { cont, ord, part, near, judged: near || part.length > 0 };
}

// ---- 組み立て ----
const newSlot = () => ({ k: {}, t: 0, s: [] });
function addToSlot(slot, key, sid, cfg, cnt) {
  slot.k[key] = (slot.k[key] || 0) + (cnt || 1);
  slot.t += cnt || 1;
  if (sid && slot.s.indexOf(sid) < 0 && slot.s.length < cfg.SID_CAP) slot.s.push(sid);
}
const parSlots = asm => { const r = []; asm.slots.forEach((s, i) => { if (Object.keys(s.k).some(isStar)) r.push(i); }); return r; };

// 組み立て中の配列候補にランを置ける位置を探す(重なり3枚以上・一致率80%以上。一致枚数が最大のもの)
function bestOffsets(asm, run, cfg, W) {
  const L = asm.slots.length, m = run.length;
  const lo = asm.cyclic ? 0 : -(m - cfg.MIN_RUN), hi = asm.cyclic ? L - 1 : L - cfg.MIN_RUN;
  let best = -1, offs = [];
  for (let o = lo; o <= hi; o++) {
    let ov = 0, mt = 0;
    for (let i = 0; i < m; i++) {
      W.n++;
      let p = o + i;
      if (asm.cyclic) p = ((p % L) + L) % L; else if (p < 0 || p >= L) continue;
      ov++;
      if (asm.slots[p].k[run[i]]) mt++;
    }
    if (ov < cfg.MIN_RUN || mt / ov < cfg.MATCH_RATE) continue;
    if (mt > best) { best = mt; offs = [{ o, mt, ov }]; } else if (mt === best) offs.push({ o, mt, ov });
  }
  return offs;
}

// ランを置く(必要なら伸ばす)。置いた後の開始位置を返す
function applyRun(asm, o, run, sid, cfg) {
  if (asm.cyclic) {
    const L = asm.slots.length;
    run.forEach((k, i) => addToSlot(asm.slots[(((o + i) % L) + L) % L], k, sid, cfg));
    asm.runs++;
    return o;
  }
  if (o < 0) { const add = []; for (let i = 0; i < -o; i++) add.push(newSlot()); asm.slots = add.concat(asm.slots); o = 0; }
  while (asm.slots.length < o + run.length) asm.slots.push(newSlot());
  run.forEach((k, i) => addToSlot(asm.slots[o + i], k, sid, cfg));
  asm.runs++;
  return o;
}

// 重なる枠どうしの一致率(候補のどれかが共通していれば一致とみなす)
function overlapRate(pairs) {
  let n = 0, ok = 0;
  pairs.forEach(([a, b]) => { n++; if (Object.keys(a.k).some(k => b.k[k])) ok++; });
  return { n, ok, rate: n ? ok / n : 0 };
}
function mergeSlot(dst, src, cfg) {
  Object.keys(src.k).forEach(k => { dst.k[k] = (dst.k[k] || 0) + src.k[k]; });
  dst.t += src.t;
  src.s.forEach(x => { if (dst.s.indexOf(x) < 0 && dst.s.length < cfg.SID_CAP) dst.s.push(x); });
}
const cloneSlot = s => ({ k: { ...s.k }, t: s.t, s: s.s.slice() });

// 100枠を超えたら、はみ出した部分を先頭に重ねて(周回)確かめる。合えば周回する100枠として閉じる
function tryFold(asm, cfg) {
  const L = asm.slots.length, S = cfg.SLOTS;
  asm.flags.over100 = false;
  if (asm.cyclic || L <= S) return;
  const pairs = [];
  for (let j = S; j < L; j++) pairs.push([asm.slots[j], asm.slots[j - S]]);
  const r = overlapRate(pairs);
  if (L - S > S || r.n < cfg.MIN_RUN || r.rate < cfg.MATCH_RATE) { asm.flags.over100 = true; return; }
  const folded = asm.slots.slice(0, S).map(cloneSlot);
  for (let j = S; j < L; j++) mergeSlot(folded[j - S], asm.slots[j], cfg);
  const test = { slots: folded };
  if (parSlots(test).length > 1) { asm.flags.over100 = true; return; }
  asm.slots = folded; asm.cyclic = true;
}

// 2つの配列候補を、共通のランで結ぶ(B の j 枠目 = A の j+delta 枠目)。成功すれば A に統合して true
function mergeAsm(A, B, delta, cfg) {
  if (A.cyclic !== B.cyclic && B.cyclic) return mergeAsm(B, A, -delta, cfg);
  const LA = A.slots.length, LB = B.slots.length;
  let pairs = [], merged;
  if (A.cyclic) {
    const at = j => ((((j + delta) % LA) + LA) % LA);
    for (let j = 0; j < LB; j++) pairs.push([B.slots[j], A.slots[at(j)]]);
    const r = overlapRate(pairs);
    if (r.rate < cfg.MATCH_RATE) return false;
    merged = A.slots.map(cloneSlot);
    for (let j = 0; j < LB; j++) mergeSlot(merged[at(j)], B.slots[j], cfg);
  } else {
    const lo = Math.min(0, delta), hi = Math.max(LA, LB + delta);
    for (let j = 0; j < LB; j++) { const p = j + delta; if (p >= 0 && p < LA) pairs.push([B.slots[j], A.slots[p]]); }
    const r = overlapRate(pairs);
    if (r.n < cfg.MIN_RUN || r.rate < cfg.MATCH_RATE) return false;
    merged = [];
    for (let p = lo; p < hi; p++) merged.push(newSlot());
    A.slots.forEach((s, i) => mergeSlot(merged[i - lo], s, cfg));
    B.slots.forEach((s, j) => mergeSlot(merged[j + delta - lo], s, cfg));
  }
  if (parSlots({ slots: merged }).length > 1) return false;
  A.slots = merged; A.runs += B.runs;
  A.flags.contra = (A.flags.contra || 0) + (B.flags.contra || 0);
  return true;
}

export function evaluate(asm, cfg) {
  const L = asm.slots.length, anomaly = [];
  let minSup = Infinity;
  asm.slots.forEach(s => {
    const ks = Object.keys(s.k), par = ks.some(isStar);
    if (!par && ks.length > cfg.ANOMALY_MAX_OPTIONS && anomaly.indexOf('many_options') < 0) anomaly.push('many_options');
    if (par && ks.length > cfg.ANOMALY_MAX_PAR_OPTIONS && anomaly.indexOf('many_par_options') < 0) anomaly.push('many_par_options');
    minSup = Math.min(minSup, s.s.length);
  });
  if (asm.flags.over100) anomaly.push('over_100');
  asm.length = L;
  asm.anomaly = anomaly;
  const complete = asm.cyclic || L === cfg.SLOTS;
  asm.complete = complete;
  asm.minSupport = minSup === Infinity ? 0 : minSup;
  const blocking = asm.admin_state === 'ack' ? [] : anomaly; // 管理者が「確認済み」にした要確認は、自動確定を止めない
  asm.status = complete && asm.minSupport >= cfg.CONFIRM_MIN_SUPPORT && !blocking.length && (asm.flags.contra || 0) < cfg.CONTRA_BLOCK ? 'confirmed' : 'fragment';
  if (asm.admin_state === 'confirmed') asm.status = 'confirmed'; // 管理者の手動確定(100枠そろい限定。API側で確認)
  return asm;
}

export function newAsm(id) { return { id, slots: [], cyclic: false, runs: 0, flags: { contra: 0, over100: false }, admin_state: null, status: 'fragment', anomaly: [], length: 0, complete: false, minSupport: 0 }; }

// 状態: { asms: [組み立て中の配列候補], known: { 配列番号: 証拠 }, stats: {...} }
export function newState() { return { asms: [], known: {}, stats: { runs: 0, short: 0, known_runs: 0, placed: 0, created: 0, merged: 0, rejected_par: 0, rejected_conflict: 0, ambiguous: 0, subs: 0 }, touched: new Set(), removed: new Set(), knownTouched: new Set() }; }

function creditKnown(state, m, run, sid, cfg) {
  let hits;
  if (m.cont.length) hits = m.cont.map(x => ({ ...x, kind: 'cont' }));
  else if (m.near) { const near = m.ord.filter(x => x.gaps <= cfg.ORD_NEAR), g = Math.min(...near.map(x => x.gaps)); hits = near.filter(x => x.gaps === g).map(x => ({ ...x, kind: 'ord' })); }
  else { const mx = Math.max(...m.part.map(x => x.m)); hits = m.part.filter(x => x.m === mx).map(x => ({ ...x, kind: 'part' })); }
  hits.forEach(h => {
    const e = state.known[h.no] || (state.known[h.no] = { no: h.no, runs: 0, cont: 0, ord: 0, part: 0, slots: {}, diffs: {}, sids: [] });
    e.runs++; e[h.kind]++;
    h.pos.forEach(p => { e.slots[p] = (e.slots[p] || 0) + 1; });
    if (h.miss) h.miss.forEach(x => { const k = (x.slot + 1) + ':' + x.key; if (e.diffs[k] || Object.keys(e.diffs).length < 100) e.diffs[k] = (e.diffs[k] || 0) + 1; });
    if (sid && e.sids.indexOf(sid) < 0 && e.sids.length < 20) e.sids.push(sid);
    state.knownTouched.add(h.no);
  });
}

// 1つのランを組み立てに加える。prev は、同じ投稿の直前のランの置き場所(順番の情報で位置合わせに使う)
function placeRun(state, run, sid, prev, ctx, cfg, W) {
  const st = state.stats;
  const cands = [];
  state.asms.forEach(a => { const offs = bestOffsets(a, run, cfg, W); if (offs.length) cands.push({ a, offs }); });
  // 同点の位置が複数ある時は、同じ投稿の直前のランより後ろの位置を選ぶ(順番の情報)
  cands.forEach(c => {
    if (c.offs.length > 1 && prev && prev.id === c.a.id && !c.a.cyclic) { const f = c.offs.filter(x => x.o >= prev.end); if (f.length === 1) c.offs = f; }
  });
  if (cands.some(c => c.offs.length > 1)) { st.ambiguous++; return { ok: false, why: 'ambiguous' }; }
  const star = run.map((k, i) => isStar(k) ? i : -1).filter(i => i >= 0);
  const parOk = (a, o) => { // この置き方で、パラレル枠が2か所以上にならないか
    if (!star.length) return true;
    const ps = new Set(parSlots(a)), L = a.slots.length;
    star.forEach(i => { let p = o + i; if (a.cyclic) p = ((p % L) + L) % L; ps.add(p); });
    return ps.size <= 1;
  };
  const okc = cands.filter(c => parOk(c.a, c.offs[0].o));
  if (cands.length && !okc.length) { st.rejected_par++; cands[0].a.flags.contra = (cands[0].a.flags.contra || 0) + 1; state.touched.add(cands[0].a.id); return { ok: false, why: 'multi_par' }; }
  if (!okc.length) {
    if (run.length < cfg.MIN_RUN) return { ok: false, why: 'short' };
    const a = newAsm(ctx.newId());
    applyRun(a, 0, run, sid, cfg);
    evaluate(a, cfg); state.asms.push(a); state.touched.add(a.id); st.created++;
    return { ok: true, asm: a, end: run.length };
  }
  // 1つの配列候補に置く(複数に当てはまる時は、先に最も一致する1つに置いてから、共通のランで結ぶ)
  okc.sort((x, y) => y.offs[0].mt - x.offs[0].mt);
  const A = okc[0].a;
  let oA = okc[0].offs[0].o;
  oA = applyRun(A, oA, run, sid, cfg);
  st.placed++;
  for (let n = 1; n < okc.length; n++) {
    const B = okc[n].a, oB = okc[n].offs[0].o;
    // ランの i 枚目は、Aの oA+i 枠目、Bの oB+i 枠目。Bの j 枠目は、Aの j+(oA-oB) 枠目になる
    const dl = oA - oB;
    if (mergeAsm(A, B, dl, cfg)) {
      state.asms = state.asms.filter(x => x !== B); state.removed.add(B.id); state.touched.delete(B.id); st.merged++;
    } else { st.rejected_conflict++; A.flags.contra = (A.flags.contra || 0) + 1; }
  }
  tryFold(A, cfg);
  evaluate(A, cfg);
  state.touched.add(A.id);
  return { ok: true, asm: A, end: oA + run.length };
}

// 1件の投稿を集計に加える。known が無い(または知らない)弾では、すべてのランが組み立ての対象になる
export function processSubmission(state, sub, known, ctx, cfg, W) {
  const sid = String(sub.id).slice(0, 8), st = state.stats;
  st.subs++;
  let prev = null;
  runsOf(sub).forEach(run => {
    st.runs++;
    if (run.length < cfg.MIN_RUN) { st.short++; return; }
    if (known) {
      const m = matchKnown(known, run, cfg, W);
      if (m.judged) { creditKnown(state, m, run, sid, cfg); st.known_runs++; return; }
    }
    const r = placeRun(state, run, sid, prev, ctx, cfg, W);
    prev = r.ok ? { id: r.asm.id, end: r.end } : null;
  });
  return state;
}

// ---- 利用者向けの断片(軽くした形) ----
export function fragmentOut(asm, cfg, maxOpt) {
  return {
    id: asm.id, status: asm.admin_state === 'provisional' ? 'provisional' : asm.status, len: asm.slots.length, cyclic: !!asm.cyclic,
    slots: asm.slots.map(s => Object.keys(s.k).sort((a, b) => s.k[b] - s.k[a] || parseInt(a, 10) - parseInt(b, 10)).slice(0, maxOpt || 6).map(k => [parseInt(k, 10), isStar(k) ? 1 : 0, s.k[k]])),
  };
}
