// 便C-3b: 復元中の断片(/api/fragments)と、検索画面の入力の照合。端末への保存もここで行う。
// 判定の定義は検索画面の既知配列と同じ(連続一致 / 順番一致 / 部分一致)。逆順の照合はしない。
// 照合するのは「カード番号と★」だけ。カード名は見ない。レアリティは参考表示だけで、一致率には数えない。
(function (root) {
  'use strict';
  var MIN_DEFAULT = 10, MIN_LOW = 3, MIN_HIGH = 100;
  var TTL = 24 * 60 * 60 * 1000; // 端末に保存した断片の保持期限(取得から24時間)
  var CACHE = 'aikatsu_fragments_v1:', MINKEY = 'aikatsu_frag_min';

  // 手入力でレアリティに PR★ を選んだカードも、パラレルとして扱う
  function par(c) { return c.star || c.rarity === 'PAR' ? 1 : 0; }

  // 断片の枠 = [[番号, ★(0/1), 票数], ...]。候補のどれか1つと、番号・★が同じなら一致
  function hit(slot, c) {
    var n = Number(c.id), s = par(c);
    for (var i = 0; i < slot.length; i++) if (slot[i][0] === n && slot[i][1] === s) return true;
    return false;
  }

  // 順番どおりに並ぶ位置(間は飛んでよい)。間の枠数が最小、同じなら最後の位置が手前のもの
  function ordered(slots, input) {
    var layer = [], i, j;
    for (i = 0; i < slots.length; i++) layer[i] = hit(slots[i], input[0]) ? { g: 0, i: i, prev: null } : null;
    for (j = 1; j < input.length; j++) {
      var next = [], best = null, any = false;
      for (i = 0; i < slots.length; i++) {
        next[i] = null;
        if (best && hit(slots[i], input[j])) { next[i] = { g: best.g + (i - best.i - 1), i: i, prev: best }; any = true; }
        var nd = layer[i];
        if (nd && (!best || nd.g - nd.i < best.g - best.i)) best = nd;
      }
      if (!any) return null;
      layer = next;
    }
    var r = null;
    layer.forEach(function (x) { if (x && (!r || x.g < r.g || (x.g === r.g && x.i < r.i))) r = x; });
    return r && { gaps: r.g, last: r.i };
  }

  // 入力と同じ長さの窓をずらして、一致枚数が最大の位置を探す。
  // 周回する断片(100枠)だけ最後→先頭をつなぐ。つながらない断片は、端からはみ出したカードを不一致にする
  function windowed(slots, cyclic, input) {
    var n = input.length, L = slots.length, best = null;
    for (var s = cyclic ? 0 : 1 - n; s < L; s++) {
      var m = 0, hits = [], at = [];
      for (var j = 0; j < n; j++) {
        var p = cyclic ? (s + j) % L : s + j;
        var inside = p >= 0 && p < L;
        at.push(inside ? p : null);
        var ok = inside && hit(slots[p], input[j]);
        hits.push(ok); if (ok) m++;
      }
      if (!m) continue;
      var score = m * 2 + (hits[n - 1] ? 1 : 0); // 同点なら、最後の入力カードが合う窓を優先(既存と同じ)
      if (!best || score > best.score) best = { score: score, matched: m, hits: hits, at: at, last: cyclic ? (s + n - 1) % L : s + n - 1 };
    }
    return best;
  }

  // 1つの断片の判定。当てはまらなければ null
  function judge(frag, input, th) {
    var n = input.length, slots = frag.slots;
    if (!n || !slots || !slots.length) return null;
    var o = ordered(slots, input);
    if (o) return result(frag, o.gaps === 0 ? 'cont' : 'ord', n, n, o.gaps, o.last, []);
    var w = windowed(slots, !!frag.cyclic, input);
    if (!w) return null;
    if (w.matched === n) return result(frag, 'cont', n, n, 0, w.last, []);
    if (w.matched < 2 || w.matched * 100 < th * n) return null; // 分母は入力枚数(断片の長さではない)
    var miss = [];
    w.hits.forEach(function (ok, j) { if (!ok) miss.push({ index: j, slot: w.at[j] }); });
    return result(frag, 'part', w.matched, n, 0, w.last, miss);
  }
  function result(frag, kind, matched, total, gaps, last, miss) {
    return { frag: frag, kind: kind, matched: matched, total: total, pct: Math.round(matched * 100 / total), gaps: gaps, last: last, beyond: !frag.cyclic && last >= frag.slots.length, miss: miss };
  }

  // 断片の一覧を、連続→順番→部分に分ける。minLen 未満の断片は出さない(入力枚数には下限なし)
  function classify(frags, input, opt) {
    var out = { cont: [], ord: [], part: [] };
    (frags || []).forEach(function (f, order) {
      if (!f || !f.slots || f.slots.length < opt.minLen) return;
      var r = judge(f, input, opt.th);
      if (r) { r.order = order; out[r.kind].push(r); }
    });
    var byOrder = function (a, b) { return a.order - b.order; }; // サーバーの順(長い順)
    out.cont.sort(byOrder);
    out.ord.sort(function (a, b) { return a.gaps - b.gaps || byOrder(a, b); });
    out.part.sort(function (a, b) { return b.matched - a.matched || byOrder(a, b); });
    return out;
  }

  // 参考情報: 合わなかったカードのうち、その枠の候補と同じレアリティのものが何枚か。判定や一致率には使わない
  // rarityOf(番号, ★) → 'N' などの文字列(分からなければ '')
  function sameRarity(res, input, rarityOf) {
    var c = 0;
    res.miss.forEach(function (m) {
      if (m.slot === null) return;
      var card = input[m.index], r = rarityOf(Number(card.id), par(card)) || card.rarity || '';
      if (r && res.frag.slots[m.slot].some(function (o) { return rarityOf(o[0], o[1]) === r; })) c++;
    });
    return c;
  }

  // ---- 表示する断片の最低の長さ ----
  function clampMin(v) { v = parseInt(v, 10); return isNaN(v) ? null : Math.min(MIN_HIGH, Math.max(MIN_LOW, v)); }
  // 利用者が選んだ値 → サーバーの設定値 → 10
  function getMin(storage, serverDefault) {
    var v = null; try { v = clampMin(storage.getItem(MINKEY)); } catch (e) {}
    return v !== null ? v : (clampMin(serverDefault) || MIN_DEFAULT);
  }
  function setMin(storage, v) { v = clampMin(v); if (v !== null) { try { storage.setItem(MINKEY, String(v)); } catch (e) {} } return v; }

  // ---- 取得と端末への保存 ----
  function readCache(storage, ed) {
    try { var d = JSON.parse(storage.getItem(CACHE + ed)); return d && Array.isArray(d.fragments) ? d : null; } catch (e) { return null; }
  }
  // 保存した断片をすべて消す(コードが失効したとき)
  function purge(storage) {
    try { for (var i = storage.length - 1; i >= 0; i--) { var k = storage.key(i); if (k && k.indexOf(CACHE) === 0) storage.removeItem(k); } } catch (e) {}
  }
  // 失効を確認したとき、この端末に保存した断片をすべて消す
  function purge(storage) {
    try {
      var keys = [];
      for (var i = 0; i < storage.length; i++) { var k = storage.key(i); if (k && k.indexOf(CACHE) === 0) keys.push(k); }
      keys.forEach(function (k) { storage.removeItem(k); });
    } catch (e) {}
  }
  // 取得できたら保存。保存済みを返すのは「認証情報があって、通信かサーバーの不調で取れないとき」だけ。
  // コードの失効(bad_code)を確認したら保存済みを消す。認証情報が無い・認証が通らないときは何も見せない
  // io = { fetch, storage, code, ownerKey(管理者の端末), signal(通信の打ち切り), now }
  async function load(ed, io) {
    ed = String(ed);
    var none = function (reason) { return { from: 'none', reason: reason, edition: ed, at: 0, params: {}, fragments: [] }; };
    var cred = io.code ? { 'X-Access-Code': io.code } : io.ownerKey ? { 'X-Owner-Key': io.ownerKey } : null;
    if (!cred) return none('nocred');
    var reason = 'network';
    try {
      var r = await io.fetch('/api/fragments?edition=' + encodeURIComponent(ed) + '&min_len=1', { headers: Object.assign({ 'Accept': 'application/json' }, cred), cache: 'no-store', signal: io.signal && io.signal() });
      var j = null; try { j = await r.json(); } catch (e) {}
      if (r.ok && j && j.ok && Array.isArray(j.fragments)) {
        var d = { edition: ed, at: io.now ? io.now() : Date.now(), params: j.params || {}, fragments: j.fragments };
        try { io.storage.setItem(CACHE + ed, JSON.stringify(d)); } catch (e) {}
        return Object.assign({ from: 'net' }, d);
      }
      if (r.status === 401 && io.code && j && j.error && j.error.code === 'bad_code') {
        if (io.ownerKey) return load(ed, Object.assign({}, io, { code: '' })); // 管理者はオーナーキーで読み直す
        purge(io.storage);
        return none('auth');
      }
      if (r.status === 401 || r.status === 429) return none('auth'); // 見せないが、失効とは限らないので消さない
      reason = 'server';
    } catch (e) {}
    var c = readCache(io.storage, ed);
    if (c && !((io.now ? io.now() : Date.now()) - c.at <= TTL)) {
      try { io.storage.removeItem(CACHE + ed); } catch (e) {}
      var x = none(reason); x.expired = true; return x;
    }
    return c ? Object.assign({ from: 'cache', reason: reason }, c) : none(reason);
  }

  var API = { TTL: TTL, judge: judge, classify: classify, sameRarity: sameRarity, getMin: getMin, setMin: setMin, load: load, readCache: readCache };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Fragments = API;
})(typeof window !== 'undefined' ? window : globalThis);
