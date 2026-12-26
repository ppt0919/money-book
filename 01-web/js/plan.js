'use strict';

// 生活费和攒钱的关联只保存在计划一侧，删除计划不删除真实流水。
function readMoney(value) {
  const raw = String(value ?? '').trim();
  const amount = Number(raw);
  return /^(?:\d+|\d*\.\d{1,2})$/.test(raw) &&
    Number.isSafeInteger(Math.round(amount * 100)) ? money(amount) : NaN;
}

function periodForIncome(id) {
  return id && db.allowancePeriods.find(p => p.ledgerId === db.currentLedger && p.incomeId === id);
}

function activeAccounts() {
  return ledgerAccounts().filter(a => !a.inactive);
}

function accountOptions(accounts) {
  return accounts.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} · ¥${fmtMoney(accountBalance(a.id))}</option>`).join('');
}

function shiftDate(date, days) {
  const value = new Date(date + 'T12:00:00');
  value.setDate(value.getDate() + days);
  return fmtLocalDate(value);
}

function allowanceEnd(start, preset = 'month') {
  if (preset !== 'month') return shiftDate(start, preset === '30' ? 29 : 14);
  // 整月含起始日。若下月无同日，使用下月最后一天作为本期末日。
  const date = new Date(start + 'T12:00:00');
  const last = new Date(date.getFullYear(), date.getMonth() + 2, 0, 12);
  last.setDate(Math.min(last.getDate(), date.getDate() - 1));
  return fmtLocalDate(last);
}

function confirmDeletePeriod(id) {
  confirmModal({
    title: '删除这期生活费', message: '仅删除周期和预算，保留到账收入、消费和存取记录。', okText: '删除', danger: true,
    onOk: async () => {
      db.allowancePeriods = db.allowancePeriods.filter(p => p.ledgerId !== db.currentLedger || p.id !== id);
      if (!await save()) return;
      if (allowanceViewId === id) allowanceViewId = null;
      render();
      toast('已删除周期，流水已保留');
    }
  });
}

function openAllowanceForm(id) {
  const lid = db.currentLedger;
  const old = id && allowancePeriodList().find(p => p.id === id);
  if (id && !old) return;
  const start = old?.startDate || todayStr();
  const accounts = activeAccounts();
  const used = new Set(allowancePeriodList().filter(p => p !== old).map(p => p.incomeId).filter(Boolean));
  const incomes = ledgerTx(lid).filter(t => t.type === 'income' && !used.has(t.id)).sort(byNewest);
  const linked = incomes.find(t => t.id === old?.incomeId);
  const options = incomes.map(t =>
    `<option value="${escapeHtml(t.id)}">${escapeHtml(t.date)} · ¥${fmtMoney(t.amount)} · ${escapeHtml(accountLabel(t.accountId))} ${escapeHtml(t.note || '')}</option>`
  ).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">${old ? '编辑本期生活费' : '开生活费周期'}</span><button class="modal-close" data-close aria-label="关闭">×</button></div>
    <div class="form-group">
      <label class="form-label" for="allowSource">生活费到账</label>
      <select class="select" id="allowSource">
        ${old && !linked ? '<option value="budget">保留原预算，不补记收入</option>' : ''}
        ${!linked ? '<option value="new">还没记，新增一笔收入</option>' : ''}
        <option value="existing" ${incomes.length ? '' : 'disabled'}>${incomes.length ? '关联已有收入' : '暂无可关联的收入'}</option>
      </select>
    </div>
    <div class="form-group" id="allowExistingRow" hidden>
      <label class="form-label" for="allowExisting">收入明细</label>
      <select class="select" id="allowExisting"><option value="">请选择一笔收入</option>${options}</select>
      <div class="settings-note">沿用所选收入金额，不新增流水。${linked?'更换关联也会保留原流水。':''}</div>
    </div>
    <div class="form-group" id="allowAccountRow">
      <label class="form-label" for="allowAccount">到账账户</label>
      <select class="select" id="allowAccount">
        ${accounts.length ? '<option value="">请选择到账账户</option>' : ''}
        ${accountOptions(accounts)}<option value="__new__">＋ 新建到账账户</option>
      </select>
      <input class="input mt8" id="allowNewAccount" aria-label="新账户名称" maxlength="20" placeholder="账户名称，期初余额为 0" hidden>
    </div>
    <div class="plan-pair">
      <div class="form-group"><label class="form-label" for="allowAmt">生活费（元）</label>
        <input class="input" id="allowAmt" inputmode="decimal" placeholder="如 2000" value="${escapeHtml(old?.amount || '')}"></div>
      <div class="form-group"><label class="form-label" for="allowReserve">预留存款（元）</label>
        <input class="input" id="allowReserve" inputmode="decimal" placeholder="如 300" value="${escapeHtml(old?.reserve || '')}"></div>
    </div>
    <div class="plan-preview" id="allowPreview" aria-live="polite"></div>
    <div class="plan-pair">
      <div class="form-group"><label class="form-label" for="allowStart">开始日期</label>
        <input class="input" id="allowStart" type="date" value="${escapeHtml(start)}"></div>
      <div class="form-group"><label class="form-label" for="allowEnd">截止日期（含）</label>
        <input class="input" id="allowEnd" type="date" value="${escapeHtml(old?.endDate || allowanceEnd(start))}"></div>
    </div>
    <div class="row plan-presets">
      <button class="btn btn-ghost" data-preset="halfmonth">15 天</button>
      <button class="btn btn-ghost" data-preset="30">30 天</button>
      <button class="btn btn-ghost" data-preset="month">一个月</button>
    </div>
    <div class="settings-note" id="allowSimilar" hidden></div>
    <label class="plan-check" id="allowOverlap" hidden><input type="checkbox" id="allowShorten"><span></span></label>
    <div class="row"><button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="saveAllow">保存</button></div>
    ${old ? '<button class="btn btn-danger btn-block mt8" id="delAllow">删除本期</button>' : ''}
  `, 'plan-form');
  const field = name => document.getElementById('allow' + name);
  const source = field('Source'), existing = field('Existing'), account = field('Account');
  const amountInput = field('Amt'), reserveInput = field('Reserve');
  const startInput = field('Start'), endInput = field('End');
  const shorten = field('Shorten'), overlap = field('Overlap');
  if (linked) existing.value = linked.id;
  let preset = old ? null : 'month';
  let typedAmount = amountInput.value;

  function dates() {
    const startDate = startInput.value, endDate = endInput.value;
    const matches = allowancePeriodList().filter(p => p.id !== id && p.startDate <= endDate && startDate <= p.endDate);
    const prev = matches.length === 1 && matches[0].startDate < startDate ? matches[0] : null;
    return {startDate, endDate, matches, prev};
  }
  function preview() {
    const isNew = source.value === 'new', isExisting = source.value === 'existing';
    field('AccountRow').hidden = !isNew;
    field('NewAccount').hidden = account.value !== '__new__';
    field('ExistingRow').hidden = !isExisting;
    amountInput.readOnly = isExisting;
    const amount = readMoney(amountInput.value), reserve = readMoney(reserveInput.value || 0);
    const valid = amount > 0 && reserve >= 0 && amount >= reserve;
    field('Preview').textContent = (valid ? '本期可花 ¥' + fmtMoney(money(amount - reserve)) : '生活费减去预留就是可花金额') + ' · 预留不转账';
    const {startDate, endDate, prev} = dates();
    overlap.hidden = !prev || !startDate || endDate < startDate;
    if (!overlap.hidden) overlap.querySelector('span').textContent =
      '日期重叠，同意将 ' + prev.startDate + ' 开始的上期截止日改为 ' + shiftDate(startDate, -1) + '，保留原流水';
    const similar = incomes.find(t => t.amount === amount && t.date === startDate);
    field('Similar').hidden = !(isNew && similar);
    field('Similar').textContent = similar ? '当天已有同额收入，若是同一笔请改选「关联已有收入」。' : '';
    document.getElementById('saveAllow').textContent = isNew ? '保存并记收入' : '保存';
  }
  function changeSource() {
    const tx = incomes.find(t => t.id === existing.value);
    amountInput.value = source.value === 'existing' ? tx?.amount || '' : typedAmount;
    if (!old && source.value === 'existing' && tx) {
      startInput.value = tx.date;
      if (preset) endInput.value = allowanceEnd(tx.date, preset);
      shorten.checked = false;
    }
    preview();
  }
  source.onchange = existing.onchange = changeSource;
  account.onchange = preview;
  amountInput.oninput = () => { typedAmount = amountInput.value; preview(); };
  reserveInput.oninput = preview;
  startInput.onchange = () => {
    if (preset && startInput.value) endInput.value = allowanceEnd(startInput.value, preset);
    shorten.checked = false;
    preview();
  };
  endInput.onchange = () => { preset = null; shorten.checked = false; preview(); };
  modalRoot.querySelectorAll('[data-preset]').forEach(button => button.onclick = () => {
    preset = button.dataset.preset;
    if (startInput.value) endInput.value = allowanceEnd(startInput.value, preset);
    shorten.checked = false;
    preview();
  });
  changeSource();
  if (old) document.getElementById('delAllow').onclick = () => confirmDeletePeriod(id);
  document.getElementById('saveAllow').onclick = async () => {
    if (writing || db.currentLedger !== lid) return;
    const {startDate, endDate, matches, prev} = dates();
    const period = old ? allowancePeriodList().find(p => p.id === id) :
      {id:uid(), ledgerId:lid, categoryBudgets:[], createdAt:Date.now()};
    if (!period) return toast('原周期已变更');
    const amount = readMoney(amountInput.value), reserve = readMoney(reserveInput.value || 0);
    if (source.value === 'existing' && !existing.value) return toast('请选择已有收入');
    if (!(amount > 0)) return toast('请输入有效生活费，最多两位小数');
    if (!(reserve >= 0 && reserve <= amount)) return toast('预留应在 0 和生活费金额之间');
    if (!startDate || !endDate || endDate < startDate) return toast('请检查起止日期');
    if (matches.length && !prev) return toast('日期和其他周期重叠，请调整起止日期');
    if (prev && !shorten.checked) return toast('请确认调整上期截止日，或修改日期');
    let income, newAccount;
    if (source.value === 'existing') {
      income = ledgerTx(lid).find(t => t.id === existing.value && t.type === 'income');
      const owner = periodForIncome(existing.value);
      if (!income || income.amount !== amount || (owner && owner !== period)) return toast('请重新选择一笔未关联的收入');
    } else if (source.value === 'new') {
      let accountId = account.value;
      if (accountId === '__new__') {
        const name = field('NewAccount').value.trim();
        if (!name) return toast('请填写新账户名称');
        if (ledgerAccounts().some(a => a.name === name)) return toast('该账户已存在，请选择已有账户');
        newAccount = {id:uid(), ledgerId:lid, name, type:'other', init:0, createdAt:Date.now()};
        accountId = newAccount.id;
      } else if (!activeAccounts().some(a => a.id === accountId)) return toast('请选择到账账户');
      income = {id:uid(), ledgerId:lid, type:'income', categoryId:'other_i', accountId,
        date:startDate, amount, note:'生活费到账', createdAt:Date.now()};
    }
    if (prev) prev.endDate = shiftDate(startDate, -1);
    if (newAccount) db.accounts.push(newAccount);
    if (source.value === 'new') db.transactions.push(income);
    if (income) period.incomeId = income.id;
    else delete period.incomeId;
    Object.assign(period, {amount, reserve, startDate, endDate});
    if (!old) db.allowancePeriods.push(period);
    if (!await save()) return;
    allowanceViewId = period.id;
    closeModal();
    render();
    toast(source.value === 'new' ? '已保存，到账 ¥' + fmtMoney(amount) : '已保存生活费');
  };
}

