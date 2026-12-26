'use strict';

/* ===================== 数据层 ===================== */
const DB_KEY = 'moneybook.v1';

const CATEGORIES = {
  expense: [
    { id: 'food', name: '餐饮', icon: '🍜', color: '#f97316' },
    { id: 'shopping', name: '购物', icon: '🛍️', color: '#ec4899' },
    { id: 'other_e', name: '其他', icon: '📦', color: '#64748b' }
  ],
  income: [
    { id: 'salary', name: '工资', icon: '💰', color: '#10b981' },
    { id: 'bonus', name: '奖金', icon: '🏆', color: '#22c55e' },
    { id: 'invest', name: '理财', icon: '📈', color: '#84cc16' },
    { id: 'parttime', name: '兼职', icon: '🧑‍💻', color: '#14b8a6' },
    { id: 'gift_in', name: '红包', icon: '🧧', color: '#ef4444' },
    { id: 'other_i', name: '其他', icon: '💵', color: '#64748b' }
  ]
};

function catMap(type) {
  const m = Object.create(null);
  CATEGORIES[type].forEach(c => m[c.id] = c);
  return m;
}
const EXPENSE_MAP = catMap('expense');
const INCOME_MAP = catMap('income');
function getCat(type, id) {
  return (type === 'income' ? INCOME_MAP[id] : EXPENSE_MAP[expenseId(id)]) || { id, name: '未分类', icon: '❓', color: '#64748b' };
}
// 分类色点（替代 emoji 图标，保持干净）
function catDot(cat, size) {
  const s = size || 8;
  return `<span class="cat-dot" style="width:${s}px;height:${s}px;background:${cat.color}"></span>`;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todayStr = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const fmtLocalDate = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const monthOf = (dateStr) => dateStr.slice(0, 7);

let db, writing = false;

/* ===================== 主题 ===================== */
const THEME_KEY = 'moneybook.theme'; // 'light' | 'dark' | 'auto'
function getThemePref() {
  try { return localStorage.getItem(THEME_KEY) || 'light'; } catch (e) { return 'light'; }
}
function resolveTheme(pref) {
  if (pref === 'auto') {
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  return pref === 'dark' ? 'dark' : 'light';
}
function applyTheme(pref) {
  const resolved = resolveTheme(pref);
  document.documentElement.setAttribute('data-theme', resolved);
  // 状态栏颜色（安卓浏览器）
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#16181d' : '#ffffff');
}
function setThemePref(pref) {
  try { localStorage.setItem(THEME_KEY, pref); } catch (e) {}
  applyTheme(pref);
}
// 跟随系统变化
if (window.matchMedia) {
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (getThemePref() === 'auto') applyTheme('auto');
    });
  } catch (e) {}
}
applyTheme(getThemePref());


function defaultDB() {
  const lid = uid();
  return {
    version: 1,
    currentLedger: lid,
    ledgers: [{ id: lid, name: '我的账本', createdAt: Date.now() }],
    transactions: [],
    budgets: [],
    recurring: [],
    allowancePeriods: [],   // 生活费周期：{id, ledgerId, amount, startDate, endDate, categoryBudgets:[{categoryId,amount}], createdAt}
    savingsGoals: [],       // 攒钱目标：{id, ledgerId, name, target, saved, createdAt}
    assets: [],             // 好物账：{id, ledgerId, name, price, date:'YYYY-MM-DD', note, createdAt}
    accounts: [],           // 账户：{id, ledgerId, name, type, init, note, createdAt} type=cash|bank|wechat|alipay|credit|other
    transfers: []           // 账户间转账：{id, ledgerId, fromId, toId, amount, date, note, createdAt}
  };
}

// Database writes are atomic. UI callbacks must wait for the durable commit.
async function save() {
  if (writing) return false;
  writing = true;
  try {
    await BookStore.commit(db);
  } catch (error) {
    db = BookStore.rollback();
    toast(error?.message?.includes('另一窗口') ? error.message : '保存失败，输入已保留，请检查存储空间后重试');
    return false;
  } finally {
    writing = false;
  }
  syncRecurringToNative();
  BookStore.afterSave();
  return true;
}
document.addEventListener('click', e => {
  if (writing) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

/* ===================== 数据备份 / 恢复（导出、导入合并） =====================
 * 设计：
 *   - 数据本来就是一个结构化对象（多账本/交易/预算/生活费周期/攒钱目标/周期账单/设置），
 *     所以**单个 JSON 足够完整描述**，不需要压缩包。压缩包只在对体积敏感或要附带图片时才有意义；
 *     目前没有图片附件、5MB 量级的数据 JSON 也就几百 KB，纯 JSON 最通用、最便于人工查看和迁移。
 *   - 但为了"可维护/可扩展/防误用"，导出的 JSON 不是裸 db，而是一个**带元信息的版本化信封**：
 *       { app, format, appVersion, schemaVersion, exportedAt, counts, data, meta }
 *     app 字段用于识别"这是本应用导出的文件"，防止误导入其他 JSON。
 *   - 导入同时兼容：新版信封（bak.data）、旧版裸 db、以及更早的单账本导出（无 ledgers 字段）。
 */
const APP_NAME = document.title;
const BACKUP_APP = 'money-book';
const BACKUP_FORMAT = 'moneybook-backup';
const SCHEMA_VERSION = 2;
const APP_VERSION = '0.04';   // 与 android build.gradle 的 versionName 保持一致

/* 收集"设置类"数据（方便随备份一起迁移；恢复时可选择是否覆盖） */
function collectSettings() {
  return {
    theme: getThemePref(),
    aiModel: getAIModel(),
    // 注意：出于安全，默认不备份 API Key（含密钥的备份文件外泄会有风险）
  };
}

/* 只取当前账本相关的数据，组成一个"单账本"数据库视图（用于单账本导出 / 清空） */
function currentLedgerSlice(dbSource = db, lid = dbSource.currentLedger) {
  const db = dbSource;
  const led = (db.ledgers || []).find(l => l.id === lid) || (db.ledgers || [])[0];
  const keep = (arr) => (arr || []).filter(x => x.ledgerId === lid);
  return {
    version: 1,
    currentLedger: lid,
    ledgers: led ? [{ ...led }] : [],
    transactions: keep(db.transactions),
    budgets: keep(db.budgets),
    recurring: keep(db.recurring),
    allowancePeriods: keep(db.allowancePeriods),
    savingsGoals: keep(db.savingsGoals),
    assets: keep(db.assets),
    accounts: keep(db.accounts),
    transfers: keep(db.transfers)
  };
}

/* 安全文件名：去掉不能出现在文件名里的字符 */
function safeFileName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || '账本';
}

/* 生成备份信封对象（单个账本） */
function buildBackup() {
  const slice = currentLedgerSlice();
  const txN = slice.transactions.length;
  const ledgers = slice.ledgers.length;
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    scope: 'ledger',               // 标记：单账本备份
    ledgerName: slice.ledgers[0] ? slice.ledgers[0].name : '账本',
    exportedAt: new Date().toISOString(),
    counts: { ledgers, transactions: txN },
    data: slice,
    meta: { settings: collectSettings() }
  };
}

