'use strict';

const draftPrefix = lid => 'moneybook.draft:'+encodeURIComponent(lid)+':';
let entryKey, entryLedger;
function forgetLedgerDrafts(lid){
  for(const k of Object.keys(localStorage)) if(k.startsWith(draftPrefix(lid))) localStorage.removeItem(k);
}
function isEntering(){return !!document.querySelector('.addtx-sheet');}
function keepDraft(restored=false){
  if (!isEntering() || !entryKey || entryLedger !== db.currentLedger) return;
  try {
    localStorage.setItem(entryKey,JSON.stringify({...formState,amount:keypadExpr}));
    document.querySelector('#draftHint').textContent=restored===true?'已恢复草稿':'草稿已保存';
  } catch {
    document.querySelector('#draftHint').textContent='草稿写入失败';
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden) keepDraft();});
window.addEventListener('pagehide',()=>keepDraft());
document.addEventListener('keydown',e=>{
  if(!isEntering() || e.isComposing || writing) return;
  if(e.key==='Escape'){keepDraft();closeModal();return;}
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
  renderAddTxModal(!!(preset.editId || preset.reviewId),!!draft);
}
function displayAmount() {
  const el=document.querySelector('#amountShow');
  if(el.textContent && el.textContent!==(keypadExpr||'0'))Motion.digit(el);
  el.textContent=keypadExpr||'0';
  const display=el.closest('.amount-display');
  display.classList.toggle('long-amount',keypadExpr.length>8);
  display.classList.toggle('medium-amount',keypadExpr.length>4 && keypadExpr.length<=8);
  el.scrollLeft=el.scrollWidth;
}
const entryChannels = new Map([['wechat','微信'],['alipay','支付宝'],['','直接支付'],['campus','校园卡'],['bank','银行卡']]);

function entrySummary() {
  const f=formState;
  const labels=[f.type==='expense'?'支出':'收入',getCat(f.type,f.categoryId).name,
    accountLabel(f.accountId),entryChannels.get(f.channel)||'其他渠道'];
  if(f.date && f.date!==todayStr()) labels.push(f.date);
  return `${categoryBadge(f.type,f.categoryId)}
    <span class="entry-labels">${labels.map(l=>`<span>${escapeHtml(l)}</span>`).join('')}</span>
    <span class="entry-edit">修改${ledgerIcon('next',15)}</span>`;
}

function entryDateLabel(date){
  return date===todayStr()?'今天':date?.slice(5).replace('-','/')||'日期';
}

function entryOptions() {
  const f=formState;
  const original=f.editId && ledgerTx(entryLedger).find(t=>t.id===f.editId);
  const accounts=ledgerAccounts().filter(a=>!a.inactive || original?.accountId===a.id);
  if(!accounts.some(a=>a.id===f.accountId)) f.accountId=f.reviewId||f.editId ? null : accounts[0]?.id||null;
  const cats=CATEGORIES[f.type];
  if(!f.categoryId) f.categoryId=cats[0].id;
  const recent=recentCats(f.type);
  const rank=id=>recent.includes(id)?recent.indexOf(id):recent.length;
  const ordered=f.type==='expense'?cats:[...cats].sort((a,b)=>rank(a.id)-rank(b.id));
  const pick=(key,value,label,selected)=>`<button type="button" data-${key}="${escapeHtml(value)}"
    aria-pressed="${value===selected}"><span>${escapeHtml(label)}</span></button>`;
  const third=['campus','bank'].includes(f.channel)?f.channel:'';
  const dateLabel=entryDateLabel(f.date);
  return `<div class="entry-option"><span>类型</span><div class="entry-picks" id="typeToggle">
      ${pick('type','expense','支出',f.type)}${pick('type','income','收入',f.type)}</div></div>
    <div class="entry-option"><span>分类</span><div class="entry-picks" id="catGrid">
      ${ordered.map(c=>pick('cat',c.id,c.name,f.categoryId)).join('')}</div></div>
    ${accounts.length?`<div class="entry-option"><span>账户</span><div class="entry-picks" id="acctChips">
      ${accounts.map(a=>pick('acct',a.id,a.name,f.accountId)).join('')}</div></div>`:''}
    <div class="entry-option"><span>渠道</span><div class="entry-picks" id="channelChips">
      ${['wechat','alipay',third].map(c=>pick('channel',c,entryChannels.get(c),f.channel)).join('')}
      <label class="entry-channel-menu">${ledgerIcon('down',16)}
        <select aria-label="全部支付渠道" id="channelPick">${[...entryChannels].map(([value,label])=>
          `<option value="${value}" ${value===f.channel?'selected':''}>${label}</option>`).join('')}</select>
      </label></div></div>
    <div class="entry-option"><span>更多</span><div class="entry-picks entry-fields">
      <label class="entry-date">${ledgerIcon('plan',16)}<span>${escapeHtml(dateLabel)}</span>
        <input id="dateInput" aria-label="日期" type="date" value="${escapeHtml(f.date)}" required></label>
      <label class="entry-note">${ledgerIcon('note',16)}<input id="noteInput" aria-label="备注" placeholder="写备注" maxlength="40" value="${escapeHtml(f.note)}"></label>
      <button type="button" id="collapseEntry" aria-controls="entryOptions">收起${ledgerIcon('up',16)}</button>
    </div></div>`;
}

function renderAddTxModal(expanded=false,restored=false) {
  const options=entryOptions();
  const f=formState;
  const title=f.editId?'编辑记录':f.reviewId?'核对付款':'记一笔';
  openModal(`
    <div class="entry-handle"></div>
    <div class="modal-head">
      <div class="entry-status">
        <button id="draftActions" type="button" aria-controls="entryActions" aria-expanded="false" title="草稿与更多操作">
          <small id="draftHint" role="status">自动存草稿</small>${ledgerIcon('down',13)}
        </button>
      </div>
      <div class="amount-display"><span class="cur">¥</span><span id="amountShow"></span></div>
      <button class="modal-close" data-close aria-label="关闭并保留草稿">${ledgerIcon('close',17)}</button>
    </div>
    <div class="entry-details">
      <div id="entryActions" hidden>
        <button id="discard" type="button">${f.reviewId?'忽略付款':'丢弃草稿'}</button>
        ${f.editId || f.reviewId ? '' : '<button type="button" data-k="again">保存并再记一笔</button>'}
      </div>
      ${f.editId || f.reviewId ? `<div class="entry-context">${title}</div>` : ''}
      ${f.possibleDuplicate?'<b class="settings-note">疑似重复，请核对同日同额记录后再记账。</b>':''}
      <button type="button" id="entrySummary" aria-controls="entryOptions" aria-expanded="${expanded}" ${expanded?'hidden':''}>${entrySummary()}</button>
      <div id="entryOptions" ${expanded?'':'hidden'}>${options}</div>
    </div>
    <div class="keypad" id="keypad">
      <button data-k="7">7</button><button data-k="8">8</button><button data-k="9">9</button><button data-k="back" class="fn" aria-label="退格">${ledgerIcon('back',23)}</button>
      <button data-k="4">4</button><button data-k="5">5</button><button data-k="6">6</button><button data-k="+" class="fn" aria-label="加">${ledgerIcon('plus',20)}</button>
      <button data-k="1">1</button><button data-k="2">2</button><button data-k="3">3</button><button data-k="-" class="fn" aria-label="减">${ledgerIcon('minus',20)}</button>
      <button data-k=".">.</button><button data-k="0">0</button><button data-k="clear" aria-label="清空金额">C</button><button data-k="save" class="save">保存</button>
    </div>`, 'addtx-sheet');
  const sheet=modalRoot.querySelector('.addtx-sheet');
  sheet.setAttribute('aria-label',title);
  sheet.setAttribute('role','dialog');
  bindEntryExtras(sheet);
  const show=()=>{displayAmount();keepDraft();};
  displayAmount();
  keepDraft(restored);
  const again=sheet.querySelector('[data-k="again"]');
  if(again) again.onclick=()=>saveTx('again');
  document.getElementById('keypad').addEventListener('click', e => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    const k = b.dataset.k;
    if (k === 'save') { saveTx('close'); return; }
    if (k === 'back') { keypadExpr = keypadExpr.slice(0, -1); show(); return; }
    if (k === 'clear') { keypadExpr = ''; show(); return; }
    if (k === '+' || k === '-' || k === '.') {
      // 避免开头运算符、重复小数
      if (keypadExpr === '' && (k === '+' || k === '.')) return;
      if(k==='.' && keypadExpr.split(/[+\-]/).pop().includes('.')) return;
      if(/[.+\-]$/.test(keypadExpr))return;
      keypadExpr += k; show(); return;
    }
    if (/\.\d\d$/.test(keypadExpr) || keypadExpr.length>=64) return;
    keypadExpr=keypadExpr.replace(/(^|[+\-])0$/,'$1');
    keypadExpr += k; show();
  });
}

