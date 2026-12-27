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

// Shared inline icons use only local, fixed paths, including when offline.
const ledgerIcons = {
  photo:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 17l5-5 4 4 3-3 6 6M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  ai:'M10.5 2 12.6 8.3 19 10.5l-6.4 2.2L10.5 19l-2.1-6.3L2 10.5l6.4-2.2L10.5 2ZM19 15v7m-3.5-3.5h7',
  prev:'M15 5.5 8.5 12 15 18.5',
  adjust:'M3 7h4m5 0h9M3 17h10m5 0h3M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  ring:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0M12 3v4.5m4.5 4.5H21',
  bars:'M4 5h13M4 12h16M4 19h8', line:'M3 18l6-8 5 5 7-10',column:'M5 20v-8m7 8V4m7 16V9',
  eye:'M2 12Q6 4.7 12 4.7T22 12Q18 19.3 12 19.3T2 12ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  hide:'M2 3l20 18M9 5q8-1 13 7l-3 4M5 8l-3 4q5 8 13 7',
  book:'M6 21h14V3H6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h14M4 19q0 2 2 2M9 8h6',
  backup:'M7 18H6A4.5 4.5 0 0 1 5 9.2a7 7 0 0 1 13.6-.9A5 5 0 0 1 18 18h-1M12 21V10m-4 4 4-4 4 4',
  importBill:'M12 2v12m-4-4 4 4 4-4M4 6H3v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6h-1',
  sync:'M3 10a9.3 9.3 0 0 1 15-5l3 3M21 3v5h-5M21 14a9.3 9.3 0 0 1-15 5l-3-3m0 5v-5h5',
  bell:'M4 17q2-3 2-8a6 6 0 0 1 12 0q0 5 2 8ZM10 20q2 3 4 0',
  theme:'M12 3a9 9 0 1 0 0 18q2 0 1-3a2 2 0 0 1 2-3h2q4 0 4-5 0-6-9-7ZM7 12h.4M10 8h.4M15 8h.4M17 11h.4',
  info:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M12 11v5m0-9v.3',
  wallet:'M20 8H5a2 2 0 1 1 0-4h12v4M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1M21 12h-5a2 2 0 0 0 0 4h5m-4-2h.1',
  up:'M6.5 14.5 12 9l5.5 5.5',
  down:'M6.5 9.5 12 15l5.5-5.5',
  next:'M9 5.5 15.5 12 9 18.5',
  card:'M2.5 7a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2ZM3 10h18m-14 5h3',
  food:'M3 3v6a3.5 3.5 0 0 0 7 0V3M6.5 3v18M19 21V3c-3 1.5-4.7 5.3-4.7 10H19',
  bag:'M4.5 7H19.5L21 20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1L4.5 7ZM9 10V6a3 3 0 0 1 6 0v4',
  more:'M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3ZM7.6 12h.1M12 12h.1M16.4 12h.1',
  back:'M3 12l6-7h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9ZM12 9l6 6m0-6-6 6',
  plus:'M4 12h16m-8-8v16',
  minus:'M4 12h16',
  note:'m15 5 4 4M4 20l5-1L21 7a1.5 1.5 0 0 0 0-2l-2-2a1.5 1.5 0 0 0-2 0L5 15Z',
  plan:'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18M8 3v4m8-4v4M7.5 14h.1m4.4 0h.1m4.4 0h.1m-9 3h.1m4.4 0h.1',
  close:'M6 6l12 12M6 18 18 6',
  income:'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4'
};
function ledgerIcon(name, size=18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ledgerIcons[name]}"/></svg>`;
}
function categoryBadge(type, id) {
  const shape = type==='income' ? 'income' : id==='food' ? 'food' : id==='shopping' ? 'bag' : 'more';
  return `<span class="category-badge badge-${shape}">${ledgerIcon(shape)}</span>`;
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
    if (expense > 0) totals.push('支出 ¥' + fmtMoney(expense));
    if (income > 0) totals.push('收入 ¥' + fmtMoney(income));
    const relative = humanDate(t.date);
    const prefix = relative==='今天' || relative==='昨天' ? relative+'　' : '';
    const date = (t.date.slice(0,4)===todayStr().slice(0,4) ? '' : t.date.slice(0,4)+'年')
      + Number(t.date.slice(5,7))+'月'+Number(t.date.slice(8,10))+'日';
    group = `<div class="rec-group-date"><span>${escapeHtml(prefix+date)}</span><span>${totals.join(' · ')}</span></div>`;
  }
  const cat = getCat(t.type, t.categoryId);
  const detail = [t.note, t.accountId && accountLabel(t.accountId)].filter(Boolean).join(' · ');
  return group + `<button type="button" class="rec-item" data-tx="${escapeHtml(t.id)}">
    ${categoryBadge(t.type,cat.id)}
    <span class="rec-main">
      <span class="rec-cat">${escapeHtml(cat.name)}</span>
      ${detail ? `<span class="rec-note">${escapeHtml(detail)}</span>` : ''}
    </span>
    <span class="rec-amount ${t.type === 'income' ? 'income' : 'expense'}">${t.type === 'income' ? '+' : '−'}${fmtMoney(t.amount)}</span>
  </button>`;
}