/* 导出文件名：<应用名>备份-<账本名>-YYYY-MM-DD-HHmm.json */
function backupFileName() {
  const now = new Date();
  const p = n => String(n).padStart(2, '0');
  const name = db.ledgers.find(l => l.id === db.currentLedger);
  const ledgerTag = name ? safeFileName(name.name) + '-' : '';
  return `${APP_NAME}备份-${ledgerTag}${todayStr()}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}

/* 通用：把 Blob 以指定文件名保存（安卓原生走 downloadJs 写入下载目录；网页走 a.download） */
function saveBlobAs(blob, filename, mime) {
  if (isNativeApp() && Platform.bridge.saveBase64File) {
    // 原生：把 Blob 转 base64 交给原生写文件（WebView 里 a.download 不可靠）
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const b64 = String(reader.result).split(',')[1] || '';
        const ok = Platform.bridge.saveBase64File(filename, b64, mime || 'application/octet-stream');
        toast(ok ? '已保存到 下载/Download' : '保存失败');
      } catch (e) { toast('保存失败：' + e.message); }
    };
    reader.readAsDataURL(blob);
    return;
  }
  if (Platform.ios) return Platform.exportFile(blob, filename).catch(() => toast('分享已取消或文件保存失败'));
  // 网页
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 1000);
  toast('已导出');
}

/* 统计一份 db 的概要，用于导入前预览 */
function dbSummary(d) {
  return {
    ledgers: (d.ledgers || []).length,
    transactions: (d.transactions || []).length,
    allowancePeriods: (d.allowancePeriods || []).length,
    savingsGoals: (d.savingsGoals || []).length,
    recurring: (d.recurring || []).length,
    assets: (d.assets || []).length,
    accounts: (d.accounts || []).length,
    transfers: (d.transfers || []).length,
  };
}

/* 清空「当前账本」的所有数据（其他账本保留） */
function clearCurrentLedger() {
  currentLedger().pendingPayments = [];
  for (const key of ledgerCollections) db[key] = db[key].filter(row => row.ledgerId !== db.currentLedger);
}

/* 把周期账单同步给安卓原生，用于「到期本地通知」（网页环境无原生则跳过） */
function syncRecurringToNative() {
  if (Platform.ios) return Platform.reminders().catch(()=>toast("请检查提醒权限"));
  try {
    if (!Platform.bridge || !Platform.bridge.syncRecurring) return;
    const lid = db.currentLedger;
    const list = (db.recurring || [])
      .filter(r => r.ledgerId === lid)
      .map(r => ({ id: r.id, name: r.name || '', amount: r.amount || 0, nextDate: r.nextDate || '' }));
    Platform.bridge.syncRecurring(JSON.stringify(list));
  } catch (e) { /* 忽略：网页/无桥环境 */ }
}

/* ===================== 跨平台通知（安卓原生 / 浏览器 Web Notification） =====================
 * 平台判定：
 *   - isNativeApp(): 运行在安卓原生壳里（存在 NativeBridge）
 *   - 其余视为普通浏览器（桌面/手机浏览器）
 * 周期提醒策略：
 *   - 安卓 App：交给原生 RecurringReminder（每天 09:00 系统通知，App 关闭也能提醒）
 *   - 浏览器：用 Web Notification API，App 打开时检查到期并弹通知
 */
function isNativeApp() { return Platform.android; }
function webNotifSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}
function webNotifPermission() {
  try { return webNotifSupported() ? Notification.permission : 'unsupported'; } catch (e) { return 'unsupported'; }
}
function requestWebNotifPermission() {
  return new Promise(resolve => {
    if (!webNotifSupported()) return resolve('unsupported');
    try {
      const r = Notification.requestPermission();
      if (r && r.then) r.then(resolve).catch(() => resolve('denied'));
      else resolve(Notification.permission);
    } catch (e) { resolve('denied'); }
  });
}
/* 记录「今天已提醒过」的 key，避免重复 */
const NOTIF_SEEN_KEY = 'moneybook.notifseen';
function _notifSeenMap() {
  try { return JSON.parse(localStorage.getItem(NOTIF_SEEN_KEY) || '{}'); } catch (e) { return {}; }
}
function _notifMarkSeen(keys) {
  const map = _notifSeenMap();
  const today = todayStr();
  keys.forEach(k => { map[k] = today; });
  // 清理非今天旧记录，避免无限增长
  Object.keys(map).forEach(k => { if (map[k] !== today) delete map[k]; });
  try { localStorage.setItem(NOTIF_SEEN_KEY, JSON.stringify(map)); } catch (e) {}
}
/* 浏览器环境：检查周期账单到期并弹 Web 通知。force=true 时忽略「今天已提示」限制（用于手动测试） */
function checkRecurringWebNotify(opts) {
  opts = opts || {};
  if (Platform.native) return 0; // 安卓交给原生
  if (webNotifPermission() !== 'granted') return 0;
  const lid = db.currentLedger;
  const today = todayStr();
  const seen = _notifSeenMap();
  const due = (db.recurring || []).filter(r => r.ledgerId === lid)
    .filter(r => r.nextDate && r.nextDate <= today);
  const fresh = due.filter(r => opts.force || seen[r.id + '@' + today] !== today);
  if (!fresh.length) return 0;
  const lines = fresh.map(r => '· ' + (r.name || '周期账单') + '  ¥' + fmtMoney(r.amount || 0)).join('\n');
  const title = '有 ' + fresh.length + ' 笔周期账单今天到期';
  const body = lines;
  let shown = 0;
  try {
    // 优先用 SW 的 showNotification（更稳）
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready.then(reg => {
        try { reg.showNotification(title, { body: body, tag: 'recurring', icon: 'assets/icons/icon-192.png' }); } catch (e) {}
      });
      shown = fresh.length;
    } else if (webNotifSupported()) {
      const n = new Notification(title, { body: body, tag: 'recurring', icon: 'assets/icons/icon-192.png' });
      n.onclick = () => { try { window.focus(); } catch (e) {} };
      shown = fresh.length;
    }
  } catch (e) { /* 通知失败不阻塞 */ }
  _notifMarkSeen(fresh.map(r => r.id + '@' + today));
  return shown;
}

/* 清洗微信支付备注：去掉金额、支付动词与“N条新消息/条/微信”等噪声，避免出现“条”这种脏备注 */
function sanitizeWxNote(n) {
  let s = (n == null ? '' : String(n));
  s = s.replace(/[¥￥]/g, ' ')
       .replace(/\d+(?:\.\d{1,2})?\s*元?/g, ' ')
       .replace(/\d+\s*条(?:新消息|消息|通知)?/g, ' ')
       .replace(/条新消息|条消息|新消息|查看全部|查看更多|点击查看|详情|通知|微信支付|微信|条/g, ' ')
       .replace(/支付成功|付款成功|已支付|支付|付款|扣款|消费|自动扣费|花呗|转账|成功/g, ' ')
       .replace(/\s+/g, ' ').trim()
       .replace(/^[·•\-—:：,，.。\s]+|[·•\-—:：,，.。\s]+$/g, ' ').trim();
  if (!s) s = '微信支付';
  return s.slice(0, 30);
}

function currentLedger() {
  return db.ledgers.find(l => l.id === db.currentLedger) || db.ledgers[0];
}

function ledgerTx(ledgerId) {
  return db.transactions.filter(t => t.ledgerId === ledgerId);
}

/* ===================== 工具 ===================== */
const currencyNumber = new Intl.NumberFormat('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2});
function fmtMoney(n) {
  return currencyNumber.format(Number(n) || 0);
}
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function humanDate(d) {
  const t = todayStr();
  if (d === t) return '今天';
  const yd = new Date(); yd.setDate(yd.getDate() - 1);
  const y = fmtLocalDate(yd);
  if (d === y) return '昨天';
  const dt = new Date(d + 'T00:00:00');
  const wk = ['日', '一', '二', '三', '四', '五', '六'][dt.getDay()];
  return `${d.slice(5).replace('-', '/')} 周${wk}`;
}

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
}

/* ===================== 路由 / 渲染 ===================== */
let activeTab = 'home';
let viewRows;

async function switchTab(tab) {
  if(tab!=='stats')statCategory=null;
  activeTab = tab;
  document.querySelectorAll('.tab[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('ledgerName').textContent = currentLedger().name;
  render();
}

function render() {
  const view = document.getElementById('view');
  const app = document.getElementById('app');
  const key = JSON.stringify([activeTab,db.currentLedger,statMode,statRange,statCategory]);
  const same = view.dataset.page === key;
  const limit = same && view.scrollTop > 0 ? Math.max(60,view.querySelectorAll('#viewRows [data-tx]').length) : 60;
  if (!same) view.scrollTop = 0;
  view.dataset.page = key;
  viewRows = null;
  view.onscroll = null;
  app.dataset.screen = activeTab;
  const ledger = currentLedger();
  if (ledger && document.getElementById('ledgerName').textContent !== ledger.name) {
    document.getElementById('ledgerName').textContent = ledger.name;
  }
  if (activeTab === 'home') view.innerHTML = renderHome();
  else if (activeTab === 'stats') view.innerHTML = renderStats();
  else if (activeTab === 'accounts') view.innerHTML = renderAccounts();
  else if (activeTab === 'me') view.innerHTML = renderMe();
  else if (activeTab === 'plan') view.innerHTML = renderPlan();
  else if (activeTab === 'allowance') view.innerHTML = renderAllowance();
  else if (activeTab === 'budget') view.innerHTML = renderBudget();
  else if (activeTab === 'recurring') view.innerHTML = renderRecurring();
  attachViewEvents();
  if (viewRows) mountRows(view, document.getElementById('viewRows'), viewRows.rows, viewRows.format, limit);
  viewRows = null;
}

/* ---------- 首页 ---------- */
function renderHome() {
  const lid = db.currentLedger;
  const txs = ledgerTx(lid).sort(byNewest);
  if (txs.length) viewRows = {rows:txs, format:homeRow};
  const listHtml = txs.length ? '<div id="viewRows"></div>' :
    '<div class="empty"><div class="big">—</div><p>还没有记账</p><p style="font-size:13px">点击下方 + 记第一笔</p></div>';
  return `
    ${renderHomeAllowanceCard()}
    ${currentLedger().pendingPayments?.length?`<button class="card review-link" id="reviewPay"><b>待确认账单</b><span>${currentLedger().pendingPayments.length} 笔 ›</span></button>`:''}
    ${renderHomeAccountsCard()}
    <div class="section-head">
      <span class="section-title">明细</span>
      <span class="section-sub">共 ${txs.length} 笔</span>
    </div>
    ${listHtml}
  `;
}

// 首页顶部：有生活费周期则显示本期视角，否则回退到本月结余
function renderHomeAllowanceCard() {
  const period = currentAllowance();
  if (period) {
    const s = allowanceStats(period);
    const plan = dailyPlan(period,s,ledgerTx(db.currentLedger),todayStr());
    const active = !s.isFuture && !s.isExpired && period.amount>0;
    const headline = active ? (plan.over ? '今日已超出' : '今日还能花') :
      s.isFuture ? '本期还没开始' : s.isExpired ? '本期已结束' : '待设额度';
    const figure = active ? Math.abs(plan.left) : Math.max(0,s.remain);
    const color = (active && plan.over) || s.remain < 0 ? 'var(--red)' :
      s.willRunOutEarly ? 'var(--gold)' : 'var(--green)';
    return `
      <div class="summary summary-allow">
        <div class="summary-label">${headline}${active ? ' · 含今天还剩 ' + (s.daysLeft+1) + ' 天' : ''}</div>
        <div class="summary-balance" style="color:${color}"><small>¥</small>${fmtMoney(figure)}</div>
        <div class="summary-row">
          <div class="summary-item">今日已花<span class="v">¥${fmtMoney(plan.spentToday)}</span></div>
          <div class="summary-item">本期余额<span class="v">¥${fmtMoney(s.remain)}</span></div>
        </div>
        <div class="summary-saving">预留 ¥${fmtMoney(s.reserve)} · 本期实际净存 ¥${fmtMoney(s.netSaved)}</div>
        ${s.extraIncome > 0 ? `<div class="summary-saving">含额外收入 ¥${fmtMoney(s.extraIncome)}</div>` : ''}
        ${active ? `<div class="allow-alert ${plan.over || s.willRunOutEarly ? 'danger':'info'}">${plan.feedback} · 预计结余 ¥${fmtMoney(plan.projection)}</div>` : ''}
      </div>`;
  }
  // 回退：本月结余
  const lid = db.currentLedger;
  const m = todayStr().slice(0, 7);
  const monthTx = ledgerTx(lid).filter(t => monthOf(t.date) === m);
  let income = 0, expense = 0;
  monthTx.forEach(t => { if (t.type === 'income') income += t.amount; else expense += t.amount; });
  const balance = income - expense;
  return `
    <div class="summary">
      <div class="summary-label">本月结余</div>
      <div class="summary-balance"><small>¥</small>${fmtMoney(balance)}</div>
      <div class="summary-row">
        <div class="summary-item">收入<span class="v income-v">+${fmtMoney(income)}</span></div>
        <div class="summary-item">支出<span class="v expense-v">-${fmtMoney(expense)}</span></div>
      </div>
    </div>`;
}

/* ---------- 统计 ---------- */
let statMode = 'expense';
let statRange = 'month';
let statCategory = null;
let allowanceViewId = null; // 生活费：当前查看的周期 id

// 首页：账户余额概览（无账户则不显示）
function renderHomeAccountsCard() {
  const accts = ledgerAccounts();
  if (!accts.length) return '';
  const total = totalAssets();
  const rows = accts.map(a => {
    const bal = accountBalance(a.id);
    return `<button type="button" class="acct-mini-row account-link" data-flow="${escapeHtml(a.id)}">
        <span class="acct-dot" style="background:${accountTypeColor(a.type)}"></span>
        <span class="acct-mini-name">${escapeHtml(a.name)}${a.inactive?' · 停用':''}</span>
        <span class="acct-mini-bal ${bal < 0 ? 'neg' : ''}">¥${fmtMoney(bal)}</span>
      </button>`;
  }).join('');
  return `<div class="card acct-home">
      <div class="acct-home-head"><span class="acct-home-title">账户</span><span class="acct-home-total">合计 ¥${fmtMoney(total)}</span></div>
      ${rows}
      <button class="acct-home-more" data-goto-accounts>管理账户 ›</button>
    </div>`;
}

// 统计页顶部分段：支出 / 收入 / 好物账
function statsModeSeg() {
  const m = statMode;
  return `<div class="seg" id="statMode">
      <button data-mode="expense" class="${m === 'expense' ? 'active' : ''}">支出分析</button>
      <button data-mode="income" class="${m === 'income' ? 'active' : ''}">收入分析</button>
      <button data-mode="asset" class="${m === 'asset' ? 'active' : ''}">好物账</button>
    </div>`;
}

function renderStats() {
  if (statMode === 'asset') return statsModeSeg() + renderAssets();
  const lid = db.currentLedger;
  const now = new Date();
  const curMonth = todayStr().slice(0, 7);
  const curYear = todayStr().slice(0, 4);
  let tx = ledgerTx(lid);
  let rangeLabel = '';
  if (statRange === 'period') {
    const p = currentAllowance();
    if (p) {
      tx = tx.filter(t => t.date >= p.startDate && t.date <= p.endDate);
      rangeLabel = `${p.startDate.slice(5)}~${p.endDate.slice(5)}`;
    } else {
      // 没有生活费周期时，"本周期"回退为"本月"，避免空档
      tx = tx.filter(t => monthOf(t.date) === curMonth);
      rangeLabel = '未开生活费周期·按本月';
    }
  } else if (statRange === 'month') {
    tx = tx.filter(t => monthOf(t.date) === curMonth);
  } else {
    tx = tx.filter(t => t.date.slice(0, 4) === curYear);
  }
  tx = tx.filter(t => t.type === statMode);

  const total = tx.reduce((s, t) => s + t.amount, 0);
  const byCat = Object.create(null);
  tx.forEach(t => { groupSpending(byCat, t); });
  const rows = Object.keys(byCat).map(id => ({ cat: getCat(statMode, id), amt: byCat[id] }))
    .sort((a, b) => b.amt - a.amt);

  // 日均
  let days = 1;
  if (statRange === 'period') {
    const p = currentAllowance();
    if (p) {
      const start = new Date(p.startDate + 'T00:00:00');
      const endD = new Date(p.endDate + 'T00:00:00');
      const todayD = new Date(todayStr() + 'T00:00:00');
      const upto = todayD < endD ? todayD : endD;
      days = Math.max(1, Math.round((upto - start) / 864e5) + 1);
    } else {
      days = now.getDate(); // 没开生活费周期时按本月算
    }
  } else if (statRange === 'month') days = now.getDate();
  else {
    days = Math.round((new Date(curYear,now.getMonth(),now.getDate())-new Date(curYear,0,1))/864e5)+1;
  }
  const avg = total / days;
  const maxAmt = rows.length ? rows[0].amt : 0;

  let barsHtml = '';
  if (rows.length === 0) {
    const emptyLabel = statRange === 'period' ? (currentAllowance() ? '本周期' : '本月') : (statRange === 'month' ? '本月' : '本年');
    barsHtml = `<div class="empty"><div class="big">—</div><p>${emptyLabel}暂无${statMode === 'expense' ? '支出' : '收入'}数据</p></div>`;
  } else {
    barsHtml = rows.map(r => {
      const pct = maxAmt ? (r.amt / maxAmt * 100) : 0;
      return `
        <button class="bar-row" data-stat-cat="${escapeHtml(r.cat.id)}" aria-expanded="${statCategory===r.cat.id}">
          <span class="bar-label">${catDot(r.cat)} ${escapeHtml(r.cat.name)}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${pct}%;background:${r.cat.color}"></span></span>
          <span class="bar-val">¥${fmtMoney(r.amt)}</span>
          <span aria-hidden="true">${statCategory===r.cat.id?'⌄':'›'}</span>
        </button>`;
    }).join('');
  }

  const selected=rows.find(r=>r.cat.id===statCategory);
  const details=selected?tx.filter(t=>getCat(t.type,t.categoryId).id===statCategory).sort(byNewest):[];
  if (selected) viewRows = {rows:details, format:t=>flowRow(t)};
  const typeLabel = statMode === 'expense' ? '支出' : '收入';
  return `
    ${statsModeSeg()}
    <div class="seg" id="statRange">
      <button data-range="period" class="${statRange === 'period' ? 'active' : ''}">本周期</button>
      <button data-range="month" class="${statRange === 'month' ? 'active' : ''}">本月</button>
      <button data-range="year" class="${statRange === 'year' ? 'active' : ''}">本年</button>
    </div>
    <div class="stat-cards">
      <div class="stat-card"><div class="lbl">总${typeLabel}${rangeLabel ? ' · ' + escapeHtml(rangeLabel) : ''}</div><div class="val" style="color:${statMode === 'expense' ? 'var(--red)' : 'var(--green)'}">¥${fmtMoney(total)}</div></div>
      <div class="stat-card"><div class="lbl">日均${typeLabel}</div><div class="val">¥${fmtMoney(avg)}</div></div>
    </div>
    <div class="section-head"><span class="section-title">分类明细</span></div>
    <div class="card stat-breakdown">${barsHtml}</div>
    ${selected?`<section class="stat-detail">
      <div class="section-head"><b>${escapeHtml(selected.cat.name)} · ${details.length} 笔</b>
        <button id="closeStatsList" class="btn-mini">收起</button></div>
      <div class="card" id="viewRows"></div>
    </section>`:''}
  `;
}

/* ===================== 好物账（日均成本） =====================
 * 场景：买电脑/手机/相机等好物，想知道「从买到今天，平均每天花了多少钱」，
 * 用来越用越"回本"的直观参考——用得越久，日均成本越低。
 * 数据：db.assets = [{id, ledgerId, name, price, date:'YYYY-MM-DD', note, createdAt}]
 */
// 一件好物从购入到「今天」的使用情况：日均/月均/年均成本、已用天数（含购入当天）
function assetStats(a) {
  const price = Number(a.price) || 0;
  const startStr = a.date || todayStr();
  const start = new Date(startStr + 'T00:00:00');
  const today = new Date(todayStr() + 'T00:00:00');
  const isFuture = today < start;
  let days = Math.round((today - start) / 864e5) + 1; // 含购入当天
  if (!isFinite(days) || days < 1) days = 1;
  const daily = price / days;
  const monthly = daily * 30.44;   // 按平均月长(365/12≈30.44)折算
  const yearly = daily * 365;
  return { price, days, daily, monthly, yearly, isFuture, startStr };
}

function renderAssets() {
  const lid = db.currentLedger;
  const list = (db.assets || []).filter(a => a.ledgerId === lid)
    .slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (list.length === 0) {
    return `<div class="empty" style="padding:40px 20px">
        <div class="big">—</div>
        <p>还没有记录好物</p>
        <p style="font-size:13px;color:var(--muted);line-height:1.7">把买的好物（电脑、手机、相机…）记下来，<br>就能看到它从买入到现在平均每天花了你多少钱</p>
      </div>
      <button class="btn btn-primary btn-block" id="addAssetBtn">+ 添加好物</button>`;
  }

  // 合计：购入总价、每天成本之和
  let totalPrice = 0, totalDaily = 0;
  list.forEach(a => { const s = assetStats(a); totalPrice += s.price; totalDaily += s.daily; });

  const cardsHtml = list.map(a => {
    const s = assetStats(a);
    return `<div class="asset-card">
        <div class="asset-top">
          <div class="asset-name">${escapeHtml(a.name || '未命名')}</div>
          <div class="asset-daily"><small>¥</small>${fmtMoney(s.daily)}<span class="asset-per">/天</span></div>
        </div>
        <div class="asset-sub">购入 ¥${fmtMoney(s.price)} · ${escapeHtml(s.startStr)}${a.note ? ' · ' + escapeHtml(a.note) : ''}</div>
        <div class="asset-metrics">
          <div class="asset-metric"><div class="am-v">${s.days}<span class="am-u">天</span></div><div class="am-l">已使用</div></div>
          <div class="asset-metric"><div class="am-v">¥${fmtMoney(s.monthly)}</div><div class="am-l">月均成本</div></div>
          <div class="asset-metric"><div class="am-v">¥${fmtMoney(s.yearly)}</div><div class="am-l">年均成本</div></div>
        </div>
        <div class="asset-hint">已用 ${s.days} 天，平均每天 ¥${fmtMoney(s.daily)}；用得越久，这个数越低。</div>
        <div class="asset-btns">
          <button class="btn-mini" data-asset-edit="${escapeHtml(a.id)}">编辑</button>
          <button class="btn-mini danger" data-asset-del="${escapeHtml(a.id)}">删除</button>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="asset-summary">
      <div class="asset-sum-label">好物账 · 每天成本合计</div>
      <div class="asset-sum-val"><small>¥</small>${fmtMoney(totalDaily)}</div>
      <div class="asset-sum-sub">共 ${list.length} 件 · 购入总额 ¥${fmtMoney(totalPrice)}</div>
    </div>
    <div class="section-head"><span class="section-title">我的好物</span><span class="section-sub">按添加时间</span></div>
    ${cardsHtml}
    <button class="btn btn-primary btn-block mt8" id="addAssetBtn">+ 添加好物</button>`;
}

function openAssetForm(id) {
  const old = id ? (db.assets || []).find(a => a.id === id) : null;
  openModal(`
    <div class="modal-head"><span class="modal-title">${old ? '编辑好物' : '添加好物'}</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group">
      <label class="form-label">名称</label>
      <input class="input" id="assetName" type="text" maxlength="30" placeholder="如 MacBook Pro、iPhone、相机" value="${old ? escapeHtml(old.name) : ''}" />
    </div>
    <div class="form-group">
      <label class="form-label">购入价格（元）</label>
      <input class="input" id="assetPrice" type="text" inputmode="decimal" placeholder="如 8999" value="${old ? old.price : ''}" />
    </div>
    <div class="form-group">
      <label class="form-label">购入日期</label>
      <input class="input" id="assetDate" type="date" value="${old ? old.date : todayStr()}" />
    </div>
    <div class="form-group">
      <label class="form-label">备注（可选）</label>
      <input class="input" id="assetNote" type="text" maxlength="40" placeholder="如 工作用 / 型号" value="${old ? escapeHtml(old.note || '') : ''}" />
    </div>
    <div class="row">
      <button class="btn btn-ghost" data-close>取消</button>
      <button class="btn btn-primary" id="saveAsset">保存</button>
    </div>
    ${old ? `<button class="btn btn-danger btn-block mt8" id="delAssetInline">删除这件</button>` : ''}
  `);
  setTimeout(() => { try { const el = document.getElementById('assetName'); if (el && !old) el.focus(); } catch (e) {} }, 50);

  document.getElementById('saveAsset').addEventListener('click', async () => {
    const name = (document.getElementById('assetName').value || '').trim();
    const priceRaw = Number(document.getElementById('assetPrice').value);
    const date = document.getElementById('assetDate').value || todayStr();
    const note = (document.getElementById('assetNote').value || '').trim();
    if (!name) { toast('请填写名称'); return; }
    if (!priceRaw || priceRaw <= 0) { toast('请输入有效的购入价格'); return; }
    if (date > todayStr()) { toast('购入日期不能晚于今天'); return; }
    const price = Math.round(priceRaw * 100) / 100;
    if (old) {
      old.name = name; old.price = price; old.date = date; old.note = note;
    } else {
      (db.assets = db.assets || []).push({
        id: uid(), ledgerId: db.currentLedger,
        name, price, date, note, createdAt: Date.now()
      });
    }
    if (!await save()) return false; closeModal(); toast(old ? '已保存' : '已添加'); render();
  });

  if (old) {
    document.getElementById('delAssetInline').addEventListener('click', () => {
      confirmModal({
        title: '删除好物', message: '确定删除「' + old.name + '」？', okText: '删除', danger: true,
        onOk: () => deleteAsset(old.id)
      });
    });
  }
}

async function deleteAsset(id) {
  db.assets = (db.assets || []).filter(a => a.id !== id);
  if (!await save()) return false; closeModal(); toast('已删除'); render();
}

/* ===================== 账户（多账户 / 转账） =====================
 * db.accounts  = [{ id, ledgerId, name, type, init, note, createdAt }]
 *   type: cash 现金 / bank 银行卡 / wechat 微信 / alipay 支付宝 / credit 信用卡 / other 其他
 *   init: 期初余额（元）
 * db.transfers = [{ id, ledgerId, fromId, toId, amount, date, note, createdAt }]
 * 交易可带 accountId（可选，缺省=未指定账户）
 * 账户余额 = 期初余额 + 收入 − 支出 + 转入 − 转出
 */
const ACCOUNT_TYPES = { huabei:'花呗', cash: '现金', bank: '银行卡', wechat: '微信', alipay: '支付宝', credit: '信用卡', other: '其他' };
const ACCOUNT_TYPE_COLOR = { cash: '#22c55e', bank: '#3b82f6', wechat: '#07c160', alipay: '#1677ff', credit: '#f59e0b', other: '#94a3b8' };

function ledgerAccounts() {
  const lid = db.currentLedger;
  return (db.accounts || []).filter(a => a.ledgerId === lid);
}
function accountById(id) {
  if (!id) return null;
  return (db.accounts || []).find(a => a.id === id && a.ledgerId === db.currentLedger) || null;
}
function accountLabel(id) { const a = accountById(id); return a ? a.name : '未指定账户'; }
function accountTypeLabel(t) { return ACCOUNT_TYPES[t] || '其他'; }
function accountTypeColor(t) { return ACCOUNT_TYPE_COLOR[t] || '#94a3b8'; }
function accountBalance(id) {
  let bal = 0;
  const a = accountById(id);
  if (!a) return 0;
  bal += Number(a.init) || 0;
  const lid = db.currentLedger;
  (db.transactions || []).forEach(t => {
    if (t.ledgerId !== lid || t.accountId !== id) return;
    bal += (t.type === 'income' ? (Number(t.amount) || 0) : -(Number(t.amount) || 0));
  });
  (db.transfers || []).forEach(tr => {
    if (tr.ledgerId !== lid) return;
    if (tr.toId === id) bal += Number(tr.amount) || 0;
    if (tr.fromId === id) bal -= Number(tr.amount) || 0;
  });
  return money(bal);
}
function totalAssets() { return money(ledgerAccounts().reduce((s, a) => s + accountBalance(a.id), 0)); }

/* ---------- 预算 ---------- */
/* ===================== 生活费周期 ===================== */
// 取当前所处的生活费周期（startDate <= today <= endDate），没有则返回最近一期（用于展示）
function currentAllowance() {
  const list = allowancePeriodList();
  const today = todayStr();
  return list.find(p => p.startDate <= today && today <= p.endDate) ||
    list.find(p => p.endDate < today) || list[list.length - 1] || null;
}

// 当前期内统计
function allowanceStats(period) {
  if (!period) return null;
  const lid = db.currentLedger;
  const txs = ledgerTx(lid).filter(t => t.date >= period.startDate && t.date <= period.endDate);
  // 到账已包含在本期总额中。其他周期的到账也不作为额外收入。
  const linked = new Set(allowancePeriodList().map(p=>p.incomeId).filter(Boolean));
  if (period.incomeId) linked.add(period.incomeId);
  let spent = 0, extraIncome = 0;
  const netSaved = money(db.transfers.filter(t=>t.ledgerId===lid && t.date>=period.startDate && t.date<=period.endDate)
    .reduce((sum,t)=>sum+(t.kind==='saving'?t.amount:t.kind==='withdrawal'?-t.amount:0),0));
  const byCat = Object.create(null);
  txs.forEach(t => {
    if (t.type === 'expense') { spent += t.amount; groupSpending(byCat, t); }
    else if (!linked.has(t.id)) { extraIncome += t.amount; }
  });
  const today = todayStr();
  spent = money(spent);
  extraIncome = money(extraIncome);
  const totalDays = Math.max(1, Math.round((new Date(period.endDate + 'T00:00:00') - new Date(period.startDate + 'T00:00:00')) / 864e5) + 1);
  // 已过天数（含今天），不超过总天数
  let daysPassed = Math.round((new Date(today + 'T00:00:00') - new Date(period.startDate + 'T00:00:00')) / 864e5) + 1;
  daysPassed = Math.max(0, Math.min(totalDays, daysPassed));
  const daysLeft = Math.round((new Date(period.endDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 864e5);
  const reserve = Number(period.reserve)||0;
  const available = Math.max(0, money(period.amount-reserve));
  const remain = money(available + extraIncome - spent);   // 本期剩余（含额外收入）
  const dailyLeft = daysLeft >= 0 ? remain / Math.min(totalDays, daysLeft + 1) : 0; // 日均可用（含今天）
  // 当前花钱速度 = 已花 / 已过天数，预测能撑几天
  const perDaySpeed = daysPassed > 0 ? spent / daysPassed : 0;
  const canLastDays = perDaySpeed > 0 ? Math.max(0,remain) / perDaySpeed : Infinity;
  // 预计花完日期
  let runOutDate = null;
  if (perDaySpeed > 0 && Number.isFinite(canLastDays) && canLastDays <= totalDays) {
    const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + Math.floor(canLastDays));
    runOutDate = fmtLocalDate(d);
  }
  const willRunOutEarly = runOutDate !== null && runOutDate < period.endDate;
  const isExpired = today > period.endDate;
  const isFuture = today < period.startDate;
  const funds = available + extraIncome;
  const usedPct = funds > 0 ? Math.min(100,spent/funds*100) : spent ? 100 : 0;
  return {
    spent, extraIncome, netSaved, remain, reserve, available, daysLeft, daysPassed, totalDays, dailyLeft,
    perDaySpeed, canLastDays, runOutDate, willRunOutEarly, isExpired, isFuture, usedPct, byCat
  };
}

/* ---------- 生活费页 ---------- */

function allowancePeriodList() {
  const lid = db.currentLedger;
  return (db.allowancePeriods || []).filter(p => p.ledgerId === lid)
    .slice().sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
}
function allowanceViewPeriod() {
  const list = allowancePeriodList();
  if (!list.length) return null;
  if (allowanceViewId) { const p = list.find(x => x.id === allowanceViewId); if (p) return p; }
  return currentAllowance() || list[0];
}
function allowancePeriodTag(p) {
  const today = todayStr();
  if (p.startDate <= today && today <= p.endDate) return '进行中';
  return p.endDate < today ? '已结束' : '未开始';
}
function renderAllowanceBar(period) {
  const tag = allowancePeriodTag(period);
  const range = `${period.startDate.slice(5).replace('-', '.')} ~ ${period.endDate.slice(5).replace('-', '.')}`;
  return `<div class="allow-periodbar">
    <button class="ap-arrow" id="allowPrev" aria-label="上一期">‹</button>
    <button class="ap-current" id="allowPick" title="更改期"><span class="ap-range">${escapeHtml(range)}</span><span class="ap-tag" data-tag="${tag}">${tag}</span><span class="ap-caret">▾</span></button>
    <button class="ap-arrow" id="allowNext" aria-label="下一期">›</button>
  </div>`;
}
function allowShift(delta) {
  const list = allowancePeriodList();
  if (!list.length) return;
  const cur = allowanceViewPeriod();
  let i = list.findIndex(p => p.id === cur.id);
  if (i < 0) i = 0;
  i = (i + delta + list.length) % list.length;
  allowanceViewId = list[i].id;
  render();
}
function openAllowancePicker() {
  const list = allowancePeriodList();
  const cur = allowanceViewPeriod() || {};
  const rows = list.map(p => {
    const tag = allowancePeriodTag(p);
    return `<div class="period-row${p.id === cur.id ? ' on' : ''}" data-pick-period="${escapeHtml(p.id)}">
      <div class="period-info">
        <div class="period-range">${escapeHtml(p.startDate)} ~ ${escapeHtml(p.endDate)}</div>
        <div class="period-meta">¥${fmtMoney(p.amount)} · ${tag}</div>
      </div>
      <div class="period-ops">
        <button class="btn-mini" data-pick-edit="${escapeHtml(p.id)}">编辑</button>
        <button class="btn-mini danger" data-pick-del="${escapeHtml(p.id)}">删除</button>
      </div>
    </div>`;
  }).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">更改生活费周期</span><button class="modal-close" data-close>×</button></div>
    <div class="period-list">${rows || '<div class="empty" style="padding:16px"><p style="font-size:13px">还没有生活费周期</p></div>'}</div>
    <button class="btn btn-primary btn-block mt8" id="pickNewPeriod">＋ 开一期新生活费</button>
  `);
  document.querySelectorAll('[data-pick-period]').forEach(el => el.addEventListener('click', e => {
    if (e.target.closest('[data-pick-edit]') || e.target.closest('[data-pick-del]')) return;
    allowanceViewId = el.dataset.pickPeriod; closeModal(); render();
  }));
  document.querySelectorAll('[data-pick-edit]').forEach(el => el.addEventListener('click', e => {
    e.stopPropagation(); closeModal(); openAllowanceForm(el.dataset.pickEdit);
  }));
  document.querySelectorAll('[data-pick-del]').forEach(el => el.addEventListener('click', e => {
    e.stopPropagation();
    const id = el.dataset.pickDel;
    confirmDeletePeriod(id);
  }));
  const pn = document.getElementById('pickNewPeriod');
  if (pn) pn.addEventListener('click', () => { closeModal(); openAllowanceForm(); });
}
function renderAllowance(period) {
  period = period || allowanceViewPeriod();
  let html = '';

  if (!period) {
    html += `<div class="empty" style="padding:40px 20px">
      <div class="big">—</div>
      <p>还没有生活费周期</p>
      <p style="font-size:13px;color:var(--muted);line-height:1.6">收到生活费时点下面按钮，开一期生活费，<br>就能看到每天还能花多少、会不会提前花完</p>
    </div>
    <button class="btn btn-primary btn-block" id="addAllowanceBtn">＋ 开生活费周期</button>`;
    return html;
  }

  const s = allowanceStats(period);
  const balColor = s.remain < 0 ? 'var(--red)' : (s.usedPct >= 80 ? 'var(--gold)' : 'var(--green)');

  // 本期大卡
  html += `
    <div class="allow-card">
      <div class="allow-head">
        <span class="allow-period">${escapeHtml(period.startDate.slice(5))} ~ ${escapeHtml(period.endDate.slice(5))} 这期</span>
        <button class="allow-edit" id="editAllowanceBtn">编辑</button>
      </div>
      <div class="allow-balance-label">${s.remain < 0 ? '本期已超支' : '本期还能花'}</div>
      <div class="allow-balance" style="color:${balColor}"><small>¥</small>${fmtMoney(Math.abs(s.remain))}</div>
      <div class="allow-track"><div class="allow-fill" style="width:${s.usedPct}%;background:${balColor}"></div></div>
      <div class="allow-sub">本期 ¥${fmtMoney(period.amount)} · 已花 ¥${fmtMoney(s.spent)}${s.extraIncome > 0 ? ' · 额外收入 ¥' + fmtMoney(s.extraIncome) : ''}</div>
      <div class="allow-sub">预留 ¥${fmtMoney(s.reserve)} · 本期实际净存 ¥${fmtMoney(s.netSaved)}</div>
      ${period.incomeId?`<button class="plan-linked" data-tx="${escapeHtml(period.incomeId)}">查看关联收入 ›</button>`:''}
      <div class="allow-metrics">
        <div class="allow-metric">
          <div class="am-v">${s.isExpired ? '—' : Math.min(s.totalDays,s.daysLeft+1)+' 天'}</div>
          <div class="am-l">${s.isExpired ? '本期已结束' : s.isFuture ? '本期天数' : '含今天剩余'}</div>
        </div>
        <div class="allow-metric">
          <div class="am-v">¥${fmtMoney(Math.max(0, s.dailyLeft))}</div>
          <div class="am-l">日均可用</div>
        </div>
        <div class="allow-metric">
          <div class="am-v">¥${fmtMoney(s.perDaySpeed)}</div>
          <div class="am-l">当前日均花费</div>
        </div>
      </div>
      ${s.isExpired ? `<div class="allow-alert info">本期已结束，可从顶部日期栏开新一期</div>`
        : s.isFuture ? `<div class="allow-alert info">本期还没开始</div>`
        : s.remain < 0 ? `<div class="allow-alert danger">本期已超支 ¥${fmtMoney(-s.remain)}</div>`
        : !s.remain ? `<div class="allow-alert info">本期已没有可用额度</div>`
        : s.willRunOutEarly ? `<div class="allow-alert danger">按当前速度约 ${s.runOutDate.slice(5)} 花完，可能提前用完生活费</div>`
        : `<div class="allow-alert ok">按目前的日均支出，预计可用到期末</div>`}
    </div>`;

  // 分类超支（本期分类预算）
  const cbs = mergedBudgets(period.categoryBudgets);
  html += `<div class="section-head"><span class="section-title">本期预算</span><span class="section-sub">含总预算</span></div>`;

  // 可用预算已扣除预留，额外收入单独列示。
  const totalPct = s.available > 0 ? Math.min(100, s.spent / s.available * 100) : 0;
  const totalOver = s.spent > s.available;
  const totalColor = totalPct >= 100 ? 'var(--red)' : totalPct >= 80 ? 'var(--gold)' : 'var(--green)';
  html += `
    <div class="budget-item budget-total">
      <div class="budget-top">
        <span class="budget-name">预留后预算</span>
        <span class="budget-nums">${fmtMoney(s.spent)} / ${fmtMoney(s.available)}</span>
      </div>
      <div class="budget-track"><div class="budget-fill" style="width:${totalPct}%;background:${totalColor}"></div></div>
      <div class="budget-note">
        <span style="color:${totalOver ? 'var(--red)' : 'var(--muted)'}">${totalOver ? '已超支 ¥' + fmtMoney(s.spent - s.available) : '剩余 ¥' + fmtMoney(s.available - s.spent)}</span>
        <span>${totalPct.toFixed(0)}%</span>
      </div>
    </div>`;

  // —— 分类子预算（可选） ——
  if (cbs.length === 0) {
    html += `<div class="empty" style="padding:16px 6px"><p style="font-size:13px">还没有分类预算。可给餐饮、购物等单独设上限</p></div>`;
  } else {
    cbs.forEach(cb => {
      const cat = getCat('expense', cb.categoryId);
      const spent = s.byCat[cb.categoryId] || 0;
      const pct = cb.amount > 0 ? Math.min(100, spent / cb.amount * 100) : 0;
      const over = spent > cb.amount;
      const color = pct >= 100 ? 'var(--red)' : pct >= 80 ? 'var(--gold)' : 'var(--green)';
      html += `
        <div class="budget-item" data-catbudget="${cb.categoryId}">
          <div class="budget-top">
            <span class="budget-name">${catDot(cat)} ${cat.name}</span>
            <span class="budget-nums">${fmtMoney(spent)} / ${fmtMoney(cb.amount)}</span>
          </div>
          <div class="budget-track"><div class="budget-fill" style="width:${pct}%;background:${color}"></div></div>
          <div class="budget-note">
            <span style="color:${over ? 'var(--red)' : 'var(--muted)'}">${over ? '已超支 ¥' + fmtMoney(spent - cb.amount) : '剩余 ¥' + fmtMoney(cb.amount - spent)}</span>
            <span>${pct.toFixed(0)}%</span>
          </div>
        </div>`;
    });
  }
  html += `<button class="btn btn-ghost btn-block mt8" id="addCatBudgetBtn">+ 设置分类预算</button>`;

  return html;
}

