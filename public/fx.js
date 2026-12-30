// 動きの共通部品: トースト通知・チェックアニメ・プログレスリング
// FX.toast(文, 'ok'|'err'|'info')  画面の下中央(BACK・前へ/次へより上)に出て、約3.8秒で消える(失敗も同じ場所)
// FX.swipe(文, 確定ラベル) → Promise<true/false>  下から出るシートで、横にスワイプしきったら確定
// FX.shake(要素)  入力ミスを左右の揺れで知らせる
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
 // 下の固定ボタン(BACK・前へ/次へ など)より上に出す
 function place(h){var top=innerHeight;[].forEach.call(document.querySelectorAll('#backFloat,.fab,#fab,.fab-btn,#homeFloat'),function(b){var r=b.getBoundingClientRect(),cs=getComputedStyle(b);if(r.height&&cs.display!=='none'&&cs.visibility!=='hidden'&&r.bottom>innerHeight*.6)top=Math.min(top,r.top)});h.style.bottom=Math.max(16,innerHeight-top+10)+'px'}
 function hide(t){if(!t)return;t.classList.remove('in');t.classList.add('out');setTimeout(function(){if(t.parentNode)t.parentNode.removeChild(t)},320);if(cur===t)cur=null}
 function toast(msg,kind){
  kind=kind==='err'||kind==='info'?kind:'ok';
  var h=getHost();place(h);nearPressed(h);if(cur){clearTimeout(timer);hide(cur)}
  var t=el('div','fxtoast '+kind,'<span class="fxi">'+ICON[kind]+'</span><span class="fxm">'+esc(msg)+'</span>');
  t.onclick=function(){hide(t)};h.appendChild(t);cur=t;
  void t.offsetWidth;t.classList.add('in');
  timer=setTimeout(function(){hide(t)},kind==='err'?4800:3800);
  return t}
 function ringSvg(){return'<svg class="fxring" viewBox="0 0 50 50" width="56" height="56"><circle class="fxtrk" cx="25" cy="25" r="22"/><circle class="fxarc" cx="25" cy="25" r="22" stroke-dasharray="'+CIRC.toFixed(1)+'" stroke-dashoffset="'+(CIRC*.72).toFixed(1)+'"/></svg>'}
 var depth=0,ov=null;
 function busy(text){
  depth++;
  if(!ov){ov=el('div','fxbusy','<div class="fxbox"><div class="fxrw">'+ringSvg()+'<svg class="fxdone" viewBox="0 0 24 24" width="56" height="56"><circle cx="12" cy="12" r="11" fill="#2fa563"/><path d="M7 12.5l3.2 3.2L17 8.8" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div><div class="fxbt"></div></div>');document.body.appendChild(ov)}ov.classList.remove('fin');
  var arc=ov.querySelector('.fxarc'),svg=ov.querySelector('.fxring'),bt=ov.querySelector('.fxbt'),closed=false;
  svg.classList.remove('det');arc.style.strokeDashoffset=(CIRC*.72).toFixed(1);bt.textContent=text||'送信中…';
  void ov.offsetWidth;ov.classList.add('show');
  return{
   set:function(r){r=Math.max(0,Math.min(1,r));svg.classList.add('det');arc.style.strokeDashoffset=(CIRC*(1-r)).toFixed(1)},
   text:function(t){bt.textContent=t},
   done:function(ok){if(closed)return;closed=true;depth=Math.max(0,depth-1);if(!depth&&ov){var o=ov;if(ok&&!RM()){o.classList.add('fin');setTimeout(function(){if(depth)return;o.classList.remove('show');setTimeout(function(){if(!depth&&o.parentNode&&!o.classList.contains('show')){o.parentNode.removeChild(o);if(ov===o)ov=null}},260)},520);return}o.classList.remove('show');setTimeout(function(){if(!depth&&o.parentNode&&!o.classList.contains('show')){o.parentNode.removeChild(o);if(ov===o)ov=null}},260)}}}}
 async function run(fn,text){var b=busy(text),ok=false;try{var r=await fn(b);ok=true;return r}finally{b.done(ok)}}
 // チェックアニメ: .fxchk を上から順に。1行ずつ少しずらして、全体が約1.6秒を超えないようにする
 function checks(box,step){
  var list=(box||document).querySelectorAll('.fxchk');if(!list.length)return;
  step=step||Math.max(30,Math.min(110,1500/list.length));
  [].forEach.call(list,function(c,i){c.classList.remove('on');c.style.setProperty('--d',(i*step)+'ms')});
  void (box||document.body).offsetWidth;
  requestAnimationFrame(function(){[].forEach.call(list,function(c){c.classList.add('on')})})}
 function chk(){return'<svg class="fxchk" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle class="fxcc" cx="12" cy="12" r="10.5"/><path class="fxcp" d="M7 12.5l3.2 3.2L17 8.8"/></svg>'}

 function RM(){return window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches}
 // シェイク
 function shake(e){if(!e)return;e.classList.remove('fxshake');void e.offsetWidth;e.classList.add('fxshake');setTimeout(function(){e.classList.remove('fxshake')},520);try{e.focus()}catch(x){}}
 // スワイプ確定(ボトムシート)
 function swipe(text,label){return new Promise(function(res){
  var bg=el('div','fxsheetbg'),sh=el('div','fxsheet','<div class="fxgrip"></div><div class="fxst">'+esc(text)+'</div><div class="fxsw"><div class="fxfill"></div><span class="fxsl">'+esc(label||'スワイプで削除')+'  &gt;&gt;</span><div class="fxknob">&gt;</div></div><button type="button" class="btn fxcancel">やめる</button>');
  bg.appendChild(sh);document.body.appendChild(bg);void bg.offsetWidth;bg.classList.add('show');
  var tr=sh.querySelector('.fxsw'),kn=sh.querySelector('.fxknob'),fl=sh.querySelector('.fxfill'),x0=null,mx=0,dx=0,done=false;
  function close(v){if(done)return;done=true;bg.classList.remove('show');setTimeout(function(){if(bg.parentNode)bg.parentNode.removeChild(bg)},300);res(v)}
  function put(x){dx=Math.max(0,Math.min(mx,x));kn.style.transform='translateX('+dx+'px)';fl.style.width=(dx+kn.offsetWidth)+'px'}
  kn.addEventListener('pointerdown',function(e){x0=e.clientX-dx;mx=tr.clientWidth-kn.offsetWidth-8;kn.setPointerCapture(e.pointerId);tr.classList.add('drag')});
  kn.addEventListener('pointermove',function(e){if(x0!==null)put(e.clientX-x0)});
  function up(){if(x0===null)return;x0=null;tr.classList.remove('drag');if(dx>=mx-4){tr.classList.add('ok');setTimeout(function(){close(true)},260)}else put(0)}
  kn.addEventListener('pointerup',up);kn.addEventListener('pointercancel',up);
  sh.querySelector('.fxcancel').onclick=function(){close(false)};
  bg.addEventListener('click',function(e){if(e.target===bg)close(false)})})}
 // リップル(押した場所から波紋)
 var RSEL='button,.btn,.mini,.addbtn,[role="button"],.sgi,.saved-item,.cs-item,.fab-btn,a.card,.card-cell';
 document.addEventListener('pointerdown',function(e){if(RM())return;var t=e.target.closest&&e.target.closest(RSEL);if(!t||t.disabled||t.closest('.fxsw'))return;
  var r=t.getBoundingClientRect(),d=Math.max(r.width,r.height)*2,w=el('span','fxrip');
  if(getComputedStyle(t).position==='static')t.classList.add('fxrel');t.classList.add('fxclip');
  w.style.cssText='width:'+d+'px;height:'+d+'px;left:'+(e.clientX-r.left-d/2)+'px;top:'+(e.clientY-r.top-d/2)+'px';t.appendChild(w);setTimeout(function(){if(w.parentNode)w.parentNode.removeChild(w)},600)},{passive:true});
 // スケルトン(画像は読み込みが終わるまでグレーの枠)
 function skImg(i){if(i.complete&&i.naturalWidth)return;i.classList.add('fxsk');var f=function(){i.classList.remove('fxsk')};i.addEventListener('load',f,{once:true});i.addEventListener('error',f,{once:true})}
 function skAll(n){if(!n||n.nodeType!==1)return;if(n.tagName==='IMG')skImg(n);else [].forEach.call(n.querySelectorAll('img'),skImg)}
 function boot(){skAll(document.body);if(window.MutationObserver)new MutationObserver(function(ms){ms.forEach(function(m){[].forEach.call(m.addedNodes,skAll)})}).observe(document.body,{childList:true,subtree:true});
  ['sugImgBtn','resImgBtn','fabImg'].forEach(function(id){var b=document.getElementById(id);if(b)b.classList.add('fxtgl')})}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
 window.FX={toast:toast,busy:busy,run:run,checks:checks,chk:chk,shake:shake,swipe:swipe};
})();

