// 便D-3: 配列詳細・配列一覧に、第2弾以降の「確定・仮確定した配列」を出す。
// 第1弾は index.html 内蔵の arrays(確定済みの元データ)をそのまま使い、この仕組みは通らない。
// 第2弾以降は /api/fragments(アクセスコードが必要)の確定・仮確定の100枠を、同じ見た目の一覧・詳細にする。
(function (root) {
  'use strict';
  var CIRC = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫';
  var ST = { provisional: '仮確定', confirmed: '確定' };
  // 表示番号: パラレル枠位置の若い順に①〜⑫を振り直す(同位置は元の番号順)。
  // データ側の番号(f.no)・集計・紐づけは変えず、表示の対応だけを入れ替える。
  function dispMap(list) {
    var m = {}, r = 0;
    sortPar(list || []).forEach(function (f) { if (f.no >= 1 && f.no <= 12) m[f.no] = ++r; });
    return m;
  }
  function label(no, map) { var d = map && map[no] ? map[no] : no; return d >= 1 && d <= 12 ? '配列' + CIRC.charAt(d - 1) : '配列(番号未設定)'; }

  // 一覧に出す配列: 確定・仮確定で100枠そろっているもの。番号のあるものを番号順、番号の無いものはあとに
  function pick(frs) {
    var a = (frs || []).filter(function (f) { return f.status !== 'invalid' && (f.len >= 100 || f.status === 'provisional' || f.status === 'confirmed'); });
    a.sort(function (x, y) { return (x.no || 999) - (y.no || 999) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0); });
    return a;
  }
  function parSlot(f) { for (var i = 0; i < f.slots.length; i++) if (f.slots[i].some(function (o) { return o[1]; })) return i; return -1; }

  // パラレル順: PAR枠位置の昇順、PAR枠が無い配列は末尾、同位置は配列番号順。元の並びは変えない
  function sortPar(list) {
    return list.slice().sort(function (x, y) {
      var px = parSlot(x), py = parSlot(y);
      return (px < 0 ? Infinity : px) - (py < 0 ? Infinity : py) || (x.no || 999) - (y.no || 999) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
    });
  }

  // 現在位置より先の高レア枠。周回する配列は一周ぶん、そうでなければ分かっている終わりまで
  function ahead(f, last, ctx) {
    var out = [], L = f.slots.length, max = f.cyclic ? L - 1 : L - 1 - last;
    for (var d = 1; d <= max; d++) {
      var slot = f.slots[(last + d) % L], r = slotRarity(slot, ctx);
      if (r === 'PAR' || r === 'PR' || r === 'ER') out.push({ d: d, slot: slot, r: r });
    }
    return out;
  }
  function aheadHtml(f, last, ctx) {
    var all = ahead(f, last, ctx), pi = -1;
    all.some(function (x, i) { if (x.r === 'PAR') { pi = i; return true; } return false; });
    var cut = pi >= 0 ? Math.max(pi + 1, 5) : 5;
    function line(x) {
      return '<div class="rareline rarity-' + x.r + '"><span class="distance">あと' + x.d + '枚</span>' + ctx.badge(x.r) + '<div class="optname-container">' + x.slot.map(function (o) {
        var i = ctx.info(o[0], o[1]), img = ctx.img(o[0], !!o[1]);
        return '<div class="rare-opt">' + (img ? ctx.cbox(img, { id: o[0], star: !!o[1], name: i.name, land: !!i.landscape }, 'thumb') : '') + '<span>' + (o[1] ? 'PR★ ' : '') + o[0] + (i.name ? ':' + ctx.esc(i.name) : '') + '</span></div>';
      }).join('') + '</div></div>';
    }
    var rest = all.slice(cut), n = rest.length;
    return '<div class="rares"><b>この先の高レア枠</b>' + (all.length ? all.slice(0, cut).map(line).join('') : '<div class="meta">この先に、分かっている高レアはありません</div>') +
      (n ? '<button type="button" class="restbtn" data-open="続きを表示(' + n + '件)" data-close="たたむ" onclick="event.stopPropagation();toggleColl(this)">続きを表示(' + n + '件)</button><div class="coll"><div class="colli">' + rest.map(line).join('') + '</div></div>' : '') + '</div>';
  }

  // ctx = { esc, badge(r), img(id, star), cbox(img, o, kind), info(id, star) -> {name, rarity} }
  function gridBody(list, active, ctx) {
    if (!list.length) return '<div class="empty">この弾の配列はまだありません。確定・仮確定した配列がここに出ます。</div>';
    var map = dispMap(list);
    var ordered = list.slice().sort(function (x, y) { return (map[x.no] || 999) - (map[y.no] || 999) || (x.no || 999) - (y.no || 999); });
    return '<div class="arrgrid">' + ordered.map(function (f) {
      var p = parSlot(f), sub = f.slots.length + '枠' + (f.status === 'provisional' ? '・仮確定' : '');
      if (p >= 0) {
        var os = f.slots[p].filter(function (o) { return o[1]; }), nm = ctx.info(os[0][0], 1).name || (os[0][0] + '');
        sub = 'PR★' + ctx.esc(nm) + (os.length > 1 ? 'ほか' + (os.length - 1) + '種' : '') + '・' + (p + 1) + '枠目';
      }
      var on = f.id === active;
      return '<button class="arrbtn' + (on ? ' active' : '') + '" style="' + (on ? 'border-color:var(--accent);background:#fff0f6;' : '') + '" onclick="showArray(\'' + f.id + '\', -1)"><b>' + label(f.no, map) + '</b><small class="arrpar">' + sub + '</small></button>';
    }).join('') + '</div>';
  }

  function slotRarity(slot, ctx) { // 枠のレアリティ。★があればPAR、なければ候補のうち最初に分かったもの
    if (slot.some(function (o) { return o[1]; })) return 'PAR';
    for (var i = 0; i < slot.length; i++) { var r = ctx.info(slot[i][0], 0).rarity; if (r) return r; }
    return '';
  }
  function detailHtml(f, hi, ctx, map) {
    var slots = f.slots.map(function (s, idx) {
      var r = slotRarity(s, ctx), cur = idx === hi;
      var opts = s.length ? s.map(function (o) {
        var i = ctx.info(o[0], o[1]), img = ctx.img(o[0], !!o[1]);
        return '<div class="slotopt">' + (img ? ctx.cbox(img, { id: o[0], star: !!o[1], name: i.name, land: !!i.landscape }, 'slot') : '') + '<div class="optbody"><span class="opt-text">' + (o[1] ? 'PR★ ' : '') + o[0] + ':' + ctx.esc(i.name || '') + '</span>' + (ctx.info(o[0], o[1]).rarity ? ctx.badge(i.rarity) : '') + '</div></div>';
      }).join('') : '<span class="meta">報告なし</span>';
      return '<div id="slot-' + idx + '" class="slot rarity-' + r + (s.length ? '' : ' emptySlot') + (cur ? ' current-pos' : '') + '">' +
        (cur ? '<div class="current-pos-badge">★ 現在位置(' + (idx + 1) + '枠目)</div>' : '') +
        '<div class="slotin"><span class="slotnum">' + (idx + 1) + '</span><div class="slotopts">' + opts + '</div>' + (s.length ? '' : ctx.badge(r)) + '</div></div>';
    }).join('');
    return '<div class="arrayhead" style="margin-top:20px;"><h2>' + label(f.no, map) + ' 100枠配列表</h2>' +
      (hi >= 0 ? '<span class="badge" style="background:#e85b91;color:#fff;">現在位置:' + (hi + 1) + '枠目</span>' : '') +
      '</div><div class="slotlist">' + slots + '</div>';
  }

  var API = { label: label, pick: pick, gridBody: gridBody, detailHtml: detailHtml, parSlot: parSlot, sortPar: sortPar, dispMap: dispMap, ahead: ahead };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;

  // ---- 画面とのつなぎ(ブラウザだけ) ----
  if (typeof window === 'undefined' || !window.document) { root.ArrEd = API; return; }
  var st = {}; // ed -> {state: 'loading'|'ok'|'auth'|'err', list}
  function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function ss(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  var storage = { getItem: function (k) { return localStorage.getItem(k); }, setItem: function (k, v) { localStorage.setItem(k, v); }, removeItem: function (k) { localStorage.removeItem(k); }, key: function (i) { return localStorage.key(i); }, get length() { return localStorage.length; } };
  function ctx(ed) {
    return { esc: window.esc, badge: window.badge, img: function (id, star) { return window.getCardImagePath(id, star, ed); },
      cbox: function (img, o, kind) { var h = window.cbox(img, o, kind); return o && o.land && h.indexOf(' land') < 0 ? h.replace('class="cbox ', 'class="cbox land ') : h; },
      info: function (id, star) {
        var v = window.CardMaster && CardMaster.peek(ed), c = null;
        var cards = (v && v.cards) || [], alt = null;
        cards.some(function (x) { if (x.n === id && (x.s ? 1 : 0) === (star ? 1 : 0)) { c = x; return true; } return false; });
        // パラレル側に横向きフラグが無いことがある(例: 第2弾45・69)。同じ番号の通常版が横向きなら横向きとして扱う
        cards.some(function (x) { if (x.n === id && (x.s ? 1 : 0) !== (star ? 1 : 0)) { alt = x; return true; } return false; });
        return { name: c ? c.name || '' : '', rarity: star ? 'PAR' : (c ? c.rarity || '' : ''), landscape: !!((c && c.landscape) || (alt && alt.landscape)) };
      } };
  }
  function load(ed, done) {
    var F = window.Fragments; var cbs = done ? [done] : []; st[ed] = { state: 'loading', list: [], cbs: cbs };
    done = function () { cbs.slice().forEach(function (f) { f(); }); }; // 後から開いた画面にも、読み込み完了を知らせる
    if (window.CardMaster) CardMaster.load(ed).then(function () { done && done(); });
    F.load(ed, { fetch: window.fetch.bind(window), storage: storage, code: ls('aikatsu_code_v2'), ownerKey: ls('aikatsu_owner_key_v1') || ss('aikatsu_owner_key_v1'),
      signal: function () { return window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined; } }).then(function (d) {
      var list = pick(d.fragments);
      st[ed] = { state: list.length || d.from !== 'none' ? 'ok' : (d.reason === 'nocred' || d.reason === 'auth' ? 'auth' : 'err'), list: list };
      done && done();
    });
  }
  API.body = function (ed, active, redraw) { // 一覧の本体(読み込み前は案内を出し、読み込めたら描き直す)
    if (!st[ed]) load(ed, redraw); else if (st[ed].state === 'loading' && redraw) st[ed].cbs.push(redraw);
    var s = st[ed];
    if (s.state === 'loading') return '<div class="empty">読み込み中…</div>';
    if (s.state === 'auth') return '<div class="empty">この弾の配列は、アクセスコードを入れると見られます。</div>';
    if (s.state === 'err') return '<div class="empty">読み込めませんでした。通信を確認して、もう一度開いてください。</div>';
    return (window.CardMaster && !CardMaster.peek(ed) ? '<div class="empty">カード情報を読み込み中…</div>' : '') + gridBody(s.list, active, ctx(ed));
  };
  API.list = function (ed, redraw) { if (!st[ed]) load(ed, redraw); else if (st[ed].state === 'loading' && redraw) st[ed].cbs.push(redraw); var s = st[ed]; return s.state === 'ok' ? s.list : null; };
  API.find = function (ed, id) { var s = st[ed]; return s && s.list.filter(function (f) { return f.id === id; })[0] || null; };
  API.len = function (ed, id) { var f = API.find(ed, id); return f ? f.slots.length : 0; };
  API.aheadHtml = function (ed, f, last) { return aheadHtml(f, last, ctx(ed)); };
  API.reload = function (ed) { delete st[ed]; };
  API.html = function (ed, id, hi) { var f = API.find(ed, id), s = st[ed]; return f ? (window.CardMaster && !CardMaster.peek(ed) ? '<div class="empty">カード情報を読み込み中…</div>' : '') + detailHtml(f, hi, ctx(ed), s ? dispMap(s.list) : null) : ''; };
  API.dispMapFor = function (ed) { var s = st[ed]; return s && s.state === 'ok' ? dispMap(s.list) : null; };
  root.ArrEd = API;
})(typeof window !== 'undefined' ? window : globalThis);