function renderGoals() {
  const lid = db.currentLedger;
  let html = '';
  // 攒钱目标
  const goals = (db.savingsGoals || []).filter(g => g.ledgerId === lid);
  html += `<div class="section-head"><span class="section-title">攒钱目标</span><span class="section-sub">慢慢存</span></div>`;
  if (goals.length === 0) {
    html += `<div class="empty" style="padding:20px"><p style="font-size:13px">还没有攒钱目标，比如「换电脑」「旅行」</p></div>`;
  } else {
    goals.forEach(g => {
      const pct = g.target > 0 ? Math.min(100, g.saved / g.target * 100) : 0;
      html += `
        <div class="goal-item">
          <div class="goal-top">
            <span class="goal-name">${escapeHtml(g.name)}</span>
            <span class="goal-nums">¥${fmtMoney(g.saved)} / ¥${fmtMoney(g.target)}</span>
          </div>
          <div class="budget-track"><div class="budget-fill" style="width:${pct}%;background:var(--green)"></div></div>
          <div class="goal-btns">
            <button class="btn-mini" data-goal-add="${escapeHtml(g.id)}">存钱</button>
            <button class="btn-mini" data-goal-take="${escapeHtml(g.id)}">取出</button>
            <button class="btn-mini danger" data-goal-del="${escapeHtml(g.id)}">删除</button>
          </div>
          ${(() => {
            const hist = (Array.isArray(g.history) ? g.history : []).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            if (!hist.length) return `<div class="goal-log"><div class="goal-log-empty">还没有存取明细</div></div>`;
            const rows = hist.map(h => {
              const isAdd = h.type === 'add';
              return `<button type="button" class="goal-log-item" data-goal-id="${escapeHtml(g.id)}" data-goal-log="${escapeHtml(h.id)}"><span class="goal-log-text">${escapeHtml((h.date || '').slice(5))} ${isAdd ? '存入' : '取出'}${h.note ? ' · ' + escapeHtml(h.note) : ''}</span><span class="amt ${isAdd ? 'add' : 'take'}">${isAdd ? '+' : '-'}¥${fmtMoney(h.amount)}</span></button>`;
            }).join('');
            return `<div class="goal-log">${rows}</div>`;
          })()}
        </div>`;
    });
  }
  html += `<button class="btn btn-ghost btn-block mt8" id="addGoalBtn">+ 新建攒钱目标</button>`;

  return html;
}





function monthlyBudgets(lid) {
  const items=db.budgets.filter(b=>b.ledgerId===lid);
  return mergedBudgets(items).map(row=>({...row,ledgerId:lid,id:items.find(b=>expenseId(b.categoryId)===row.categoryId).id}));
}
function renderBudget() {
  const lid = db.currentLedger;
  const curMonth = todayStr().slice(0, 7);
  const monthTx = ledgerTx(lid).filter(t => monthOf(t.date) === curMonth && t.type === 'expense');
  const budgets = monthlyBudgets(lid);

  let html = `<div class="section-head"><span class="section-title">本月预算</span><span class="section-sub">${curMonth.replace('-', '年')}月</span></div>`;
  if (budgets.length === 0) {
    html += `<div class="empty"><div class="big">—</div><p>还没有设置预算</p><p style="font-size:13px">点击下方按钮添加分类预算</p></div>`;
  } else {
    // 总预算
    const totalBudget = budgets.reduce((s, b) => s + b.amount, 0);
    const totalSpent = monthTx.reduce((s, t) => s + t.amount, 0);
    const totalPct = totalBudget ? Math.min(100, totalSpent / totalBudget * 100) : 0;
    const totalColor = totalPct >= 100 ? 'var(--red)' : totalPct >= 80 ? 'var(--gold)' : 'var(--green)';
    html += `
      <div class="card">${'' /* 用主题卡片背景，自适应明暗 */}
        <div class="budget-top"><span class="budget-name">总预算</span>
          <span class="budget-nums">${fmtMoney(totalSpent)} / ${fmtMoney(totalBudget)}</span></div>
        <div class="budget-track"><div class="budget-fill" style="width:${totalPct}%;background:${totalColor}"></div></div>
        <div class="budget-note"><span>已用 ${totalPct.toFixed(0)}%</span><span>剩余 ¥${fmtMoney(Math.max(0, totalBudget - totalSpent))}</span></div>
      </div>`;

    budgets.forEach(b => {
      const cat = getCat('expense', b.categoryId);
      const spent = monthTx.filter(t => expenseId(t.categoryId) === expenseId(b.categoryId)).reduce((s, t) => s + t.amount, 0);
      const pct = b.amount ? Math.min(100, spent / b.amount * 100) : 0;
      const color = pct >= 100 ? 'var(--red)' : pct >= 80 ? 'var(--gold)' : 'var(--green)';
      const over = spent > b.amount;
      html += `
        <div class="budget-item" data-budget="${escapeHtml(b.id)}">
          <div class="budget-top">
            <span class="budget-name">${catDot(cat)} ${cat.name}</span>
            <span class="budget-nums">${fmtMoney(spent)} / ${fmtMoney(b.amount)}</span>
          </div>
          <div class="budget-track"><div class="budget-fill" style="width:${pct}%;background:${color}"></div></div>
          <div class="budget-note">
            <span style="color:${over ? 'var(--red)' : 'var(--muted)'}">${over ? '已超支 ¥' + fmtMoney(spent - b.amount) : '剩余 ¥' + fmtMoney(b.amount - spent)}</span>
            <span>${pct.toFixed(0)}%</span>
          </div>
        </div>`;
    });
  }
  html += `<button class="btn btn-primary btn-block mt8" id="addBudgetBtn">+ 添加预算</button>`;
  return html;
}

