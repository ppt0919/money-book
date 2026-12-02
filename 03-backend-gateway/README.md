# AI 记账 · 微信网关对接层

本目录提供**把「对话式记账」接到微信**的对接层与文档。App 本体（`../index.html`）已经内置了同样的 AI 对话记账，**日常用 App 直接记即可**；这里是为想用微信发消息记账的高级场景准备的「网关」。

> ⚠️ 重要现实：个人微信**没有官方开放 API**。让程序收发微信消息，需要借助第三方协议库
> （如 [wechaty](https://github.com/wechaty/wechaty)、wxbot 等），它们本质是**模拟登录一个微信号**，
> 存在**被腾讯封号**的风险，且需要一台服务器长期在线。本项目只提供「对接层 + 示例 + 文档」，
> 不替你实际运营机器人，也不对你的账号安全负责。请自行评估风险、务必使用小号。

---

## 架构

```
 微信用户
   │  发消息「午饭 35」
   ▼
 wxbot / wechaty（你部署，登录微信号）
   │  POST /api/message {"text":"午饭 35","userId":"wxid_x"}
   ▼
 本目录网关 server.js  ──►  ai-core.js  ──►  DeepSeek API
   │                              │
   │        ┌─────────────────────┘
   │        ▼  解析出 {type,amount,categoryId,note,date}
   ▼
 原样返回 { "reply": "已记 1 笔", ... }
   │
   ▼
 wxbot / wechaty 把 reply 发回微信用户
```

核心逻辑全在 `ai-core.js`，它**与 App 内的解析逻辑一致**（同一套 prompt、同一套分类、同一套校验）。

---

## 文件说明

| 文件 | 作用 |
|------|------|
| `ai-core.js` | 核心：`handleMessage(text, opts)` 自然语言→账单结构。无 DOM 依赖，可独立跑。无 Key 时自动走 `parseLocal()` 本地解析。 |
| `server.js` | 参考网关：一个 HTTP 服务，`POST /api/message` 一进一出。 |
| `wechaty-bridge.js` | 可选示例：用 wechaty 收微信消息 → 调网关 → 回消息。 |
| `demo-offline.js` | 无需 Key / 无需微信，命令行模拟对话记账，快速体验。`node demo-offline.js` |
| `ledger.json` | `makeStore` 生成的 JSON 账本（首次记账后出现）。 |

---

## 快速开始

```bash
cd gateway

# 方式一：不配 Key 也能跑（本地关键词解析，适合先验证跑通 / 离线演示）
node server.js
# 默认 http://127.0.0.1:8848
curl -X POST http://127.0.0.1:8848/api/message \
  -H 'Content-Type: application/json' \
  -d '{"text":"午饭 35","userId":"test"}'
# → {"reply":"已记支出 35 元（餐饮）","action":"add","transactions":[...]}

# 方式二：接入 DeepSeek（理解更自然的口语，支持一句话多笔、统计问答、闲聊）
DEEPSEEK_API_KEY=sk-xxxxxxxx node server.js

# 3) 想让它直接入库（无人值守）：
AUTO_COMMIT=1 DEEPSEEK_API_KEY=sk-xxxxxxxx node server.js
```

> 说明：**不填 `DEEPSEEK_API_KEY` 时，网关自动走「本地关键词解析」兜底**——
> 能识别"午饭 35 / 打车 18 / 发工资 8000"这类常见说法（金额 + 支出/收入 + 关键词分类 + 今天日期），
> **完全离线、零成本**，足够跑通微信链路与演示。填了 Key 则改用 DeepSeek，理解能力更强。
> 可用 `text` 里的 `apiKey` 字段临时覆盖，或用环境变量统一配置。

---

## HTTP 接口契约

### `POST /api/message`

请求体：

```json
{ "text": "午饭 35", "userId": "wxid_abc", "apiKey": "可选，临时覆盖", "autoCommit": false }
```

响应体：

```json
{
  "reply": "已记 1 笔",          // 直接发回给用户的文本
  "action": "add",              // add | query | chat
  "transactions": [             // action=add 时有值
    { "type": "expense", "categoryId": "food", "amount": 35, "note": "午饭", "date": "2026-12-02" }
  ],
  "committed": true             // 是否已写入 ledger.json（autoCommit=true 时）
}
```

### `GET /api/health`

```json
{ "ok": true, "autoCommit": false }
```

---

## 接入 wxbot / wechaty 的两种方式

### 方式 A：用附带的 wechaty 示例

```bash
cd gateway
npm init -y && npm i wechaty        # 首次
DEEPSEEK_API_KEY=sk-xxx node server.js &          # 先起网关
GATEWAY=http://127.0.0.1:8848 node wechaty-bridge.js
# 终端会打印二维码链接，微信扫码登录后，私聊机器人说「午饭 35」
```

### 方式 B：任何能收发微信消息的框架

在你的「收到消息」回调里，把 `消息文本 + 发送者id` POST 到 `/api/message`，再把返回的 `reply` 发回去。伪代码：

```js
onWechatMessage(async (from, text) => {
  const r = await fetch('http://127.0.0.1:8848/api/message', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, userId: from })
  });
  const data = await r.json();
  await replyWechat(from, data.reply || data.error);
});
```

---

## 待确认 vs 直接入库

- `AUTO_COMMIT=0`（默认）：识别到账目返回 `committed:false`，附带 transactions，由你的机器人
  决定怎么「确认」（例如回「确认」再调一次带 `"autoCommit":true`）。适合想二次核对。
- `AUTO_COMMIT=1`：识别即写入 `ledger.json`，适合全自动无人值守。

---

## 数据存储

`makeStore(filePath)` 是一个极简 JSON 文件存储，够用即可。换成数据库只要实现同样三个方法：

```js
{
  addTransaction(tx),   // 写入一笔
  monthStats(),         // 返回本月统计文本，用于 query
  all()                 // 返回全部记录（可选）
}
```

把 `server.js` 里的 `const store = core.makeStore(...)` 换成你的实现即可。

---

## 与 App 的关系

- App（`../index.html`）**已经内置** AI 对话记账，数据存浏览器本地（localStorage），**完全离线可用**（除调用 DeepSeek 外）。
- 本网关用于「想在微信里记账」的场景，数据存在服务器上的 `ledger.json`，与 App 是**两套独立数据**。
- 若要打通，可让网关把数据导出成与 App 备份相同的 JSON 格式再导入 App（字段结构一致：
  `{id,ledgerId,type,categoryId,amount,note,date,createdAt}`）。

---

## 安全提醒

1. **DeepSeek Key** 保存在服务器环境变量里，不要写进前端、不要提交到 git。
2. 网关默认只监听 `127.0.0.1`。若要公网访问，**务必加鉴权**（如校验一个自定义 token），否则任何人都能刷你的 Key 额度。
3. 微信账号有封号风险，用**小号**，别用主力号。
4. `ledger.json` 含隐私账目数据，注意文件权限与备份。
