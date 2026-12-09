// カード情報(D1 のカードマスタ /api/cards)を読む共通部品(便B)。cards.html・index.html(検索サジェスト)・submit.html が使う。
// ・読み込みに成功した内容は、この端末に保存しておく。通信できないとき(オフライン等)は、保存済みの内容を使う
// ・/api/ は sw.js でキャッシュしない決まりなので、ここ(localStorage)で保存する
// ・アクセスコードは gate.js / collect.js と同じ場所(aikatsu_code_v2)から読む
(function(){
 if(window.CardMaster)return;
 var KC='aikatsu_code_v2',KO='aikatsu_owner_key_v1',PFX='aikatsu_cardmaster_v1:',RETRY=10000;
 function code(){try{return localStorage.getItem(KC)||''}catch(e){return''}}
 // アクセスコードが無い管理者の端末は、オーナーキーで読む
 function okey(){try{return localStorage.getItem(KO)||sessionStorage.getItem(KO)||''}catch(e){return''}}
 function cred(){var c=code();if(c)return{'X-Access-Code':c};var k=okey();return k?{'X-Owner-Key':k}:null}
 function rd(k){try{var v=localStorage.getItem(PFX+k);return v?JSON.parse(v):null}catch(e){return null}}
 function wr(k,v){try{localStorage.setItem(PFX+k,JSON.stringify(v))}catch(e){}}
 async function get(path){
  var c=cred();if(!c){var er0=new Error('アクセスコードが未入力です');er0.status=401;er0.nocred=true;throw er0}
  var r=await fetch(path,{headers:Object.assign({'Accept':'application/json'},c),cache:'no-store'});
  var j=null;try{j=await r.json()}catch(e){}
  if(!r.ok||!j||j.ok===false){var er=new Error(j&&j.error?j.error.message:('エラー('+r.status+')'));er.status=r.status;throw er}
  return j}
 var mem={},wait={},wt=null;
 // 読めなかったとき、読めるようになったら知らせる(イベント cardmaster:update)。
 // ・コード未入力だった → コード(またはオーナーキー)が入ったら / ・通信できなかった → 通信が戻ったら(online)
 // ・コードが違う等のエラーは、自動で取り直さない(失敗の回数を増やさないため)
 function kick(){Object.keys(mem).forEach(function(k){if(mem[k].from!=='net')delete mem[k]});try{window.dispatchEvent(new Event('cardmaster:update'))}catch(e){}}
 function watch(why){
  if(why==='nocred'&&!wt){var n=0;wt=setInterval(function(){n++;if(n>900||cred()){clearInterval(wt);wt=null;if(n<=900)kick()}},1000)}
  if(why==='network'&&!watch.on){watch.on=1;window.addEventListener('online',function(){watch.on=0;kick()},{once:true})}}
 // key の内容を読む。通信が失敗したら保存済み、それも無ければ空。失敗した結果は少し時間をおけば取り直す
 function load(key,path,pick){
  var m=mem[key];
  if(m&&(m.from==='net'||Date.now()-m.tried<RETRY))return Promise.resolve(m);
  if(wait[key])return wait[key];
  wait[key]=get(path).then(function(j){var v=pick(j);v.from='net';v.at=Date.now();wr(key,v);return v})
   .catch(function(e){var c=rd(key);var v=c?Object.assign(c,{from:'cache'}):{cards:[],from:'none',at:0};v.error=e&&e.message;v.why=e&&e.nocred?'nocred':(e&&e.status?'http':'network');return v})
   .then(function(v){v.tried=Date.now();mem[key]=v;delete wait[key];if(v.from!=='net')watch(v.why);return v});
  return wait[key]}
 window.CardMaster={
  // 弾ごとのカード一覧 → Promise<{cards:[{n,s,name,rarity,type,landscape}], from:'net'|'cache'|'none', at}>
  load:function(ed){ed=String(ed);return load('ed:'+ed,'/api/cards?edition='+encodeURIComponent(ed),function(j){return{cards:j.cards||[]}})},
  // すぐ使える内容(読み込み済み、または保存済み)。無ければ null
  peek:function(ed){var k='ed:'+String(ed);return mem[k]||rd(k)},
  // すべての弾(プロモを含む) → Promise<{cards:[{e,n,s,name,rarity,type,landscape}], editions:[{id,label}], from, at}>
  loadAll:function(){return load('all','/api/cards/all',function(j){return{cards:j.cards||[],editions:j.editions||[]}})},
  // 画像のファイル名(番号から決まる)。画像がまだ無いカードは、表示側で onerror により「画像なし」にする
  img:function(ed,n,s){ed=String(ed);if(ed==='P')return'ep_'+String(n).padStart(3,'0')+'.webp';return'e'+ed+'_'+(s?'p':'n')+'_'+n+'.webp'},
  // 表示用の番号(E1-01 / E2-04 / EP-001)
  no:function(ed,n){ed=String(ed);return ed==='P'?'EP-'+String(n).padStart(3,'0'):'E'+ed+'-'+String(n).padStart(2,'0')}
 };
})();
