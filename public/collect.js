// 収集システムの共通部品(アクセスコード・API呼び出し)。gate.js・submit.html・manage.html・collect.html・index.html が使う。
(function(){
 var KC='aikatsu_code_v2', KO='aikatsu_owner_key_v1';
 function ls(k){try{return localStorage.getItem(k)||''}catch(e){return ''}}
 function ss(k){try{return sessionStorage.getItem(k)||''}catch(e){return ''}}
 window.AK={
  code:function(){return ls(KC)},
  setCode:function(c){try{localStorage.setItem(KC,c)}catch(e){}},
  clearCode:function(){try{localStorage.removeItem(KC)}catch(e){}},
  // 管理者キーは、この端末に保存する(アクセスコードと同じ。次回から入力なしで入れる)
  ownerKey:function(){var k=ls(KO);if(!k){k=ss(KO);if(k){try{localStorage.setItem(KO,k)}catch(e){}}}return k},
  setOwnerKey:function(k){try{localStorage.setItem(KO,k)}catch(e){}},
  clearOwnerKey:function(){try{localStorage.removeItem(KO);sessionStorage.removeItem(KO)}catch(e){}},
  // 弾ごとの「何を集めているか」。弾の状態から自動で決まる(確定済み=差分報告、それ以外=広く集める)
  purpose:function(ed){return ed&&ed.status==='confirmed'
   ?{title:'既知の配列への細かい追記・訂正(差分報告)',text:'この弾の配列は確定済みです。確定した配列は書き換えません。実際に出たカードの並びが配列データと違うところ、書かれていない出方などを集めています。'}
   :{title:'広く排出記録を集めています',text:'この弾の配列は、まだ分かっていません。出たカードを出た順に、たくさん集めて、並びを突き合わせて配列を明らかにします。'}},
  esc:function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(m){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]})},
  // method, path, body(省略可), asOwner(trueなら管理者キーで)
  api:async function(method,path,body,asOwner){
   var h={'Accept':'application/json'};
   if(asOwner)h['X-Owner-Key']=this.ownerKey();else h['X-Access-Code']=this.code();
   var o={method:method,headers:h};
   if(body!==undefined){h['Content-Type']='application/json';o.body=JSON.stringify(body)}
   var r,j;
   try{r=await fetch(path,o)}catch(e){var er=new Error('通信できませんでした。電波の良い所でやり直してください');er.code='network';throw er}
   try{j=await r.json()}catch(e){j=null}
   if(!r.ok||!j||j.ok===false){var m=j&&j.error?j.error:{code:'http_'+r.status,message:'エラーが起きました('+r.status+')'};var er2=new Error(m.message);er2.code=m.code;er2.status=r.status;throw er2}
   return j;
  },
  // 保存データ(index.html で保存したもの)。投稿画面から呼び出すときにも、「投稿」ボタンの引き継ぎにも使う
  savedItems:function(){try{return JSON.parse(localStorage.getItem('aikatsu_array_saved_histories')||'[]')}catch(e){return[]}},
  prefillOf:function(item){
   var side=function(a){return(a||[]).map(function(c){return{n:c.id,s:c.star||c.rarity==='PAR'?1:0,name:c.name||''}})};
   var left=item.left||(item.side==='left'?item.data:[]),right=item.right||(item.side==='right'?item.data:[]);
   return{name:item.name||'',ed:item.ed||'',left:side(left),right:side(right),side:item.side==='left'?'left':'right'}},
  // 保存データから、投稿画面へ引き継ぐ
  postSaved:function(item){
   try{sessionStorage.setItem('aikatsu_post_prefill',JSON.stringify(this.prefillOf(item)))}catch(e){}
   location.href='submit.html';
  }
 };
})();