function bindEntryChoices(sheet) {
  const summary=sheet.querySelector('#entrySummary');
  const choices=sheet.querySelector('#entryOptions');
  const actions=sheet.querySelector('#entryActions');
  const trigger=sheet.querySelector('#draftActions');
  function showActions(open) {
    actions.hidden=!open;
    trigger.setAttribute('aria-expanded',String(open));
  }
  const details=sheet.querySelector('.entry-details');
  trigger.onclick=()=>Motion.resize(details,()=>showActions(actions.hidden));
  function revealSelection(){
    for(const row of choices.querySelectorAll('.entry-picks')){
      const selected=row.querySelector('[aria-pressed=true]');
      if(selected) row.scrollLeft=selected.offsetLeft-(row.clientWidth-selected.offsetWidth)/2;
    }
  }
  function expand(open) {
    Motion.resize(details,()=>{
      showActions(false);
      summary.hidden=open;
      summary.setAttribute('aria-expanded',String(open));
      choices.hidden=!open;
      if(open) revealSelection();
      else summary.innerHTML=entrySummary();
    });
    sheet.focus({preventScroll:true});
  }
  summary.onclick=()=>expand(true);
  if(!choices.hidden) revealSelection();
  function refreshChoices(){
    choices.innerHTML=entryOptions();
    revealSelection();
    keepDraft();
  }
  choices.onclick=e=>{
    const b=e.target.closest('button');
    if(!b || writing)return;
    if(b.id==='collapseEntry')return expand(false);
    const f=formState;
    const {type,cat,acct,channel}=b.dataset;
    if(type && type!==f.type){
      f.type=type;
      const last=lastEntry(type);
      f.categoryId=last.categoryId;
      if(!f.editId && !f.reviewId){
        f.accountId=last.accountId;
        f.channel=last.channel;
      }
    } else if(cat) f.categoryId=cat;
    else if(acct) f.accountId=acct;
    else if(channel!==undefined) f.channel=channel;
    else return;
    refreshChoices();
  };
  choices.oninput=e=>{
    if(e.target.id==='noteInput'){
      formState.note=e.target.value;
      keepDraft();
    }
  };
  choices.onchange=e=>{
    if(e.target.id==='channelPick') formState.channel=e.target.value;
    else if(e.target.id==='dateInput'){
      formState.date=e.target.value||todayStr();
      e.target.value=formState.date;
      e.target.previousElementSibling.textContent=entryDateLabel(formState.date);
      keepDraft();
      return;
    } else return;
    refreshChoices();
  };
}

