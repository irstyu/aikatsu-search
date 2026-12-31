// 便C-3b: 検索画面の「復元中の配列」。判定は fragments.js、ここは取得のタイミングと表示だけ。
// 確定配列の候補(#results)とは別の欄(#fragResults)に出して、混ざらないようにする。
(function () {
  'use strict';
  var F = window.Fragments, box = document.getElementById('fragResults');
  if (!F || !box) return;
  var mem = {}, wait = {}, list = [], tried = 0;
  var ST = { fragment: '復元中', provisional: '仮確定', confirmed: '自動確定' };
  var HIGH = ['PAR', 'PR', 'ER'], SHOW = 5;
  function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function ss(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  var storage = { getItem: function (k) { return localStorage.getItem(k); }, setItem: function (k, v) { localStorage.setItem(k, v); }, removeItem: function (k) { localStorage.removeItem(k); }, key: function (i) { return localStorage.key(i); }, get length() { return localStorage.length; } };
  function who() { return ls('aikatsu_code_v2') + '|' + (ls('aikatsu_owner_key_v1') || ss('aikatsu_owner_key_v1')); }
  function edNow() { var s = $('editionSelect'); return (s && s.value) || '1'; }

  function fetchEd(ed) {
    if (wait[ed]) return;
    tried = Date.now();
    wait[ed] = F.load(ed, { fetch: window.fetch.bind(window), storage: storage, code: ls('aikatsu_code_v2'), ownerKey: ls('aikatsu_owner_key_v1') || ss('aikatsu_owner_key_v1'),
      signal: function () { return window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined; } })
      .then(function (d) {
        delete wait[ed];
        if (d.reason === 'auth') mem = {}; // 認証できなければ、他の弾の表示中の内容も捨てる
        d.by = who(); mem[ed] = d; draw();
      });
  }
  function ensure(ed) {
    if (mem[ed] && mem[ed].at && Date.now() - mem[ed].at > F.TTL) delete mem[ed]; // 開きっぱなしでも期限切れは出さない
    if (wait[ed] || (mem[ed] && mem[ed].by === who())) return; // コードを入れた・入れ直したときは取り直す
    fetchEd(ed);
    if (window.CardMaster) CardMaster.load(ed).then(draw);
  }
  // 開きっぱなしの画面でも失効に気づけるように、通信が戻ったとき・画面に戻ったときに確認し直す
  // (認証できなかったあとは、失敗の回数を増やさないように繰り返さない)
  function recheck() { var ed = edNow(); if (mem[ed] && mem[ed].reason !== 'auth') { Object.keys(mem).forEach(function (k) { if (k !== ed) delete mem[k]; }); fetchEd(ed); } }
  window.addEventListener('online', recheck);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - tried > 60000) recheck(); });
  // 別のタブで失効が分かった(コードが消えた)ときは、こちらの表示も消す
  window.addEventListener('storage', function (e) { if (e.key === 'aikatsu_code_v2') { mem = {}; lastHtml = null; draw(); } });
  window.addEventListener('cardmaster:update', draw);

  // ---- カードの名前・レアリティ(分からなければ番号だけ) ----
  var maps = {};
  function info(ed, n, s) {
    var m = maps[ed] || {}, c = m[n + '|' + s], name = c ? c.name : '', r = c ? c.rarity : '';
    if (ed === '1') { // 第1弾は、配列データと同じ表記にそろえる
      var b = cards.filter(function (x) { return x.id === n && (x.star ? 1 : 0) === s; })[0];
      if (b) { name = name || b.name; r = rarOf[b.id + '|' + b.name + '|' + s] || r; }
    }
    var alt = m[n + '|' + (s ? 0 : 1)]; return { name: name || '', rarity: s ? 'PAR' : (r || ''), landscape: !!((c && c.landscape) || (alt && alt.landscape)) };
  }
  function loadMap(ed) {
    var v = window.CardMaster && CardMaster.peek(ed), m = {};
    ((v && v.cards) || []).forEach(function (c) { m[c.n + '|' + (c.s ? 1 : 0)] = c; });
    maps[ed] = m;
  }

  function optHtml(ed, o) {
    var i = info(ed, o[0], o[1]), img = getCardImagePath(o[0], !!o[1], ed);
    return '<div class="rare-opt">' + (img ? cbox(img, { id: o[0], star: !!o[1], name: i.name, land: !!i.landscape }, 'thumb') : '') +
      '<span>' + (o[1] ? 'PR★ ' : '') + Number(o[0]) + (i.name ? ':' + esc(i.name) : '') + ' ' + badge(i.rarity) + '</span></div>';
  }
  function slotRarity(ed, slot) {
    var rs = slot.map(function (o) { return info(ed, o[0], o[1]).rarity; });
    return HIGH.filter(function (r) { return rs.indexOf(r) >= 0; })[0] || '';
  }
  function line(ed, slot, label, r) {
    return '<div class="rareline' + (r ? ' rarity-' + r : '') + '"><span class="distance">' + label + '</span><div class="optname-container">' + slot.map(function (o) { return optHtml(ed, o); }).join('') + '</div></div>';
  }
  // この先の高レア。周回する断片は一周ぶん、そうでない断片は分かっている終わりまで
  function ahead(ed, f, last) {
    var out = [], L = f.slots.length, max = f.cyclic ? L - 1 : L - 1 - last;
    for (var d = 1; d <= max; d++) {
      var slot = f.slots[(last + d) % L], r = slotRarity(ed, slot);
      if (r) out.push(line(ed, slot, 'あと' + d + '枚', r));
    }
    return out;
  }
  function more(btnOpen, btnClose, inner) {
    return '<button type="button" class="restbtn" data-open="' + btnOpen + '" data-close="' + btnClose + '" onclick="toggleColl(this)">' + btnOpen + '</button><div class="coll"><div class="colli">' + inner + '</div></div>';
  }

  function cardHtml(ed, x, hist) {
    var f = x.frag, i = list.push(x) - 1;
    var label = x.kind === 'cont' ? '連続一致' : x.kind === 'ord' ? '順番一致・間に' + x.gaps + '枠' : '部分一致 ' + x.pct + '%(' + x.matched + '/' + x.total + '枚)';
    var meta = x.total + '枚中' + x.matched + '枚が一致 / ' + (x.beyond ? '現在位置は、分かっている部分より先です(続きは未判明)' : '現在位置: この断片の' + (x.last + 1) + '番目');
    if (x.kind === 'part') {
      meta += '<br><span class="missline">合わなかったカード: ' + x.miss.map(function (m) { var c = hist[m.index]; return (m.index + 1) + '枚目 ' + c.id + (c.name ? ':' + esc(c.name) : ''); }).join('、') + '</span>';
      var same = F.sameRarity(x, hist, function (n, s) { return info(ed, n, s).rarity; });
      if (same) meta += '<br><span class="fragref">参考: 合わなかった' + x.miss.length + '枚のうち' + same + '枚は、その枠の候補と同じレアリティです(一致には数えていません)</span>';
    }
    var a = x.beyond ? [] : ahead(ed, f, x.last);
    return '<div class="cardresult frag"><div class="crin"><div class="rhead">' + (layout === 'dual' ? sideDot(x.side) : '') + '<strong>' + (ST[f.status] || '復元中') + 'の断片(' + f.slots.length + '枚)</strong><span class="matchtype' + (x.kind === 'cont' ? '' : ' gap') + '">' + label + '</span></div>' +
      '<div class="meta">' + meta + '</div>' +
      '<div class="rares"><b>この先の高レア(分かっている範囲)</b>' + (a.length ? a.slice(0, SHOW).join('') + (a.length > SHOW ? more('続きを表示(' + (a.length - SHOW) + '件)', 'たたむ', a.slice(SHOW).join('')) : '') : '<div class="meta">この先に、分かっている高レアはありません</div>') + '</div>' +
      '<button type="button" class="restbtn fragall" data-i="' + i + '">断片の全カードを見る</button><div class="fraglist" hidden></div></div></div>';
  }
  function section(ed, title, items, hist, extra) {
    if (!items.length && !extra) return '';
    var html = items.slice(0, SHOW).map(function (x) { return cardHtml(ed, x, hist); }).join('');
    var rest = items.slice(SHOW);
    if (rest.length) html += more('ほか' + rest.length + '件を表示', 'たたむ', rest.map(function (x) { return cardHtml(ed, x, hist); }).join(''));
    return '<div class="sect"><div class="secthead"><h3>' + title + '</h3><span class="sectcnt">' + items.length + '件</span>' + (extra || '') + '</div>' + (html || '<div class="sectnone">該当なし</div>') + '</div>';
  }
  function when(t) { var d = new Date(t), z = function (n) { return n < 10 ? '0' + n : n; }; return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + z(d.getMinutes()); }
  function status(d) {
    if (!d) return '<div class="fragstat">読み込み中…</div>';
    if (d.from === 'net') return '<div class="fragstat">取得: ' + when(d.at) + '</div>';
    if (d.reason === 'auth' || d.reason === 'nocred') return '<div class="fragstat warn">アクセスコードを確認できないため、表示できません。</div>';
    var why = d.reason === 'network' ? '通信できないため' : 'サーバーから取得できないため';
    if (d.from === 'cache') return '<div class="fragstat warn">' + why + '、この端末に保存した情報を表示しています(取得: ' + when(d.at) + ')</div>';
    if (d.expired) return '<div class="fragstat warn">' + why + '、表示できません。この端末に保存した情報は、取得から24時間を過ぎたため消しました。</div>';
    return '<div class="fragstat warn">' + why + '、まだ表示できる情報がありません。</div>';
  }

  // 片側ぶんの断片の照合
  function sideFrags(ed, side, hist, frags, minLen, shown, open) {
    var th = partTh(), c = F.classify(frags, hist, { th: th, minLen: minLen });
    var total = c.cont.length + c.ord.length + c.part.length;
    c.cont.concat(c.ord, c.part).forEach(function (x) { x.side = side; });
    var ctl = open ? '<span class="thctl"><span>一致率</span><button type="button" onclick="setPartTh(-10)" aria-label="しきい値を下げる">−</button><b>' + th + '%以上</b><button type="button" onclick="setPartTh(10)" aria-label="しきい値を上げる">＋</button></span>' : '';
    var near = c.ord.filter(function (x) { return x.gaps <= ORD_FAR; }), far = c.ord.filter(function (x) { return x.gaps > ORD_FAR; });
    var html = section(ed, '連続一致の断片', c.cont, hist) + section(ed, '順番一致の断片', near, hist) +
      (far.length ? more('間が大きい断片(' + far.length + '件)を表示', 'たたむ', far.map(function (x) { return cardHtml(ed, x, hist); }).join('')) : '') +
      section(ed, '部分一致の断片', c.part, hist, ctl);
    if (!total) html += '<div class="sectnone">' + (shown ? '一致する断片はありません' : minLen + '枚以上の断片は、まだありません') + '</div>';
    return { total: total, html: html };
  }

  var lastHtml = null;
  function draw() {
    var ed = edNow(), open = !hasArrays(ed);
    ensure(ed); loadMap(ed);
    var d = mem[ed], frags = ((d && d.fragments) || []).filter(function (f) { return f.status !== 'provisional' && f.status !== 'confirmed' && f.slots.length < 100; });
    var minLen = F.getMin(storage, d && d.params && d.params.frag_min);
    var shown = frags.filter(function (f) { return f.slots.length >= minLen; }).length;
    var sides = viewSides(), any = sides.some(function (s) { return histories[s].length; });
    // 確定配列がある弾では、断片が1つも無いうちは何も出さない
    if (!open && ((!frags.length && !(d && d.reason === 'auth')) || !any)) { if (lastHtml !== '') box.innerHTML = lastHtml = ''; return; }
    list = [];
    var head = '<div class="resulttitle"><h2>復元中の配列(参考)</h2></div><div class="fragnote">みんなの投稿から復元している途中の情報です。確定した配列ではありません。表示する断片の長さの下限は3枚です。</div>' +
      status(d) +
      '<div class="fragmin"><label>表示する断片の長さ <input type="number" inputmode="numeric" min="3" max="100" id="fragMin" value="' + minLen + '"> 枚以上</label><span>' + shown + '個</span></div>';
    var res = sides.map(function (s) {
      var h = histories[s];
      return h.length ? Object.assign({ s: s }, sideFrags(ed, s, h, frags, minLen, shown, open)) : { s: s, html: null };
    });
    var body = any ? sideWrap(res) : '<div class="sectnone">カードを入力すると、一致する断片がここに出ます</div>';
    if (open && any) $('candidateCount').textContent = '復元中の候補 ' + countText(res);
    var html = head + body;
    if (html !== lastHtml) box.innerHTML = lastHtml = html; // 中身が同じなら作り直さない(開いた一覧を保つ)
  }

  box.addEventListener('change', function (e) { if (e.target.id === 'fragMin') { F.setMin(storage, e.target.value); lastHtml = null; draw(); } });
  box.addEventListener('click', function (e) {
    var b = e.target.closest('.fragall'); if (!b) return;
    var x = list[+b.dataset.i], el = b.nextElementSibling; if (!x || !el) return;
    if (!el.hidden) { el.hidden = true; b.textContent = '断片の全カードを見る'; return; }
    var ed = edNow();
    el.innerHTML = x.frag.slots.map(function (slot, k) {
      var cur = !x.beyond && k === x.last;
      return '<div class="fragslot' + (cur ? ' now' : '') + '">' + line(ed, slot, (k + 1) + (cur ? '<br>現在' : ''), slotRarity(ed, slot)) + '</div>';
    }).join('');
    el.hidden = false; b.textContent = 'たたむ';
  });

  var st = document.createElement('style');
  st.textContent = '#fragResults .resulttitle{margin-top:24px}.fragnote,.fragstat{font-size:.76rem;color:#70778c;margin:4px;line-height:1.5}.fragstat.warn{color:#8a6414;background:#fff8dc;border:1.5px solid #e8a812;border-radius:10px;padding:8px 10px}' +
    '.fragmin{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:.82rem;font-weight:700;color:#573647;background:#fff;border-radius:12px;padding:8px 12px;margin:8px 0}.fragmin input{width:64px;font-size:16px;padding:6px 8px;border:1px solid #d9dde8;border-radius:10px;text-align:center}' +
    '#fragResults .rhead{flex-wrap:wrap;gap:6px}.fragref{color:#70778c}.fraglist{max-height:55vh;overflow:auto}.fragslot.now{outline:3px solid #e85b91;border-radius:10px;margin:4px 3px}#fragResults .rare-opt span{word-break:break-all}';
  document.head.appendChild(st);

  var r0 = window.render;
  window.render = function () { var v = r0.apply(this, arguments); try { draw(); } catch (e) { console.error(e); } return v; };
  draw();
})();
