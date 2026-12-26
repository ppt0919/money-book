'use strict';

function expenseId(id) {
  return id === 'food' || id === 'shopping' ? id : 'other_e';
}
function groupSpending(target, tx) {
  const key = tx.type === 'income' ? tx.categoryId : expenseId(tx.categoryId);
  target[key] = money((target[key] || 0) + Number(tx.amount));
}
function mergedBudgets(items) {
  const summary = Object.create(null);
  for(const row of items || []) groupSpending(summary,row);
  return Object.entries(summary).map(([categoryId,amount])=>({categoryId,amount}));
}
function classifyPayment(note) {
  if (/餐|食堂|饭|面馆|咖啡|奶茶|外卖|瑞幸|蜜雪|汉堡|早餐|麦当劳|肯德基|便利店|超市水果/.test(note)) return 'food';
  if (/淘宝|京东|拼多多|商城|百货|服饰|天猫|商场|书店|文具/.test(note)) return 'shopping';
  if (/地铁|公交|滴滴|医院|药房|电费|水费/.test(note)) return 'other_e';
  return null;
}
function money(value) {return Math.round((value+Number.EPSILON)*100)/100;}
function dailyPlan(period, stats, txs, today) {
  const expenses = txs.filter(t=>t.type==='expense');
  const spentToday = money(expenses.filter(t=>t.date===today).reduce((sum,t)=>sum+t.amount,0));
  const days = Math.max(1, stats.daysLeft+1);
  const base = Math.max(0,money((stats.remain + spentToday)/days));
  const left = money(base-spentToday);
  const over = left < 0;
  const allocated = period.amount - (period.reserve||0);
  const projection = money(period.amount + stats.extraIncome - stats.spent - stats.perDaySpeed*(days-1));
  const past = expenses.filter(t=>t.date >= period.startDate && t.date < today);
  const typical = past.reduce((sum,t)=>sum+t.amount,0)/Math.max(1,stats.daysPassed-1);
  const unusual = new Set(past.map(t=>t.date)).size>=3 && typical>0 && spentToday>typical*1.8;
  const feedback = !allocated && !stats.extraIncome ? '还没有可用额度' :
    stats.remain<0 ? '本期可用额度已超支' :
    over && days>1 ? '明天起每天可花 ¥'+fmtMoney(stats.remain/(days-1)) :
    unusual ? '今天支出明显高于平时' :
    stats.willRunOutEarly ? '按当前速度可能提前用完' :
    days===1 ? '今天是本期最后一天' : '今日额度 ¥'+fmtMoney(base);
  return {left,spentToday,over,unusual,feedback,projection,base};
}

function ledgerPref(name,fallback='') {
  try { return localStorage.getItem('mb.'+name+':'+db.currentLedger) || fallback; }
  catch { return fallback; }
}
function setLedgerPref(name,value) {
  try {localStorage.setItem('mb.'+name+':'+db.currentLedger,value);}
  catch {toast('偏好设置未保存');}
}
function paymentAccount(t) {
  const accounts = activeAccounts();
  const canonical=value=>String(value||'').trim().replace(/\s+/g,'').replace('（','(').replace('）',')');
  const found = accounts.filter(a=>t.source && canonical(a.name)===canonical(t.source));
  if(found.length===1) return found[0].id;
  const wallet=t.channel==='wechat' && t.source==='零钱' ? 'wechat' :
    t.channel==='alipay' && t.source==='余额' ? 'alipay' : t.source==='花呗' ? 'huabei' : '';
  const matches=accounts.filter(a=>a.type===wallet);
  if(!found.length && wallet && matches.length===1)return matches[0].id;
  return '';
}

// Previously saved pending items remain available for manual review.
function reviewPending(tx){
  openAddTx({...tx,amount:tx.amount?String(tx.amount):'',reviewId:tx.id});
}
function openInbox(){
  const pending=currentLedger().pendingPayments||[];
  settingsShell('待确认账单',pending.length ? pending.map((tx,i)=>`
    <div class="card mt8"><div class="wrap-note">`+
      escapeHtml(tx.note || '付款')+' · '+(tx.amount?'¥'+fmtMoney(tx.amount):'请核对金额')+'</div><small>'+
      (tx.possibleDuplicate?'<strong>疑似重复，请核对 · </strong>':'')+escapeHtml(tx.date)+' · '+(tx.channel==='wechat'?'微信':'支付宝')+'</small>'+
      '<div class="row mt8"><button class="btn btn-ghost" data-skip="'+i+'">忽略</button>'+
      '<button class="btn btn-primary" data-review="'+i+'">核对并记账</button></div></div>').join(''):'<div class="settings-note">没有需要确认的账单</div>');
  modalRoot.querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>{
    reviewPending(pending[Number(b.dataset.review)]);
  });
  modalRoot.querySelectorAll('[data-skip]').forEach(b=>b.onclick=()=>{
    const tx=pending[Number(b.dataset.skip)];
    confirmModal({title:'忽略这笔付款？',message:'不会计入余额或支出。',onOk:async()=>{
      currentLedger().pendingPayments=pending.filter(t=>t.id!==tx.id);
      if(await save()){render();openInbox();}
    }});
  });
}

