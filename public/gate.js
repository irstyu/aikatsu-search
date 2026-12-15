(function(){
// 管理画面(manage.html)は、管理者キー(OWNER_KEY)で別に認証するので、利用者用のアクセスコードの入口は出さない。
// (ここで止めると、コードを発行できる管理画面に入れず、誰も入れなくなる)
if(/\/manage(\.html)?\/?$/.test(location.pathname))return;
// 個別アクセスコード方式。コードの確認はサーバー(/api/auth/check)で行う。
// サーバーの設定が済んでいない間(503)だけ、これまでの共通コード(config.js)で入れる。
var C=window.SITE_CONFIG||{mode:"open"},K="aikatsu_access_v1",KC="aikatsu_code_v2";
var st=document.createElement("style");st.textContent="html.gp body{display:none}#gate{position:fixed;inset:0;z-index:99999;background:#fff6fa;display:flex;align-items:center;justify-content:center;padding:20px;font-family:Zen Maru Gothic,system-ui,sans-serif}#gate div{background:#fff;border-radius:18px;border:2px solid #ee3f8e;color:#573647;padding:24px;max-width:340px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,.1);text-align:center}#gate input{width:100%;font-size:18px;padding:12px;border:1.5px solid #ee3f8e;border-radius:10px;margin:12px 0;box-sizing:border-box}#gate button{width:100%;font-size:18px;padding:13px;border:0;border-radius:99px;background:#ee3f8e;color:#fff}#gate p{color:#c33;min-height:1.2em;margin:6px 0}#gate small{display:block;color:#8a6a7a;margin-top:10px;line-height:1.5}";
document.head.appendChild(st);document.documentElement.classList.add("gp");
function allow(){document.documentElement.classList.remove("gp");var g=document.getElementById("gate");if(g)g.remove();extras()}
// 保存データの一覧がある画面(配列サーチ)では、「投稿」ボタン用の部品を読み込む。静的サイトだけで使う旧サイトには、これらのファイルが無いので何も起きない
function extras(){if(window.__akx)return;window.__akx=1;function go(){if(!document.getElementById("savedListContainer"))return;function ld(src,cb){var s=document.createElement("script");s.src=src;s.onload=cb;document.body.appendChild(s)}if(window.AK)ld("post-link.js");else ld("collect.js",function(){ld("post-link.js")})}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",go);else go()}
function box(h){var g=document.getElementById("gate");if(g)g.remove();g=document.createElement("div");g.id="gate";g.innerHTML="<div>"+h+"</div>";document.documentElement.appendChild(g)}
async function sha(t){var b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode((C.salt||"")+t));return Array.from(new Uint8Array(b)).map(function(x){return x.toString(16).padStart(2,"0")}).join("")}
async function check(code){ // サーバーに確認する。{ok}/{status,code,message} を返す
 try{
  var r=await fetch("/api/auth/check",{method:"POST",headers:{"X-Access-Code":code||"","Accept":"application/json"}});
  var j=null;try{j=await r.json()}catch(e){}
  if(r.ok&&j&&j.ok)return{ok:true};
  return{ok:false,status:r.status,code:j&&j.error&&j.error.code,message:j&&j.error&&j.error.message};
 }catch(e){return{ok:false,network:true}}
}
function ask(note){
 box("<h2>アクセスコード</h2><input id='gc' type='password' autocomplete='off' placeholder='コードを入力'><p id='ge'>"+(note||"")+"</p><button id='gb'>開く</button><small>管理者から受け取ったコードです。</small>");
 var go=async function(){
  var v=document.getElementById("gc").value.trim();if(!v)return;
  var e=document.getElementById("ge");e.textContent="確認中…";
  var r=await check(v);
  if(r.ok){if(window.AK)AK.setCode(v);else try{localStorage.setItem(KC,v)}catch(x){}allow();return}
  if(r.status===503&&C.codeHash){ // サーバー未設定の間だけ、これまでの共通コード
   if(await sha(v)===C.codeHash){try{localStorage.setItem(K,C.codeHash)}catch(x){}allow();return}
   e.textContent="コードが違います";return}
  e.textContent=r.network?"通信できませんでした。電波の良い所でやり直してください":(r.message||"コードが違います");
 };
 document.getElementById("gb").onclick=go;document.getElementById("gc").onkeydown=function(ev){if(ev.key==="Enter")go()};
}
async function init(){
 if(!(window.crypto&&crypto.subtle))return allow();
 try{
  var m=location.hash.match(/owner=([^&]+)/);
  if(C.ownerHash&&m&&await sha("owner:"+decodeURIComponent(m[1]))===C.ownerHash){localStorage.setItem(K+"_owner",C.ownerHash);history.replaceState(null,"",location.pathname+location.search)}
  if(C.ownerHash&&localStorage.getItem(K+"_owner")===C.ownerHash)return allow();
  if(C.mode==="open")return allow();
  if(C.mode==="closed")return box("<h2>&#128274;</h2><p style='color:#333'>"+(C.closedMessage||"")+"</p>");
 }catch(e){}
 var code="";try{code=localStorage.getItem(KC)||""}catch(e){}
 if(code){ // 保存済みのコード: すぐ開き、裏で確認する(失効していたら入力画面に戻す)
  allow();
  var r=await check(code);
  if(!r.ok&&(r.code==="bad_code")){try{localStorage.removeItem(KC);Object.keys(localStorage).forEach(function(k){if(k.indexOf("aikatsu_fragments_v1:")===0)localStorage.removeItem(k)})}catch(e){}location.reload()} // 失効: 保存した断片も消す
  return;
 }
 // 以前の共通コードで入っていた端末: サーバーの設定が済んでいなければそのまま入れる
 var legacy="";try{legacy=localStorage.getItem(K)||""}catch(e){}
 if(legacy&&C.codeHash&&legacy===C.codeHash){
  var p=await check("");
  if(p.status===503||p.network)return allow();
 }
 ask("");
}
init();
})();