// UI統一: データ投稿・管理画面の <select> を検索画面と同じ見た目にする(値と change は元の select のまま)
(function(){
 if(!/\/(submit|manage)(\.html)?\/?$/.test(location.pathname))return;
 var st=document.createElement('style');st.textContent='select.ux-src{display:none!important}.ux{position:relative;display:block;width:100%;min-width:0;text-align:left}.ux>button{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:46px;margin:0;padding:10px 14px;border:1.5px solid #ee3f8e!important;border-radius:12px;background:#fff!important;color:#ee3f8e!important;font:700 15px inherit;font-family:inherit;box-shadow:none}.ux>button span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.ux>button i{flex:none;width:7px;height:7px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform .25s ease}.ux.open>button i{transform:rotate(-135deg)}.ux>div{display:none;position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:1200;max-height:260px;overflow:auto;padding:6px;background:#fff;border:1.5px solid #ee3f8e;border-radius:12px;box-shadow:0 8px 20px rgba(238,63,142,.2)}.ux.open>div{display:block}.ux>div button{display:block;width:100%;margin:0;padding:11px;border:0!important;border-radius:9px;background:#fff!important;color:#ee3f8e!important;font-size:15px;font-weight:700;font-family:inherit;text-align:left;box-shadow:none}.ux>div button.on{background:#fff0f6!important;color:#ee3f8e!important}';
 document.head.appendChild(st);
 function make(s){
  var w=document.createElement('span');w.className='ux';w.innerHTML='<button type="button" aria-haspopup="listbox"><span></span><i></i></button><div></div>';
  if(s.style.flex)w.style.flex=s.style.flex;
  s.classList.add('ux-src');s.after(w);s._ux=w;
  w.firstChild.onclick=function(e){e.preventDefault();if(s.disabled)return;var o=!w.classList.contains('open');close();w.classList.toggle('open',o);if(o)requestAnimationFrame(function(){w.lastChild.scrollIntoView({block:'nearest',behavior:'smooth'})})};
  var d=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
  Object.defineProperty(s,'value',{configurable:true,get:function(){return d.get.call(s)},set:function(v){d.set.call(s,v);sync(s)}});
  s.addEventListener('change',function(){sync(s)});sync(s);
 }
 function sync(s){
  var w=s._ux,cur=s.options[s.selectedIndex],text=cur?cur.textContent:'',key=Array.from(s.options).map(function(o){return o.textContent}).join('|')+'#'+s.selectedIndex;
  if(w._k===key)return;w._k=key;w.querySelector('span').textContent=text;
  var l=w.lastChild;l.textContent='';
  Array.from(s.options).forEach(function(o,i){var b=document.createElement('button');b.type='button';b.textContent=o.textContent;b.disabled=o.disabled;if(i===s.selectedIndex)b.className='on';
   b.onclick=function(e){e.preventDefault();close();if(s.selectedIndex===i)return;s.selectedIndex=i;s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}))};l.appendChild(b)});
 }
 function close(){document.querySelectorAll('.ux.open').forEach(function(x){x.classList.remove('open')})}
 function scan(){document.querySelectorAll('select').forEach(function(s){if(!s._ux||!s._ux.isConnected)make(s);else sync(s)})}
 document.addEventListener('click',function(e){if(!(e.target.closest&&e.target.closest('.ux')))close()});
 function start(){scan();new MutationObserver(scan).observe(document.body,{childList:true,subtree:true})}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();