function byNewest(a,b){
  return String(b.date || '').localeCompare(String(a.date || '')) || (b.createdAt||0)-(a.createdAt||0);
}

function flowRow(row,accountId){
  const transfer=accountId && row.fromId!=null && row.toId!=null;
  const incoming=transfer?row.toId===accountId:row.type==='income';
  const title=transfer?(incoming?'转入 · 来自':'转出 · 到')+accountLabel(incoming?row.fromId:row.toId):
    getCat(row.type,row.categoryId).name;
  const detail=[row.date,!accountId&&accountLabel(row.accountId),row.note].filter(Boolean).join(' · ');
  const tag=transfer?'div':'button';
  return `<${tag} class="flow-row" ${transfer?'':`data-tx="${escapeHtml(row.id)}"`}>
    <span><b>${escapeHtml(title)}</b><small>${escapeHtml(detail)}</small></span>
    <strong class="${transfer?'internal':incoming?'incoming':''}">${incoming?'+':'−'}¥${fmtMoney(row.amount)}</strong>
  </${tag}>`;
}

function openAccountFlow(id){
  const acct=accountById(id);
  if(!acct)return;
  const txs=ledgerTx(db.currentLedger).filter(t=>t.accountId===id);
  const transfers=db.transfers.filter(t=>t.ledgerId===db.currentLedger&&(t.fromId===id||t.toId===id));
  const list=[...txs,...transfers].sort(byNewest);
  openModal(`<div class="modal-head"><b class="modal-title">${escapeHtml(acct.name)} · 流水</b>
    <button class="modal-close" data-close aria-label="关闭">×</button></div>
    <div class="card balance-summary"><small>当前余额</small><b>¥${fmtMoney(accountBalance(id))}</b>
      <small>期初 ¥${fmtMoney(acct.init||0)} · ${txs.length} 笔收支 · ${transfers.length} 笔内部转账</small>
    </div>
    <div class="settings-note">转账只影响账户余额，不计入收支统计。</div>
    <div class="card" id="accountRows">${list.length?'':'还没有流水'}</div>`);
  if (list.length) mountRows(modalRoot.querySelector('.modal-sheet'), document.getElementById('accountRows'), list, t=>flowRow(t,id));
}

// 首屏只生成可见范围附近的行，汇总和账户余额仍取整个账本。
function mountRows(scroller, container, rows, format, startCount = 60) {
  let index = 0;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'btn btn-ghost btn-block more-rows';
  container.append(more);
  function append(count) {
    const end = Math.min(index + count, rows.length);
    let html = '';
    while (index < end) {
      html += format(rows[index], index, rows);
      index++;
    }
    more.insertAdjacentHTML('beforebegin', html);
    more.textContent = '查看更多 · 还有 ' + (rows.length - index) + ' 笔';
    if (index === rows.length) {
      more.remove();
      scroller.onscroll = null;
    }
  }
  container.onclick = event => {
    const tx = event.target.closest('[data-tx]');
    if (tx) openTxDetail(tx.dataset.tx);
  };
  more.onclick = () => append(60);
  scroller.onscroll = () => {
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 280) append(60);
  };
  append(startCount);
}

function homeRow(t, index, rows) {
  let group = '';
  if (!index || t.date !== rows[index-1].date) {
    let expense = 0, income = 0;
    for (let i = index; i < rows.length && rows[i].date === t.date; i++) {
      if (rows[i].type === 'income') income += rows[i].amount;
      else expense += rows[i].amount;
    }
    const totals = [];
    if (expense > 0) totals.push('支 ' + fmtMoney(expense));
    if (income > 0) totals.push('收 ' + fmtMoney(income));
    group = `<div class="rec-group-date"><span>${escapeHtml(humanDate(t.date))}</span><span>${totals.join('  ')}</span></div>`;
  }
  const cat = getCat(t.type, t.categoryId);
  const detail = [t.note, t.accountId && accountLabel(t.accountId)].filter(Boolean).join(' · ');
  return group + `<button type="button" class="rec-item" data-tx="${escapeHtml(t.id)}">
    <span class="rec-icon">${catDot(cat,14)}</span>
    <span class="rec-main">
      <span class="rec-cat">${escapeHtml(cat.name)}</span>
      ${detail ? `<span class="rec-note">${escapeHtml(detail)}</span>` : ''}
    </span>
    <span class="rec-amount ${t.type === 'income' ? 'income' : 'expense'}">${t.type === 'income' ? '+' : '-'}${fmtMoney(t.amount)}</span>
  </button>`;
}
