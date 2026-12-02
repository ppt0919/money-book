/**
 * ai-core.js — AI 记账核心（可独立在 Node 中运行，供微信网关复用）
 *
 * 这个文件把 App 里的「自然语言 → 账单结构」能力抽出来，做成纯粹的函数，
 * 不依赖 DOM / localStorage。微信网关（wxbot / wechaty / 企业微信 等）在服务器上
 * 调用 core.handleMessage()，即可复用与 App 完全一致的解析与记账逻辑。
 *
 * 设计原则：解析层无状态，账本存储由调用方注入（store 接口，见下方 makeStore）。
 */

'use strict';

// ─────────────── 分类定义（与 App 的 CATEGORIES 保持一致） ───────────────
const CATEGORIES = {
  expense: [
    { id: 'food', name: '餐饮' }, { id: 'shopping', name: '购物' },
    { id: 'transport', name: '交通' }, { id: 'home', name: '居住' },
    { id: 'fun', name: '娱乐' }, { id: 'medical', name: '医疗' },
    { id: 'edu', name: '教育' }, { id: 'travel', name: '旅行' },
    { id: 'social', name: '人情' }, { id: 'other_e', name: '其他' }
  ],
  income: [
    { id: 'salary', name: '工资' }, { id: 'bonus', name: '奖金' },
    { id: 'invest', name: '理财' }, { id: 'parttime', name: '兼职' },
    { id: 'gift_in', name: '红包' }, { id: 'other_i', name: '其他' }
  ]
};

const CAT_MAP = { expense: {}, income: {} };
CATEGORIES.expense.forEach(c => CAT_MAP.expense[c.id] = c);
CATEGORIES.income.forEach(c => CAT_MAP.income[c.id] = c);

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function categoryPrompt() {
  const e = CATEGORIES.expense.map(c => `${c.id}(${c.name})`).join('、');
  const i = CATEGORIES.income.map(c => `${c.id}(${c.name})`).join('、');
  return `支出分类：${e}\n收入分类：${i}`;
}

function systemPrompt() {
  return `你是一个中文记账助手。用户会用自然语言告诉你要记的账，请从中提取结构化信息。
今天是 ${todayStr()}。
${categoryPrompt()}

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
- 用户问“这个月花了多少”等统计问题 → action="query"。
- 只是闲聊或无法识别 → action="chat"，transactions 为空。
- date 若用户说“昨天”等相对时间，换算成具体日期。`;
}

// ─────────────── 离线关键词解析（无 DeepSeek Key 时的兜底） ───────────────
// 规则简单但对常见口语记账足够：识别 金额 + 支出/收入 + 关键词分类。
const KEYWORD_RULES = [
  // [正则片段, categoryId(expense), categoryId(income)]
  ['饭|餐|吃|早餐|午餐|午餐|晚饭|夜宵|外卖|奶茶|咖啡|零食|食堂|火锅|烧烤|水果', 'food'],
  ['买|购物|淘宝|京东|衣服|鞋|化妆品|日用品|超市|快递', 'shopping'],
  ['地铁|公交|打车|出租|滴滴|加油|高铁|火车|机票|停车|共享单车|车费', 'transport'],
  ['房租|租金|水电|燃气|物业|话费|宽带|住宿', 'home'],
  ['电影|游戏|唱歌|娱乐|KTV|旅游景点|门票|健身', 'fun'],
  ['医院|药|看病|挂号|体检|牙医', 'medical'],
  ['书|学费|培训|课程|考试|学习|文具', 'edu'],
  ['旅行|旅游|酒店|景点|度假', 'travel'],
  ['红包|礼物|随礼|份子|请客|人情', 'social'],
  ['工资|薪水|发薪', 'salary', 'salary'],
  ['奖金|年终|绩效|补贴', null, 'bonus'],
  ['理财|基金|股票|利息|收益|分红', null, 'invest'],
  ['兼职|外快|副业|稿费', null, 'parttime'],
  ['红包收|收到.*红包', null, 'gift_in']
];