/* ---------- 周期账单 ---------- */
function renderRecurring() {
  const lid = db.currentLedger;
  const items = db.recurring.filter(r => r.ledgerId === lid);
  const freqName = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' };

  let html = '';
  if (items.length === 0) {
    html += `<div class="empty"><div class="big">—</div><p>还没有周期账单</p><p style="font-size:13px">记录房租、订阅、还款等固定支出</p></div>`;
  } else {
    items.forEach(r => {
      const cat = getCat(r.type || 'expense', r.categoryId);
      const sign = (r.type || 'expense') === 'income' ? '+' : '-';
      const next = r.nextDate;
      const daysLeft = Math.ceil((new Date(next + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 864e5);
      const dueTxt = daysLeft < 0 ? '已到期' : daysLeft === 0 ? '今天' : `${daysLeft}天后`;
      html += `
        <div class="card">
          <div class="rec-item" style="border:none;padding:0;margin-bottom:12px">
            <div class="rec-icon">${catDot(cat,14)}</div>
            <div class="rec-main">
              <div class="rec-cat">${escapeHtml(r.name || cat.name)}</div>
              <div class="rec-note">${freqName[r.freq]} · 下次 ${next} · ${dueTxt}</div>
            </div>
            <div class="rec-amount ${(r.type||'expense')==='income'?'income':'expense'}">${sign}${fmtMoney(r.amount)}</div>
          </div>
          <div class="row">
            <button class="btn btn-ghost" data-rec-now="${escapeHtml(r.id)}">记一笔</button>
            <button class="btn btn-danger" data-rec-del="${escapeHtml(r.id)}">删除</button>
          </div>
        </div>`;
    });
  }
  html += `<button class="btn btn-primary btn-block mt8" id="addRecBtn">+ 添加周期账单</button>`;
  return html;
}

/* ---------- 账户（主标签页） ---------- */
/* ---------- 我的（账户 + 设置 聚合页） ---------- */
function renderMe() {
  const accts = ledgerAccounts();
  const pref = getThemePref();
  const themeName = ({ light: '极简白', dark: '暗夜墨', auto: '跟随系统' })[pref] || '跟随系统';
  const row = (nav, title, desc, val) => `
    <div class="settings-row" data-me-nav="${nav}">
      <div class="settings-row-main">
        <div class="settings-row-title">${title}</div>
        <div class="settings-row-desc">${desc}</div>
      </div>
      <div class="settings-row-val">${val ? escapeHtml(val) : ''}<span class="chev">›</span></div>
    </div>`;
  return `
    <div class="acct-page">
      <div class="acct-scroll">
        <div class="section-head"><span class="section-title">账户</span><span class="section-sub">共 ${accts.length} 个 · 总资产 ¥${fmtMoney(totalAssets())}</span></div>
        <div class="settings-menu" style="margin-top:2px">
          ${row('accounts', '账户管理', '查看 / 添加账户、账户间转账、对账', '')}
        </div>
        <div class="section-head"><span class="section-title">设置</span></div>
        <div class="settings-menu" style="margin-top:2px">
          ${row('theme', '主题外观', '浅色 / 暗色 / 跟随系统', themeName)}
          ${row('ai', 'AI 记账', 'DeepSeek 对话式记账', '')}
          ${row('wxBill', '导入微信账单', '选择 CSV 文件，按交易单号去重', '')}
          ${row('recurring', '周期账单', '房租 / 订阅 / 还款等固定支出', '')}
          ${row('notify', '周期账单提醒', '到期弹通知提醒', '')}
          ${row('backup', '数据备份与恢复', '导出 / 导入 / 清空', '')}
          ${row('about', '关于应用', '版本号与说明', '')}
        </div>
        <div class="settings-foot" style="text-align:center;padding:16px 0 4px;color:var(--muted);font-size:12px">${escapeHtml(APP_NAME)} · 账本保存在本机，在线 AI 按需联网</div>
      </div>
    </div>`;
}

function renderAccounts() {
  const accts = ledgerAccounts();
  let html = `<div class="acct-page">`;
  html += `<div class="section-head"><span class="section-title">账户</span></div>`;
  html += `<div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <span style="font-size:13px;color:var(--muted)">总资产</span>
      <span style="font-size:22px;font-weight:700">¥${fmtMoney(totalAssets())}</span>
    </div>`;
  html += `<div class="acct-scroll"><div id="acctList">${accountsListHtml(accts)}</div></div>`;
  html += `<div class="acct-actions">`;
  html += `<button class="btn btn-primary btn-block" id="addAccountBtn">+ 添加账户</button>`;
  html += `<button class="btn btn-ghost btn-block" id="addTransferBtn" ${activeAccounts().length < 2 ? 'disabled' : ''}>⇄ 账户间转账</button>`;
  html += `</div></div>`;
  return html;
}

/* ---------- 计划（生活费 + 周期账单 合并页） ---------- */
function renderPlan() {
  const period = allowanceViewPeriod();
  let html = `<div class="acct-page">`;
  html += `<div class="section-head"><span class="section-title">计划</span><span class="section-sub">生活费周期</span></div>`;
  if (!period) {
    html += `<div class="acct-scroll"><div class="empty"><div class="big">—</div><p>还没有生活费周期</p><p style="font-size:13px;color:var(--muted);line-height:1.6">收到生活费时点下面按钮，开一期生活费，<br>就能看到每天还能花多少、会不会提前花完</p></div>${renderGoals()}</div>`;
    html += `<div class="acct-actions"><button class="btn btn-primary btn-block" id="addAllowanceBtn">＋ 开生活费周期</button></div>`;
  } else {
    html += `<div class="acct-scroll">${renderAllowanceBar(period)}${renderAllowance(period)}${renderGoals()}</div>`;
  }
  html += `</div>`;
  return html;
}

/* ===================== 事件绑定 ===================== */
function attachViewEvents() {
  const inbox=document.getElementById('reviewPay');
  if(inbox) inbox.onclick=openInbox;
  const view = document.getElementById('view');
  const meNav = view.querySelectorAll('[data-me-nav]');
  meNav.forEach(el => el.addEventListener('click', () => openSettings(el.dataset.meNav)));

  // 统计模式切换
  const sm = document.getElementById('statMode');
  if (sm) sm.addEventListener('click', e => {
    const b = e.target.closest('[data-mode]');
    if (b) { statCategory=null; statMode = b.dataset.mode; render(); }
  });
  const sr = document.getElementById('statRange');
  if (sr) sr.addEventListener('click', e => {
    const b = e.target.closest('[data-range]');
    if (b) { statCategory=null; statRange = b.dataset.range; render(); }
  });

  view.querySelectorAll('[data-stat-cat]').forEach(b=>b.onclick=()=>{
    statCategory=statCategory===b.dataset.statCat?null:b.dataset.statCat;
    render();
    view.querySelector('.stat-detail')?.scrollIntoView({block:'nearest'});
  });
  const collapse=view.querySelector('#closeStatsList');
  if(collapse)collapse.onclick=()=>{statCategory=null;render();};
  view.querySelectorAll('[data-flow]').forEach(b=>b.onclick=()=>openAccountFlow(b.dataset.flow));
  // 编辑交易
  view.querySelectorAll('[data-tx]').forEach(el => el.addEventListener('click', () => openTxDetail(el.dataset.tx)));
  // 预算编辑
  view.querySelectorAll('[data-budget]').forEach(el => el.addEventListener('click', () => openBudgetForm(el.dataset.budget)));
  // 周期账单操作
  view.querySelectorAll('[data-rec-now]').forEach(el => el.addEventListener('click', () => recurringToTx(el.dataset.recNow)));
  view.querySelectorAll('[data-rec-del]').forEach(el => el.addEventListener('click', () => delRecurring(el.dataset.recDel)));

  const addBudgetBtn = document.getElementById('addBudgetBtn');
  if (addBudgetBtn) addBudgetBtn.addEventListener('click', () => openBudgetForm());
  const addRecBtn = document.getElementById('addRecBtn');
  if (addRecBtn) addRecBtn.addEventListener('click', () => openRecurringForm());

  // 生活费
  const addAllowanceBtn = document.getElementById('addAllowanceBtn');
  if (addAllowanceBtn) addAllowanceBtn.addEventListener('click', () => openAllowanceForm());
  const editAllowanceBtn = document.getElementById('editAllowanceBtn');
  if (editAllowanceBtn) editAllowanceBtn.addEventListener('click', () => openAllowanceForm((allowanceViewPeriod() || {}).id));
  const planEditAllowBtn = document.getElementById('planEditAllowBtn');
  if (planEditAllowBtn) planEditAllowBtn.addEventListener('click', () => openAllowanceForm((allowanceViewPeriod() || {}).id));
  const planNewAllowBtn = document.getElementById('planNewAllowBtn');
  if (planNewAllowBtn) planNewAllowBtn.addEventListener('click', () => openAllowanceForm());
  const allowPrev = document.getElementById('allowPrev');
  if (allowPrev) allowPrev.addEventListener('click', () => allowShift(1));
  const allowNext = document.getElementById('allowNext');
  if (allowNext) allowNext.addEventListener('click', () => allowShift(-1));
  const allowPick = document.getElementById('allowPick');
  if (allowPick) allowPick.addEventListener('click', () => openAllowancePicker());
  const addCatBudgetBtn = document.getElementById('addCatBudgetBtn');
  if (addCatBudgetBtn) addCatBudgetBtn.addEventListener('click', () => openCatBudgetForm());
  view.querySelectorAll('[data-catbudget]').forEach(el => el.addEventListener('click', () => openCatBudgetForm(el.dataset.catbudget)));
  const addGoalBtn = document.getElementById('addGoalBtn');
  if (addGoalBtn) addGoalBtn.addEventListener('click', () => openGoalForm());
  view.querySelectorAll('[data-goal-add]').forEach(el => el.addEventListener('click', () => goalAdjust(el.dataset.goalAdd, 'add')));
  view.querySelectorAll('[data-goal-take]').forEach(el => el.addEventListener('click', () => goalAdjust(el.dataset.goalTake, 'take')));
  view.querySelectorAll('[data-goal-del]').forEach(el => el.addEventListener('click', () => delGoal(el.dataset.goalDel)));
  view.querySelectorAll('[data-goal-log]').forEach(el => el.addEventListener('click', () => { openGoalLogDetail(el.dataset.goalId, el.dataset.goalLog); }));

  // 好物账
  const addAssetBtn = document.getElementById('addAssetBtn');
  if (addAssetBtn) addAssetBtn.addEventListener('click', () => openAssetForm());
  view.querySelectorAll('[data-asset-edit]').forEach(el => el.addEventListener('click', () => openAssetForm(el.dataset.assetEdit)));
  view.querySelectorAll('[data-asset-del]').forEach(el => el.addEventListener('click', () => {
    const a = (db.assets || []).find(x => x.id === el.dataset.assetDel);
    confirmModal({
      title: '删除好物', message: '确定删除「' + (a ? a.name : '') + '」？', okText: '删除', danger: true,
      onOk: () => deleteAsset(el.dataset.assetDel)
    });
  }));

  // 首页账户概览 → 账户管理
  view.querySelectorAll('[data-goto-accounts]').forEach(el => el.addEventListener('click', () => switchTab('accounts')));

  // 账户页（主标签）
  const acctListEl = document.getElementById('acctList');
  if (acctListEl) acctListEl.addEventListener('click', (e) => {
    const sy = e.target.closest('[data-acct-sync]');
    if (sy) { reconcileAccount(sy.dataset.acctSync); return; }
    const ed = e.target.closest('[data-acct-edit]');
    if (ed) { openAccountForm(ed.dataset.acctEdit); return; }
    const toggle = e.target.closest('[data-acct-toggle]');
    if (toggle) return toggleAccount(toggle.dataset.acctToggle);
    const del = e.target.closest('[data-acct-del]');
    if (del) { confirmDeleteAccount(del.dataset.acctDel); return; }
  });
  const pageAddAccountBtn = document.getElementById('addAccountBtn');
  if (pageAddAccountBtn) pageAddAccountBtn.addEventListener('click', () => openAccountForm());
  const pageAddTransferBtn = document.getElementById('addTransferBtn');
  if (pageAddTransferBtn) pageAddTransferBtn.addEventListener('click', () => openTransferForm());
}

/* ===================== 弹层 ===================== */
const modalRoot = document.getElementById('modalRoot');

function openModal(html, cls) {
  modalRoot.innerHTML = `<div class="modal-backdrop"></div><div class="modal-sheet${cls ? ' ' + cls : ''}">${html}</div>`;
  modalRoot.classList.remove('hidden');
  modalRoot.querySelector('.modal-backdrop').addEventListener('click', closeModal);
  modalRoot.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
}
function closeModal() {
  modalRoot.classList.add('hidden');
  modalRoot.innerHTML = '';
}

/* ---------- 应用内输入框（替代 window.prompt，避免安卓 WebView 弹出"网页为...的网页"标题） ---------- */
// opts: { title, placeholder, value, type='text', okText='确定', onOk(value)->bool|null }
function promptModal(opts) {
  opts = opts || {};
  const type = opts.type || 'text';
  openModal(`
    <div class="modal-head"><span class="modal-title">${escapeHtml(opts.title || '')}</span><button class="modal-close" data-close>×</button></div>
    <div class="form-field">
      <input id="__promptInput" class="input" type="${type}" inputmode="${type === 'number' ? 'decimal' : 'text'}"
        placeholder="${escapeHtml(opts.placeholder || '')}" value="${escapeHtml(opts.value == null ? '' : String(opts.value))}" />
    </div>
    <div class="row mt8">
      <button class="btn btn-ghost" data-close>取消</button>
      <button class="btn btn-primary" id="__promptOk">${escapeHtml(opts.okText || '确定')}</button>
    </div>
  `);
  const inp = document.getElementById('__promptInput');
  const okBtn = document.getElementById('__promptOk');
  setTimeout(() => { try { inp.focus(); inp.select && inp.select(); } catch (e) {} }, 50);
  const submit = async () => {
    const v = inp.value;
    const ret = opts.onOk ? await opts.onOk(v) : true;
    if (ret === false) return;           // 校验不通过，保持弹窗
    closeModal();
  };
  okBtn.addEventListener('click', submit);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
}
/* ---------- 应用内确认框（替代 window.confirm，避免安卓 WebView 弹出"网页为...的网页"标题） ---------- */
// opts: { title, message, okText='确定', cancelText='取消', danger=false, onOk() }
function confirmModal(opts) {
  opts = opts || {};
  const okClass = opts.danger ? 'btn btn-danger' : 'btn btn-primary';
  openModal(`
    <div class="modal-head"><span class="modal-title">${escapeHtml(opts.title || '请确认')}</span><button class="modal-close" data-close>×</button></div>
    <div style="font-size:14px;line-height:1.7;color:var(--text);margin:6px 0 18px">${escapeHtml(opts.message || '')}</div>
    <div class="row mt8">
      <button class="btn btn-ghost" data-close>${escapeHtml(opts.cancelText || '取消')}</button>
      <button class="${okClass}" id="__confirmOk">${escapeHtml(opts.okText || '确定')}</button>
    </div>
  `);
  document.getElementById('__confirmOk').addEventListener('click', () => {
    closeModal();
    if (opts.onOk) opts.onOk();
  });
}

/* ---------- 记一笔（夯实版：数字键盘 + 计算 + 最近分类 + 连续记账） ---------- */
let formState = { type: 'expense', categoryId: null, amount: '', note: '', date: todayStr() };
let keypadExpr = ''; // 计算器表达式，如 "12.5+8"

// 最近使用的分类（按账本+类型分别记忆，存库）
function recentCats(type) {
  const key = `recentCats_${db.currentLedger}_${type}`;
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { return []; }
}
function rememberCat(type, catId) {
  const key = `recentCats_${db.currentLedger}_${type}`;
  let arr = recentCats(type).filter(id => id !== catId);
  arr.unshift(catId);
  arr = arr.slice(0, 6);
  try { localStorage.setItem(key, JSON.stringify(arr)); } catch (e) {}
}

// 可选的四则运算安全求值（只允许数字和 + - * / . （ ））
function evalExpr(expr) {
  if (!expr) return 0;
  if (!/^[0-9+\-*/.() ]+$/.test(expr)) return NaN;
  try {
    // eslint-disable-next-line no-new-func
    const v = Function('"use strict";return (' + expr + ')')();
    return (typeof v === 'number' && isFinite(v)) ? v : NaN;
  } catch (e) { return NaN; }
}

function openAddTx(preset) {
  beginEntry(preset);
}

function renderAddTxModal() {
  const switching = isEntering();
  const cats = CATEGORIES[formState.type];
  if (!formState.categoryId) formState.categoryId = cats[0].id;
  // 历史记录仍可显示原账户，新增时仅可选启用的账户。
  const original = formState.editId && ledgerTx(db.currentLedger).find(t=>t.id===formState.editId);
  const accts = ledgerAccounts().filter(a => !a.inactive || original?.accountId===a.id);
  if (!accts.some(a => a.id === formState.accountId)) formState.accountId = formState.reviewId || formState.editId ? null : accts[0]?.id || null;

  // 最近分类置顶
  const rec = recentCats(formState.type).filter(id => cats.some(c => c.id === id));
  const orderedIds = [...rec, ...cats.map(c => c.id).filter(id => !rec.includes(id))];
  const ordered = formState.type==="expense" ? cats : orderedIds.map(id => cats.find(c => c.id === id));
  const acctHtml = accts.length
    ? `<div class="acct-pick-row"><span class="acct-pick-label">账户</span><div class="acct-chips" id="acctChips">${accts.map(a => `<button type="button" class="acct-chip ${formState.accountId === a.id ? 'on' : ''}" data-acct="${escapeHtml(a.id)}" aria-pressed="${formState.accountId === a.id}">${escapeHtml(a.name)} · ¥${fmtMoney(accountBalance(a.id))}</button>`).join('')}</div></div>`
    : '';

  const catCells = ordered.map(c => `
    <button type="button" class="cat-cell ${formState.categoryId === c.id ? 'selected' : ''}" data-cat="${escapeHtml(c.id)}" aria-pressed="${formState.categoryId === c.id}"><span>${escapeHtml(c.name)}</span></button>`).join('');

  const display = keypadExpr || '0';

  openModal(`
    <div class="modal-head">
      <span class="modal-title">${formState.editId ? '编辑记录' : formState.reviewId ? '核对付款' : '记一笔'} <small>下滑入账</small></span>
      <button id="discard" class="btn-mini">${formState.reviewId ? '忽略' : '丢弃'}</button>
      <button class="modal-close" data-close aria-label="关闭">×</button>
    </div>
    ${formState.possibleDuplicate?'<b class="settings-note">疑似重复，请核对同日同额记录后再记账。</b>':''}
    <div class="type-toggle" id="typeToggle">
      <button class="expense ${formState.type === 'expense' ? 'active' : ''}" data-type="expense">支出</button>
      <button class="income ${formState.type === 'income' ? 'active' : ''}" data-type="income">收入</button>
    </div>
    <div class="amount-display ${formState.type}">
      <span class="cur">¥</span><span id="amountShow">${escapeHtml(display)}</span>
    </div>
    ${acctHtml}
    <div class="form-group">
      <div class="cat-grid ${formState.type}" id="catGrid">${catCells}</div>
    </div>
    ${entryExtras()}
    <div class="row form-group">
      <div>
        <label class="form-label" for="dateInput">日期</label>
        <input class="input" id="dateInput" type="date" value="${escapeHtml(formState.date)}" />
      </div>
      <div>
        <label class="form-label" for="noteInput">备注</label>
        <input class="input" id="noteInput" type="text" placeholder="选填" value="${escapeHtml(formState.note)}" maxlength="40" />
      </div>
    </div>
    <div class="keypad" id="keypad">
      <button data-k="7">7</button><button data-k="8">8</button><button data-k="9">9</button><button data-k="back" class="fn">⌫</button>
      <button data-k="4">4</button><button data-k="5">5</button><button data-k="6">6</button><button data-k="+" class="fn">+</button>
      <button data-k="1">1</button><button data-k="2">2</button><button data-k="3">3</button><button data-k="-" class="fn">−</button>
      <button data-k=".">.</button><button data-k="0">0</button><button data-k="clear" class="fn">C</button><button data-k="save" class="save">保存</button>
    </div>
    ${formState.editId || formState.reviewId ? '' : `<div class="keypad-sub">
      <button data-k="again" class="btn-again">保存并再记一笔</button>
    </div>`}
  `, 'addtx-sheet');

  if (switching) modalRoot.querySelector('.addtx-sheet').style.animation = 'none';
  bindEntryExtras();
  const show=()=>{displayAmount();keepDraft();};
  show();

  document.getElementById('noteInput').addEventListener('input', e => { formState.note = e.target.value;keepDraft(); });
  document.getElementById('dateInput').addEventListener('change', e => { formState.date = e.target.value;keepDraft(); });

  const acctChips = document.getElementById('acctChips');
  if (acctChips) {
    const selected = acctChips.querySelector('.on');
    if (selected) acctChips.scrollLeft = Math.max(0, selected.offsetLeft - acctChips.firstElementChild.offsetLeft);
  }
  if (acctChips) acctChips.addEventListener('click', e => {
    const b = e.target.closest('[data-acct]');
    if (!b) return;
    formState.accountId = b.dataset.acct;
    for (const chip of acctChips.children) {
      chip.classList.toggle('on', chip === b);
      chip.setAttribute('aria-pressed', String(chip === b));
    }
    keepDraft();
  });

  document.getElementById('typeToggle').addEventListener('click', e => {
    const b = e.target.closest('[data-type]');
    if (b && b.dataset.type !== formState.type) {
      formState.type = b.dataset.type;
      const defaults=lastEntry(formState.type);
      formState.categoryId=defaults.categoryId;
      if(!formState.editId && !formState.reviewId){
        formState.accountId=defaults.accountId;
        formState.channel=defaults.channel;
      }
      renderAddTxModal();
    }
  });
  document.getElementById('catGrid').addEventListener('click', e => {
    const c = e.target.closest('[data-cat]');
    if (c) { formState.categoryId = c.dataset.cat; renderAddTxModal(); }
  });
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
  const againBtn = document.querySelector('.btn-again');
  if (againBtn) againBtn.addEventListener('click', () => saveTx('again'));
}

/* ---------- 交易详情/编辑 ---------- */
function openTxDetail(id) {
  const t = ledgerTx(db.currentLedger).find(x => x.id === id);
  if (!t) return;
  const cat = getCat(t.type, t.categoryId);
  const linked = periodForIncome(t.id);
  openModal(`
    <div class="modal-head">
      <span class="modal-title">${t.type === 'income' ? '收入' : '支出'}详情</span>
      <button class="modal-close" data-close>×</button>
    </div>
    <div class="card" style="text-align:center">
      <div class="rec-icon" style="margin:0 auto 10px;width:60px;height:60px;justify-content:center">${catDot(cat,26)}</div>
      <div style="font-size:30px;font-weight:800;color:${t.type==='income'?'var(--green)':'var(--text)'}">${t.type==='income'?'+':'-'}¥${fmtMoney(t.amount)}</div>
      <div style="color:var(--muted);margin-top:6px">${escapeHtml(cat.name)} · ${escapeHtml(t.date)}</div>
      ${accountById(t.accountId) ? `<div style="color:var(--muted);margin-top:4px;font-size:13px">账户：${escapeHtml(accountLabel(t.accountId))}</div>` : ''}
      ${linked ? `<div class="settings-note">关联 ${escapeHtml(linked.startDate)} 开始的生活费，修改金额会同步调整预算。</div>` : ''}
      ${t.channel ? `<div class="settings-note">渠道 · ${escapeHtml(({wechat:'微信',alipay:'支付宝',bank:'银行卡',campus:'校园卡'})[t.channel]||'其他')}</div>` : ''}
      ${t.note ? `<div style="margin-top:8px">${escapeHtml(t.note)}</div>` : ''}
    </div>
    <div class="row mt8">
      <button class="btn btn-ghost" id="editTxBtn">编辑</button>
      <button class="btn btn-danger" id="delTxBtn">删除</button>
    </div>
  `);
  document.getElementById('delTxBtn').addEventListener('click', () => {
    confirmModal({
      title: '删除记录', message: linked?'删除这笔到账收入会减少账户余额并解除生活费关联，本期预算保留。':'确定删除这笔记录？', okText: '删除', danger: true,
      onOk: async () => {
        if (linked) delete linked.incomeId;
        db.transactions = db.transactions.filter(x => x !== t);
        if (!await save()) return false; closeModal(); toast('已删除'); render();
      }
    });
  });
  document.getElementById('editTxBtn').addEventListener('click', () => {
    openAddTx({ type: t.type, categoryId: t.categoryId, accountId: t.accountId, amount: String(t.amount), note: t.note||'', date: t.date, channel:t.channel || "", editId: id });
  });
}

/* ---------- 预算表单 ---------- */
function openBudgetForm(id) {
  const old = id ? monthlyBudgets(db.currentLedger).find(b => b.id === id) : null;
  const removeGroup=()=>db.budgets=db.budgets.filter(b=>b.ledgerId!==db.currentLedger || expenseId(b.categoryId)!==old.categoryId);
  const cats = CATEGORIES.expense;
  const catOptions = cats.map(c => `<option value="${c.id}" ${old && old.categoryId === c.id ? 'selected' : ''}>${c.name}</option>`).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">${old ? '编辑预算' : '添加预算'}</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group">
      <label class="form-label">分类</label>
      <select class="select" id="budgetCat">${catOptions}</select>
    </div>
    <div class="form-group">
      <label class="form-label">每月预算金额（元）</label>
      <input class="input" id="budgetAmt" type="text" inputmode="decimal" placeholder="如 2000" value="${old ? old.amount : ''}" />
    </div>
    <div class="row">
      <button class="btn btn-ghost" id="cancelBudget" data-close>取消</button>
      <button class="btn btn-primary" id="saveBudget">保存</button>
    </div>
    ${old ? `<button class="btn btn-danger btn-block mt8" id="delBudget">删除预算</button>` : ''}
  `);
  document.getElementById('saveBudget').addEventListener('click', async () => {
    const amt = readMoney(document.getElementById('budgetAmt').value);
    const catId = document.getElementById('budgetCat').value;
    if (!amt || amt <= 0) { toast('请输入预算金额'); return; }
    // 同分类同账本去重
    const exist = monthlyBudgets(db.currentLedger).find(b => b.categoryId === catId && (!old || b.id !== old.id));
    if (exist) { toast('该分类已设置预算'); return; }
    if (old) { removeGroup();db.budgets.push({...old,amount:amt,categoryId:catId}); }
    else db.budgets.push({ id: uid(), ledgerId: db.currentLedger, categoryId: catId, amount: amt });
    if (!await save()) return false; closeModal(); toast('已保存'); render();
  });
  if (old) {
    document.getElementById('delBudget').addEventListener('click', async () => {
      removeGroup();
      if (!await save()) return false; closeModal(); toast('已删除'); render();
    });
  }
}

/* ---------- 生活费表单 ---------- */
function openCatBudgetForm(categoryId) {
  const period = allowanceViewPeriod();
  if (!period) { toast('请先开生活费周期'); return; }
  const grouped = mergedBudgets(period.categoryBudgets);
  const old = categoryId ? grouped.find(c => c.categoryId === categoryId) : null;
  const cats = CATEGORIES.expense;
  const catOptions = cats.map(c => `<option value="${c.id}" ${old && old.categoryId === c.id ? 'selected' : ''}>${c.name}</option>`).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">本期分类预算</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group">
      <label class="form-label">分类</label>
      <select class="select" id="cbCat">${catOptions}</select>
    </div>
    <div class="form-group">
      <label class="form-label">本期该分类预算（元）</label>
      <input class="input" id="cbAmt" type="text" inputmode="decimal" placeholder="如 800" value="${old ? old.amount : ''}" />
    </div>
    <div class="row">
      <button class="btn btn-ghost" id="cancelCb" data-close>取消</button>
      <button class="btn btn-primary" id="saveCb">保存</button>
    </div>
    ${old ? `<button class="btn btn-danger btn-block mt8" id="delCb">删除该分类预算</button>` : ''}
  `);
  document.getElementById('saveCb').addEventListener('click', async () => {
    const amt = readMoney(document.getElementById('cbAmt').value);
    const catId = document.getElementById('cbCat').value;
    if (!amt || amt <= 0) { toast('请输入预算金额'); return; }
    const exist = grouped.find(c => c.categoryId === catId && (!old || c.categoryId !== old.categoryId));
    if (exist) { toast('该分类已有预算'); return; }
    const current = allowancePeriodList().find(p => p.id === period.id);
    if (!current) return toast('原周期已变更');
    current.categoryBudgets = grouped.filter(c => c.categoryId !== old?.categoryId);
    current.categoryBudgets.push({categoryId:catId, amount:amt});
    if (!await save()) return false; closeModal(); toast('已保存'); render();
  });
  if (old) {
    document.getElementById('delCb').addEventListener('click', async () => {
      const current = allowancePeriodList().find(p => p.id === period.id);
      if (!current) return toast('原周期已变更');
      current.categoryBudgets = grouped.filter(c => c.categoryId !== old.categoryId);
      if (!await save()) return false; closeModal(); toast('已删除'); render();
    });
  }
}

/* ---------- 攒钱目标表单 ---------- */
function openGoalForm() {
  openModal(`
    <div class="modal-head"><span class="modal-title">新建攒钱目标</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group">
      <label class="form-label">目标名称</label>
      <input class="input" id="goalName" type="text" placeholder="如 换电脑 / 旅行" maxlength="20" />
    </div>
    <div class="form-group">
      <label class="form-label">目标金额（元）</label>
      <input class="input" id="goalTarget" type="text" inputmode="decimal" placeholder="如 5000" />
    </div>
    <div class="row">
      <button class="btn btn-ghost" id="cancelGoal" data-close>取消</button>
      <button class="btn btn-primary" id="saveGoal">保存</button>
    </div>
  `);
  document.getElementById('saveGoal').addEventListener('click', async () => {
    const name = (document.getElementById('goalName').value || '').trim();
    const target = readMoney(document.getElementById('goalTarget').value);
    if (!name) { toast('请输入目标名称'); return; }
    if (!target || target <= 0) { toast('请输入目标金额'); return; }
    db.savingsGoals = db.savingsGoals || [];
    db.savingsGoals.push({ id: uid(), ledgerId: db.currentLedger, name, target, saved: 0, history: [], createdAt: Date.now() });
    if (!await save()) return false; closeModal(); toast('已创建'); render();
  });
}

/* ---------- 周期账单表单 ---------- */
function openRecurringForm() {
  const cats = CATEGORIES.expense;
  const catOptions = cats.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">添加周期账单</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group">
      <label class="form-label">名称</label>
      <input class="input" id="recName" type="text" placeholder="如 房租、视频会员" maxlength="20" />
    </div>
    <div class="row form-group">
      <div>
        <label class="form-label">金额</label>
        <input class="input" id="recAmt" type="text" inputmode="decimal" placeholder="0.00" />
      </div>
      <div>
        <label class="form-label">分类</label>
        <select class="select" id="recCat">${catOptions}</select>
      </div>
    </div>
    <div class="row form-group">
      <div>
        <label class="form-label">频率</label>
        <select class="select" id="recFreq">
          <option value="monthly">每月</option>
          <option value="weekly">每周</option>
          <option value="daily">每天</option>
          <option value="yearly">每年</option>
        </select>
      </div>
      <div>
        <label class="form-label">下次日期</label>
        <input class="input" id="recNext" type="date" value="${todayStr()}" />
      </div>
    </div>
    <div class="row">
      <button class="btn btn-ghost" data-close>取消</button>
      <button class="btn btn-primary" id="saveRec">保存</button>
    </div>
  `);
  document.getElementById('saveRec').addEventListener('click', async () => {
    const amt = Number(document.getElementById('recAmt').value);
    if (!amt || amt <= 0) { toast('请输入金额'); return; }
    db.recurring.push({
      id: uid(), ledgerId: db.currentLedger,
      name: document.getElementById('recName').value.trim(),
      amount: Math.round(amt * 100) / 100,
      categoryId: document.getElementById('recCat').value,
      type: 'expense',
      freq: document.getElementById('recFreq').value,
      nextDate: document.getElementById('recNext').value || todayStr()
    });
    if (!await save()) return false; closeModal(); toast('已添加'); render();
  });
}

function nextDateByFreq(dateStr, freq) {
  const d = new Date(dateStr + 'T00:00:00');
  if (freq === 'daily') d.setDate(d.getDate() + 1);
  else if (freq === 'weekly') d.setDate(d.getDate() + 7);
  else if (freq === 'monthly') d.setMonth(d.getMonth() + 1);
  else if (freq === 'yearly') d.setFullYear(d.getFullYear() + 1);
  return fmtLocalDate(d);
}

async function recurringToTx(id) {
  const r = db.recurring.find(x => x.id === id);
  if (!r) return;
  db.transactions.push({
    id: uid(), ledgerId: r.ledgerId, type: r.type || 'expense',
    categoryId: r.categoryId, amount: r.amount,
    note: r.name || '', date: todayStr(), createdAt: Date.now()
  });
  // 推进到下一个周期（若已过）
  while (r.nextDate <= todayStr()) r.nextDate = nextDateByFreq(r.nextDate, r.freq);
  if (!await save()) return false; toast('已记一笔'); render();
}

function delRecurring(id) {
  confirmModal({
    title: '删除周期账单', message: '删除该周期账单？', okText: '删除', danger: true,
    onOk: async () => {
      db.recurring = db.recurring.filter(r => r.id !== id);
      if (!await save()) return false; toast('已删除'); render();
    }
  });
}

/* ---------- 账本管理 ---------- */
function openLedgerPicker() {
  const opts = db.ledgers.map(l => {
    const cnt = ledgerTx(l.id).length;
    return `<div class="ledger-opt ${l.id === db.currentLedger ? 'active' : ''}" data-ledger="${escapeHtml(l.id)}">
      <div><div class="ln">${escapeHtml(l.name)}</div><div class="ls">${cnt} 笔记录</div></div>
      ${l.id === db.currentLedger ? '<span style="color:var(--green)">✓</span>' : ''}
    </div>`;
  }).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">切换账本</span><button class="modal-close" data-close>×</button></div>
    ${opts}
    <div class="row mt8">
      <button class="btn btn-ghost" id="newLedgerBtn">+ 新建账本</button>
      <button class="btn btn-ghost" id="editLedgerBtn" ${db.ledgers.length <= 1 ? 'disabled style="opacity:.4"' : ''}>管理</button>
    </div>
  `);
  modalRoot.querySelectorAll('[data-ledger]').forEach(el => el.addEventListener('click', async () => {
    statCategory=null; allowanceViewId=null;
    db.currentLedger = el.dataset.ledger; if (!await save()) return false; closeModal(); render();
  }));
  document.getElementById('newLedgerBtn').addEventListener('click', () => {
    promptModal({
      title: '新建账本',
      placeholder: '账本名称',
      value: '新账本',
      async onOk(v) {
        const name = (v || '').trim();
        if (!name) return false;
        const lid = uid();
        db.ledgers.push({ id: lid, name, createdAt: Date.now() });
        db.currentLedger = lid; if (!await save()) return false; closeModal(); render(); toast('已创建');
        return true;
      }
    });
  });
  document.getElementById('editLedgerBtn').addEventListener('click', () => openManageLedgers());
}