function currentGoal(id) {
  return db.savingsGoals.find(g => g.ledgerId === db.currentLedger && g.id === id);
}

function goalTransfer(history) {
  return history?.transferId && db.transfers.find(t => t.ledgerId === db.currentLedger && t.id === history.transferId);
}

function goalAdjust(id, mode, confirmed = false) {
  const goal = currentGoal(id);
  if (!goal) return;
  const deposit = mode === 'add';
  if (!deposit && !goal.saved) return toast('还没有存款可取');
  if (!deposit && !confirmed) {
    return confirmModal({title:'确认取出存款', message:'你已攒下 ¥' + fmtMoney(goal.saved) + '，这次需要动用存款吗？',
      cancelText:'再想想', okText:'继续取出', onOk:() => goalAdjust(id, mode, true)});
  }
  const accounts = activeAccounts();
  if (accounts.length < 2) {
    return confirmModal({title:'需要两个可用账户', message:'存取会在日常账户与存款账户之间转账。请先添加账户，也可以在账户管理中启用旧账户。',
      okText:'添加账户', onOk:() => openAccountForm(null, () => goalAdjust(id, mode, true))});
  }
  const title = (deposit ? '存入' : '取出') + ' · ' + goal.name;
  const opts = accountOptions(accounts);
  openModal(`
    <div class="modal-head"><span class="modal-title">${escapeHtml(title)}</span><button class="modal-close" data-close aria-label="关闭">×</button></div>
    <div class="form-group"><label class="form-label" for="goalAmount">${deposit ? '存入金额' : '取出金额，最多 ¥' + fmtMoney(goal.saved)}</label>
      <input class="input" id="goalAmount" inputmode="decimal" placeholder="0.00"></div>
    <div class="form-group"><label class="form-label" for="goalFrom">${deposit ? '转出账户' : '存款账户 · 转出'}</label>
      <select class="select" id="goalFrom">${opts}</select></div>
    <div class="form-group"><label class="form-label" for="goalTo">${deposit ? '存款账户 · 转入' : '转入账户'}</label>
      <select class="select" id="goalTo">${opts}</select></div>
    <div class="plan-preview" id="goalPreview" aria-live="polite"></div>
    <div class="form-group"><label class="form-label" for="goalNote">备注（可选）</label>
      <input class="input" id="goalNote" maxlength="50"></div>
    <div class="row"><button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="saveGoalMove">确认${deposit ? '存入' : '取出'}</button></div>
  `, 'plan-form');
  const from = document.getElementById('goalFrom'), to = document.getElementById('goalTo');
  const input = document.getElementById('goalAmount');
  const last = [...(goal.history || [])].reverse().map(goalTransfer).find(Boolean);
  const bank = last && (last.kind === 'saving' ? last.toId : last.fromId);
  const daily = last && (last.kind === 'saving' ? last.fromId : last.toId);
  const dailyId = accounts.find(a => a.id === daily)?.id || accounts.find(a => a.id !== bank)?.id;
  const bankId = accounts.find(a => a.id === bank)?.id || accounts.find(a => a.id !== dailyId)?.id;
  from.value = deposit ? dailyId : bankId;
  to.value = deposit ? bankId : dailyId;
  function preview() {
    const amount = readMoney(input.value);
    const msg = from.value === to.value ? '请选择不同的转出和转入账户' :
      amount > 0 ? '转出后余额 ¥' + fmtMoney(money(accountBalance(from.value) - amount)) +
      ' · 转入后余额 ¥' + fmtMoney(money(accountBalance(to.value) + amount)) : '内部转账，总余额和收支不变';
    document.getElementById('goalPreview').textContent = msg;
  }
  from.onchange = to.onchange = input.oninput = preview;
  preview();
  async function submit() {
    const g = currentGoal(id);
    if (writing || !g) return;
    const fromId = from.value, toId = to.value;
    const amount = readMoney(input.value);
    if (!(amount > 0)) return toast('请输入有效金额，最多两位小数');
    if (!deposit && amount > g.saved) return toast('取出金额不能超过已存金额');
    if (fromId === toId || ![fromId, toId].every(key => activeAccounts().some(a => a.id === key))) {
      return toast('请选择两个不同的可用账户');
    }
    const note = document.getElementById('goalNote').value.trim();
    const transferId = uid(), date = todayStr(), createdAt = Date.now();
    db.transfers.push({id:transferId, ledgerId:db.currentLedger, fromId, toId, amount, date, createdAt,
      kind:deposit ? 'saving' : 'withdrawal', note:note ? title + ' · ' + note : title});
    g.saved = money((g.saved || 0) + (deposit ? amount : -amount));
    g.lastNote = note;
    (g.history ||= []).push({id:uid(), type:mode, amount, date, note, createdAt, transferId});
    if (!await save()) return;
    closeModal();
    render();
    toast((deposit ? '已存入' : '已取出') + ' ¥' + fmtMoney(amount));
  }
  document.getElementById('saveGoalMove').onclick = submit;
  input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } };
}