function bindEntryExtras(sheet){
  const notification=document.querySelector('#toast');
  if(!notification.classList.contains('hidden')){
    const undo=notification.querySelector('#undoTx');
    if(undo)showEntryUndo(undo);
    else notification.classList.add('hidden');
  }
  sheet.tabIndex=-1;
  sheet.focus({preventScroll:true});
  const head=sheet.querySelector('.modal-head');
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
    if(writing)return;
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
  bindEntryChoices(sheet);
}
function renderAfterEntry(){
  const figure=document.querySelector('.summary-balance span')?.textContent;
  render();
  Motion.balance(figure);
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
  renderAfterEntry();
  closeModal();
  if(mode==='again' && !payment)beginEntry({type:f.type,categoryId:f.categoryId,date:f.date,accountId:f.accountId});
  toast(previous?'已修改':'已记 ¥'+fmtMoney(amount));
  offerUndo(tx,previous,payment);
}
function showEntryUndo(undo){
  const hint=modalRoot.querySelector('#draftActions');
  if(!hint)return;
  document.querySelector('#toast').classList.add('hidden');
  clearTimeout(toastTimer);
  undo.textContent='撤销上笔';
  // Keep the draft menu reachable while recording several items in succession.
  hint.after(undo);
  setTimeout(()=>undo.remove(),5000);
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
    Motion.saved(tx,el);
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
    if(await save()){
      undo.remove();
      renderAfterEntry();
      if(isEntering())renderAddTxModal(!document.getElementById('entryOptions').hidden);
      toast('已撤销');
    }
  };
}