function openManageLedgers() {
  const opts = db.ledgers.map(l => `
    <div class="ledger-opt">
      <div class="ln">${escapeHtml(l.name)}</div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-ghost" style="padding:8px 12px" data-rename="${escapeHtml(l.id)}">改名</button>
        ${db.ledgers.length > 1 ? `<button class="btn btn-danger" style="padding:8px 12px" data-delete="${escapeHtml(l.id)}">删除</button>` : ''}
      </div>
    </div>`).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">管理账本</span><button class="modal-close" data-close>×</button></div>
    ${opts}
  `);
  modalRoot.querySelectorAll('[data-rename]').forEach(el => el.addEventListener('click', () => {
    const l = db.ledgers.find(x => x.id === el.dataset.rename);
    if (!l) return;
    promptModal({
      title: '账本改名',
      placeholder: '新名称',
      value: l.name,
      async onOk(v) {
        const name = (v || '').trim();
        if (!name) return false;
        l.name = name; if (!await save()) return false; openManageLedgers();
        return true;
      }
    });
  }));
  modalRoot.querySelectorAll('[data-delete]').forEach(el => el.addEventListener('click', () => {
    const id = el.dataset.delete;
    if (db.ledgers.length <= 1) return;
    confirmModal({
      title: '删除账本', message: '删除账本及其所有记录？此操作不可恢复。', okText: '删除', danger: true,
      onOk: async () => {
        db.ledgers = db.ledgers.filter(x => x.id !== id);
        db.transactions = db.transactions.filter(t => t.ledgerId !== id);
        db.budgets = db.budgets.filter(b => b.ledgerId !== id);
        for(const key of ['recurring','savingsGoals','allowancePeriods','assets','transfers','accounts'])
          db[key]=db[key].filter(r=>r.ledgerId!==id);
        if (db.currentLedger === id) db.currentLedger = db.ledgers[0].id;
        if (!await save()) return false; forgetLedgerDrafts(id); closeModal(); render(); toast('已删除');
      }
    });
  }));
}

/* ---------- 设置（多界面管理） ---------- */
/* 设置采用"主页菜单 + 子页面"的多界面结构：主页列出入口，点进各自独立子页，子页左上角可返回。 */
function openSettings(page) {
  if (typeof page !== 'string') page = 'home';   // 兼容直接作为事件处理器调用
  if (page === 'theme') return settingsThemePage();
  if (page === 'ai') return settingsAIPage();
  if (page === 'wxBill') return settingsWxBillPage();
  if (page === 'notify') return settingsNotifyPage();
  if (page === 'accounts') return settingsAccountsPage();
  if (page === 'recurring') return settingsRecurringPage();
  if (page === 'backup') return settingsBackupPage();
  if (page === 'about') return settingsAboutPage();
  return settingsHomePage();
}

/* 子页面外壳：左侧返回 + 居中标题 + 关闭 */
function settingsShell(title, bodyHtml) {
  openModal(
    `<div class="modal-head settings-head">
       <button class="modal-back" id="settingsBack" aria-label="返回">‹</button>
       <span class="modal-title" style="flex:1;text-align:center">${escapeHtml(title)}</span>
       <button class="modal-close" data-close>×</button>
     </div>` + bodyHtml
  );
  const back = document.getElementById('settingsBack');
  if (back) back.addEventListener('click', () => openSettings('home'));
}

/* 设置主页：菜单入口 */
function settingsHomePage() {
  const pref = getThemePref();
  const themeName = ({ light: '极简白', dark: '暗夜墨', auto: '跟随系统' })[pref] || '跟随系统';
  const row = (nav, title, desc, val) => `
    <div class="settings-row" data-nav="${nav}">
      <div class="settings-row-main">
        <div class="settings-row-title">${title}</div>
        <div class="settings-row-desc">${desc}</div>
      </div>
      <div class="settings-row-val">${val ? escapeHtml(val) : ''}<span class="chev">›</span></div>
    </div>`;
  openModal(`
    <div class="modal-head"><span class="modal-title">设置</span><button class="modal-close" data-close>×</button></div>
    <div class="settings-menu">
      ${row('theme', '主题外观', '浅色 / 暗色 / 跟随系统', themeName)}
      ${row('ai', 'AI 记账', 'DeepSeek 对话式记账', '')}
      ${row('wxBill', '导入微信账单', '选择 CSV 文件，按交易单号去重', '')}
      ${row('recurring', '周期账单', '房租 / 订阅 / 还款等固定支出', '')}
      ${row('notify', '周期账单提醒', '到期弹通知提醒', '')}
      ${row('accounts', '账户管理', '现金 / 银行卡 / 微信 / 支付宝', '')}
      ${row('backup', '数据备份与恢复', '导出 / 导入 / 清空', '')}
      ${row('about', '关于应用', '版本号与说明', '')}
    </div>
    <div class="settings-foot">${escapeHtml(APP_NAME)} · 账本保存在本机，在线 AI 按需联网。</div>
  `);
  modalRoot.querySelectorAll('[data-nav]').forEach(el =>
    el.addEventListener('click', () => openSettings(el.dataset.nav))
  );
}

/* 子页：账户管理 */
function settingsRecurringPage() {
  settingsShell('周期账单', `
    <div class="settings-note" style="margin-top:0">记录房租、订阅、还款等固定支出；到期在「周期账单提醒」里弹通知。</div>
    <div id="recList">${renderRecurring()}</div>
  `);
  const recList = modalRoot.querySelector('#recList');
  if (recList) {
    recList.querySelectorAll('[data-rec-now]').forEach(el => el.addEventListener('click', () => { recurringToTx(el.dataset.recNow); settingsRecurringPage(); }));
    recList.querySelectorAll('[data-rec-del]').forEach(el => el.addEventListener('click', () => { delRecurring(el.dataset.recDel); settingsRecurringPage(); }));
  }
  const addRecBtn = modalRoot.querySelector('#addRecBtn');
  if (addRecBtn) addRecBtn.addEventListener('click', () => openRecurringForm());
}

function refreshAccountsUI() {
  render();
  if (activeTab === 'accounts') closeModal();
  else openSettings('accounts');
}

function settingsAccountsPage() {
  const accts = ledgerAccounts();
  settingsShell('账户管理', `
    <div class="settings-note" style="margin-top:0">给现金、银行卡、微信、支付宝分别建账户，记账时选择它，余额自动计算。</div>
    <div id="acctList">${accountsListHtml(accts)}</div>
    <button class="btn btn-primary btn-block" id="addAccountBtn" style="margin-top:12px">+ 添加账户</button>
    <button class="btn btn-ghost btn-block" id="addTransferBtn" style="margin-top:8px" ${activeAccounts().length < 2 ? 'disabled' : ''}>⇄ 账户间转账</button>
    <div class="settings-note">余额 = 期初余额 + 收入 − 支出 + 转入 − 转出。</div>
  `);
  modalRoot.querySelector('#addAccountBtn').addEventListener('click', () => openAccountForm());
  const tb = modalRoot.querySelector('#addTransferBtn');
  if (tb) tb.addEventListener('click', () => openTransferForm());
  modalRoot.querySelector('#acctList').addEventListener('click', (e) => {
    const flow=e.target.closest('[data-flow]');
    if(flow)return openAccountFlow(flow.dataset.flow);
    const ed = e.target.closest('[data-acct-edit]');
    if (ed) { openAccountForm(ed.dataset.acctEdit); return; }
    const sy = e.target.closest('[data-acct-sync]');
    if (sy) { reconcileAccount(sy.dataset.acctSync); return; }
    const toggle = e.target.closest('[data-acct-toggle]');
    if (toggle) return toggleAccount(toggle.dataset.acctToggle);
    const del = e.target.closest('[data-acct-del]');
    if (del) { confirmDeleteAccount(del.dataset.acctDel); return; }
  });
}

function accountsListHtml(accts) {
  if (!accts.length) {
    return `<div class="empty" style="padding:26px 10px"><div class="big">—</div><p>还没有账户</p><p style="font-size:13px;color:var(--muted)">添加现金 / 银行卡 / 微信 / 支付宝账户</p></div>`;
  }
  return accts.map(a => {
    const bal = accountBalance(a.id);
    return `<div class="acct-row" data-acct-row="${escapeHtml(a.id)}">
        <div class="acct-icon" style="background:${accountTypeColor(a.type)}">${escapeHtml((a.name || '?').slice(0, 1))}</div>
        <button type="button" class="acct-main account-link" data-flow="${escapeHtml(a.id)}">
          <div class="acct-name">${escapeHtml(a.name)} <span class="acct-type">${accountTypeLabel(a.type)}${a.inactive?' · 已停用':''}</span></div>
          <div class="acct-sub">余额 <b class="${bal < 0 ? 'neg' : ''}">¥${fmtMoney(bal)}</b>${a.note ? ' · ' + escapeHtml(a.note) : ''}</div>
        </button>
        <div class="acct-acts">
          <button class="btn-mini" data-acct-sync="${escapeHtml(a.id)}">对账</button>
          <button class="btn-mini" data-acct-edit="${escapeHtml(a.id)}">编辑</button>
          ${accountInUse(a.id) || a.inactive ? `<button class="btn-mini" data-acct-toggle="${escapeHtml(a.id)}">${a.inactive?'启用':'停用'}</button>` : ''}
          ${accountInUse(a.id) ? '' : `<button class="btn-mini danger" data-acct-del="${escapeHtml(a.id)}">删除</button>`}
        </div>
      </div>`;
  }).join('');
}

function openAccountForm(id, onSaved) {
  const old = id ? accountById(id) : null;
  const typeOpts = Object.keys(ACCOUNT_TYPES).map(k =>
    `<option value="${k}" ${old && old.type === k ? 'selected' : (old ? '' : (k === 'cash' ? 'selected' : ''))}>${ACCOUNT_TYPES[k]}</option>`).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">${old ? '编辑账户' : '添加账户'}</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group"><label class="form-label">账户名称</label>
      <input class="input" id="acctName" type="text" maxlength="20" placeholder="如 现金 / 招商银行卡 / 微信" value="${old ? escapeHtml(old.name) : ''}" /></div>
    <div class="form-group"><label class="form-label">类型</label>
      <select class="select" id="acctType">${typeOpts}</select></div>
    <div class="form-group"><label class="form-label">期初余额（元，可选）</label>
      <input class="input" id="acctInit" type="text" inputmode="decimal" placeholder="0" value="${old ? (old.init || 0) : '0'}" /></div>
    <div class="form-group"><label class="form-label">备注（可选）</label>
      <input class="input" id="acctNote" type="text" maxlength="30" value="${old ? escapeHtml(old.note || '') : ''}" /></div>
    <div class="row"><button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="saveAcct">保存</button></div>
  `);
  setTimeout(() => { try { const el = document.getElementById('acctName'); if (el && !old) el.focus(); } catch (e) {} }, 50);
  document.getElementById('saveAcct').addEventListener('click', async () => {
    const name = (document.getElementById('acctName').value || '').trim();
    const type = document.getElementById('acctType').value || 'cash';
    const initRaw = document.getElementById('acctInit').value.trim() || '0';
    const note = (document.getElementById('acctNote').value || '').trim();
    if (!name) { toast('请填写账户名称'); return; }
    const init = signedMoney(initRaw);
    if (!Number.isFinite(init)) return toast('请输入有效期初余额，最多两位小数');
    if (old) Object.assign(accountById(id), {name, type, init, note});
    else { (db.accounts = db.accounts || []).push({ id: uid(), ledgerId: db.currentLedger, name, type, init, note, createdAt: Date.now() }); }
    if (!await save()) return;
    toast(old ? '已保存' : '已添加账户');
    if (onSaved) { render(); onSaved(); }
    else refreshAccountsUI();
  });
}

