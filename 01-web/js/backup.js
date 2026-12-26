'use strict';

const ledgerCollections = ['accounts', 'transactions', 'transfers', 'allowancePeriods',
  'savingsGoals', 'budgets', 'recurring', 'assets'];

// 兼容旧版单账本、裸数据库和完整的备份信封。保留原始分类与来源单号。
function normalizeImported(raw) {
  const source = raw?.app === BACKUP_APP && raw.data ? raw.data : raw;
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw Error('文件内容不是有效的账本');
  const data = JSON.parse(JSON.stringify(source));
  const single = !Array.isArray(data.ledgers) || !data.ledgers.length;
  if (single) {
    if (!Array.isArray(data.transactions)) throw Error('无法识别备份文件（缺少账本或交易数据）');
    data.ledgers = [{id:data.currentLedger || uid(), name:'导入账本', createdAt:Date.now()}];
  }
  const ledgers = new Set();
  for (const ledger of data.ledgers) {
    ledger.id = String(ledger.id ?? uid());
    if (ledgers.has(ledger.id)) throw Error('备份中存在重复的账本编号');
    ledgers.add(ledger.id);
    if (Array.isArray(ledger.pendingPayments)) {
      for (const payment of ledger.pendingPayments) {
        payment.id = String(payment.id ?? uid());
        payment.ledgerId = ledger.id;
        if (payment.accountId != null) payment.accountId = String(payment.accountId);
      }
    }
  }
  data.currentLedger = ledgers.has(String(data.currentLedger)) ? String(data.currentLedger) : data.ledgers[0].id;
  for (const key of ledgerCollections) {
    if (data[key] != null && !Array.isArray(data[key])) throw Error('备份记录格式不正确');
    data[key] ||= [];
    for (const row of data[key]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('备份包含无效记录');
      row.id = String(row.id ?? uid());
      row.ledgerId = single ? data.currentLedger : String(row.ledgerId ?? data.currentLedger);
      if (!ledgers.has(row.ledgerId)) throw Error('有记录找不到所属账本，请核对文件');
      for (const ref of ['accountId', 'fromId', 'toId', 'incomeId']) {
        if (row[ref] != null) row[ref] = String(row[ref]);
      }
      if (typeof row.amount === 'string' && Number.isFinite(Number(row.amount))) row.amount = Number(row.amount);
      if (key === 'transactions' && typeof row.note === 'string' && /^\s*条\s*$/.test(row.note)) row.note = '微信支付';
      if (key === 'savingsGoals' && Array.isArray(row.history)) {
        for (const item of row.history) {
          item.id = String(item.id ?? uid());
          if (item.transferId != null) item.transferId = String(item.transferId);
        }
      }
    }
  }
  return data;
}

// 每个来源账本单独重映射。相同 ID 的两份备份也各自拥有完整流水。
function copyLedger(incoming, sourceId, target) {
  const source = incoming.ledgers.find(l => l.id === sourceId);
  const maps = {};
  const copy = {};
  for (const key of ledgerCollections) {
    const taken = new Set(db[key].map(row => row.id));
    const ids = maps[key] = new Map();
    copy[key] = incoming[key].filter(row => row.ledgerId === sourceId).map(row => {
      let id = row.id || uid();
      while (taken.has(id)) id = uid();
      taken.add(id);
      if (!ids.has(row.id)) ids.set(row.id, id);
      return {...row, id, ledgerId:target.id};
    });
  }
  const accountId = id => maps.accounts.get(id) || null;
  for (const tx of [...copy.transactions, ...copy.recurring]) {
    if (tx.accountId != null) tx.accountId = accountId(tx.accountId);
  }
  for (const row of copy.transfers) {
    row.fromId = accountId(row.fromId);
    row.toId = accountId(row.toId);
  }
  for (const period of copy.allowancePeriods) {
    if (period.incomeId) period.incomeId = maps.transactions.get(period.incomeId) || null;
    if (period.categoryBudgets) period.categoryBudgets = period.categoryBudgets.map(row => ({...row}));
  }
  for (const goal of copy.savingsGoals) {
    goal.history = (goal.history || []).map(h => h.transferId ?
      {...h, transferId:maps.transfers.get(h.transferId) || null} : {...h});
  }
  target.pendingPayments = (source.pendingPayments || []).map(t =>
    ({...t, ledgerId:target.id, accountId:accountId(t.accountId)}));
  for (const key of ledgerCollections) for (const row of copy[key]) db[key].push(row);
}

function mergeDB(incoming) {
  const taken = new Set(db.ledgers.map(l => l.id));
  for (const source of incoming.ledgers) {
    let id = source.id;
    while (taken.has(id)) id = uid();
    taken.add(id);
    const target = {...source, id};
    copyLedger(incoming, source.id, target);
    db.ledgers.push(target);
  }
  return {added:{ledgers:incoming.ledgers.length, transactions:incoming.transactions.length,
    others:ledgerCollections.filter(key => key !== 'transactions').reduce((sum,key) => sum+incoming[key].length,0)}};
}

function replaceCurrentLedger(incoming) {
  const target = currentLedger();
  const source = incoming.ledgers.find(l => l.id === incoming.currentLedger) || incoming.ledgers[0];
  clearCurrentLedger();
  if (source.name) target.name = source.name;
  copyLedger(incoming, source.id, target);
}

// 文件覆盖和快照恢复都先持久化当前数据。备份失败时不允许进入覆盖步骤。
async function restoreLedger(incoming, targetId) {
  if (writing) return false;
  writing = true;
  let restored;
  try {
    if (!await BookStore.backup('restore', true)) return false;
    if (targetId) {
      if (!db.ledgers.some(l => l.id === targetId)) throw Error('找不到目标账本');
      db.currentLedger = targetId;
      replaceCurrentLedger(incoming);
    } else {
      mergeDB(incoming);
      db.currentLedger = db.ledgers.at(-1).id;
    }
    restored = db.currentLedger;
  } catch {
    db = BookStore.rollback();
    toast('恢复失败，已保留原数据');
    return false;
  } finally {
    writing = false;
  }
  if (!await save()) return false;
  forgetLedgerDrafts(restored);
  allowanceViewId = null;
  return true;
}