function delGoal(id) {
  confirmModal({
    title:'删除攒钱目标', message:'删除目标及存取明细，已发生的账户转账和余额都会保留。', okText:'删除', danger:true,
    onOk:async () => {
      db.savingsGoals = db.savingsGoals.filter(g => g.ledgerId !== db.currentLedger || g.id !== id);
      if (!await save()) return;
      render();
      toast('已删除目标，转账已保留');
    }
  });
}

function delGoalHistory(goalId, histId) {
  const history = currentGoal(goalId)?.history?.find(h => h.id === histId);
  if (!history) return;
  const deposit = history.type === 'add';
  const transfer = goalTransfer(history);
  if (history.transferId && (!transfer || transfer.amount !== history.amount)) return toast('关联转账异常，请先核对账本');
  confirmModal({
    title:'撤销这笔存取', danger:true, okText:'确认撤销',
    message:`撤销${deposit ? '存入' : '取出'} ¥${fmtMoney(history.amount)}？${transfer ? '同时撤销对应的内部转账，恢复两个账户余额。' : '这笔旧记录没有转账，只调整目标金额。'}`,
    onOk:async () => {
      const goal = currentGoal(goalId);
      if (!goal?.history.includes(history)) return;
      const saved = money(goal.saved + (deposit ? -history.amount : history.amount));
      if (saved < 0) return toast('这笔存款已被取用，请先撤销相应的取出记录');
      goal.saved = saved;
      goal.history = goal.history.filter(h => h !== history);
      goal.lastNote = goal.history.at(-1)?.note || '';
      if (transfer) db.transfers = db.transfers.filter(t => t !== transfer);
      if (!await save()) return;
      render();
      toast('已撤销存取');
    }
  });
}

function openGoalLogDetail(goalId, histId) {
  const goal = currentGoal(goalId);
  const history = goal?.history?.find(h => h.id === histId);
  if (!history) return;
  const transfer = goalTransfer(history), deposit = history.type === 'add';
  const rows = [['目标', goal.name], ['金额', (deposit ? '+' : '−') + '¥' + fmtMoney(history.amount)],
    ['日期', history.date], ['账户', transfer ? accountLabel(transfer.fromId) + ' → ' + accountLabel(transfer.toId) : '无关联转账']];
  if (history.note) rows.push(['备注', history.note]);
  openModal(`
    <div class="modal-head"><span class="modal-title">${deposit ? '存入' : '取出'}明细</span><button class="modal-close" data-close aria-label="关闭">×</button></div>
    <div class="card">${rows.map(([key, value]) => `<div class="detail-row"><span class="detail-k">${key}</span><span class="detail-v">${escapeHtml(value)}</span></div>`).join('')}</div>
    <div class="row mt8"><button class="btn btn-ghost" data-close>关闭</button><button class="btn btn-danger" id="goalLogDelBtn">撤销这笔</button></div>
  `);
  document.getElementById('goalLogDelBtn').onclick = () => delGoalHistory(goalId, histId);
}