function openTransferForm() {
  const accts = activeAccounts();
  if (accts.length < 2) return toast('至少需要两个可用账户');
  const opts = accountOptions(accts);
  openModal(`
    <div class="modal-head"><span class="modal-title">转账或还款</span><button class="modal-close" data-close>×</button></div>
    <div class="form-group"><label class="form-label">转出账户</label><select class="select" id="trFrom">${opts}</select></div>
    <div class="form-group"><label class="form-label">转入账户</label><select class="select" id="trTo">${opts}</select></div>
    <div class="form-group"><label class="form-label">金额（元）</label><input class="input" id="trAmount" type="text" inputmode="decimal" placeholder="0" /></div>
    <div class="row form-group">
      <div><label class="form-label">日期</label><input class="input" id="trDate" type="date" value="${todayStr()}" /></div>
      <div><label class="form-label">备注（可选）</label><input class="input" id="trNote" type="text" maxlength="30" /></div>
    </div>
    <div class="row"><button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="saveTransfer">保存</button></div>
  `);
  const toSel = document.getElementById('trTo');
  if (toSel && accts[1]) toSel.value = accts[1].id;
  document.getElementById('saveTransfer').addEventListener('click', async () => {
    const fromId = document.getElementById('trFrom').value;
    const toId = document.getElementById('trTo').value;
    const amt = readMoney(document.getElementById('trAmount').value);
    const date = document.getElementById('trDate').value || todayStr();
    const note = (document.getElementById('trNote').value || '').trim();
    if (![fromId,toId].every(key=>activeAccounts().some(a=>a.id===key))) return toast('请选择可用账户');
    if (fromId === toId) { toast('转出和转入不能是同一账户'); return; }
    if (!amt || amt <= 0) { toast('请输入有效金额'); return; }
    (db.transfers = db.transfers || []).push({ id: uid(), ledgerId: db.currentLedger, fromId, toId, kind:['credit','huabei'].includes(accountById(toId)?.type)?'repayment':'transfer', amount: Math.round(amt * 100) / 100, date, note, createdAt: Date.now() });
    if (!await save()) return false; refreshAccountsUI(); toast('已转账');
  });
}

function accountInUse(id) {
  return !!Number(accountById(id)?.init) || ledgerTx(db.currentLedger).some(t => t.accountId === id) ||
    db.transfers.some(t => t.ledgerId === db.currentLedger && (t.fromId === id || t.toId === id));
}

function toggleAccount(id) {
  const account = accountById(id);
  if (!account) return;
  const change = async () => {
    account.inactive = !account.inactive;
    if (!await save()) return;
    refreshAccountsUI();
    toast(account.inactive ? '已停用，余额和流水已保留' : '账户已启用');
  };
  if (account.inactive) return change();
  confirmModal({title:'停用账户', message:'停用「' + account.name + '」后，保留余额和历史流水，新记账和转账时隐藏。可以随时启用。', okText:'停用', onOk:change});
}

function confirmDeleteAccount(id) {
  const account = accountById(id);
  if (!account) return;
  if (accountInUse(id)) return toast('账户已有余额或流水，可选择停用');
  confirmModal({title:'删除空账户', message:'确定删除「' + account.name + '」？', okText:'删除', danger:true,
    onOk:() => deleteAccount(id)});
}

async function deleteAccount(id) {
  if (accountInUse(id) || !accountById(id)) return false;
  db.accounts = db.accounts.filter(a => a.ledgerId !== db.currentLedger || a.id !== id);
  if (!await save()) return false;
  refreshAccountsUI();
  toast('已删除空账户');
}

function signedMoney(value) {
  const raw = value.trim();
  return raw.startsWith('-') ? -readMoney(raw.slice(1)) : readMoney(raw);
}

/* 对账：用真实现有余额校正账户（只调整期初基准 init，不产生收支流水，不影响统计） */
function reconcileAccount(id) {
  const a = accountById(id);
  if (!a) return;
  const cur = accountBalance(id);
  openModal(`
    <div class="modal-head"><span class="modal-title">更新余额 · 对账</span><button class="modal-close" data-close>×</button></div>
    <div style="font-size:13px;color:var(--muted);line-height:1.7;margin:0 0 10px">账户「${escapeHtml(a.name)}」当前账面余额 ¥${fmtMoney(cur)}。填入微信 / 银行卡里的真实现有余额，App 会自动校正（只调整期初基准，不影响收支统计）。</div>
    <div class="form-group"><label class="form-label">真实余额（元）</label><input class="input" id="reconInput" type="text" inputmode="decimal" value="${cur}" /></div>
    <div class="row"><button class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" id="reconOk">对账</button></div>
  `);
  setTimeout(() => { try { const el = document.getElementById('reconInput'); el.focus(); el.select(); } catch (e) {} }, 50);
  document.getElementById('reconOk').addEventListener('click', async () => {
    const target = signedMoney(document.getElementById('reconInput').value);
    if (!isFinite(target)) { toast('请输入有效数字'); return; }
    const delta = Math.round((target - cur) * 100) / 100;
    const current = accountById(id);
    current.init = money((Number(current.init) || 0) + delta);
    current.reconciledAt = Date.now();
    if (!await save()) return false; refreshAccountsUI(); toast('已对账，余额 ¥' + fmtMoney(target));
  });
}

/* 子页：主题外观 */
function settingsThemePage() {
  const pref = getThemePref();
  const themeOpt = (val, name, desc) => `
    <div class="theme-opt ${pref === val ? 'active' : ''}" data-theme-val="${val}">
      <div class="theme-swatch ${val}"></div>
      <div class="theme-info"><div class="theme-name">${name}</div><div class="theme-desc">${desc}</div></div>
      <div class="theme-check">${pref === val ? '✓' : ''}</div>
    </div>`;
  settingsShell('主题外观', `
    <div class="theme-list" id="themeList">
      ${themeOpt('light', '极简白', '白底绿点缀，干净清爽')}
      ${themeOpt('dark', '暗夜墨', '深灰蓝点缀，夜间护眼')}
      ${themeOpt('auto', '跟随系统', '自动随系统切换')}
    </div>
    <div class="settings-note">选择后立即生效，并记住你的偏好。</div>
  `);
  document.getElementById('themeList').addEventListener('click', (e) => {
    const opt = e.target.closest('[data-theme-val]');
    if (!opt) return;
    const val = opt.dataset.themeVal;
    setThemePref(val);
    modalRoot.querySelectorAll('.theme-opt').forEach(el => {
      const on = el.dataset.themeVal === val;
      el.classList.toggle('active', on);
      el.querySelector('.theme-check').textContent = on ? '✓' : '';
    });
    toast('主题已切换');
  });
}

/* 子页：AI 记账（DeepSeek） */
function settingsAIPage() {
  settingsShell('AI 记账（DeepSeek）', `
    <div class="card" style="margin-bottom:12px">
      <label class="form-label">DeepSeek API Key</label>
      <input class="input" id="aiKeyInput" type="password" placeholder="sk-..." value="${escapeHtml(getAIKey())}" autocomplete="off" />
      <div style="font-size:12px;color:var(--muted);margin-top:8px;line-height:1.6">
        Key 只保存在你本机浏览器，不会上传到其他服务器。在
        <span style="color:var(--green)">platform.deepseek.com</span> 获取。
      </div>
      <div class="form-label" style="margin-top:12px">模型</div>
      <select class="select" id="aiModelInput">
        <option value="deepseek-chat" ${getAIModel() === 'deepseek-chat' ? 'selected' : ''}>deepseek-chat（通用，推荐）</option>
        <option value="deepseek-reasoner" ${getAIModel() === 'deepseek-reasoner' ? 'selected' : ''}>deepseek-reasoner（推理更强，较慢）</option>
      </select>
      <button class="btn btn-ghost btn-block" id="aiFetchModelsBtn" style="margin-top:8px;font-size:13px">自动识别可用模型</button>
      <div id="aiModelHint" style="font-size:12px;color:var(--muted);margin-top:6px;line-height:1.6"></div>
    </div>
  `);
  const saveAI = () => {
    const k = (document.getElementById('aiKeyInput').value || '').trim();
    const m = document.getElementById('aiModelInput').value;
    setAIKey(k);
    setAIModel(m);
    toast(k ? 'AI 设置已保存' : '已清空 Key');
  };
  document.getElementById('aiKeyInput').addEventListener('change', saveAI);
  document.getElementById('aiModelInput').addEventListener('change', saveAI);
  const fetchModelsBtn = document.getElementById('aiFetchModelsBtn');
  if (fetchModelsBtn) fetchModelsBtn.addEventListener('click', async () => {
    const k = (document.getElementById('aiKeyInput').value || '').trim() || getAIKey();
    const hint = document.getElementById('aiModelHint');
    if (!k) { if (hint) hint.textContent = '请先填写 API Key'; return; }
    if (hint) hint.textContent = '正在识别…';
    fetchModelsBtn.disabled = true;
    try {
      const list = await fetchDeepSeekModels(k);
      const sel = document.getElementById('aiModelInput');
      if (!list.length) { if (hint) hint.textContent = '未获取到模型列表，可继续手动选择'; return; }
      const cur = sel.value;
      sel.innerHTML = list.map(id => `<option value="${escapeHtml(id)}" ${id === cur ? 'selected' : ''}>${escapeHtml(id)}</option>`).join('');
      if (!list.includes(cur)) { sel.value = list[0]; }
      setAIModel(sel.value);
      if (hint) hint.textContent = '已识别到 ' + list.length + ' 个可用模型：' + list.join('、');
    } catch (e) {
      if (hint) hint.textContent = '识别失败：' + (e.message || e);
    } finally { fetchModelsBtn.disabled = false; }
  });
}

function settingsWxBillPage() {
  settingsShell('导入微信账单', `
    <div class="card">
      <p class="settings-note">在微信钱包的账单中下载个人对账文件，选择 CSV 导入当前账本。导入前可查看收支笔数和未匹配账户数。</p>
      <button class="btn btn-primary btn-block mt8" id="wxBillBtn">选择微信账单文件</button>
      <input type="file" id="wxBillFile" accept=".csv,text/csv,text/plain" class="hidden" />
    </div>`);
  const file=document.getElementById('wxBillFile');
  document.getElementById('wxBillBtn').onclick=()=>file.click();
  file.onchange=async()=>{
    const selected=file.files[0];
    if(!selected)return;
    file.value='';
    try {handleWxBillText(await selected.text(),selected.name);}
    catch {toast('读取微信账单失败，请重新选择 CSV 文件');}
  };
}

/* ===== 微信账单（CSV）导入核对 ===== */
function splitCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else {
      if (ch === '"') q = true;
      else if (ch === ',') { out.push(cur); cur = ''; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseWxBillCsv(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  let hi = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('交易时间') >= 0 && lines[i].indexOf('收/支') >= 0) { hi = i; break; }
  }
  if (hi < 0) throw new Error('没找到账单表头（需含“交易时间”“收/支”等列）');
  const header = splitCsvLine(lines[hi]).map(h => h.replace(/\s/g, ''));
  const idx = (name) => header.findIndex(h => h.indexOf(name) >= 0);
  const iTime = idx('交易时间'), iAmt = idx('金额'), iDir = idx('收/支');
  const iStatus = idx('当前状态'), iNo = idx('交易单号'), iOpp = idx('交易对方'), iProd = idx('商品'), iPay = idx('支付方式');
  if (iTime < 0 || iAmt < 0 || iDir < 0) throw new Error('账单缺少必要列（交易时间 / 金额 / 收/支）');
  const rows = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln || !ln.trim()) continue;
    const c = splitCsvLine(ln);
    if (c.length < 3) continue;
    const t = (c[iTime] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}/.test(t)) continue;
    const dir = (c[iDir] || '').trim();
    if (dir !== '收入' && dir !== '支出') continue;
    const amount = Number((c[iAmt] || '').replace(/[¥￥,\s]/g, ''));
    if (!isFinite(amount) || amount <= 0) continue;
    const status = (c[iStatus] || '').trim();
    if (status && status.indexOf('已全额退款') >= 0) continue;
    rows.push({
      date: t.slice(0, 10), time:t, dir, amount, status,
      extId: (c[iNo] || '').trim(),
      opp: (c[iOpp] || '').trim(),
      prod: (c[iProd] || '').trim(),
      pay: (c[iPay] || '').trim()
    });
  }
  return rows;
}

function handleWxBillText(text, fname) {
  let rows;
  try { rows = parseWxBillCsv(text); } catch (e) { toast('解析失败：' + e.message); return; }
  if (!rows.length) { toast('账单里没有可导入的收支记录'); return; }
  const lid = db.currentLedger;
  const seenExt = new Set([...ledgerTx(lid),...(currentLedger().pendingPayments||[])]
    .flatMap(t=>[t.extId,t.eventId?.replace(/^wechat:/,'')]).filter(Boolean));
  const fresh=[]; let dup=0;
  const repeats=new Map();
  for(const r of rows){
    if(!r.extId) {
      const key=JSON.stringify([r.time,r.dir,r.amount,r.opp,r.prod,r.pay]);
      const index=(repeats.get(key)||0)+1;
      repeats.set(key,index);
      r.extId='csv:'+key+':'+index;
    }
    if(seenExt.has(r.extId)){dup++;continue;}
    r.accountId=paymentAccount({channel:'wechat',source:r.pay});
    fresh.push(r);
    seenExt.add(r.extId);
  }
  if (!fresh.length) { toast('全部 ' + rows.length + ' 笔都已存在，无需导入'); return; }
  const expN = fresh.filter(r => r.dir === '支出').length;
  const incN = fresh.filter(r => r.dir === '收入').length;
  const unbound=fresh.filter(r=>!r.accountId).length;
  confirmModal({
    title: '导入微信账单',
    message: '共解析 ' + rows.length + ' 笔，可导入 ' + fresh.length + ' 笔（支出 ' + expN + ' / 收入 ' + incN + '），跳过疑似重复 ' + dup + ' 笔。按支付方式匹配账户，' + unbound + ' 笔未匹配，将不关联账户。请核对是否已手动记过。',
    okText: '导入',
    onOk: async () => {
      let n = 0;
      fresh.forEach(r => {
        const isExp = r.dir === '支出';
        db.transactions.push({
          id: uid(), ledgerId: lid,
          type: isExp ? 'expense' : 'income',
          categoryId: isExp ? classifyPayment(r.prod+' '+r.opp)||'other_e' : 'other_i', channel:'wechat',
          amount: Math.round(r.amount * 100) / 100,
          note: sanitizeWxNote(r.prod || r.opp || '微信'),
          date: r.date,
          accountId: r.accountId || null,
          extId: r.extId || undefined,
          createdAt: Date.now()
        });
        n++;
      });
      if (!await save()) return false; render(); toast('已导入 ' + n + ' 笔微信账单');
    }
  });
}

/* 子页：周期账单提醒 */
function settingsNotifyPage() {
  settingsShell('周期账单提醒', '<div id="recurringNotifySection"></div>');
  fillRecurringNotifySection();
}

