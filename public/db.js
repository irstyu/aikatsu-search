// 配列データ(ブラウザ内保存)。初期データ(arrays)は読み取り専用で、書き換えません。
(function(){
function inp(m){var y=window.scrollY,r=prompt(m);window.scrollTo(0,y);requestAnimationFrame(function(){window.scrollTo(0,y)});return r}
function note(m){var y=window.scrollY;alert(m);window.scrollTo(0,y);requestAnimationFrame(function(){window.scrollTo(0,y)})}function ask(m){var y=window.scrollY,r=confirm(m);window.scrollTo(0,y);requestAnimationFrame(function(){window.scrollTo(0,y)});return r}
var VER='6.1',KEY='aikatsu_db_v1',CERT={confirmed:'確定',estimated:'推定',unknown:'不明'},STL={confirmed:'確定',estimated:'推定',unknown:'不明',none:'未登録'};
var RAR=['','PR','R','N','ER','PAR'],SIDE={'':'未記録',left:'左シリンダー',right:'右シリンダー',unknown:'不明'},RN={PR:'PR(プレミアムレア)',ER:'ER(アンコールレア)',R:'R(レア)',N:'N(ノーマル)',PAR:'PR★(パラレル)'};
var db=load(),ed='1',arr='1',$=function(i){return document.getElementById(i)};
function load(){try{var d=JSON.parse(localStorage.getItem(KEY));if(d&&d.slots){if(!d.seed1){Object.keys(d.slots).forEach(function(x){if(x.indexOf('1-')===0)delete d.slots[x]});d.seed1=true}if(d.editions&&d.editions['1'])d.editions['1'].locked=true;if(d.editions&&!d.seed2&&!d.editions['2'])d.editions['2']={label:'第2弾',arrays:12};d.seed2=true;return d}}catch(e){}
 return{v:1,editions:{'1':{label:'第1弾',arrays:12,locked:true},'2':{label:'第2弾',arrays:12}},slots:{},lastBackup:null,seed1:true,seed2:true}}
function save(){try{localStorage.setItem(KEY,JSON.stringify(db))}catch(e){note('保存に失敗しました。バックアップを書き出してください。')}}
function k(e,a,s){return e+'-'+a+'-'+s}
function base(a,s){var b=(ed==='1'&&typeof arrays!=='undefined'&&arrays[a])?arrays[a][s-1]:null;return b}
function srvByNo(a){if(ed==='1'||!window.ArrEd||!ArrEd.list)return null;var list=ArrEd.list(ed,function(){var v=$('dbView');if(v&&v.classList.contains('active'))draw()});if(!list)return null;for(var i=0;i<list.length;i++)if(list[i].no===+a)return list[i];return null}
var disp1Cache=null;
function dispArr(a){ // 表示番号: パラレル枠位置の若い順。内部の配列番号(arr・保存キー)は変えない
 if(ed==='1'){if(!disp1Cache){disp1Cache={};if(typeof arrays!=='undefined')Object.keys(arrays).sort(function(x,y){function pn(n){var sl=arrays[n];for(var i=0;i<sl.length;i++)if(sl[i].rarity==='PAR')return i;return 999}return pn(x)-pn(y)||x-y}).forEach(function(no,i){disp1Cache[no]=i+1})}return disp1Cache[a]||a}
 var m=window.ArrEd&&ArrEd.dispMapFor?ArrEd.dispMapFor(ed):null;return m&&m[a]?m[a]:a}
function srvInfo(id,star){var v=window.CardMaster&&CardMaster.peek(ed),cards=(v&&v.cards)||[],c=null,alt=null;cards.some(function(x){if(x.n===id&&(x.s?1:0)===(star?1:0)){c=x;return true}return false});cards.some(function(x){if(x.n===id&&(x.s?1:0)!==(star?1:0)){alt=x;return true}return false});return{name:c?c.name||'':'',rarity:star?'PAR':(c?c.rarity||'':''),type:c?c.type||'':'',landscape:!!((c&&c.landscape)||(alt&&alt.landscape))}}
function eff(a,s){if(ed!=='1'){var f=srvByNo(a);if(f&&f.slots[s-1]&&f.slots[s-1].length){var slot=f.slots[s-1],rar=slot.some(function(o){return o[1]})?'PAR':'';if(!rar)for(var i=0;i<slot.length;i++){rar=srvInfo(slot[i][0],0).rarity;if(rar)break}
 return{ids:slot.map(function(o){return o[0]}),name:slot.map(function(o){return(o[1]?'★':'')+o[0]+':'+srvInfo(o[0],o[1]).name}).join(' / '),rarity:rar,cert:'confirmed',src:'server',opts:slot.map(function(o){var i=srvInfo(o[0],o[1]);return{id:o[0],star:!!o[1],name:i.name,type:i.type,landscape:i.landscape}})}}
 return{name:'',rarity:'',cert:'unknown',src:'none'}}
 var r=db.slots[k(ed,a,s)],b=base(a,s);
 if(r)return{ids:r.num?[r.num]:undefined,name:r.name||'',rarity:r.rarity||(b?b.rarity:''),cert:r.cert,src:'user',rec:r};
 if(b)return{ids:b.options.map(function(o){return o.id}),name:b.options.length?b.options.map(function(o){return(o.star?'★':'')+o.id+':'+o.name}).join(' / '):'',rarity:b.rarity,cert:'confirmed',src:'base'};
 return{name:'',rarity:'',cert:'unknown',src:'none'}}
function esc(s){return String(s).replace(/[&<>"']/g,function(m){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]})}
var css=document.createElement('style');css.textContent=
'#dbView{padding:10px}.dbbar{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.dbbar button,.dbbar select{flex:1;min-width:90px;font-size:16px;padding:12px 8px;border-radius:10px;border:1px solid var(--line);background:#fff}'+
'.dbgrid{display:grid;grid-template-columns:repeat(5,1fr);gap:5px}.dbc{border:1px solid var(--line);border-radius:8px;background:#fff;padding:6px 2px;text-align:center;min-height:62px;font-size:12px}'+
'.dbc b{display:block;font-size:15px}.dbc.r-PR{background:#f5cf4d}.dbc.r-ER{background:#93dcf2}.dbc.r-PAR{background:#f28bb1;border:2px solid var(--accent)}.dbc.c-unknown{opacity:.55}.dbc.c-estimated{border-style:dashed;border-color:#e08a00}'+
'.dbprog{background:#fff;border-radius:12px;padding:10px;margin:8px 0;font-size:14px;line-height:1.7}.dbsheet{position:fixed;left:0;right:0;bottom:0;background:#fff;z-index:200;padding:16px;border-radius:18px 18px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.2);max-height:85vh;overflow:auto}'+
'.dbsheet label{display:block;margin-top:8px;font-size:14px}.dbsheet input,.dbsheet select{width:100%;font-size:17px;padding:11px;border-radius:10px;border:1px solid var(--line)}.dbsheet .row{display:flex;gap:8px;margin-top:12px}.dbsheet .row button{flex:1;padding:14px;font-size:16px;border-radius:10px;border:0;background:var(--accent);color:#fff}.dbsheet .row .g{background:#e9ecf3;color:#333}.dbsheet .row .d{background:#d9534f}';
document.head.appendChild(css);
var v=document.createElement('section');v.id='dbView';v.className='view';
v.innerHTML='<div class="dbbar dbsel"><select id="dbEd"></select><select id="dbArr"></select></div><div id="dbProg" class="dbprog"></div><div class="gridframe"><div id="dbGrid" class="dbgrid gridin"></div></div><div id="dbObs"></div>'+
'<div class="dbbar" style="margin-top:14px"><button id="dbAddEd">+新しい弾</button><button id="dbAddArr">+新しい配列</button></div><div class="dbbar"><button id="dbDelEd">この弾を削除</button><button id="dbDelArr">最後の配列を削除</button></div><div class="dbprog"><b>バックアップ</b><div id="dbBk"></div><div class="dbbar"><button id="dbExp"> 書き出し</button><button id="dbImp"> 復元(追加)</button></div><input type="file" id="dbFile" accept=".json,application/json" style="display:none"></div>';
var lg=document.querySelector('.legal'),vp=document.querySelector('.view').parentNode;if(lg&&lg.parentNode===vp)vp.insertBefore(v,lg);else vp.appendChild(v);
var dbY=0;function show(on){if(on){dbY=window.scrollY;var s0=selEd();if(db.editions[s0]){ed=s0;arr='1'}}document.querySelectorAll('.view').forEach(function(x){x.classList.remove('active')});(on?v:$('searchView')).classList.add('active');if(window.toggleFab)toggleFab(false);if(on)draw();window.scrollTo(0,on?0:dbY)}

function dbImg(id,star){var m=(typeof cardImages!=='undefined')&&cardImages[ed];return m?((m[star?'parallel':'normal']||{})[id]||''):''}
function cardType(id,star){if(ed!=='1')return srvInfo(id,star).type||'';if(typeof CARD_INFO==='undefined')return'';for(var k in CARD_INFO.type)if(CARD_INFO.type[k].indexOf(id)>=0)return k;return''}
function nArr(){return db.editions[ed].arrays}
function draw(){
 $('dbEd').innerHTML=Object.keys(db.editions).map(function(e){return'<option value="'+e+'"'+(edConf(e)?' data-pink="1"':'')+(e===ed?' selected':'')+'>'+esc(db.editions[e].label)+'</option>'}).join('');
 var o='',ord=[];for(var a=1;a<=nArr();a++)ord.push(a);ord.sort(function(x,y){return dispArr(x)-dispArr(y)||x-y});ord.forEach(function(a){o+='<option value="'+a+'"'+(arrConf(a)?' data-pink="1"':'')+(String(a)===arr?' selected':'')+'>配列 No.'+dispArr(a)+'</option>'});$('dbArr').innerHTML=o;applyOwner();
 if(ed!=='1'&&window.ArrEd&&ArrEd.body&&ArrEd.body(ed,null,null)==='<div class="empty">読み込み中…</div>'){$('dbGrid').innerHTML='<div class="empty" style="grid-column:1/-1">読み込み中…</div>';$('dbProg').innerHTML='';window.__dbk='';return}
 var c={confirmed:0,estimated:0,unknown:0,none:0},g='';
 for(var s=1;s<=100;s++){var e=eff(arr,s),st=e.src==='none'?'none':e.cert;c[st]++;
  g+='<button class="dbc r-'+e.rarity+' st-'+st+'" data-s="'+s+'"><b>'+s+'</b><span class="rr">'+(e.rarity==='PAR'?'PR★':(e.rarity||''))+'</span>'+(e.ids&&e.ids.length?'<small>'+e.ids[0]+(e.ids.length>1?'+':'')+'</small>':'')+'</button>'}
 $('dbGrid').innerHTML=g;if(window.__dbk!==ed+'-'+arr){window.__dbk=ed+'-'+arr;var _g=$('dbGrid');_g.classList.remove('swap');void _g.offsetWidth;_g.classList.add('swap')}
 $('dbProg').innerHTML='<b style="color:'+(c.confirmed===100?'#e85b91':'inherit')+'">配列 No.'+dispArr(arr)+'</b>';
 $('dbBk').textContent='v'+VER+' '+(db.lastBackup?'最後の書き出し:'+db.lastBackup:'まだ書き出していません。こまめに書き出して保管してください。');drawObs()}
$('dbEd').onchange=function(){ed=this.value;arr='1';draw()};$('dbArr').onchange=function(){arr=this.value;draw()};
$('dbGrid').onclick=function(ev){var b=ev.target.closest('.dbc');if(b)sheet(+b.dataset.s)};
function sheet(s){var e=eff(arr,s),r=e.rec||{},old=$('dbSheet');if(old)old.remove();
 if(db.editions[ed].locked||ed!=='1'){var ops=ed==='1'?(base(arr,s)||{options:[]}).options:(e.opts||[]),h=ops.map(function(o){var im=dbImg(o.id,o.star);return'<div style="display:flex;gap:12px;margin:10px 0;align-items:center">'+(im?(typeof cbox==='function'?cbox(im,{id:o.id,star:o.star,name:o.name,land:!!o.landscape},'slot').replace('<span ','<span style="width:92px" '):'<img src="'+im+'" style="width:92px;border-radius:8px">'):'')+'<div class="tcol ty-'+cardType(o.id,o.star)+'"><b>No.'+o.id+'</b>'+(o.star?' PR★(パラレル)':'')+'<br>'+esc(o.name)+'</div></div>'}).join('')||(ed==='1'?'カード名未記載':'報告なし');var q=document.createElement('div');q.id='dbSheet';q.className='dbsheet';q.innerHTML='<div class="gridframe"><div class="gridin'+(function(){var ks=[];ops.forEach(function(o){var k=cardType(o.id,o.star);if(k&&ks.indexOf(k)<0)ks.push(k)});return ks.length===1?' ty-'+ks[0]:''})()+'"><b>配列 No.'+dispArr(arr)+' '+s+'枠目</b><br>'+h+'<div>レアリティ:'+(RN[e.rarity]||'不明')+(function(){var ks=[];ops.forEach(function(o){var k=cardType(o.id,o.star);if(k&&ks.indexOf(k)<0)ks.push(k)});return ks.length&&typeof CARD_INFO!=='undefined'&&CARD_INFO.typeLabel?'<br>タイプ:'+ks.map(function(k){return'<span class="tyc ty-'+k+'">'+CARD_INFO.typeLabel[k]+'</span>'}).join(' '):''})()+'</div><small>'+(ed==='1'?'':(ops.length?'':'この配列はまだ確定・仮確定していません。'))+'</small></div></div><div class="row"><button class="g" id="x9">閉じる</button></div>';document.body.appendChild(q);$('x9').onclick=function(){q.remove()};return}
 var d=document.createElement('div');d.id='dbSheet';d.className='dbsheet';
 d.innerHTML='<b>配列 No.'+dispArr(arr)+' '+s+'枠目</b>'+(e.src==='base'?'<br><small>初期資料:'+esc(e.name||'カード名未記載')+'('+e.rarity+')。保存すると自分の記録として別に残り、初期資料は変わりません。</small>':'')+
 '<label>カード番号(カードデータが無くても入力できます)</label><input id="f0" inputmode="numeric" placeholder="例:24" value="'+(r.num||'')+'"><div id="f0r"></div><label>カード名(不明なら空欄)</label><input id="f1" value="'+esc(r.name||'')+'"><label>レアリティ</label><div class="rarow"><select id="f2">'+RAR.map(function(x){return'<option value="'+x+'"'+(x===(r.rarity||(e.src==='base'?e.rarity:''))?' selected':'')+'>'+(RN[x]||'不明')+'</option>'}).join('')+'</select></div>'+
 '<label>確かさ</label><select id="f3">'+Object.keys(CERT).map(function(x){return'<option value="'+x+'"'+(x===(r.cert||(e.src==='base'?'confirmed':'unknown'))?' selected':'')+'>'+CERT[x]+'</option>'}).join('')+'</select>'+
 '<label>見つけたシリンダー</label><select id="f4">'+Object.keys(SIDE).map(function(x){return'<option value="'+x+'">'+SIDE[x]+'</option>'}).join('')+'</select>'+
 '<div class="row"><button class="g" id="x0">閉じる</button>'+(e.rec?'<button class="d" id="x2">削除</button>':'')+'<button id="x1">保存</button></div>';
 document.body.appendChild(d);if(window.enhanceSelects)enhanceSelects();$('x0').onclick=function(){d.remove()};
 $('f0').oninput=function(){var v=this.value.trim(),box=$('f0r');box.innerHTML='';if(!v||typeof cards==='undefined')return;
  if(ed!=='1'){box.innerHTML='<small>この弾のカードデータはまだありません。番号とカード名は手入力で保存できます。</small>';return}var m=cards.filter(function(c){return String(c.id).indexOf(v)===0}).slice(0,12);if(!m.length){box.innerHTML='<small>該当するカードデータはありません。この番号のまま保存できます。</small>';return}var sm=document.createElement('div');sm.style.cssText='font-size:13px;color:#573647;margin-top:6px';sm.textContent='該当:'+rng(m.map(function(c){return c.id}));box.appendChild(sm);
  m.forEach(function(c){var im=dbImg(c.id,c.star),b=document.createElement('button');b.type='button';
   b.style.cssText='display:flex;gap:10px;align-items:center;width:100%;text-align:left;margin-top:6px;padding:8px;border:1px solid var(--line);border-radius:10px;background:#fff;font-size:15px';
   b.innerHTML=(im?'<img src="'+im+'" style="width:56px;border-radius:6px">':'')+'<span>No.'+c.id+(c.star?' PR★(パラレル)':'')+'<br>'+esc(c.name)+'</span>';
   b.onclick=function(){$('f0').value=c.id;$('f1').value=c.name;var r=cardRar(c);if(r)$('f2').value=r;box.innerHTML='<small>選択:'+esc(c.name)+'</small>'};box.appendChild(b)})};
 if($('x2'))$('x2').onclick=function(){if(ask('この枠の自分の記録を削除しますか？(初期資料は消えません)')){delete db.slots[k(ed,arr,s)];save();d.remove();draw()}};
 $('x1').onclick=function(){var n={name:$('f1').value.trim(),rarity:$('f2').value,cert:$('f3').value,num:parseInt($('f0').value,10)||0},key=k(ed,arr,s),ex=db.slots[key],cur=eff(arr,s);
  if(ex&&ex.cert==='confirmed'&&((n.name&&ex.name&&n.name!==ex.name)||(n.rarity&&ex.rarity&&n.rarity!==ex.rarity))&&!ask('確定の情報と違います。変更しますか？'))return;
  if(!ex&&cur.src==='base'&&((n.name&&cur.name&&n.name!==cur.name)||(n.rarity&&cur.rarity&&n.rarity!==cur.rarity))&&!ask('初期資料と違います。自分の記録として別に保存しますか？'))return;
  var obs=(ex&&ex.obs)||[];obs.push({side:$('f4').value,at:new Date().toISOString().slice(0,10)});
  db.slots[key]={ed:ed,arr:+arr,slot:s,name:n.name,num:n.num||undefined,rarity:n.rarity,cert:n.cert,obs:obs};save();d.remove();draw()}}
$('dbAddEd').onclick=function(){var l=inp('新しい弾の名前(例:第2弾)');if(!l)return;var id=String(Math.max.apply(null,Object.keys(db.editions).map(Number))+1);db.editions[id]={label:l,arrays:12};ed=id;arr='1';save();syncEd();draw()};
$('dbAddArr').onclick=function(){if(db.editions[ed].locked){note('第1弾は確定済みのため、配列は追加できません。');return}if(ask('この弾に配列を1つ追加しますか？')){db.editions[ed].arrays++;save();draw()}};
$('dbExp').onclick=function(){db.lastBackup=new Date().toLocaleString('ja-JP');save();var b=new Blob([JSON.stringify({format:'aikatsu-user-db',v:1,data:db},null,1)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='aikatsu_db_'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();draw()};
$('dbImp').onclick=function(){$('dbFile').click()};
$('dbFile').onchange=function(){var f=this.files[0];if(!f)return;var rd=new FileReader();rd.onload=function(){try{var j=JSON.parse(rd.result);if(j.format!=='aikatsu-user-db')throw 0;var d=j.data,add=0,same=0,diff=[];
 Object.keys(d.editions).forEach(function(e){if(!db.editions[e])db.editions[e]=d.editions[e];else if(d.editions[e].arrays>db.editions[e].arrays)db.editions[e].arrays=d.editions[e].arrays});
 Object.keys(d.slots).forEach(function(key){var n=d.slots[key],o=db.slots[key];if(!o){db.slots[key]=n;add++}else if(o.name===n.name&&o.rarity===n.rarity&&o.cert===n.cert)same++;else diff.push(key)});
 (d.obsSeq||[]).forEach(function(x){db.obsSeq=db.obsSeq||[];if(!db.obsSeq.some(function(y){return okey(y)===okey(x)}))db.obsSeq.push(x)});var up=0;if(diff.length&&ask('食い違う枠が'+diff.length+'件あります。ファイルの内容で上書きしますか？\n(キャンセル=今のデータを残す)')){diff.forEach(function(key){db.slots[key]=d.slots[key];up++})}
 save();draw();note('追加 '+add+'件/同じ '+same+'件/上書き '+up+'件/残した '+(diff.length-up)+'件')}catch(e){note('このファイルは読み込めませんでした。')}};rd.readAsText(f);this.value=''};
function cardRar(c){if(c.star)return'PAR';if(typeof arrays==='undefined')return'';var s={};Object.keys(arrays).forEach(function(a){arrays[a].forEach(function(sl){sl.options.forEach(function(o){if(o.id===c.id&&o.name===c.name&&!o.star)s[sl.rarity]=1})})});var q=Object.keys(s);return q.length===1?q[0]:''}
function drawObs(){var o=$('dbObs');if(o)o.innerHTML=''}

function rng(a){a=a.filter(function(x,i,s){return s.indexOf(x)===i}).sort(function(p,q){return p-q});var o=[],i=0;while(i<a.length){var j=i;while(j+1<a.length&&a[j+1]===a[j]+1)j++;o.push(j-i>=2?a[i]+'-'+a[j]:(j>i?a[i]+', '+a[j]:''+a[i]));i=j+1}return o.join(', ')}
function selEd(){var s=$('editionSelect');return(s&&s.value)||'1'}
function syncEd(){var s=$('editionSelect');if(!s)return;var cur=s.value||'1';s.innerHTML=Object.keys(db.editions).map(function(e){return'<option value="'+e+'">'+esc(db.editions[e].label)+'</option>'}).join('');s.value=db.editions[cur]?cur:'1';buildPills()}
function onEd(){try{window.render()}catch(x){}}
var es=$('editionSelect');if(es){syncEd();es.addEventListener('change',function(){buildPills();onEd()})}
var r0=window.render;if(r0)window.render=function(){var v=r0.apply(this,arguments);try{var e=selEd();
 var al=window.ArrEd?ArrEd.list(e):null;
 if(!(db.editions[e]&&db.editions[e].locked)&&!(al&&al.length)){$('results').className='empty';$('results').textContent='この弾はまだ配列が確定していません。下の「復元中の配列」は参考情報です。入力した並びは「入力データを保存」で保存して、保存データの「投稿」から送ってください。';$('candidateCount').textContent='未確定の弾'}
 }catch(x){}return v};
onEd();

window.dbIsLocked=function(e){return!!(db.editions[e]&&db.editions[e].locked)};

function isOwner(){var h=window.SITE_CONFIG&&SITE_CONFIG.ownerHash;try{return!!h&&localStorage.getItem('aikatsu_access_v1_owner')===h}catch(e){return false}}
function edConf(e){var o=ed,ok=true;ed=e;for(var a=1;a<=db.editions[e].arrays&&ok;a++)ok=arrConf(a);ed=o;return ok}
function arrConf(a){for(var s=1;s<=100;s++){var x=eff(a,s);if(!(x.cert==='confirmed'&&(x.name||x.rarity)))return false}return true}
function applyOwner(){var on=isOwner();['dbAddEd','dbAddArr','dbDelEd','dbDelArr'].forEach(function(id){var b=$(id);if(b&&b.parentNode)b.parentNode.style.display=on?'':'none'});var e=$('dbExp');if(e&&e.parentNode&&e.parentNode.parentNode)e.parentNode.parentNode.style.display=on?'':'none'}
['dbAddEd','dbAddArr','dbExp','dbImp'].forEach(function(id){var f=$(id).onclick;$(id).onclick=function(){if(!isOwner()){note('この操作は管理者のみ可能です。');return}return f.apply(this,arguments)}});
var fi=$('dbFile'),fch=fi.onchange;fi.onchange=function(){if(!isOwner()){note('この操作は管理者のみ可能です。');this.value='';return}return fch.apply(this,arguments)};
function cnt(prefix){var n=0;Object.keys(db.slots).forEach(function(x){if(x.indexOf(prefix)===0)n++});return n}
$('dbDelEd').onclick=function(){if(!isOwner())return;var e=db.editions[ed];
 if(e.locked){note('確定済みの弾は削除できません。');return}
 if(Object.keys(db.editions).length<2){note('最後の1つの弾は削除できません。');return}
 var ns=cnt(ed+'-'),no=(db.obsSeq||[]).filter(function(x){return x.ed===ed}).length;
 if(ns||no){if(!ask('「'+e.label+'」には記録があります(枠 '+ns+'件・見つけた並び '+no+'件)。削除すると元に戻せません。削除しますか?'))return}
 else if(!ask('「'+e.label+'」を削除しますか?'))return;
 Object.keys(db.slots).forEach(function(x){if(x.indexOf(ed+'-')===0)delete db.slots[x]});db.obsSeq=(db.obsSeq||[]).filter(function(x){return x.ed!==ed});
 delete db.editions[ed];ed='1';arr='1';save();syncEd();draw()};
$('dbDelArr').onclick=function(){if(!isOwner())return;var e=db.editions[ed],n=nArr();
 if(e.locked){note('確定済みの弾の配列は削除できません。');return}
 if(n<2){note('最後の1つの配列は削除できません。');return}
 var c=cnt(ed+'-'+n+'-');if(c){if(!ask('配列 No.'+dispArr(n)+' には記録があります(枠 '+c+'件)。削除すると元に戻せません。削除しますか?'))return}
 else if(!ask('配列 No.'+dispArr(n)+' を削除しますか?'))return;
 Object.keys(db.slots).forEach(function(x){if(x.indexOf(ed+'-'+n+'-')===0)delete db.slots[x]});e.arrays=n-1;if(+arr>e.arrays)arr=String(e.arrays);save();draw()};
function apills(){var h='',ord=[];for(var a=1;a<=nArr();a++)ord.push(a);ord.sort(function(x,y){return dispArr(x)-dispArr(y)||x-y});ord.forEach(function(a){var cf=true;for(var s=1;s<=100;s++){var x=eff(a,s);if(!(x.cert==='confirmed'&&(x.name||x.rarity))){cf=false;break}}
 h+='<button type="button" class="ap'+(cf?' cf':'')+(String(a)===arr?' on':'')+'" data-a="'+a+'">'+dispArr(a)+'</button>'});
 var p=$('dbArrP');if(!p){p=document.createElement('div');p.id='dbArrP';p.className='dbpills';$('dbArr').parentNode.insertBefore(p,$('dbArr').nextSibling)}
 p.innerHTML=h;[].forEach.call(p.querySelectorAll('.ap'),function(b){b.onclick=function(){arr=b.dataset.a;draw()}});applyOwner()}
function buildPills(){var p=$('edPills');if(p)p.remove()}
var st3=document.createElement('style');st3.textContent='.dbc.r-R{background:#f4f9ff}#dbAddEd,#dbAddArr{background:#e85b91;color:#fff;border-color:#e85b91}#dbExp{background:#2f6fdb;color:#fff;border-color:#2f6fdb}#dbImp{background:#1f9d6b;color:#fff;border-color:#1f9d6b}#dbDelEd,#dbDelArr{background:#fff;color:#c0392b;border-color:#e0b4ae}.dbpills{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.ap{min-width:44px;padding:10px 0;border:1px solid #d9dde8;background:#fff;border-radius:12px;font-weight:700;font-size:15px;color:#573647}.ap.cf{color:#e85b91;border-color:#e85b91;font-weight:900}.ap.on{background:#573647;color:#fff;border-color:#573647}.ap.cf.on{background:#e85b91;color:#fff;border-color:#e85b91}';document.head.appendChild(st3);
window.dbShow=show;applyOwner();buildPills();
var _d0=draw;draw=function(){var y=window.scrollY;_d0();window.scrollTo(0,y)};
if(window.enhanceSelects)enhanceSelects();
})();
