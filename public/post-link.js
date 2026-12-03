// 保存データの各行に「投稿」ボタンを足す(収集システム用。新サイトだけで使います)
// ボタンを押すと、その保存データを投稿画面(submit.html)へ引き継ぎます。カードの間は「不明」で始まり、投稿画面で「すべて連続」などに直せます。
(function(){
 var KEY='aikatsu_array_saved_histories';
 function items(){try{return JSON.parse(localStorage.getItem(KEY)||'[]')}catch(e){return[]}}
 function decorate(){
  var box=document.getElementById('savedListContainer');if(!box)return;
  [].forEach.call(box.querySelectorAll('.saved-item'),function(row){
   var act=row.querySelector('.saved-item-actions');if(!act||act.querySelector('.postbtn'))return;
   var b=document.createElement('button');b.type='button';b.className='btn-action load postbtn';b.textContent='投稿';b.title='この保存データを、サーバーへ投稿する画面へ進みます';
   b.onclick=function(e){e.stopPropagation();var it=items()[+row.dataset.i];if(!it){alert('保存データが見つかりません');return}
    if(!confirm('「'+(it.name||'')+'」を投稿画面へ引き継ぎますか？\n(この時点ではまだ投稿されません。内容を確認してから投稿します)'))return;
    AK.postSaved(it)};
   act.insertBefore(b,act.firstChild)})}
 var box=document.getElementById('savedListContainer');
 if(box&&window.MutationObserver){new MutationObserver(decorate).observe(box,{childList:true})}
 decorate();
})();