/* ── 周期账单到期提醒（安卓原生通知 / 浏览器 Web 通知，全平台） ── */
function fillRecurringNotifySection() {
  if (Platform.ios) return Platform.reminderSettings();
  const sec = document.getElementById('recurringNotifySection');
  if (!sec) return;
  if (isNativeApp() && Platform.bridge.getRecurringNotifyEnabled) {
    let on = true;
    try { on = !!Platform.bridge.getRecurringNotifyEnabled(); } catch (e) {}
    sec.innerHTML = `
      <div class="card" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div style="font-size:14px;line-height:1.6">
            周期账单到期当天，弹系统通知提醒你（如房租、订阅）。<br>
            <span style="color:var(--muted);font-size:12.5px">每天 09:00 自动检查，App 关闭也能提醒。不联网。</span>
          </div>
          <label class="switch"><input type="checkbox" id="recNotifySwitch" ${on ? 'checked' : ''}><span class="slider"></span></label>
        </div>
      </div>`;
    const sw = document.getElementById('recNotifySwitch');
    if (sw) sw.addEventListener('change', async () => {
      try {
        if(sw.checked && (await Platform.plugins.LocalNotifications.requestPermissions()).display!=='granted'){
          sw.checked=false;
          Platform.bridge.setRecurringNotifyEnabled(false);
          return toast('请在系统设置里允许发送周期提醒');
        }
        Platform.bridge.setRecurringNotifyEnabled(sw.checked);
        toast(sw.checked ? '已开启到期提醒' : '已关闭到期提醒');
      } catch {sw.checked=!sw.checked;toast('无法设置提醒');}
    });
  } else {
    const perm = webNotifPermission();
    let statusLine;
    if (!webNotifSupported()) {
      statusLine = '<b style="color:var(--muted)">当前浏览器不支持通知</b>';
    } else if (perm === 'granted') {
      statusLine = '<b style="color:var(--green)">已允许通知</b>';
    } else if (perm === 'denied') {
      statusLine = '<b style="color:var(--red)">通知已被拒绝</b>（请在浏览器/系统设置里重新允许）';
    } else {
      statusLine = '<b style="color:var(--muted)">尚未授权通知</b>';
    }
    const btnLabel = perm === 'granted' ? '发送测试提醒' : '允许通知提醒';
    sec.innerHTML = `
      <div class="card" style="margin-bottom:12px">
        <div style="font-size:14px;line-height:1.6">
          周期账单到期时，弹通知提醒你（如房租、订阅）。<br>
          <span style="color:var(--muted);font-size:12.5px">打开 App 时自动检查到期并提醒。不联网。</span>
        </div>
        <div style="margin-top:10px;font-size:13px">当前状态：${statusLine}</div>
        <button class="btn btn-primary btn-block" id="recNotifBtn" style="margin-top:10px" ${(!webNotifSupported()) ? 'disabled' : ''}>${btnLabel}</button>
      </div>`;
    const btn = document.getElementById('recNotifBtn');
    if (btn) btn.addEventListener('click', async () => {
      if (webNotifPermission() !== 'granted') {
        const r = await requestWebNotifPermission();
        if (r === 'granted') { toast('已允许通知'); fillRecurringNotifySection(); }
        else { toast('未获得通知权限，请在设置里允许'); }
      } else {
        const n = checkRecurringWebNotify({ force: true });
        if (n > 0) toast('已发送提醒（共' + n + '笔到期）');
        else {
          try {
            if (navigator.serviceWorker && navigator.serviceWorker.ready) {
              navigator.serviceWorker.ready.then(reg => reg.showNotification('周期提醒测试', { body: '通知工作正常', tag: 'test', icon: 'assets/icons/icon-192.png' }));
            } else if (webNotifSupported()) {
              new Notification('周期提醒测试', { body: '通知工作正常', icon: 'assets/icons/icon-192.png' });
            }
            toast('已发送测试通知');
          } catch (e) { toast('通知失败：' + e.message); }
        }
      }
    });
  }
}

/* 子页：数据备份与恢复 */
function settingsBackupPage() {
  settingsShell('数据备份与恢复', `
    <div class="card" style="margin-bottom:12px">
      <div style="font-size:14px;color:var(--muted);line-height:1.7">
        数据全部保存在本机，建议定期导出备份。换设备请用「导出 / 导入」迁移。
      </div>
      <div id="storageInfo" style="margin-top:10px;font-size:13px;color:var(--muted);line-height:1.7"></div>
    </div>
    <button class="btn btn-primary btn-block mb16" id="historyBtn">每日快照与恢复</button>
    <button class="btn btn-ghost btn-block mb16" id="exportBtn">导出当前账本备份（.json 文件）</button>
    <button class="btn btn-ghost btn-block mb16" id="importBtn">导入账本备份（合并 / 覆盖当前账本）</button>
    <button class="btn btn-danger btn-block" id="clearBtn">清空当前账本数据</button>
    <input type="file" id="importFile" accept=".json,application/json,text/plain" class="hidden" />
  `);
  fillStorageInfo();
  document.querySelector("#historyBtn").onclick = showHistory;
  document.getElementById('exportBtn').addEventListener('click', () => {
    const backup = buildBackup();
    const json = JSON.stringify(backup, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    saveBlobAs(blob, backupFileName(), 'application/json');
  });
  document.getElementById('importBtn').addEventListener('click', () => {
    if (Platform.android && Platform.bridge.pickBackupFile) {
      try { Platform.bridge.pickBackupFile(); } catch (err) { document.getElementById('importFile').click(); }
      return;
    }
    document.getElementById('importFile').click();
  });
  window.onNativeBackupText = handleImportedText;
  document.getElementById('importFile').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    e.target.value = '';
    const reader = new FileReader();
    reader.onload = () => handleImportedText(String(reader.result), f.name);
    reader.readAsText(f);
  });
  document.getElementById('clearBtn').addEventListener('click', () => {
    const led = db.ledgers.find(l => l.id === db.currentLedger);
    const ledName = led ? led.name : '当前账本';
    openModal(`
      <div class="modal-head"><span class="modal-title">清空当前账本</span><button class="modal-close" data-close>×</button></div>
      <div style="font-size:14px;line-height:1.7;color:var(--text);margin:6px 0 12px">
        将清空账本「<b>${escapeHtml(ledName)}</b>」的全部记录、预算、生活费周期、攒钱目标和周期账单。<br>
        <b style="color:var(--red)">此操作不可恢复！</b>其他账本不受影响。建议先导出备份。
      </div>
      <div class="form-field">
        <label class="form-label">请输入「确认删除」四个字以继续</label>
        <input id="__clearInput" class="input" type="text" placeholder="确认删除" autocomplete="off" />
        <div id="__clearErr" style="color:var(--red);font-size:12.5px;margin-top:6px;display:none">请输入「确认删除」才能清空</div>
      </div>
      <div class="row mt8">
        <button class="btn btn-ghost" data-close>取消</button>
        <button class="btn btn-danger" id="__clearOk">确认清空</button>
      </div>
    `);
    const inp = document.getElementById('__clearInput');
    const err = document.getElementById('__clearErr');
    setTimeout(() => { try { inp.focus(); } catch (e) {} }, 50);
    document.getElementById('__clearOk').addEventListener('click', async () => {
      if ((inp.value || '').trim() !== '确认删除') {
        if (err) err.style.display = 'block';
        try { inp.focus(); } catch (e) {}
        return;
      }
      const target = db.currentLedger;
      clearCurrentLedger();
      if (!await save()) return false;
      forgetLedgerDrafts(target); closeModal(); switchTab('home'); toast('已清空当前账本');
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); document.getElementById('__clearOk').click(); }
    });
  });
}

/* 存储用量提示 */
function fillStorageInfo() {
  const latest = BookStore.snapshots().find(x => x.key.startsWith('backup:day:'));
  const time = latest ? new Date(latest.at).toLocaleString() : '尚未完成';
  document.querySelector('#storageInfo').textContent = `${BookStore.medium} · ${db.transactions.length} 笔记录 · 最近备份 ${time} ${BookStore.warning}`;
}

/* 统一处理「读到的备份文本」：解析 + 预览 + 合并/覆盖（顶层，供原生/网页共用） */
function handleImportedText(text, fileName) {
  let imported;
  try {
    imported = normalizeImported(JSON.parse(text));
  } catch (err) {
    toast('导入失败：' + err.message);
    return;
  }
  const sum = dbSummary(imported);
  const inLedgerName = imported.ledgers.length === 1 ? imported.ledgers[0].name : imported.ledgers.length + ' 个账本';
  const choices = imported.ledgers.map(l => `<option value="${escapeHtml(l.id)}" ${l.id === imported.currentLedger ? 'selected' : ''}>${escapeHtml(l.name)} · ${imported.transactions.filter(t=>t.ledgerId===l.id).length} 笔</option>`).join('');
  openModal(`
    <div class="modal-head"><span class="modal-title">导入账本备份</span><button class="modal-close" data-close>×</button></div>
    <div class="card" style="margin-bottom:12px">
      <div style="font-size:14px;line-height:1.8">
        文件：<b style="word-break:break-all">${escapeHtml(fileName || '')}</b><br>
        账本：<b>${escapeHtml(inLedgerName)}</b> · 交易 <b>${sum.transactions}</b> 笔<br>
        <span style="color:var(--muted);font-size:12.5px">生活费周期 ${sum.allowancePeriods} · 攒钱目标 ${sum.savingsGoals} · 周期账单 ${sum.recurring} · 好物账 ${sum.assets} · 账户 ${sum.accounts} · 转账 ${sum.transfers}</span>
      </div>
    </div>
    <div style="font-size:13px;color:var(--muted);line-height:1.7;margin-bottom:12px">
      <b style="color:var(--text)">合并</b>：将文件中的账本分别新增，保留原账本。<br>
      <b style="color:var(--red)">覆盖</b>：使用所选账本替换<b>当前账本</b>，其余账本保持不变。
      ${imported.ledgers.length > 1 ? `<label class="form-label mt8" for="importLedger">覆盖时使用哪个账本</label><select class="select" id="importLedger">${choices}</select>` : ''}
    </div>
    <div class="row">
      <button class="btn btn-ghost" id="importMergeBtn">合并为新增账本</button>
      <button class="btn btn-danger" id="importReplaceBtn">覆盖当前账本</button>
    </div>
  `);
  document.getElementById('importMergeBtn').addEventListener('click', async () => {
    const r = mergeDB(imported);
    if (!await save()) return false; closeModal(); switchTab('home');
    toast(`已合并：+${r.added.ledgers} 账本 / +${r.added.transactions} 笔`);
  });
  document.getElementById('importReplaceBtn').addEventListener('click', () => {
    const selected = currentLedgerSlice(imported, document.getElementById('importLedger')?.value || imported.currentLedger);
    const target = currentLedger();
    confirmModal({
      title: '覆盖当前账本',
      message: '用「'+selected.ledgers[0].name+'」的 '+selected.transactions.length+' 笔收支和 '+selected.transfers.length+' 笔转账替换「'+target.name+'」？会先保留恢复前快照，其他账本不变。',
      okText: '覆盖',
      danger: true,
      onOk: async () => {
        if (!await restoreLedger(selected, target.id)) return;
        closeModal(); switchTab('home'); toast('已覆盖导入');
      }
    });
  });
}
window.onNativeBackupText = handleImportedText;

/* 子页：关于应用 */
function settingsAboutPage() {
  settingsShell('关于应用', `
    <div class="card" style="text-align:center;padding:26px 18px">
      <img src="assets/icons/icon-192.png" alt="${escapeHtml(APP_NAME)}" style="width:64px;height:64px;border-radius:16px;object-fit:cover;box-shadow:0 4px 14px rgba(0,0,0,.12)" />
      <div style="font-size:20px;font-weight:800;margin-top:10px">${escapeHtml(APP_NAME)}</div>
      <div class="settings-note" style="margin-top:6px">记好每一笔，月月有余</div>
      <div style="font-size:12.5px;color:var(--muted);margin-top:4px">版本 ${APP_VERSION}</div>
      <div style="font-size:13.5px;color:var(--text);line-height:1.85;margin-top:16px;text-align:left">
        一款简洁的手机记账工具：支持多账本、预算、生活费周期、周期账单、收支统计与好物账（日均成本）。<br>
        账本保存在本机。检查更新只获取公开版本信息。使用在线 AI 时，相关内容会发给 DeepSeek。
      </div>
    </div>
    <button class="btn btn-primary btn-block" id="updatesBtn">版本更新</button>
    <div class="settings-note" style="text-align:center">隐私优先 · 本地账本</div>
  `);
  document.querySelector("#updatesBtn").onclick = Updates.page;
}

/* ===================== AI 记账（DeepSeek 对话） ===================== */
/* 设计：核心方法 aiHandleMessage(text, meta) 同时被 App 内聊天窗口和微信网关对接层复用。
   网关只需 POST 文本到本方法的等价接口（见 ai-gateway.md），即可接入 wxbot/wechaty。 */

const AI_KEY = 'moneybook.ai.key';
const AI_MODEL = 'moneybook.ai.model';
const AI_CHAT_KEY = 'moneybook.ai.chat'; // 聊天记录 (per ledger)
const DS_ENDPOINT = 'https://api.deepseek.com/chat/completions';

function getAIKey() { try { return localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } }
function setAIKey(k) { try { localStorage.setItem(AI_KEY, k || ''); } catch (e) {} }
function getAIModel() { try { return localStorage.getItem(AI_MODEL) || 'deepseek-chat'; } catch (e) { return 'deepseek-chat'; } }
function setAIModel(m) { try { localStorage.setItem(AI_MODEL, m || 'deepseek-chat'); } catch (e) {} }

// 聊天记录（按账本分开）
function aiChatHistory() {
  try {
    const all = JSON.parse(localStorage.getItem(AI_CHAT_KEY) || '{}');
    return all[db.currentLedger] || [];
  } catch (e) { return []; }
}
function aiChatPush(msg) {
  try {
    const all = JSON.parse(localStorage.getItem(AI_CHAT_KEY) || '{}');
    const arr = all[db.currentLedger] || [];
    arr.push({ id: uid(), ts: Date.now(), ...msg });
    all[db.currentLedger] = arr.slice(-200); // 最多保留200条
    localStorage.setItem(AI_CHAT_KEY, JSON.stringify(all));
    return arr[arr.length - 1];
  } catch (e) { return null; }
}
function aiChatUpdate(msgId, patch) {
  try {
    const all = JSON.parse(localStorage.getItem(AI_CHAT_KEY) || '{}');
    const arr = all[db.currentLedger] || [];
    const m = arr.find(x => x.id === msgId);
    if (m) Object.assign(m, patch);
    localStorage.setItem(AI_CHAT_KEY, JSON.stringify(all));
  } catch (e) {}
}

// 分类清单文本，供 prompt 使用
function aiCategoryPrompt() {
  const e = CATEGORIES.expense.map(c => `${c.id}(${c.name})`).join('、');
  const i = CATEGORIES.income.map(c => `${c.id}(${c.name})`).join('、');
  return `支出分类：${e}\n收入分类：${i}`;
}

function aiSystemPrompt() {
  return `你是一个中文记账助手。用户会用自然语言告诉你要记的账，请从中提取结构化信息。
今天是 ${todayStr()}。
${aiCategoryPrompt()}

你必须只输出一个 JSON 对象，不要输出任何其它文字、解释或 markdown 代码块。JSON 结构如下：
{
  "action": "add" | "query" | "chat",
  "reply": "给用户的简短中文回复",
  "transactions": [
    { "type": "expense"|"income", "categoryId": "上面分类的id", "amount": 数字, "note": "简短备注", "date": "YYYY-MM-DD，默认今天" }
  ]
}

规则：
- 用户说花了/买了/支出 → expense；收到/发了/收入/工资 → income。
- amount 只填正数。
- categoryId 必须是上面列出的 id 之一，拿不准就 expense 用 other_e、income 用 other_i。
- 一句话里有多个账目就放多个 transactions。
- 用户问“这个月花了多少”等统计问题 → action="query"，reply 里给出你能判断的说明（App 会补充真实统计）。
- 只是闲聊或无法识别 → action="chat"，transactions 为空。
- date 若用户说“昨天”等相对时间，换算成具体日期。`;
}

// 轻量探测：能否真正连上 DeepSeek（用于聊天页在线状态灯）。
// 用 /models 接口（GET，轻量），成功返回 true。
async function aiPingOnline() {
  const key = getAIKey();
  if (!key) return false;
  const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const resp = await fetch('https://api.deepseek.com/models', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + key },
      signal: controller ? controller.signal : undefined
    });
    return !!resp.ok;
  } catch (e) {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 查询该 Key 账户下可用的模型列表（DeepSeek /models 接口）
async function fetchDeepSeekModels(key) {
  const resp = await fetch('https://api.deepseek.com/models', {
    method: 'GET',
    headers: { 'Authorization': 'Bearer ' + key }
  });
  if (!resp.ok) {
    if (resp.status === 401) throw new Error('API Key 无效或已过期');
    if (resp.status === 402) throw new Error('账户余额不足');
    throw new Error('接口错误 ' + resp.status);
  }
  const data = await resp.json();
  const arr = (data && data.data) || [];
  return arr.map(m => m && m.id).filter(id => !!id);
}

// 调用 DeepSeek（OpenAI 兼容）
async function callDeepSeek(messages) {
  const key = getAIKey();
  if (!key) throw new Error('未配置 DeepSeek API Key，请到 设置 → AI 记账 填写');
  // 网络请求兜底超时：20 秒没响应就明确报错（避免页面一直转圈）
  const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 20000) : null;
  let resp;
  try {
    resp = await fetch(DS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: getAIModel(),
        messages,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        stream: false
      }),
      signal: controller ? controller.signal : undefined
    });
  } catch (netErr) {
    if (timer) clearTimeout(timer);
    if (netErr && netErr.name === 'AbortError') throw new Error('请求超时（20秒无响应），请检查网络后重试');
    throw new Error('网络请求失败：' + (netErr && netErr.message ? netErr.message : '无法连接 DeepSeek'));
  }
  if (timer) clearTimeout(timer);
  if (!resp.ok) {
    let detail = '';
    try { const j = await resp.json(); detail = j.error && j.error.message ? j.error.message : JSON.stringify(j); }
    catch (e) { detail = await resp.text().catch(() => ''); }
    if (resp.status === 401) throw new Error('API Key 无效或已过期');
    if (resp.status === 402) throw new Error('账户余额不足');
    if (resp.status === 429) throw new Error('请求太频繁或额度受限（429），请稍后再试');
    throw new Error('接口错误 ' + resp.status + '：' + detail);
  }
  const data = await resp.json();
  return data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
}

// 从模型输出里稳健地抠出 JSON 对象
function aiParseJSON(text) {
  if (!text) return null;
  let s = String(text).trim();
  // 去掉 ```json ``` 包裹
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try { return JSON.parse(s); } catch (e) {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) {}
  }
  return null;
}

// 将解析结果里的 transactions 规范化（校验分类、金额、日期）
function aiNormalizeTx(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw) continue;
    const type = raw.type === 'income' ? 'income' : 'expense';
    let categoryId = raw.categoryId;
    const map = type === 'income' ? INCOME_MAP : EXPENSE_MAP;
    if (!map[categoryId]) categoryId = type === 'income' ? 'other_i' : 'other_e';
    const amount = Math.abs(Number(raw.amount) || 0);
    if (!amount) continue;
    let date = raw.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) date = todayStr();
    out.push({ type, categoryId, amount: Math.round(amount * 100) / 100, note: (raw.note || '').toString().slice(0, 50), date });
  }
  return out;
}

