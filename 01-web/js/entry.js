'use strict';

const draftPrefix = lid => 'moneybook.draft:'+encodeURIComponent(lid)+':';
let entryKey, entryLedger;
function forgetLedgerDrafts(lid){
  for(const k of Object.keys(localStorage)) if(k.startsWith(draftPrefix(lid))) localStorage.removeItem(k);
}
function isEntering(){return !!document.querySelector('.addtx-sheet');}
function keepDraft(){
  if (!isEntering() || !entryKey || entryLedger !== db.currentLedger) return;
  try {
    localStorage.setItem(entryKey,JSON.stringify({...formState,amount:keypadExpr}));
    document.querySelector('#draftHint').textContent='草稿已保存';
  } catch {
    document.querySelector('#draftHint').textContent='草稿写入失败';
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden) keepDraft();});
window.addEventListener('pagehide',keepDraft);
document.addEventListener('keydown',e=>{
  if(!isEntering() || e.isComposing || writing) return;
  if(e.key==='Escape'){keepDraft();closeModal();}
  if(!e.target.closest('input,select,textarea') && !e.ctrlKey && !e.metaKey && !e.altKey &&
     (/^[0-9.+-]$/.test(e.key)||e.key==='Backspace')){
    e.preventDefault();
    modalRoot.querySelector('[data-k="'+(e.key==='Backspace'?'back':e.key)+'"]').click();
  }
  if(e.key==='Enter' && (e.target.closest('#keypad') || !e.target.closest('button,select,input[type=date]'))){
    e.preventDefault();
    saveTx('close');
  }
});
function lastEntry(type) {
  const accounts=activeAccounts();
  const accountId=ledgerPref('account.'+type,ledgerPref('account'));
  const categoryId=ledgerPref('category.'+type,recentCats(type)[0]);
  return {
    categoryId:CATEGORIES[type].find(c=>c.id===categoryId)?.id || CATEGORIES[type][0].id,
    accountId:accounts.find(a=>a.id===accountId)?.id || accounts[0]?.id || null,
    channel:ledgerPref('channel.'+type,ledgerPref('channel'))
  };
}
function beginEntry(preset={}) {
  entryLedger=db.currentLedger;
  entryKey=draftPrefix(entryLedger)+(preset.editId?'edit:'+preset.editId:preset.reviewId?'pay:'+preset.reviewId:'new');
  let draft;
  try {draft=JSON.parse(localStorage.getItem(entryKey));} catch {}
  if (draft && !draft.amount && !draft.note && draft.date!==todayStr() && !preset.reviewId && !preset.editId) {
    localStorage.removeItem(entryKey);
    draft=null;
  }
  if (draft && db.transactions.some(x=>x.commitToken && x.commitToken===draft.token)) {
    localStorage.removeItem(entryKey);
    draft=null;
  }
  formState={type:'expense',categoryId:null,amount:'',note:'',date:todayStr(),
    ...lastEntry(preset.type||'expense'),token:uid(),...preset,...draft};
  if(formState.categoryId && formState.type==='expense') formState.categoryId=expenseId(formState.categoryId);
  keypadExpr=String(formState.amount||'');
  renderAddTxModal();
  if(draft) document.querySelector('#draftHint').textContent='已恢复草稿';
}
function displayAmount() {
  const el=document.querySelector('#amountShow');
  el.textContent=keypadExpr||'0';
  el.closest('.amount-display').classList.toggle('long-amount',keypadExpr.length>8);
  el.scrollLeft=el.scrollWidth;
}
function entryExtras(){
  const totals=new Map();
  for(const t of ledgerTx(db.currentLedger)) {
    if (t.type!==formState.type || getCat(t.type,t.categoryId).id!==formState.categoryId) continue;
    if (Number.isFinite(t.amount) && t.amount>0) totals.set(t.amount,(totals.get(t.amount)||0)+1);
  }
  const amounts=[...totals].sort((a,b)=>b[1]-a[1]).slice(0,3);
  const options=[['','直接支付'],['wechat','微信'],['alipay','支付宝'],['campus','校园卡'],['bank','银行卡']];
  return `<div class="entry-extras"><select aria-label="支付渠道" id="channelPick" class="acct-chip">
    ${options.map(([v,label])=>`<option value="${v}" ${formState.channel===v?'selected':''}>${label}</option>`).join('')}</select>
    ${amounts.map(([v])=>`<button class="acct-chip" data-amount="${v}">¥${v}</button>`).join('')}
    <small id="draftHint" role="status">自动存草稿</small></div>`;
}
function bindEntryExtras(){
  const sheet=modalRoot.querySelector('.addtx-sheet');
  const notification=document.querySelector('#toast');
  if(!notification.classList.contains('hidden')){
    const undo=notification.querySelector('#undoTx');
    if(undo)showEntryUndo(undo);
    else notification.classList.add('hidden');
  }
  sheet.tabIndex=-1;
  sheet.focus({preventScroll:true});
  const head=modalRoot.querySelector('.modal-head');
  let y=null;
  head.addEventListener('pointerdown',e=>{
    if(e.target.closest('button')) return;
    head.setPointerCapture(e.pointerId);
    y=e.clientY;
  });
  head.addEventListener('pointercancel',()=>{y=null;});
  head.addEventListener('pointerup',e=>{
    if(y!==null && e.clientY-y>65) saveTx('close');
    y=null;
  });
  modalRoot.querySelector('#discard').onclick=async()=>{
    if(formState.reviewId) {
      const ledger=currentLedger();
      ledger.pendingPayments=(ledger.pendingPayments||[]).filter(tx=>tx.id!==formState.reviewId);
      if(!await save())return;
      render();
    }
    localStorage.removeItem(entryKey);
    entryKey=null;closeModal();
    if(formState.reviewId||keypadExpr||formState.note)toast(formState.reviewId?'已忽略付款':'已丢弃草稿');
  };
  document.querySelector('#channelPick').onchange=e=>{formState.channel=e.target.value;keepDraft();};
  modalRoot.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>{
    keypadExpr=b.dataset.amount;
    displayAmount();
    keepDraft();
  });
}
async function saveTx(mode) {
  if(!isEntering() || writing || entryLedger!==db.currentLedger) return;
  if(formState.accountId && !accountById(formState.accountId))return toast('请重新选择账户');
  const amount=money(evalExpr(keypadExpr));
  if(!Number.isSafeInteger(Math.round(amount*100)) || amount<=0 || /[.+\-*/]$/.test(keypadExpr)) return toast('请输入完整的有效金额');
  const f=formState;
  const ledger=currentLedger();
  const payment=ledger.pendingPayments?.find(t=>t.id===f.reviewId);
  if(payment && !f.accountId && activeAccounts().length) return toast('请核对扣款账户');
  const previous=db.transactions.find(t=>t.id===f.editId && t.ledgerId===ledger.id);
  if((f.editId&&!previous)||(f.reviewId&&!payment)) return toast('原记录已变更，请重新打开');
  if(accountById(f.accountId)?.inactive && previous?.accountId!==f.accountId) return toast('请改选可用账户');
  const linked=previous && periodForIncome(previous.id);
  if(linked){
    if(f.type!=='income')return toast('已关联生活费，不能改成支出');
    if(amount < (linked.reserve||0))return toast('到账金额不能低于本期预留');
    linked.amount=amount;
  }
  const tx={...(previous||payment||{id:uid(),ledgerId:ledger.id,createdAt:Date.now()}),
    type:f.type,channel:f.channel||'',accountId:f.accountId||null,categoryId:f.categoryId,
    amount,note:(f.note||'').trim(),date:f.date||todayStr(),commitToken:f.token};
  delete tx.possibleDuplicate;
  if(previous && f.type===previous.type && getCat(f.type,previous.categoryId).id===f.categoryId) tx.categoryId=previous.categoryId;
  if(previous)db.transactions[db.transactions.indexOf(previous)]=tx;
  else db.transactions.push(tx);
  if(payment) ledger.pendingPayments=ledger.pendingPayments.filter(t=>t.id!==payment.id);
  if(!await save())return;
  if(!previous && !payment){
    rememberCat(f.type,f.categoryId);
    setLedgerPref('category.'+f.type,f.categoryId);
    setLedgerPref('account.'+f.type,tx.accountId||'');
    setLedgerPref('channel.'+f.type,tx.channel);
  }
  localStorage.removeItem(entryKey);
  entryKey=null;
  render();
  closeModal();
  if(mode==='again' && !payment)beginEntry({type:f.type,categoryId:f.categoryId,date:f.date,accountId:f.accountId});
  toast(previous?'已修改':'已记 ¥'+fmtMoney(amount));
  offerUndo(tx,previous,payment);
}
function showEntryUndo(undo){
  const hint=modalRoot.querySelector('.modal-title small');
  if(!hint)return;
  document.querySelector('#toast').classList.add('hidden');
  clearTimeout(toastTimer);
  undo.textContent='撤销上笔';
  hint.replaceWith(undo);
  toastTimer=setTimeout(()=>undo.replaceWith(hint),5000);
}
function offerUndo(tx,previous,payment){
  const el=document.querySelector('#toast');
  const undo=document.createElement('button');
  undo.id='undoTx';undo.textContent='撤销';
  clearTimeout(toastTimer);
  undo.setAttribute('aria-label','撤销上笔 ¥'+fmtMoney(tx.amount));
  if(isEntering()){
    showEntryUndo(undo);
  }else{
    el.append(undo);
    toastTimer=setTimeout(()=>el.classList.add('hidden'),5000);
  }
  undo.onclick=async()=>{
    if(db.currentLedger!==tx.ledgerId || !db.transactions.includes(tx))return toast('账目已变更');
    const linked=periodForIncome(tx.id);
    if(linked){
      if(previous && previous.amount < (linked.reserve||0))return toast('请先调整本期预留');
      if(previous)linked.amount=previous.amount;
      else delete linked.incomeId;
    }
    if(previous)db.transactions[db.transactions.indexOf(tx)]=previous;
    else db.transactions=db.transactions.filter(t=>t!==tx);
    if(payment)(currentLedger().pendingPayments ||= []).push(payment);
    if(await save()){undo.remove();render();if(isEntering())renderAddTxModal();toast('已撤销');}
  };
}