function guessCategory(text, type) {
  for (const rule of KEYWORD_RULES) {
    const re = new RegExp(rule[0]);
    if (re.test(text)) {
      const id = type === 'income' ? (rule[2] || rule[1]) : rule[1];
      if (id) {
        // 校验该 id 是否存在于对应类型
        if (CAT_MAP[type][id]) return id;
      }
    }
  }
  return type === 'income' ? 'other_i' : 'other_e';
}

/**
 * 本地关键词解析：把 "午饭 35" / "打车花了18" / "发工资 8000" 解析成账单结构。
 * 返回 { action, reply, transactions }，与 handleMessage 的输出结构一致。
 */
function parseLocal(text) {
  const s = String(text || '').trim();
  if (!s) return { action: 'chat', reply: '说一句话试试，比如“午饭 35”。', transactions: [] };

  // 统计意图（仅当没提到具体金额时的“多少钱”问句）
  if (/花了多少|花多少|一共花|总共花|这个月.*(花|支出|收入)|统计|账单汇总/.test(s) && !/\d+\s*(元|块|¥|￥)?\s*$/.test(s)) {
    return { action: 'query', reply: '这是本月统计：', transactions: [] };
  }

  // 判断收入还是支出
  const incomeRe = /工资|收入|收到|进账|发了|奖金|红包收|报销|退款|赚了|收益|分红|兼职|外快/;
  const type = incomeRe.test(s) ? 'income' : 'expense';

  // 抓金额：优先带单位的数字，否则取最后一个数字
  let amount = 0;
  let mWithUnit = s.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块|块钱|¥|￥|rmb)/i);
  if (mWithUnit) {
    amount = parseFloat(mWithUnit[1]);
  } else {
    const nums = s.match(/\d+(?:\.\d{1,2})?/g);
    if (nums && nums.length) amount = parseFloat(nums[nums.length - 1]);
  }
  if (!amount || amount <= 0) {
    return { action: 'chat', reply: '我没找到金额，可以说“午饭 35 元”这样～', transactions: [] };
  }

  const categoryId = guessCategory(s, type);
  // 备注：去掉金额和常见动词，留关键词
  let note = s
    .replace(/(\d+(?:\.\d{1,2})?)\s*(?:元|块|块钱|¥|￥|rmb)/gi, '')
    .replace(/\d+(?:\.\d{1,2})?/g, '')
    .replace(/花了|花费|消费|付了|付款|支出|买了|收到|收入|进账|报销|退款/g, '')
    .replace(/[，,。.、\s]+/g, ' ')
    .trim()
    .slice(0, 50) || (CAT_MAP[type][categoryId] ? CAT_MAP[type][categoryId].name : '');

  const tx = { type, categoryId, amount: Math.round(amount * 100) / 100, note, date: todayStr() };
  const word = type === 'income' ? '收入' : '支出';
  return {
    action: 'add',
    reply: `已记${word} ${tx.amount} 元（${CAT_MAP[type][categoryId] ? CAT_MAP[type][categoryId].name : ''}）`,
    transactions: [tx]
  };
}

function parseJSON(text) {
  if (!text) return null;
  let s = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try { return JSON.parse(s); } catch (e) {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e) {} }
  return null;
}

function normalizeTx(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw) continue;
    const type = raw.type === 'income' ? 'income' : 'expense';
    const map = CAT_MAP[type];
    let categoryId = raw.categoryId;
    if (!map[categoryId]) categoryId = type === 'income' ? 'other_i' : 'other_e';
    const amount = Math.abs(Number(raw.amount) || 0);
    if (!amount) continue;
    let date = raw.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) date = todayStr();
    out.push({ type, categoryId, amount: Math.round(amount * 100) / 100, note: (raw.note || '').toString().slice(0, 50), date });
  }
  return out;
}

// ─────────────── DeepSeek 调用 ───────────────
async function callDeepSeek({ apiKey, model, messages, endpoint }) {
  if (!apiKey) throw new Error('缺少 DeepSeek API Key');
  const resp = await fetch(endpoint || 'https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
    body: JSON.stringify({
      model: model || 'deepseek-chat',
      messages,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      stream: false
    })
  });
  if (!resp.ok) {
    let detail = '';
    try { const j = await resp.json(); detail = (j.error && j.error.message) || JSON.stringify(j); }
    catch (e) { detail = await resp.text().catch(() => ''); }
    if (resp.status === 401) throw new Error('API Key 无效或已过期');
    if (resp.status === 402) throw new Error('账户余额不足');
    throw new Error('接口错误 ' + resp.status + '：' + detail);
  }
  const data = await resp.json();
  return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
}

