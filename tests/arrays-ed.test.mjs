// 便D-3: 第2弾以降の配列一覧・詳細(public/arrays-ed.js の表示部分)と、index.html の組み込み。実行: node --no-warnings tests/arrays-ed.test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const A = createRequire(import.meta.url)('../public/arrays-ed.js');
let fails = 0; const T = (n, c, i) => { if (!c) { fails++; console.log('NG', n, JSON.stringify(i || '')); } else console.log('ok', n); };
const ctx = { esc: s => String(s).replace(/</g, '&lt;'), badge: r => '<b class="bd">' + r + '</b>', img: (id, star) => id === 42 ? 'img42.webp' : null, cbox: (img, o) => '<i class="cb">' + img + '</i>',
  info: (id, star) => ({ name: id === 42 ? 'ローズボンボントップス' : id === 5 ? 'カードN' : '', rarity: star ? 'PAR' : id === 5 ? 'N' : '' }) };
const mk = (id, status, no, parAt) => ({ id, status, no, len: 100, cyclic: true, slots: Array.from({ length: 100 }, (_, i) => i === parAt ? [[42, 1, 3], [43, 1, 0]] : [[5, 0, 2]]) });
const frs = [mk('b2', 'confirmed', 3, 95), mk('a1', 'provisional', 1, 21), mk('z9', 'confirmed', undefined, 10), { id: 'frag', status: 'fragment', len: 30, slots: [] }, { id: 'sh', status: 'confirmed', len: 60, slots: [] }];
const list = A.pick(frs);
T('pick: only confirmed/provisional with 100 slots, ordered by number, unnumbered last', list.map(f => f.id).join() === 'a1,b2,z9', list.map(f => f.id));
T('label: circled number / unset', A.label(1) === '配列①' && A.label(12) === '配列⑫' && A.label(undefined) === '配列(番号未設定)');
const g = A.gridBody(list, 'b2', ctx);
T('grid: one button per array, with label, parallel info, status', (g.match(/arrbtn/g) || []).length === 4 /* 3 buttons + 1 active class? */ || (g.match(/<button/g) || []).length === 3, g.slice(0, 200));
T('grid: calls showArray with the array id', g.includes("showArray('a1', -1)") && g.includes("showArray('b2', -1)"));
T('grid: shows 配列① 仮確定 and the parallel slot (22枠目, ほか1種)', g.includes('配列①') && g.includes('仮確定') && g.includes('22枠目') && g.includes('ほか1種') && g.includes('PR★ローズボンボントップス'), g);
T('grid: active one highlighted', /arrbtn active[^>]*>.*?配列③/.test(g.replace(/\n/g, '')));
T('grid: empty message', A.gridBody([], null, ctx).includes('まだありません'));
const d = A.detailHtml(list[0], 5, ctx);
T('detail: 100 slots numbered 1..100', (d.match(/class="slotnum"/g) || []).length === 100 && d.includes('>100</span>'));
T('detail: current position marked', d.includes('現在位置(6枠目)') && d.includes('id="slot-5"'));
T('detail: parallel slot lists both candidates, PR★, rarity class PAR', d.includes('rarity-PAR') && d.includes('PR★ 42:ローズボンボントップス') && d.includes('PR★ 43:'), d.slice(0, 100));
T('detail: normal slot has rarity N class and badge', d.includes('rarity-N') && d.includes('bd">N<'));
T('detail: image shown when available', d.includes('img42.webp'));
// 横向きカードは cbox に land が渡る(第2弾は CARD_INFO の第1弾リストに無いため)
let landSeen=null; const ctx2={...ctx,img:()=> 'img60.webp',cbox:(img,o)=>{landSeen=o.land;return '<i>'+img+'</i>'},info:()=>({name:'ジングルベルのラブリーサンタ帽',rarity:'N',landscape:true})};
A.detailHtml({no:1,status:'provisional',slots:Array.from({length:100},()=>[[60,0,1]])},-1,ctx2);
T('detail: landscape flag passed to cbox', landSeen===true, landSeen);
// 複数候補のうち横向きパラレル(45)にも land が渡る
let lands=[]; const ctx3={...ctx,img:(id)=>'img'+id+'.webp',cbox:(img,o)=>{lands.push(o.id+':'+o.land);return '<i>'+img+'</i>'},info:(id)=>({name:'c'+id,rarity:'PAR',landscape:id===45})};
A.detailHtml({no:1,status:'provisional',slots:Array.from({length:100},(_,i)=>i===95?[[42,1,1],[43,1,1],[44,1,1],[45,1,1]]:[[5,0,1]])},-1,ctx3);
T('detail: landscape parallel candidate gets land, others not', lands.includes('45:true')&&lands.includes('42:false'), lands);
// index/db/fragview の横向き・タイプ経路
const dbjs=fs.readFileSync(new URL('../public/db.js',import.meta.url),'utf8');
const frag=fs.readFileSync(new URL('../public/fragview.js',import.meta.url),'utf8');
T('index cbox respects o.land', fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8').includes("o.land||L.indexOf(o.id)>=0"));
T('db: type from server card for edition>1, badge not edition-1 only', dbjs.includes("if(ed!=='1')return srvInfo(id,star).type")&&!dbjs.includes("(ed==='1'?(function(){var ks=[];ops.forEach(function(o){var k=cardType"));
T('db/fragview/arrays-ed: landscape falls back to counterpart', dbjs.includes('alt&&alt.landscape')&&frag.includes('alt && alt.landscape')&&fs.readFileSync(new URL('../public/arrays-ed.js',import.meta.url),'utf8').includes('alt && alt.landscape'));
T('pick: provisional arrays included (仮確定でも一覧に出る)', list.some(f=>f.status==='provisional'));
T('detail: heading has the array label and status', d.includes('配列① 100枠配列表') && d.includes('仮確定'));
// index.html の組み込み
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
let ok = true; scripts.forEach(sc => { try { new Function(sc); } catch (e) { ok = false; console.log(e.message); } });
T('index.html inline scripts parse', ok && scripts.length >= 2);
T('index.html loads arrays-ed.js after fragments.js', html.indexOf('arrays-ed.js') > html.indexOf('fragments.js'));
T('index.html: showArray branches to edition >1, next/prev use arrLen, search results force edition 1', html.includes("if(arrEd!=='1')return showEdArray") && html.includes('arrLen(currentActiveArray)') && html.includes("arrEd='1'; // 検索結果"));
T('index.html: edition 1 path unchanged (arrays built-in still used)', html.includes('const slots=arrays[n];') && html.includes("const EDITION_ARRAYS={'1':arrays}"));
// パラレル順並び替え: PAR枠位置の昇順、PAR無しは末尾、元の並びは不変、既定は番号順
const slist=[mk('s1','provisional',1,95),mk('s2','provisional',2,12),mk('s3','provisional',3,-1),mk('s4','provisional',4,12)];
T('sortPar: ascending by parallel slot, no-parallel last, tie by number', A.sortPar(slist).map(f=>f.id).join()==='s2,s4,s1,s3', A.sortPar(slist).map(f=>f.id));
T('sortPar: original list order unchanged', slist.map(f=>f.id).join()==='s1,s2,s3,s4');
const gs=A.gridBody(slist,'s1',ctx,true), gd=A.gridBody(slist,'s1',ctx);
T('grid sortPar: buttons in parallel order, active kept', gs.indexOf('配列②')<gs.indexOf('配列④')&&gs.indexOf('配列④')<gs.indexOf('配列①')&&gs.indexOf('配列①')<gs.indexOf('配列③')&&/arrbtn active[^>]*>.*?配列①/.test(gs.replace(/\n/g,'')));
T('grid default: buttons in number order', gd.indexOf('配列①')<gd.indexOf('配列②')&&gd.indexOf('配列②')<gd.indexOf('配列③'));
T('index.html: sort toggle button, default number order, edition>1 gets flag', html.includes('toggleArrSort()')&&html.includes('let arrSortPar=false')&&html.includes('arrSortPar)')&&html.includes("'パラレル順'")&&html.includes("'番号順'"));
console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
