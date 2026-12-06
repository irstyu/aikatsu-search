// メニュー項目の定義(全ページ共通・ここ1か所だけ)。項目を足す・直すときは、このファイルだけを変えます。
// 使い方: サブページは <nav><script src="nav.js"></script></nav> と書くと、その場にリンクが入ります。
//         index.html(app.js)は SITE_NAV.html() で同じリンクを作ります。
(function(){
 var ITEMS=[ // [表示名, リンク先, 画面名(index.htmlの切替用), ページ名(現在地の判定用)]
  ['配列サーチ','./#search','search',''],
  ['配列詳細','./#arrays','arrays',''],
  ['配列データ','./#db','db',''],
  ['カードリスト','./cards.html','cards','cards'],
  ['データ収集状況','./collect.html','page','collect'],
  ['データ投稿','./submit.html','page','submit'],
  ['更新履歴','./updates.html','page','updates']
 ];
 var ADMIN=['管理画面','./manage.html','page','manage'];
 function here(){var p=(location.pathname||'').split('/').pop().replace(/\.html$/,'');return p}
 // 管理者キーを保存した端末だけ「管理画面」を出す(管理画面にいるときは常に出す)
 function hasOwnerKey(){try{return!!localStorage.getItem('aikatsu_owner_key_v1')}catch(e){return false}}
 function items(){var a=ITEMS.slice();if(hasOwnerKey()||here()==='manage')a.push(ADMIN);return a}
 function html(){var h=here();
  return items().map(function(x){return'<a href="'+x[1]+'" data-go="'+x[2]+'"'+(x[3]&&x[3]===h?' id="menuHere"':'')+'>'+x[0]+'</a>'}).join('')}
 window.SITE_NAV={items:items,html:html};
 var s=document.currentScript;
 if(s&&s.parentNode&&s.parentNode.tagName==='NAV')s.parentNode.innerHTML=html();
})();