/**
 * 核心入口：处理一条用户消息。
 *
 * @param {string} text  用户输入（来自微信或 App）
 * @param {object} opts
 * @param {string} opts.apiKey     DeepSeek API Key
 * @param {string} [opts.model]    模型，默认 deepseek-chat
 * @param {Array}  [opts.history]  可选上下文 [{role:'user'|'assistant', content}]
 * @param {object} [opts.store]    账本存储接口（见 makeStore / README）
 * @param {boolean}[opts.autoCommit] 网关无人值守时可 true：识别到账目直接入库，
 *                                  返回 { committed:true }。默认 false，仅返回待确认。
 * @returns {Promise<{reply:string, action:string, transactions:Array, committed?:boolean}>}
 */
async function handleMessage(text, opts) {
  opts = opts || {};
  const history = Array.isArray(opts.history) ? opts.history.slice(-8) : [];

  // 没有 API Key 时，走本地关键词解析兜底（离线也能记账 / 便于演示）
  let parsed;
  if (!opts.apiKey) {
    parsed = parseLocal(text);
  } else {
    const messages = [{ role: 'system', content: systemPrompt() }, ...history, { role: 'user', content: text }];
    const raw = await callDeepSeek({ apiKey: opts.apiKey, model: opts.model, messages });
    parsed = parseJSON(raw);
  }
  parsed = parsed || { action: 'chat', reply: '我没太听懂，可以再说一次吗？比如“午饭 35 元”。', transactions: [] };

  if (parsed.action === 'query') {
    let reply = parsed.reply || '';
    if (opts.store && opts.store.monthStats) {
      try { reply = (reply ? reply + ' ' : '') + opts.store.monthStats(); } catch (e) {}
    }
    return { reply, action: 'query', transactions: [] };
  }

  const txs = normalizeTx(parsed.transactions);
  if (txs.length === 0) {
    return { reply: parsed.reply || '收到～这条我当作闲聊啦。记账可以说“早餐 12 块”。', action: parsed.action || 'chat', transactions: [] };
  }

  if (opts.autoCommit && opts.store && opts.store.addTransaction) {
    for (const t of txs) opts.store.addTransaction(t);
    return { reply: parsed.reply || `已记 ${txs.length} 笔`, action: 'add', transactions: txs, committed: true };
  }
  return { reply: parsed.reply || `识别到 ${txs.length} 笔账，确认一下？`, action: 'add', transactions: txs, committed: false };
}

module.exports = { CATEGORIES, handleMessage, normalizeTx, parseJSON, parseLocal, systemPrompt, callDeepSeek, todayStr, makeStore };

/**
 * makeStore — 极简的 JSON 文件账本存储实现，供网关快速接入。
 * 生产环境可替换为数据库（SQLite/Postgres 等），只要实现同样三个方法即可。
 */
function makeStore(filePath) {
  const fs = require('fs');
  function read() {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
    catch (e) { return { transactions: [] }; }
  }
  function write(db) { fs.writeFileSync(filePath, JSON.stringify(db, null, 2)); }
  return {
    addTransaction(t) {
      const db = read();
      db.transactions.push({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        type: t.type, categoryId: t.categoryId, amount: t.amount,
        note: t.note || '', date: t.date || todayStr(), createdAt: Date.now()
      });
      write(db);
    },
    monthStats() {
      const db = read();
      const m = todayStr().slice(0, 7);
      let income = 0, expense = 0;
      db.transactions.filter(t => (t.date || '').slice(0, 7) === m).forEach(t => {
        if (t.type === 'income') income += t.amount; else expense += t.amount;
      });
      return `本月支出 ¥${expense.toFixed(2)}，收入 ¥${income.toFixed(2)}，结余 ¥${(income - expense).toFixed(2)}。`;
    },
    all() { return read().transactions; }
  };
}
