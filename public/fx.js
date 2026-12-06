// 動きの共通部品: トースト通知・チェックアニメ・プログレスリング
// FX.toast(文, 'ok'|'err'|'info')  画面の上から出て、自然に消える(失敗も同じ場所)
// FX.busy(文) → {set(0〜1), text(文), done()}  通信中のリング。数値が取れないときは回転、set()で進み具合の円に切り替わる
// FX.run(async関数, 文)  関数の実行中だけ busy を出す
// FX.checks(入れ物)  入れ物の中の .fxchk に、チェックを順に付ける
(function(){
 if(window.FX)return;
 var CIRC=2*Math.PI*22;
 function el(t,c,h){var e=document.createElement(t);if(c)e.className=c;if(h!==undefined)e.innerHTML=h;return e}
 function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(m){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]})}
 var host=null,timer=null,cur=null;
 function getHost(){if(host&&host.parentNode)return host;host=el('div','fxtoasts');host.setAttribute('role','status');host.setAttribute('aria-live','polite');document.body.appendChild(host);return host}
 var ICON={ok:'<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11" fill="#2fa563"/><path d="M7 12.5l3.2 3.2L17 8.8" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  err:'<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11" fill="#d9453b"/><path d="M12 6.5v7M12 17.2v.3" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/></svg>',
  info:'<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11" fill="#ee3f8e"/><path d="M12 11v6M12 7.2v.3" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/></svg>'};
 function hide(t){if(!t)return;t.classList.remove('in');t.classList.add('out');setTimeout(function(){if(t.parentNode)t.parentNode.removeChild(t)},320);if(cur===t)cur=null}
 function toast(msg,kind){
  kind=kind==='err'||kind==='info'?kind:'ok';
  var h=getHost();if(cur){clearTimeout(timer);hide(cur)}
  var t=el('div','fxtoast '+kind,'<span class="fxi">'+ICON[kind]+'</span><span class="fxm">'+esc(msg)+'</span>');
  t.onclick=function(){hide(t)};h.appendChild(t);cur=t;
  void t.offsetWidth;t.classList.add('in');
  timer=setTimeout(function(){hide(t)},kind==='err'?4800:2600);
  return t}
 function ringSvg(){return'<svg class="fxring" viewBox="0 0 50 50" width="56" height="56"><circle class="fxtrk" cx="25" cy="25" r="22"/><circle class="fxarc" cx="25" cy="25" r="22" stroke-dasharray="'+CIRC.toFixed(1)+'" stroke-dashoffset="'+(CIRC*.72).toFixed(1)+'"/></svg>'}
 var depth=0,ov=null;
 function busy(text){
  depth++;
  if(!ov){ov=el('div','fxbusy','<div class="fxbox">'+ringSvg()+'<div class="fxbt"></div></div>');document.body.appendChild(ov)}
  var arc=ov.querySelector('.fxarc'),svg=ov.querySelector('.fxring'),bt=ov.querySelector('.fxbt'),closed=false;
  svg.classList.remove('det');arc.style.strokeDashoffset=(CIRC*.72).toFixed(1);bt.textContent=text||'送信中…';
  void ov.offsetWidth;ov.classList.add('show');
  return{
   set:function(r){r=Math.max(0,Math.min(1,r));svg.classList.add('det');arc.style.strokeDashoffset=(CIRC*(1-r)).toFixed(1)},
   text:function(t){bt.textContent=t},
   done:function(){if(closed)return;closed=true;depth=Math.max(0,depth-1);if(!depth&&ov){var o=ov;o.classList.remove('show');setTimeout(function(){if(!depth&&o.parentNode&&!o.classList.contains('show')){o.parentNode.removeChild(o);if(ov===o)ov=null}},260)}}}}
 async function run(fn,text){var b=busy(text);try{return await fn(b)}finally{b.done()}}
 // チェックアニメ: .fxchk を上から順に。1行ずつ少しずらして、全体が約1.6秒を超えないようにする
 function checks(box,step){
  var list=(box||document).querySelectorAll('.fxchk');if(!list.length)return;
  step=step||Math.max(30,Math.min(110,1500/list.length));
  [].forEach.call(list,function(c,i){c.classList.remove('on');c.style.setProperty('--d',(i*step)+'ms')});
  void (box||document.body).offsetWidth;
  requestAnimationFrame(function(){[].forEach.call(list,function(c){c.classList.add('on')})})}
 function chk(){return'<svg class="fxchk" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle class="fxcc" cx="12" cy="12" r="10.5"/><path class="fxcp" d="M7 12.5l3.2 3.2L17 8.8"/></svg>'}
 window.FX={toast:toast,busy:busy,run:run,checks:checks,chk:chk};
})();