// 本月统计文本（供查询回复）
function aiMonthStats() {
  const m = todayStr().slice(0, 7);
  const txs = ledgerTx(db.currentLedger).filter(t => monthOf(t.date) === m);
  let income = 0, expense = 0;
  const byCat = Object.create(null);
  txs.forEach(t => {
    if (t.type === 'income') income += t.amount;
    else { expense += t.amount; groupSpending(byCat, t); }
  });
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([id, v]) => `${getCat('expense', id).name} ¥${fmtMoney(v)}`).join('、');
  let s = `本月支出 ¥${fmtMoney(expense)}，收入 ¥${fmtMoney(income)}，结余 ¥${fmtMoney(income - expense)}。`;
  if (top) s += ` 支出最多：${top}。`;
  return s;
}

/* 本地关键词记账兜底：不依赖 AI/网络，直接从自然语言里抠出「描述 + 金额」的多笔账目。
 * 适用于无 Key / 断网 / 模型异常时，保证「说话记账」永远能用。
 * 返回 {action:'add', transactions:[...]} 或 null（判断为闲聊/查询时返回 null）。
 */
function aiLocalParse(text) {
  if (!text) return null;
  let s = String(text).trim();
  // 明显的统计/查询语句 → 不当作记账
  if (/(花了多少|花了多少钱|还剩|剩多少|余额|统计|总共花|一共花|这个月|本月花|上个月花)/.test(s)) return null;

  // 收入判断（工资/收入/到账/收到/发了）
  const isIncome = /(工资|收入|到账|收到|发了|奖金|报销|退款)/.test(s);

  // 先找出所有「数字 + 可选货币单位」，并记录是否带货币词
  const matches = [];
  const re = /([0-9]+(?:\.[0-9]{1,2})?)\s*(块钱|块|元|圆|￥|¥|rmb)?/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const num = parseFloat(m[1]);
    if (!isFinite(num) || num <= 0) continue;
    matches.push({ amount: num, start: m.index, end: m.index + m[0].length, unit: !!m[2] });
  }
  if (!matches.length) return null;
  // 过滤出「像钱」的数字：
  //   - 若句中出现了货币单位（元/块/￥/¥/rmb）→ 接受全部数字（多种金额混合时，没带单位的也算，如“衣服199，鞋300块”）
  //   - 否则：单个数字直接接受（如“午饭 35”）；多个数字接受全部
  const anyUnit = matches.some(x => x.unit);
  let use;
  if (anyUnit) {
    use = matches;
  } else if (matches.every(x => x.amount >= 1000)) {
    use = matches;
  } else {
    use = matches;
  }

  const txs = [];
  const CAT_RULES = [
    { id: 'food', re: /饭|早餐|早饭|午餐|午饭|晚餐|晚饭|夜宵|饼|面|菜|吃|喝|奶茶|咖啡|外卖|食堂|水果|零食|烧烤|火锅|餐/ },
    { id: 'transport', re: /打车|公交|地铁|高铁|火车|机票|油|加油|停车|滴滴|出租|车费/ },
    { id: 'shopping', re: /超市|购物|衣服|鞋|淘宝|京东|日用品|买/ },
    { id: 'home', re: /房租|水费|电费|物业|燃气/ },
    { id: 'medical', re: /药|医院|看病|挂号/ },
    { id: 'edu', re: /书|学费|课|培训|考试/ },
    { id: 'fun', re: /电影|游戏|玩|KTV|娱乐|门票/ },
    { id: 'social', re: /红包|礼|请客|聚会|份子/ }
  ];

  for (let i = 0; i < use.length; i++) {
    const cur = use[i];
    const prevEnd = i === 0 ? 0 : use[i - 1].end;
    let desc = s.slice(prevEnd, cur.start);
    // 去掉标点、连接词、货币词残留前缀
    desc = desc.replace(/[，,。.;；、\s]+/g, '')
      .replace(/^(块钱|块|元|圆)/, '')
      .replace(/(块钱|块|元|圆)$/, '')
      .replace(/^(还|又|然后|以及|和|加|花了|花|用了|买了|买|一共|总共|今天|昨天|早上|中午|晚上|上午|下午)+/, '');
    // 若描述为空，用全文辅助
    let note = desc || s.slice(0, cur.start).replace(/[，,。.;；、\s]+/g, '').slice(-10) || '记账';
    note = note.replace(/(块钱|块|元|圆)/g, '');
    let categoryId = isIncome ? 'other_i' : 'other_e';
    if (!isIncome) {
      for (const rule of CAT_RULES) { if (rule.re.test(desc + ' ' + note)) { categoryId = expenseId(rule.id); break; } }
    }
    txs.push({
      type: isIncome ? 'income' : 'expense',
      categoryId,
      amount: Math.round(cur.amount * 100) / 100,
      note: (note || '记账').slice(0, 50),
      date: todayStr()
    });
  }
  if (!txs.length) return null;
  return { action: 'add', transactions: txs, _local: true };
}

/* 核心：处理一条用户消息，返回给用户的回复文本。
   meta: { source: 'app'|'wechat', openId? } — 网关调用时可传 wechat。 */
async function aiHandleMessage(text, meta) {
  meta = meta || { source: 'app' };
  // 本地兜底解析（无 Key / 断网 / 模型异常时也能记账）
  const tryLocal = () => {
    const local = aiLocalParse(text);
    if (local && local.transactions && local.transactions.length) {
      const n = local.transactions.length;
      const lines = local.transactions.map(t => `${getCat(t.type, t.categoryId).name} ¥${fmtMoney(t.amount)}${t.note && t.note !== '记账' ? '（' + t.note + '）' : ''}`).join('、');
      return { reply: `识别到 ${n} 笔账：${lines}。确认一下？`, transactions: local.transactions, action: 'add' };
    }
    return null;
  };

  const history = aiChatHistory();
  // 只带最近 8 条作为上下文（不含未确认的确认卡）
  const ctx = history.filter(m => m.role === 'user' || m.role === 'ai')
    .slice(-8)
    .map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.content || '' }));
  const messages = [{ role: 'system', content: aiSystemPrompt() }, ...ctx, { role: 'user', content: text }];

  // 是否联网：优先用 navigator.onLine 判断；离线则直接走本地，不发任何网络请求
  const online = (typeof navigator === 'undefined') ? true : (navigator.onLine !== false);

  let parsed;
  if (online) {
    // 仅在有网、且有 Key 时才调用 AI（无 Key 直接走本地，避免无谓报错）
    const hasKey = !!getAIKey();
    if (hasKey) {
      try {
        const raw = await callDeepSeek(messages);
        parsed = aiParseJSON(raw);
      } catch (e) {
        // AI 调用失败（断网/超时/欠费/Key失效）→ 本地兜底
        const local = tryLocal();
        if (local) { local.reply = '（AI 暂时不可用，已用本地识别）' + local.reply; return local; }
        throw e;
      }
    }
  }
  // 离线 / 无 Key / AI 无结果 → 本地识别
  if (parsed === undefined || parsed === null) {
    const local = tryLocal();
    if (local) {
      if (!online) local.reply = '（当前无网络，已用本地识别）' + local.reply;
      else if (!getAIKey()) local.reply = '（未配置 AI，已用本地识别）' + local.reply;
      return local;
    }
    if (!online) return { reply: '当前没有网络，本地也没识别出金额。可以说“午饭 15 块”这样带金额的记法。', transactions: [], action: 'chat' };
    parsed = { action: 'chat', reply: '我没太听懂，可以再说一次吗？比如“午饭 35 元”。', transactions: [] };
  }

  let reply = (parsed.reply || '').toString();
  if (parsed.action === 'query') {
    reply = (reply ? reply + ' ' : '') + aiMonthStats();
    return { reply, transactions: [], action: 'query' };
  }
  let txs = aiNormalizeTx(parsed.transactions);
  // 模型说没识别到账目，但本地能抠出金额 → 用本地兜底（避免“多笔账”被漏掉）
  if (txs.length === 0) {
    const local = tryLocal();
    if (local) return local;
    return { reply: reply || '收到～这条我当作闲聊啦。记账可以说“早餐 12 块”。', transactions: [], action: parsed.action || 'chat' };
  }
  // 有账单：返回待确认（App 侧渲染确认卡；网关侧可直接自动记账见文档）
  return { reply: reply || `识别到 ${txs.length} 笔账，确认一下？`, transactions: txs, action: 'add' };
}

// 确认并把 AI 解析出的账单写入
async function aiCommitTransactions(txs) {
  txs.forEach(t => {
    db.transactions.push({
      id: uid(),
      ledgerId: db.currentLedger,
      type: t.type,
      categoryId: t.type==='expense'?expenseId(t.categoryId):t.categoryId,
      amount: t.amount,
      note: t.note || '',
      date: t.date || todayStr(),
      createdAt: Date.now()
    });
    rememberCat(t.type, t.categoryId);
  });
  if (!await save()) return false;
  render();
}

/* ---------- AI 聊天界面 ---------- */
function openAIChat() {
  const hasKey = !!getAIKey();
  openModal(`
    <div class="modal-head">
      <span class="modal-title">AI 记账</span>
      <span class="ai-status" id="aiStatus"><span class="ai-status-dot" id="aiStatusDot"></span><span id="aiStatusText">检测中…</span></span>
      <button class="modal-close" data-close>×</button>
    </div>
    <div class="ai-chat" id="aiChat">
      <div class="ai-msgs" id="aiMsgs"></div>
      <div class="ai-inputbar">
        <textarea id="aiInput" class="ai-input" rows="1" placeholder="说句话记账，如「午饭 35」或「这个月花了多少」"></textarea>
        <button id="aiSend" class="ai-send" aria-label="发送">➤</button>
      </div>
    </div>
  `);
  // 让聊天占满整个 sheet
  modalRoot.querySelector('.modal-sheet').classList.add('modal-sheet-full');

  const msgsEl = document.getElementById('aiMsgs');
  const inputEl = document.getElementById('aiInput');
  const sendBtn = document.getElementById('aiSend');
  const statusDot = document.getElementById('aiStatusDot');
  const statusText = document.getElementById('aiStatusText');

  // 在线状态检测：能连上 AI → 绿点 + 模型名；否则灰点
  const setStatus = (state, modelName) => {
    if (!statusDot || !statusText) return;
    statusDot.classList.remove('online', 'offline', 'checking');
    statusDot.classList.add(state);
    if (state === 'online') statusText.textContent = '在线 · ' + (modelName || getAIModel());
    else if (state === 'checking') statusText.textContent = '检测中…';
    else statusText.textContent = '离线' + (modelName ? ' · ' + modelName : '');
  };
  // 心跳检测：一直循环探测在线状态（打开聊天窗时启动，关闭时停止）
  let heartbeatTimer = null;
  let heartbeatStopped = false;
  const HEARTBEAT_MS = 10000; // 每 10 秒一个心跳包
  const runHeartbeat = async () => {
    if (heartbeatStopped) return;
    const online = (typeof navigator === 'undefined') ? true : (navigator.onLine !== false);
    if (!online) { setStatus('offline', getAIModel()); return; }
    if (!getAIKey()) { setStatus('offline'); return; }
    try {
      const ok = await aiPingOnline();
      if (!heartbeatStopped) setStatus(ok ? 'online' : 'offline', getAIModel());
    } catch (e) {
      if (!heartbeatStopped) setStatus('offline', getAIModel());
    }
  };
  const startHeartbeat = () => {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatStopped = false;
    setStatus('checking');
    runHeartbeat();                       // 立即先测一次
    heartbeatTimer = setInterval(runHeartbeat, HEARTBEAT_MS);
  };
  const stopHeartbeat = () => {
    heartbeatStopped = true;
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  };
  startHeartbeat();
  // 关闭弹窗 / 页面卸载时停掉心跳，避免无谓请求
  const _origClose = closeModal;
  window.addEventListener('beforeunload', stopHeartbeat);
  if (modalRoot) {
    const obs = new MutationObserver(() => {
      if (!document.getElementById('aiStatusDot')) { stopHeartbeat(); obs.disconnect(); }
    });
    try { obs.observe(modalRoot, { childList: true, subtree: true }); } catch (e) {}
  }

  const renderMsgs = () => {
    const list = aiChatHistory();
    msgsEl.innerHTML = '';
    if (list.length === 0) {
      if (isNativeApp()) {
        // 安卓/原生壳：只保留最简单的一句提示
        msgsEl.innerHTML = `
          <div class="ai-empty">
            <div class="ai-empty-icon">AI</div>
            <div class="ai-empty-title">说句话记账</div>
          </div>`;
        return;
      }
      msgsEl.innerHTML = `
        <div class="ai-empty">
          <div class="ai-empty-icon">AI</div>
          <div class="ai-empty-title">用说话的方式记账</div>
          <div class="ai-empty-sub">例如：</div>
          <div class="ai-samples">
            <span class="ai-sample">午饭 35</span>
            <span class="ai-sample">昨天打车 28</span>
            <span class="ai-sample">工资到账 8000</span>
            <span class="ai-sample">这个月花了多少</span>
          </div>
          <div class="ai-empty-tip">需要在「设置 → AI 记账」填 DeepSeek API Key</div>
        </div>`;
      msgsEl.querySelectorAll('.ai-sample').forEach(el => {
        el.addEventListener('click', () => { inputEl.value = el.textContent; send(); });
      });
      return;
    }
    list.forEach(m => {
      if (m.role === 'user') {
        msgsEl.insertAdjacentHTML('beforeend', `<div class="ai-row user"><div class="ai-bubble user">${escapeHtml(m.content)}</div></div>`);
      } else if (m.role === 'ai') {
        let extra = '';
        if (m.txs && m.txs.length) {
          if (m.status === 'saved') {
            extra = `<div class="ai-tx-saved">✓ 已记账 ${m.txs.length} 笔</div>`;
          } else if (m.status === 'cancelled') {
            extra = `<div class="ai-tx-cancelled">已取消</div>`;
          } else {
            const items = m.txs.map(t => {
              const c = getCat(t.type, t.categoryId);
              const sign = t.type === 'income' ? '+' : '-';
              const cls = t.type === 'income' ? 'income' : 'expense';
              return `<div class="ai-tx-item"><span>${catDot(c)} ${escapeHtml(c.name)}${t.note ? ' · ' + escapeHtml(t.note) : ''}</span><b class="${cls}">${sign}¥${fmtMoney(t.amount)}</b></div>`;
            }).join('');
            extra = `<div class="ai-confirm" data-msgid="${escapeHtml(m.id)}">${items}
              <div class="ai-confirm-btns"><button class="ai-cfm-ok" data-ok="${escapeHtml(m.id)}">确认记账</button><button class="ai-cfm-no" data-no="${escapeHtml(m.id)}">取消</button></div></div>`;
          }
        }
        msgsEl.insertAdjacentHTML('beforeend', `<div class="ai-row ai"><div class="ai-bubble ai">${escapeHtml(m.content)}</div>${extra}</div>`);
      }
    });
    // 确认按钮
    msgsEl.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.ok;
      const msg = aiChatHistory().find(x => x.id === id);
      if (!msg || !msg.txs) return;
      if (await aiCommitTransactions(msg.txs) === false) return;
      aiChatUpdate(id, { status: 'saved' });
      renderMsgs();
      toast('已记账');
    }));
    msgsEl.querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', () => {
      aiChatUpdate(b.dataset.no, { status: 'cancelled' });
      renderMsgs();
    }));
    msgsEl.scrollTop = msgsEl.scrollHeight;
  };

  const send = async () => {
    const text = (inputEl.value || '').trim();
    if (!text) return;
    inputEl.value = '';
    inputEl.style.height = 'auto';
    aiChatPush({ role: 'user', content: text });
    renderMsgs();
    // 输入中提示
    msgsEl.insertAdjacentHTML('beforeend', `<div class="ai-row ai"><div class="ai-bubble ai typing" id="aiTyping"><span></span><span></span><span></span></div></div>`);
    msgsEl.scrollTop = msgsEl.scrollHeight;
    sendBtn.disabled = true;
    try {
      const res = await aiHandleMessage(text, { source: 'app' });
      aiChatPush({ role: 'ai', content: res.reply, txs: res.transactions, status: res.action === 'add' ? 'pending' : undefined });
    } catch (err) {
      aiChatPush({ role: 'ai', content: '提示：' + (err.message || '出错了，请稍后再试') });
    } finally {
      sendBtn.disabled = false;
      renderMsgs();
    }
  };

  sendBtn.addEventListener('click', send);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  inputEl.addEventListener('input', () => {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
  });

  renderMsgs();
  setTimeout(() => { try { inputEl.focus(); } catch (e) {} }, 100);
}

/* ===================== 初始化 ===================== */
async function init() {
  try {
    await Platform.prepare();
    if(await Updates.activate()) return;
    db = await BookStore.start();
  } catch (e) {
    console.error('Storage startup failed',e?.name);
    const view = document.getElementById('view');
    view.innerHTML = '<div class="card"><b>暂时无法安全打开账本</b><p>原数据已保留。请检查可用空间及存储权限，不要卸载或清除数据。</p><button class="btn btn-primary" id="retryBoot">重新打开</button></div>';
    document.getElementById('retryBoot').onclick = () => location.reload();
    return;
  }
  BookStore.watchDays(() => { if (!document.hidden && !writing) render(); });
  document.addEventListener('visibilitychange', () => {
    if(document.visibilityState === 'visible') {
      if (!writing) render();
    }
  });
  document.getElementById('ledgerBtn').addEventListener('click', openLedgerPicker);
  const settingsBtn = document.getElementById('settingsBtn');
  if (settingsBtn) settingsBtn.addEventListener('click', openSettings);
  document.getElementById('addBtn').addEventListener('click', () => openAddTx());
  const aiBtn = document.getElementById('aiBtn');
  if (aiBtn) aiBtn.addEventListener('click', openAIChat);
  document.querySelectorAll('.tab[data-tab]').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // 周期账单到期检查（首页提示）
  switchTab(location.hash === '#me' ? 'me' : 'home');

  // PWA 安装
  let deferredPrompt = null;
  const installBtn = document.getElementById('installBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn.classList.remove('hidden');
  });
  installBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      installBtn.classList.add('hidden');
    } else {
      toast('请用浏览器菜单“添加到主屏幕”安装');
    }
  });
  window.addEventListener('appinstalled', () => installBtn.classList.add('hidden'));

  // Service Worker
  if (!Platform.native && !window.__MB_DEV && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js?v=63').catch(err => console.warn('SW register failed',err));
  }
  Platform.ready();
  Updates.init();

  setupMobileViewport();

  // 打开 App 时检查周期账单是否到期（浏览器用 Web 通知；安卓交给原生，这里不重复）
  setTimeout(() => { try { checkRecurringWebNotify(); } catch (e) {} }, 1200);
}

// 移动端适配：处理可视视口高度（键盘弹出、地址栏伸缩）
function setupMobileViewport() {
  const vv = window.visualViewport;
  function setVH() {
    // --app-h 跟随可视视口，键盘弹出时收缩，避免输入框被挡
    const h = (vv && vv.height) ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty('--app-h', h + 'px');
    // 键盘弹出时给 body 加 class，便于CSS微调
    const kbOpen = vv ? (window.innerHeight - vv.height > 120) : false;
    document.body.classList.toggle('kb-open', kbOpen);
  }
  setVH();
  if (vv) {
    vv.addEventListener('resize', setVH);
    vv.addEventListener('scroll', setVH);
  }
  window.addEventListener('resize', setVH);
  window.addEventListener('orientationchange', () => setTimeout(setVH, 300));

  // 输入框聚焦时滚到可见区（弹窗里的输入被键盘挡住时）
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) {
      setTimeout(() => {
        try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {}
      }, 300);
    }
  });
}

document.addEventListener('DOMContentLoaded', init);

