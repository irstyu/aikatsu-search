// 第1弾の「追加分」: 管理画面で確認して追加した候補を、内蔵の12配列に重ねて表示する(元のデータは書き換えない)
(function () {
  'use strict';
  function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function ss(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  // 元の候補を _base に残し、毎回そこから重ね直す(取り消しがそのまま反映される)
  function merge(arrs, items, nameOf) {
    var known = {};
    Object.keys(arrs).forEach(function (no) { arrs[no].forEach(function (s) {
      if (s._base) s.options = s._base;
      s.options.forEach(function (o) { if (o.name) known[o.id + '|' + (o.star ? 1 : 0)] = o.name; });
    }); });
    items.forEach(function (x) {
      var s = (arrs[x.array_no] || []).filter(function (v) { return v.n === x.slot_no; })[0];
      if (!s || s.options.some(function (o) { return o.id === x.card_id && !!o.star === !!x.star; })) return;
      if (!s._base) s._base = s.options;
      s.options = s.options.concat([{ id: x.card_id, star: !!x.star, name: known[x.card_id + '|' + x.star] || nameOf(x.card_id, x.star) || '' }]);
    });
  }
  function load() {
    var code = ls('aikatsu_code_v2'), key = ls('aikatsu_owner_key_v1') || ss('aikatsu_owner_key_v1');
    var h = code ? { 'X-Access-Code': code } : key ? { 'X-Owner-Key': key } : null;
    if (!h) return;
    var cm = window.CardMaster ? Promise.resolve(window.CardMaster.load('1')).catch(function () {}) : Promise.resolve();
    Promise.all([fetch('/api/known-extra?edition=1', { headers: h, cache: 'no-store' }).then(function (r) { return r.json(); }), cm]).then(function (res) {
      if (!res[0] || !res[0].ok) return;
      merge(arrays, res[0].items, function (id, star) {
        var m = window.CardMaster && window.CardMaster.peek('1'), c = m && (m.get(id + '|' + star) || m.get(id + '|0'));
        return c && c.name;
      });
      window.render();
    }).catch(function () {}); // 取れない時は、内蔵の12配列のまま
  }
  window.KnownExtra = { merge: merge, load: load };
  load();
})();
