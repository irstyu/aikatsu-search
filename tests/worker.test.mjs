// Workerの動作テスト(疑似のD1=node:sqlite を使う)。実行: node --no-warnings tests/worker.test.mjs  (Node 22以上)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../worker.js';
const sql=new DatabaseSync(':memory:');
sql.exec(fs.readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
sql.exec(fs.readFileSync(new URL('../migrations/0002_triggers.sql',import.meta.url),'utf8'));
sql.exec('PRAGMA foreign_keys=ON'); // D1 と同じく外部キーを確認する
sql.exec(fs.readFileSync(new URL('../migrations/0005_promo_cards.sql',import.meta.url),'utf8'));
sql.exec(fs.readFileSync(new URL('../migrations/0005_promo_cards.sql',import.meta.url),'utf8')); // 2回実行しても壊れない
function mkStmt(q,params=[]){return{
  bind:(...p)=>mkStmt(q,p),
  first:async()=>{const r=sql.prepare(q).get(...params);return r?{...r}:null},
  all:async()=>({results:sql.prepare(q).all(...params).map(r=>({...r}))}),
  run:async()=>{const r=sql.prepare(q).run(...params);return{meta:{changes:Number(r.changes)}}},
  _run:()=>sql.prepare(q).run(...params)}}
const DB={prepare:q=>mkStmt(q),batch:async(a)=>{a.forEach(s=>s._run());return[]}};
const env={DB,CODE_PEPPER:'pepper',OWNER_KEY:'owner-secret',ASSETS:{fetch:async()=>new Response('asset')}};
async function call(method,path,{code,owner,body,ip}={}){
  const h={'CF-Connecting-IP':ip||'1.1.1.1'};if(code)h['X-Access-Code']=code;if(owner)h['X-Owner-Key']=owner;
  const r=await worker.fetch(new Request('https://x.test'+path,{method,headers:h,body:body?JSON.stringify(body):undefined}),env);
  let j=null;try{j=await r.json()}catch{}return{s:r.status,j}}
let fails=0;const T=(name,cond,info)=>{if(!cond){fails++;console.log('NG',name,JSON.stringify(info||''))}else console.log('ok',name)};
// 管理
let r=await call('POST','/api/admin/users',{owner:'owner-secret',body:{label:'友達A'}});T('issue code',r.s===201&&/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(r.j.code),r);
const code=r.j.code,uid=r.j.id;
r=await call('POST','/api/admin/check',{owner:'wrong',ip:'9.9.9.9'});T('bad owner 401',r.s===401,r);
r=await call('POST','/api/auth/check',{code});T('auth check',r.s===200&&r.j.user.label==='友達A'&&r.j.editions.length===2,r);
r=await call('POST','/api/auth/check',{code:code.toLowerCase().replace(/-/g,' ')});T('code normalize',r.s===200,r);
// 投稿
const cards=[{n:24,s:0},{n:12,s:0,name:'ドリーミースターパンプス'},{n:45,s:0}];
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'right',status:'draft',cards,gaps:['c','s']}});T('create draft ed1',r.s===201,r);
const did=r.j.id;
r=await call('PUT','/api/submissions/'+did,{code,body:{edition:'1',side:'right',cards:[...cards,{n:41,s:0}],gaps:['c','s','c']}});T('update draft',r.s===200,r);
r=await call('POST','/api/submissions/'+did+'/submit',{code});T('submit',r.s===200,r);
r=await call('PUT','/api/submissions/'+did,{code,body:{edition:'1',side:'right',cards,gaps:['c','c']}});T('update submitted 409',r.s===409,r);
r=await call('DELETE','/api/submissions/'+did,{code});T('delete submitted 409',r.s===409,r);
try{sql.prepare("UPDATE submissions SET note='x' WHERE id=?").run(did);T('trigger blocks',false)}catch(e){T('trigger blocks',/immutable/.test(e.message))}
// 検証
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'right',cards,gaps:['c']}});T('bad gaps',r.s===400&&r.j.error.code==='bad_gaps',r);
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'up',cards,gaps:['c','c']}});T('bad side',r.s===400,r);
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'left',cards:[{n:1,s:1},{n:2,s:1}],gaps:['c']}});T('two parallels',r.s===400&&r.j.error.code==='too_many_parallel',r);
r=await call('POST','/api/submissions',{code,body:{edition:'9',side:'left',cards,gaps:['c','c']}});T('no edition',r.s===404,r);
// 追記
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'right',status:'draft',cards:[{n:5,s:0}],gaps:[],parent_id:did}});T('append ok',r.s===201,r);
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'left',status:'draft',cards:[{n:5,s:0}],gaps:[],parent_id:did}});T('append wrong side',r.s===400,r);
// 弾の受付停止
r=await call('PUT','/api/admin/editions/2',{owner:'owner-secret',body:{accepting:false}});T('close ed2',r.s===200,r);
r=await call('POST','/api/submissions',{code,body:{edition:'2',side:'left',cards,gaps:['c','c']}});T('closed 409',r.s===409,r);
r=await call('PUT','/api/admin/editions/2',{owner:'owner-secret',body:{accepting:true}});T('reopen ed2',r.s===200,r);
// カードマスター
const IMP=(cards,extra)=>call('POST','/api/admin/cards/import',{owner:'owner-secret',body:{cards,...(extra||{})}});
r=await IMP([{edition_id:'2',card_no:1,star:0,name:'テストA',rarity:'N'},{edition_id:'2',card_no:1,star:1,name:'テストA★',rarity:'PAR'}]);T('cards import',r.s===200&&r.j.added===2&&r.j.error_count===0,r);
await call('PUT','/api/admin/editions/2',{owner:'owner-secret',body:{accepts_submissions:true}});
r=await call('POST','/api/submissions',{code,body:{edition:'2',side:'left',cards:[{n:1,s:0},{n:7,s:0}],gaps:['c']}});T('unknown card',r.s===400&&r.j.error.code==='unknown_card',r);
r=await call('POST','/api/submissions',{code,body:{edition:'2',side:'left',status:'submitted',cards:[{n:1,s:0},{n:1,s:1}],gaps:['c']}});T('ed2 submit direct',r.s===201,r);
// 自分の一覧・統計
r=await call('GET','/api/me/submissions',{code});T('my list',r.s===200&&r.j.submissions.length>=3&&r.j.submissions[0].edition_id,r);
r=await call('GET','/api/me/submissions/'+did,{code});T('my detail',r.s===200&&r.j.submission.cards.length===4,r);
r=await call('GET','/api/stats',{code});T('stats',r.s===200&&r.j.stats.length===2,r);
// 管理 一覧
r=await call('GET','/api/admin/submissions?edition=1&status=submitted&card=45',{owner:'owner-secret'});T('admin list filter',r.s===200&&r.j.submissions.length===1&&r.j.submissions[0].user_label==='友達A',r);
r=await call('GET','/api/admin/export?edition=1',{owner:'owner-secret'});T('export (submitted only)',r.s===200&&r.j.submissions.length>=1&&r.j.submissions.every(x=>x.status==='submitted'),r.s);
// 便A: 確定済みの弾でも投稿を受け付ける / 取り下げ申請・無効化(migrations/0003)
r=await call('PUT','/api/admin/editions/1',{owner:'owner-secret',body:{status:'confirmed',accepting:true}});T('ed1 confirmed+accepting',r.s===200,r);
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'left',status:'submitted',cards:[{n:5,s:0},{n:6,s:0}],gaps:['c']}});T('confirmed edition accepts submit',r.s===201,r);
const sid=r.j.id;
r=await call('POST','/api/submissions/'+sid+'/withdraw',{code,body:{reason:'まちがえた'}});T('withdraw before migration 503',r.s===503&&r.j.error.code==='migration_needed',r);
sql.exec(fs.readFileSync(new URL('../migrations/0003_withdrawals.sql',import.meta.url),'utf8'));
const rn=Date.now;Date.now=()=>rn()+120000; // 「表が無い」の記憶(30秒)を飛ばす
r=await call('POST','/api/submissions/'+sid+'/withdraw',{code,body:{reason:'まちがえた'}});T('withdraw request',r.s===200&&r.j.requested===true,r);
r=await call('POST','/api/submissions/'+did+'/withdraw',{code,body:{}});T('withdraw another submitted',r.s===200,r);
r=await call('DELETE','/api/submissions/'+did+'/withdraw',{code});T('cancel withdraw request',r.s===200&&r.j.requested===false,r);
r=await call('POST','/api/submissions',{code,body:{edition:'1',side:'left',status:'draft',cards:[{n:7,s:0}],gaps:[]}});const dr=r.j.id;
r=await call('POST','/api/submissions/'+dr+'/withdraw',{code,body:{}});T('withdraw draft 409',r.s===409,r);
r=await call('DELETE','/api/submissions/'+dr,{code});T('delete draft still ok',r.s===200,r);
r=await call('GET','/api/me/submissions',{code});const mine=r.j.submissions.find(x=>x.id===sid);T('my list shows withdraw state',r.s===200&&mine&&mine.wd_requested_at&&!mine.wd_invalidated_at,r);
r=await call('GET','/api/me/submissions',{code});T('my list without edition spans editions',new Set(r.j.submissions.map(x=>x.edition_id)).size>=2,r.j.submissions.map(x=>x.edition_id));
r=await call('GET','/api/admin/submissions?wd=requested',{owner:'owner-secret'});T('admin list requested filter',r.s===200&&r.j.submissions.length===1&&r.j.submissions[0].id===sid,r.j&&r.j.total);
r=await call('GET','/api/admin/submissions',{owner:'owner-secret'});T('admin list has no drafts',r.s===200&&r.j.submissions.every(x=>x.status==='submitted'),r.j.total);
{const b=await call('GET','/api/stats',{code});globalThis.__before=b.j.stats.reduce((a,x)=>a+x.c,0)}
r=await call('POST','/api/admin/submissions/'+sid+'/invalidate',{owner:'owner-secret',body:{invalid:true}});T('invalidate',r.s===200&&r.j.invalid===true,r);
r=await call('POST','/api/submissions/'+sid+'/withdraw',{code,body:{}});T('withdraw after invalid 409',r.s===409&&r.j.error.code==='already_invalid',r);
Date.now=()=>rn()+240000; // 統計のキャッシュ(60秒)を飛ばす
r=await call('GET','/api/stats',{code});const after=r.j.stats.reduce((a,x)=>a+x.c,0);T('stats exclude invalid',r.s===200&&after===globalThis.__before-1&&Array.isArray(r.j.editions)&&r.j.editions.length>=2,[globalThis.__before,after]);
r=await call('GET','/api/admin/export?edition=1',{owner:'owner-secret'});const ex=r.j.submissions.find(x=>x.id===sid);T('export keeps invalid with flag, no drafts',r.s===200&&ex&&ex.wd_invalidated_at&&r.j.submissions.every(x=>x.status==='submitted'),r.s);
r=await call('POST','/api/admin/submissions/'+sid+'/invalidate',{owner:'owner-secret',body:{invalid:false}});T('restore valid',r.s===200&&r.j.invalid===false,r);
r=await call('POST','/api/admin/submissions/'+sid+'/invalidate',{code,body:{invalid:true}});T('invalidate needs owner',r.s===401,r);
Date.now=rn;
// コード失効
r=await call('POST','/api/admin/users/'+uid+'/revoke',{owner:'owner-secret'});T('revoke',r.s===200,r);
r=await call('POST','/api/auth/check',{code});T('revoked 401',r.s===401,r);
// 総当たり制限
let last;for(let i=0;i<11;i++){last=await call('POST','/api/auth/check',{code:'ZZZZ-ZZZZ-ZZZZ',ip:'5.5.5.5'})}
T('lock 429',last.s===429,last);
r=await call('POST','/api/admin/users',{owner:'owner-secret',body:{label:'B'},ip:'5.5.5.5'});T('owner on locked ip: separate bucket ok',r.s===201,r);
// ユーザー未設定
env.OWNER_KEY=undefined;r=await call('POST','/api/auth/check',{code});T('not configured 503',r.s===503,r);
// 静的
env.OWNER_KEY='owner-secret';
const a=await worker.fetch(new Request('https://x.test/'),env);T('root asset',(await a.text())==='asset');

