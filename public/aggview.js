// 便C-2: 管理画面「集計・復元」タブの表示部品(HTMLの文字列を作るだけ。通信も画面の操作もしません)
// manage.html から使う。tests/aggview.test.mjs で、実際のAPIの返り値を流して確かめている
(function (root) {
  'use strict';
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function E(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  var ANOM = {
    many_options: '通常の枠なのに、候補のカードの種類が多すぎる枠があります',
    many_par_options: 'パラレル枠の候補の種類が多すぎます',
    over_100: '100枠を超えていて、先頭に重ねても合いません(周回にならない)'
  };
  function anomalyText(a) { return ANOM[a] || a; }
  function edName(ctx, ed) { return (ctx.ed && ctx.ed[ed]) || ('第' + ed + '弾'); }
  // SQLiteの日時(UTC)を日本時間の表示にする
  function jst(s) {
    if (!s) return '-';
    var m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(s);
    if (!m) return String(s);
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + 9 * 3600 * 1000);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }
  function keyN(k) { return parseInt(k, 10); }
  function keyStar(k) { return /\*$/.test(String(k)); }
  // カードのキー("26" / "26*")の表示。名前が分かれば名前も出す
  function cardText(ctx, ed, k) { return ctx.nm ? ctx.nm(ed, k) : String(k); }

  // カードの画像(読めない時は枠だけ残す)
  function imgTag(ctx, ed, k) {
    if (!ctx.img) return '';
    return '<span class="ag-im"><img src="' + E(ctx.img(ed, k)) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'"></span>';
  }

  // 状態のチップ(自動確定 / 仮確定 / 復元中 + 確認済み + 要確認)
  var CIRC = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫';
  // 表示番号: パラレル枠位置の若い順に振り直した番号(利用者画面と同じ基準)。
  // キー=データ側の旧番号、値=表示する新番号。データ側(known_link等)は変えず、表示変換だけ。
  var DISP = {
    '1': { 4: 1, 1: 2, 8: 3, 6: 4, 9: 5, 12: 6, 2: 7, 10: 8, 3: 9, 11: 10, 7: 11, 5: 12 },
    '2': { 7: 1, 6: 2, 9: 3, 2: 4, 11: 5, 4: 6, 5: 7, 12: 8, 3: 9, 8: 10, 10: 11, 1: 12 }
  };
  function dispNo(ed, no) { var m = DISP[String(ed)]; return m && m[no] ? m[no] : no; }
  function arrLabel(ed, no) { var d = dispNo(ed, no); return '配列' + (d >= 1 && d <= 12 ? CIRC.charAt(d - 1) : d); }
  // 既知配列への紐づけのラベル(例: 配列⑫ 自動 / 配列⑨ 固定 / 紐づけなし 手動)
  function linkText(it) {
    var l = it.link; if (!l) return '';
    var src = l.source === 'auto' ? '自動' : l.source === 'fixed' ? '固定' : '手動';
    return (l.no === 0 ? '紐づけなし' : arrLabel(it.edition, l.no)) + ' ' + src;
  }
  function chips(it) {
    var h = '';
    if (it.admin_state === 'confirmed') h += '<span class="ag-chip c">手動確定</span>';
    else if (it.status === 'provisional') h += '<span class="ag-chip b">仮確定</span>';
    else if (it.status === 'confirmed') h += '<span class="ag-chip c">自動確定</span>';
    else h += '<span class="ag-chip a">復元中</span>';
    if (it.admin_state === 'ack') h += '<span class="ag-chip k">確認済み</span>';
    if (it.needs_review) h += '<span class="ag-chip r">要確認</span>';
    if (it.link) h += '<span class="ag-chip l' + (it.link.no === 0 ? ' z' : '') + '">' + E(linkText(it)) + '</span>';
    return h;
  }

  function itemRow(it, ctx, withEd) {
    var len = it.length + (it.cyclic ? '枠(周回する100枠)' : '枠');
    var sub = '報告が一番少ない枠: 投稿' + it.min_support + '件 ・ もとになった並び ' + it.runs + '件';
    if (it.contra) sub += ' ・ 食い違いでつながなかった ' + it.contra + '回';
    var an = (it.anomaly || []).map(function (a) { return '<div class="ag-an">' + E(anomalyText(a)) + '</div>'; }).join('');
    return '<div class="ag-row' + (it.needs_review ? ' rv' : '') + '" data-id="' + E(it.id) + '">' +
      '<div class="ag-h"><label class="ag-sel"><input type="checkbox" data-sel="' + E(it.id) + '"' + (it.cyclic || it.length >= 100 ? '' : ' disabled') + '></label><b>' + (withEd ? E(edName(ctx, it.edition)) + ' ' : '') + E(len) + '</b>' + chips(it) + '</div>' +
      '<div class="note2">' + E(sub) + ' ・ 更新 ' + E(jst(it.updated_at)) + '</div>' + an + '</div>';
  }

  // 要確認の一覧(どの弾でも、目に留まるように一番上に出す)
  function warnHtml(states, ctx) {
    var list = [];
    (states || []).forEach(function (st) { (st.assemblies || []).forEach(function (it) { if (it.needs_review) list.push(it); }); });
    if (!list.length) return '<div class="ag-ok">要確認の配列候補はありません</div>';
    return '<div class="ag-warn"><b>要確認 ' + list.length + '件</b>' +
      '<div class="note2">法則性から見て余程おかしい配列候補です(それ以外は確認なしで反映されています)。タップして中身を見て、問題なければ「確認済みにする」を押してください。</div>' +
      list.map(function (it) { return itemRow(it, ctx, true); }).join('') + '</div>';
  }

  function statsText(s) {
    if (!s) return '';
    var t = '投稿 ' + (s.subs || 0) + '件を、続けて出た並び ' + (s.runs || 0) + '件に分けました(短すぎて使わない ' + (s.short || 0) + ' ・ 登録済みの配列に一致 ' + (s.known_runs || 0) +
      ' ・ 断片につないだ ' + (s.placed || 0) + ' ・ 新しい断片 ' + (s.created || 0) + ' ・ 断片どうしをまとめた ' + (s.merged || 0) + ')';
    var skip = (s.ambiguous || 0) + (s.rejected_par || 0) + (s.rejected_conflict || 0);
    if (skip) t += '。使わなかった並び ' + skip + '件(置ける場所が決められない ' + (s.ambiguous || 0) + ' ・ パラレルが2か所になる ' + (s.rejected_par || 0) + ' ・ 重なる部分が食い違う ' + (s.rejected_conflict || 0) + ')';
    return t;
  }

  // 既知配列への当てはめの証拠と、既知との差分(候補追加の手がかり)
  function knownHtml(st, ctx) {
    var ks = (st.known || []).slice().sort(function (a, b) { return dispNo(st.edition, keyN(a.no)) - dispNo(st.edition, keyN(b.no)); });
    var ex = st.extras || [], can = String(st.edition) === '1';
    if (!ks.length && !ex.length) return '';
    var added = {};
    ex.forEach(function (x) { added[x.array_no + ':' + x.slot_no + ':' + x.card_id + (x.star ? '*' : '')] = 1; });
    var btn = function (act, no, slot, card, label) { return ' <button type="button" class="btn" data-kx="' + act + '" data-no="' + E(no) + '" data-slot="' + slot + '" data-card="' + E(card) + '">' + label + '</button>'; };
    var nDiff = 0;
    var body = ks.map(function (k) {
      var ds = Object.keys(k.diffs || {}).map(function (key) {
        var i = key.indexOf(':');
        return { slot: parseInt(key.slice(0, i), 10), card: key.slice(i + 1), c: k.diffs[key] };
      }).filter(function (d) { return !added[k.no + ':' + d.slot + ':' + d.card]; }).sort(function (a, b) { return b.c - a.c || a.slot - b.slot; });
      nDiff += ds.length;
      var dl = ds.slice(0, 10).map(function (d) {
        return '<div class="ag-df' + (d.c >= 2 ? ' m' : '') + '">' + d.slot + '枠: ' + E(cardText(ctx, st.edition, d.card)) + ' ×' + d.c + (d.c >= 2 ? ' ★複数の報告' : '') + (can ? btn('add', k.no, d.slot, d.card, '追加する') : '') + '</div>';
      }).join('');
      if (ds.length > 10) dl += '<div class="note2">ほか ' + (ds.length - 10) + '件</div>';
      return '<div class="ag-k"><b>' + E(arrLabel(st.edition, keyN(k.no))) + '</b> ・ 一致した並び ' + (k.runs || 0) + '件(連続一致 ' + (k.cont || 0) + ' ・ 順番一致 ' + (k.ord || 0) + ' ・ 部分一致 ' + (k.part || 0) + ')' +
        (ds.length ? '<div class="note2">登録に無いカードの報告:</div>' + dl : '') + '</div>';
    }).join('');
    var exl = ex.length ? '<div class="note2">追加済み(検索画面の候補に重ねて表示中)</div>' + ex.map(function (x) {
      var card = x.card_id + (x.star ? '*' : '');
      return '<div class="ag-df">' + E(arrLabel(st.edition, keyN(x.array_no))) + ' ' + x.slot_no + '枠: ' + E(cardText(ctx, st.edition, card)) + btn('del', x.array_no, x.slot_no, card, '取り消す') + '</div>';
    }).join('') : '';
    return '<details class="ag-det"' + (ctx.kxOpen ? ' open' : '') + '><summary>登録済みの配列との照らし合わせ(' + ks.length + '配列' + (nDiff ? ' ・ 登録と違うカード ' + nDiff + '件' : '') + ')</summary>' +
      '<div class="note2">登録済みの配列に一致した投稿を、枠ごとに数えたものです。「登録に無いカード」は、部分一致した投稿のうち、その枠に登録されている候補と合わなかったカードです。同じ報告が複数あれば候補追加の手がかりです(1件だけのものは入力ミスの可能性があります)。この結果で登録済みの配列が自動で書き換わることはありません。</div>' +
      exl + body + '</details>';
  }

  function stateCard(st, ctx) {
    var h = '<div class="ag-st"><div class="ag-h"><b>' + E(edName(ctx, st.edition)) + '</b>';
    if (st.building) h += '<span class="ag-chip a">作り直し中</span>';
    else if (st.needs_rebuild) h += '<span class="ag-chip a">作り直し待ち</span>';
    if (st.pending > 0) h += '<span class="ag-chip a">未処理 ' + st.pending + '件</span>';
    var open = !!(ctx.open && ctx.open[st.edition]), hopen = !!(ctx.hist && ctx.hist[st.edition]);
    var done = function (it) { return (it.admin_state === 'confirmed' || it.status === 'confirmed') && !it.needs_review; };
    var all = st.assemblies || [], old = all.filter(done);
    h += '<button type="button" class="btn fill" data-hist="' + E(st.edition) + '" style="margin-left:auto">履歴 ' + old.length + '</button><button type="button" class="btn" data-fold="' + E(st.edition) + '">' + (open ? '格納する' : '開く') + '</button></div>';
    h += '<div class="ag-hist"' + (hopen ? '' : ' style="display:none"') + '><div class="note2">確定した配列</div>' + (old.length ? old.map(function (it) { return itemRow(it, ctx, false); }).join('') : '<div class="note2">まだありません</div>') + '</div>';
    h += '<div class="note2">処理済み ' + (st.processed || 0) + '件 ・ 未処理 ' + (st.pending || 0) + '件 ・ 最終処理 ' + E(jst(st.last_run_at)) + '(日本時間)</div>';
    if (st.last_error) h += '<div class="msg show err" style="margin:6px 0">直近のエラー: ' + E(st.last_error) + '</div>';
    var s = statsText(st.stats);
    if (s) h += '<div class="note2">' + E(s) + '</div>';
    h += '<div class="ag-fold"' + (open ? '' : ' style="display:none"') + '>';
    var as = all.filter(function (it) { return !done(it); });
    if (as.some(function (it) { return it.cyclic || it.length >= 100; })) h += '<div class="row2 ag-bulk"><button type="button" class="btn" data-selall="1">100枠そろいを全て選ぶ</button><button type="button" class="btn fill" data-bulk="confirmed">選んだものを確定</button></div>';
    h += as.length ? as.map(function (it) { return itemRow(it, ctx, false); }).join('') : '<div class="note2">未確定・要確認の配列候補はありません</div>';
    h += knownHtml(st, ctx);
    h += '</div>';
    h += '<div class="row2"><button type="button" class="btn red" data-rb="' + E(st.edition) + '">この弾の集計を作り直す</button></div></div>';
    return h;
  }

  function summaryText(states) {
    var c = 0, p = 0, f = 0, r = 0;
    (states || []).forEach(function (st) {
      (st.assemblies || []).forEach(function (it) {
        if (it.status === 'provisional') p++; else if (it.status === 'confirmed') c++; else f++;
        if (it.needs_review) r++;
      });
    });
    return '自動確定 ' + c + ' ・ 仮確定 ' + p + ' ・ 復元中の断片 ' + f + ' ・ 要確認 ' + r;
  }

  // 詳細(枠ごとの候補と票数)。item は GET /api/admin/agg/items/:id の item
  function detailHtml(it, ctx) {
    var minSup = (ctx.params && ctx.params.CONFIRM_MIN_SUPPORT) || 2;
    var h = '<h2 style="margin:0 0 6px">配列候補の詳細</h2>' +
      '<div class="note2">' + E(edName(ctx, it.edition)) + ' ・ ' + it.length + '枠' + (it.cyclic ? '(周回する100枠。1枠目がどこかは分かりません。番号は組み立て上の相対位置です)' : '(まだ100枠そろっていません。番号は組み立て上の相対位置です)') + '</div>' +
      '<div class="ag-h">' + chips(it) + '</div>';
    (it.anomaly || []).forEach(function (a) { h += '<div class="ag-an">' + E(anomalyText(a)) + '</div>'; });
    h += '<div class="note2">報告が一番少ない枠: 投稿' + it.min_support + '件(自動確定には、どの枠も' + minSup + '件以上が必要) ・ もとになった並び ' + it.runs + '件 ・ 食い違いでつながなかった ' + it.contra + '回' +
      (it.confirmed_at ? ' ・ 自動確定 ' + E(jst(it.confirmed_at)) : '') + '</div>';
    var locked = (it.admin_state === 'confirmed' || it.status === 'confirmed') && !it.needs_review;
    if (locked) h += '<div class="row2" style="flex-wrap:nowrap"><button type="button" class="btn" id="agEdit" style="white-space:nowrap;min-width:132px">修正する</button><button type="button" class="btn fill" id="agDClose" style="white-space:nowrap">× 閉じる</button></div>';
    h += '<div class="ag-ops"' + (locked ? ' style="display:none"' : '') + '><div class="row2" style="flex-wrap:nowrap">' +
      (it.admin_state === 'confirmed' ? '<button type="button" class="btn red" data-st="null">確定を取り消す</button>' : '<button type="button" class="btn fill" data-st="confirmed">確定にする</button>') +
      (it.admin_state === 'provisional' ? '<button type="button" class="btn" data-st="null">仮確定を解除</button>' : '<button type="button" class="btn blue" data-st="provisional">仮確定にする</button>') +
      (it.admin_state !== 'ack' && !(it.anomaly || []).length ? '' : it.admin_state === 'ack' ? '<button type="button" class="btn" data-st="null">確認済みを解除</button>' : '<button type="button" class="btn fill" data-st="ack"' + ((it.anomaly || []).length ? '' : ' disabled') + '>確認済みにする</button>') +
      (locked ? '' : '<button type="button" class="btn fill" id="agDClose" style="white-space:nowrap">× 閉じる</button>') + '</div></div>';
    h += '<div class="note2">確定にする=管理者が「正しい」と判断して、自動確定と同じ扱いにします(100枠未満でも可。取り消せます)。仮確定は、100枠そろう前でも管理者が「この並びで確定」とするものです(閾値なし)。'+((it.anomaly||[]).length||it.admin_state==='ack'?'確認済みは、要確認の印を了承して、自動確定を止めないようにするものです(どちらか一方だけ付きます)。':'')+'</div>';
    h += '<div class="note2">既知配列への紐づけ: <b>' + E(it.link ? linkText(it) : 'なし') + '</b>' + (it.link && it.link.source === 'auto' ? '(並びの一致で自動表示。手動で決めると、自動判定では上書きしません)' : '') + '</div>' +
      '<div class="ag-ops"' + (locked ? ' style="display:none"' : '') + '><div class="row2"><select id="agLinkSel" class="ag-sel2"><option value="">配列を選ぶ</option>' + [1,2,3,4,5,6,7,8,9,10,11,12].sort(function (a, b) { return dispNo(it.edition, a) - dispNo(it.edition, b); }).map(function (n) { return '<option value="' + n + '"' + (it.link && it.link.no === n ? ' selected' : '') + '>' + arrLabel(it.edition, n) + '</option>'; }).join('') + '<option value="0">紐づけなし</option></select>' +
      '<button type="button" class="btn fill" id="agLinkSet">この配列に紐づける</button>' +
      (it.link && it.link.source !== 'auto' ? '<button type="button" class="btn" id="agLinkOff">手動の紐づけを外す</button>' : '') + '</div></div>';
    h += '<label class="ag-only"><input type="checkbox" id="agOnly"> 気になる枠だけ(候補が複数・報告が少ない)</label><div class="ag-slots" id="agSlots">';
    (it.slots || []).forEach(function (s, i) {
      var ks = Object.keys(s.k).sort(function (a, b) { return s.k[b] - s.k[a] || keyN(a) - keyN(b); });
      var sup = (s.s || []).length, weak = ks.length > 1 || sup < minSup;
      var top = ks[0], rest = ks.slice(1);
      h += '<div class="ag-s' + (weak ? ' w' : '') + '"><span class="no">' + (i + 1) + '</span>' + (top == null ? '' : imgTag(ctx, it.edition, top)) + '<span class="tx">' +
        (top == null ? '<i>報告なし</i>' : E(cardText(ctx, it.edition, top)) + (s.k[top] ? ' ×' + s.k[top] : ' (元データ)')) +
        '<small>投稿' + sup + (sup >= 6 ? '件以上' : '件') + 'から報告</small>' +
        (rest.length ? '<small class="ot">他: ' + rest.slice(0, 4).map(function (k) { return '<span class="ag-alt">' + imgTag(ctx, it.edition, k) + E(cardText(ctx, it.edition, k)) + (s.k[k] ? '×' + s.k[k] : '(元データ)') + '</span>'; }).join('') + (rest.length > 4 ? ' …ほか' + (rest.length - 4) + '種' : '') + '</small>' : '') +
        '</span></div>';
    });
    return h + '</div>';
  }

  var API = { dispNo: dispNo, arrLabel: arrLabel, linkText: linkText, E: E, jst: jst, anomalyText: anomalyText, chips: chips, itemRow: itemRow, warnHtml: warnHtml, stateCard: stateCard, knownHtml: knownHtml, statsText: statsText, summaryText: summaryText, detailHtml: detailHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.AggView = API;
})(typeof window !== 'undefined' ? window : globalThis);