// 画面に重ねたシートは、外(背景)のタップでも閉じる(閉じるボタンがある時だけ)
document.addEventListener('click',function(e){if(e.target.id!=='ovc')return;var b=e.target.querySelector('#svClose,#vClose,#dOk,#dClose');if(b)b.click()});

// 通知は、直前に押したボタンの近くに出す
var fxPressed=null;document.addEventListener('pointerdown',function(e){var b=e.target.closest&&e.target.closest('button');if(b)fxPressed={el:b,at:Date.now()}},true);
function nearPressed(h){var p=fxPressed,r=p&&p.el.getBoundingClientRect(),vv=window.visualViewport,top=vv?vv.offsetTop:0,H=vv?vv.height:innerHeight;
  var y=r&&r.height&&Date.now()-p.at<15000?r.top-72:top+10;h.style.top=Math.max(top+10,Math.min(y,top+H-80))+'px';h.style.bottom='auto';
  if(!h.fxSwipe){h.fxSwipe=1;var x0,y0;h.addEventListener('touchstart',function(e){x0=e.touches[0].clientX;y0=e.touches[0].clientY},{passive:true});h.addEventListener('touchend',function(e){var c=e.changedTouches[0];if(Math.abs(c.clientX-x0)+Math.abs(c.clientY-y0)>30&&e.target.closest('.fxtoast'))e.target.closest('.fxtoast').click()})}}
