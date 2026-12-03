// 収集システムの共通部品(アクセスコード・API呼び出し)。gate.js・submit.html・manage.html・collect.html・index.html が使う。
(function(){
 var KC='aikatsu_code_v2', KO='aikatsu_owner_key_v1';
 function ls(k){try{return localStorage.getItem(k)||''}catch(e){return ''}}
 function ss(k){try{return sessionStorage.getItem(k)||''}catch(e){return ''}}
 window.AK={
  code:function(){return ls(KC)},
  setCode:function(c){try{localStorage.setItem(KC,c)}catch(e){}},
  clearCode:function(){try{localStorage.removeItem(KC)}catch(e){}},
  ownerKey:function(){return ss(KO)},
  setOwnerKey:function(k){try{sessionStorage.setItem(KO,k)}catch(e){}},   // 管理者キーは、タブを閉じると消える
  clearOwnerKey:function(){try{sessionStorage.removeItem(KO)}catch(e){}},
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
  // 保存データ(index.html)から、投稿画面へ引き継ぐ
  postSaved:function(item){
   var side=function(a){return(a||[]).map(function(c){return{n:c.id,s:c.star?1:0,name:c.name||''}})};
   var left=item.left||(item.side==='left'?item.data:[]),right=item.right||(item.side==='right'?item.data:[]);
   try{sessionStorage.setItem('aikatsu_post_prefill',JSON.stringify({name:item.name||'',ed:item.ed||'',left:side(left),right:side(right),side:item.side==='left'?'left':'right'}))}catch(e){}
   location.href='submit.html';
  }
 };
})();