// 追加: 管理者の弾一覧・カード一覧
r=await call('GET','/api/admin/editions',{owner:'owner-secret'});T('admin editions',r.s===200&&r.j.editions.length>=2&&'submitted' in r.j.editions[0],r);
// 便B: カード情報のJSON取り込み
r=await IMP([{edition_id:'2',card_no:1,star:0,name:'テストA',rarity:'N',type:'cute'},{edition_id:'2',card_no:2,star:1,name:'テストB',rarity:'PAR',type:'cool'}],{dry_run:true});T('import dry run (no write)',r.s===200&&r.j.dry_run&&r.j.updated===1&&r.j.added===1,r);
r=await call('GET','/api/admin/cards?edition=2',{owner:'owner-secret'});T('dry run wrote nothing',!r.j.cards.some(c=>c.card_no===2),r.j.cards);
r=await IMP([{edition_id:'2',card_no:1,star:0,name:'テストA',rarity:'N',type:'cute'},{edition_id:'2',card_no:2,star:1,name:'テストB',rarity:'PAR',type:'cool',landscape:true}]);T('import upsert',r.s===200&&r.j.updated===1&&r.j.added===1&&r.j.editions['2'].added===1,r);
r=await IMP([{edition_id:'2',card_no:1,star:0,name:'テストA',rarity:'N',type:'cute'}]);T('import unchanged',r.j.unchanged===1&&r.j.updated===0,r);
r=await IMP([{edition_id:'2',card_no:3,star:0,name:'OK',rarity:'R'},{edition_id:'9',card_no:1,star:0,name:'x',rarity:'N'},{edition_id:'2',card_no:4,star:0,rarity:'N'},{edition_id:'2',card_no:5,star:0,name:'x',rarity:'PAR'},{edition_id:'2',card_no:1000,star:0,name:'x',rarity:'N'},{edition_id:'2',card_no:3,star:0,name:'重複',rarity:'R'},'abc',{edition_id:'2',card_no:6,star:0,name:'x',rarity:'N',type:'cutie'}],{offset:100});
T('import row errors',r.s===200&&r.j.added===1&&r.j.error_count===7&&r.j.errors.map(e=>e.row).join()==='102,103,104,105,106,107,108'&&/name/.test(r.j.errors[1].message)&&/101件目/.test(r.j.errors[4].message),r.j);
r=await call('GET','/api/admin/cards?edition=2',{owner:'owner-secret'});T('valid rows written, bad rows not',r.j.cards.some(c=>c.card_no===3&&c.name==='OK')&&!r.j.cards.some(c=>c.card_no>=4),r.j.cards);
r=await IMP([]);T('import empty 400',r.s===400,r);
r=await call('POST','/api/admin/cards/import',{body:{cards:[{}]}});T('import no key 401',r.s===401,r);
r=await call('PUT','/api/admin/cards',{owner:'owner-secret',body:{edition:'2',cards:[{n:1,name:'x'}]}});T('old card PUT removed',r.s===404,r);
r=await call('POST','/api/admin/cards/seed',{owner:'owner-secret'});T('seed removed',r.s===404,r);
// プロモ(弾P): カード一覧には出るが、投稿者向けの弾一覧には出ない・投稿できない
r=await call('POST','/api/admin/users',{owner:'owner-secret',body:{label:'C'},ip:'7.7.7.7'});const code2=r.j.code;
r=await call('GET','/api/cards?edition=P',{code:code2,ip:'7.7.7.7'});T('promo cards',r.s===200&&r.j.cards.length===33,r.j&&r.j.cards&&r.j.cards.length);
r=await call('GET','/api/cards/all',{code:code2,ip:'7.7.7.7'});T('all cards',r.s===200&&r.j.cards.filter(c=>c.e==='P').length===33&&r.j.editions[r.j.editions.length-1].id==='P',r.j.editions);
r=await call('GET','/api/cards/all',{ip:'7.7.7.8'});T('all cards needs code',r.s===401,r);
r=await call('GET','/api/cards/all',{owner:'owner-secret',ip:'7.7.7.9'});T('all cards with owner key',r.s===200&&r.j.cards.length>=33,r.s);
r=await call('GET','/api/cards/all',{owner:'wrong',ip:'7.7.7.11'});T('all cards bad owner key 401',r.s===401,r);
r=await call('GET','/api/cards?edition=2',{owner:'owner-secret',ip:'7.7.7.12'});T('cards by edition with owner key',r.s===200&&r.j.cards.length>0,r);
r=await call('GET','/api/cards?edition=1',{owner:'wrong',ip:'7.7.7.10'});T('cards bad owner key 401',r.s===401,r);
r=await call('GET','/api/editions',{code:code2,ip:'7.7.7.7'});T('promo hidden from editions',r.j.editions.every(e=>e.id!=='P'),r.j.editions);
r=await call('POST','/api/auth/check',{code:code2,ip:'7.7.7.7'});T('promo hidden from auth check',r.j.editions.every(e=>e.id!=='P'),r.j.editions);
r=await call('POST','/api/submissions',{code:code2,ip:'7.7.7.7',body:{edition:'P',side:'left',cards:[{n:1,s:0}],gaps:[]}});T('promo not accepting',r.s===409,r);
r=await IMP([{edition_id:'P',card_no:43,star:0,name:'新プロモ',rarity:'PR',type:'pop',landscape:1}]);T('import promo',r.j.added===1,r);
r=await call('GET','/api/admin/cards?edition=2',{owner:'owner-secret'});T('admin cards',r.s===200&&r.j.cards.length>=2,r);
r=await call('GET','/api/admin/cards?edition=2',{});T('admin cards no key 401',r.s===401,r);

console.log(fails?('FAILS '+fails):'ALL OK');
