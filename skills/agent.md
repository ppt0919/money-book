# AGENT.md — 记账本（MoneyBook）项目开发指南

> 本文件给"接手的 AI Agent / 开发者"看：项目是什么、代码在哪、怎么改、怎么测、怎么打包发布、有哪些坑。**动手前先读完这一页。**

---

## 1. 项目是什么

一个**纯本地、隐私优先**的手机记账 App。
- 形态：**安卓 App**（WebView 壳，加载本地打包的前端）+ 可安装 **PWA**（浏览器）。
- 数据：全部存本机（安卓 WebView 的 localStorage / 浏览器 localStorage），**不上传任何服务器**。
- 体积：前端零依赖、单文件 `app.js`（约 2600 行）。
- 当前版本：**v0.01**（`versionCode 5`，包名 `com.kern.moneybook`）。

---

## 2. 目录结构（先认清这些路径）

```
money-book-app/
├── 01-web/                     # ★ 前端主战场（改功能基本都在这里）
│   ├── index.html              # 单页外壳：4 个 tab + 各种弹窗容器
│   ├── css/app.css             # 全部样式（含 light/dark 双主题变量）
│   ├── js/app.js               # ★★ 全部应用逻辑（记账/预算/生活费/AI/备份/主题）
│   ├── sw.js                   # Service Worker（离线缓存，网络优先策略）
│   ├── manifest.webmanifest    # PWA 清单
│   └── assets/icons/           # 图标（icon-1024/512/192、apple-touch、favicon）
│
├── 02-android/                 # 安卓 Gradle 工程
│   ├── app/build.gradle        # ★ 版本号/签名/依赖在这里
│   ├── build.gradle · settings.gradle · gradle.properties
│   ├── keystore/moneybook.keystore   # 签名文件（★ 不入库，见 .gitignore）
│   └── app/src/main/
│       ├── AndroidManifest.xml
│       ├── assets/             # 由 01-web 构建时自动同步（不用手改）
│       ├── java/com/kern/moneybook/
│       │   ├── MainActivity.java            # WebView 壳 + JS 桥 NativeBridge
│       │   ├── WeChatPayListenerService.java# 微信支付通知监听
│       │   └── RecurringReminder.java       # 周期账单到期提醒（AlarmManager）
│       └── res/                # values(主题/字符串) + mipmap(图标)
│
├── 03-backend-gateway/         # 可选：微信/AI 网关对接层（Node.js）
│   ├── ai-core.js              # 无 DOM 的 AI 记账核心（可复用）
│   ├── server.js               # HTTP: POST /api/message、GET /api/health
│   ├── wechaty-bridge.js       # wechaty 接入示例
│   └── demo-offline.js
│
├── 04-scripts/build-apk.sh     # ★ 一键打包脚本
├── 05-apk/                     # 构建产物（记账本-v0.01.apk）
├── 06-docs/                    # 安卓更新说明
├── 07-design/                  # 设计稿 / 预览图（Pillow 绘制的 PNG）
│
├── skills/                     # Agent 文档（本目录）
│   └── agent.md                # ★ 本文件：上层总文档（开发指南，给接手的人/AI）
│
└── state/                      # 项目状态文档（由该目录管理）
    ├── compete.md              # 已完成功能清单
    └── active.md               # 未完成 / 进行中 / 待办
```

**改代码时记住别改错地方**：安卓 `assets/` 里的是**副本**，真正源头是 `01-web/`。打包脚本会把 `01-web/` 覆盖同步到 `02-android/app/src/main/assets/`。**永远只改 `01-web/`。**

---

## 3. 环境 & 工具路径（本机固定）

| 用途 | 路径 |
|---|---|
| Node | `/Users/kernsky/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node` |
| Python(Pillow) | `/Users/kernsky/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3` |
| JDK17 | `/tmp/android-build/jdk/Contents/Home` |
| Android SDK | `/tmp/android-build/sdk`（build-tools 34.0.0 / platforms android-35） |
| Gradle 8.2 | `/tmp/android-build/gradle-8.2/bin/gradle` |
| 签名 keystore | `02-android/keystore/moneybook.keystore`（alias=moneybook, pwd=moneybook123） |

> 环境很"裸"：**无 Xcode**（做不了 iOS 原生）、**无浏览器自动化**（无法真实截图网页，视觉验证用 Pillow 直接画 PNG）。

---

## 4. 怎么开发 / 怎么测

### 本地跑网页
```bash
cd 01-web
python3 -m http.server 8890 --bind 127.0.0.1
# 打开 http://127.0.0.1:8890/
```

### 逻辑测试（重要：改完必须跑）
测试脚本在 `/tmp/test_*.js`，是 Node + DOM/localStorage 打桩的纯逻辑测试。
**多数脚本用 `require('app.js')` 或 `readFileSync('app.js')` 读相对路径，必须在 `01-web/js/` 目录里跑**，或把路径 sed 成新位置：
```bash
cd 01-web/js
NODE=/Users/kernsky/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node
$NODE /tmp/test_manual.js        # 手动记账/键盘/算式/注入拦截
$NODE /tmp/test_ai2.js           # AI 解析/本地兜底/离线不 fetch
$NODE /tmp/test_stats.js         # 统计/日均
$NODE /tmp/test_allow.js         # 生活费周期
$NODE /tmp/test_prompt_modal.js  # 应用内弹层
$NODE /tmp/test_ledger_scope.js  # 单账本导出/导入/清空
```
每个脚本输出 `ALL PASS (n)` 即通过；有 `FAILURES` 必须查。
> 注意：有些**老测试是 v22 时代的**（如 `test_backup.js` 假设 `buildBackup().data===db`、文件名无账本名），单账本改造后这些断言会"红"——那是测试过期，不是代码 bug。

### 改完 → 打包 APK
```bash
# 在 money-book-app/ 目录
export JAVA_HOME=/tmp/android-build/jdk/Contents/Home
export ANDROID_HOME=/tmp/android-build/sdk
./04-scripts/build-apk.sh 0.01       # 版本名 0.01，versionCode 自动 +1
```
脚本会：同步 assets → 打包 → apksigner/aapt2 校验 → 输出到 `05-apk/`。

**⚠️ 硬约束（用户明确要求）**：
- **用户没说"打包"就不要打包**（"先不要打包，等我让你打包你再打包"）。
- **不要每次小改就升版本号**（"不要这么频繁修改"）——只在阶段功能完成/发布时升一次。

---

## 5. 数据结构（localStorage key = `moneybook.v1`）

```js
// defaultDB()
{
  version: 1,
  currentLedger: "<ledgerId>",
  ledgers: [{ id, name, createdAt }],
  transactions: [{ id, ledgerId, type:'expense'|'income', categoryId, amount, note, date:'YYYY-MM-DD', accountId?, extId?, createdAt }], // extId=微信交易单号，用于账单导入去重
  budgets: [{ id, ledgerId, categoryId, amount }],
  recurring: [{ id, ledgerId, name, amount, type, categoryId, freq, nextDate, ... }],
  allowancePeriods: [{ id, ledgerId, amount, startDate, endDate, categoryBudgets:[{categoryId,amount}], createdAt }],
  savingsGoals: [{ id, ledgerId, name, target, saved, history:[{ id, type:'add'|'take', amount, date, note, createdAt }], createdAt }],
  assets: [{ id, ledgerId, name, price, date:'YYYY-MM-DD', note, createdAt }], // 好物账（日均成本）
  accounts: [{ id, ledgerId, name, type:'cash'|'bank'|'wechat'|'alipay'|'credit'|'other', init, note, createdAt }], // 多账户（余额：init+收入−支出+转入−转出）
  transfers: [{ id, ledgerId, fromId, toId, amount, date:'YYYY-MM-DD', note, createdAt }] // 账户间转账（不计入收支统计）
}
```
其它 localStorage key：
- `moneybook.theme` = 'light'|'dark'|'auto'
- `moneybook.ai.chat`（AI 聊天记录，按账本存）
- DeepSeek Key/Model：`AI_KEY` / `AI_MODEL`（`aiKey`/`aiModel`，**不随备份导出**）
- `moneybook.notifseen`（浏览器周期提醒当天去重）
- `recentCats_<ledger>_<type>`（最近分类，最多 6 个）

**改数据模型务必**：①`defaultDB()` 加字段 ②`load()` 里做旧数据兼容补齐 `if(!Array.isArray(d.x)) d.x=[]`。

**⚠️ 备份向后兼容（硬性要求，用户明确要求"以后的修改需要兼容之前的 json 文件"）**：
新增任何数组型集合 `x` 时，必须同步改这 6 处，否则老备份导入会丢数据或报错——
① `defaultDB()` 加 `x: []`；② `load()` 兼容补齐 `if(!Array.isArray(d.x)) d.x=[]`；
③ `normalizeImported()` 的兜底数组清单里加 `'x'`（保证**旧备份文件没有该字段也能导入**，缺省补 `[]`）；
④ `currentLedgerSlice()` 加 `x: keep(db.x)`；⑤ `mergeDB()` 的数组循环清单加 `'x'`；
⑥ `replaceCurrentLedger()` 与 `clearCurrentLedger()` 都按 `ledgerId` 过滤 `x`。
另：`dbSummary()` 加上计数（导入预览会显示）。
原则：**只做字段级增量，绝不改动/重命名/删除已有字段**；旧 JSON（裸 db / 信封 / 更早单账本）都必须能被 `normalizeImported()` 无损读入。

---

## 6. 关键机制速查

- **主题**：CSS `[data-theme="light"|"dark"]` 双套变量；JS `applyTheme/getThemePref/setThemePref/resolveTheme`。
- **日期**：**永远用本地日期函数** `todayStr()`/`fmtLocalDate()`，**绝不要用 `toISOString()`**（+08:00 会差一天，历史上踩过坑）。
- **弹层**：**JS 层零原生 `alert/confirm/prompt`**，全走 `openModal/confirmModal/promptModal/amountNoteModal`（安卓 WebView 原生弹框会显示"网页为…的网页显示"，已彻底消除——原生侧也让 WebChromeClient 静默）。
- **记账键盘**：`evalExpr()` 白名单正则 `^[0-9+\-*/.() ]+$` 防注入。
- **AI 记账** `aiHandleMessage()`：`navigator.onLine!==false` 且有 Key 才联网 `callDeepSeek()`；否则/失败 → `aiLocalParse()` 本地关键词兜底（**离线不发任何请求**）。分类非法→兜底 `other_e`/`other_i`，微信支付归 `wechat`。
- **微信支付自动记账**（仅安卓）：`WeChatPayListenerService` 监听系统通知（包名 com.tencent.mm + 标题含"微信支付"），写 `pending_pay.json`；`MainActivity.flushPendingPay()` 注入 WebView 调 `receiveWeChatPay(json)`，记账时 `accountId=resolveWxAccountId()`（绑定账户，存 `moneybook.wxpay.acc` 按账本 map；默认自动匹配 `type==='wechat'` 账户，无则当前账本首个账户）。
- **周期提醒**：安卓 `RecurringReminder`（AlarmManager 每天 09:00 + 开机重排）；浏览器 `checkRecurringWebNotify()` 用 Notification/SW。
- **多账户**：`db.accounts` 按账本隔离；`accountBalance(id)=init+收入−支出+转入−转出`（当前账本过滤），`totalAssets()` 合计；交易可选 `accountId`；转账存 `db.transfers`（不计入收支统计）。首页 `renderHomeAccountsCard()`，设置 `settingsAccountsPage()`。
- **底部标签页**（`render()` 按 `activeTab`）：`home / stats / accounts / plan`；`plan` = 生活费周期页（`renderPlan()` 仅渲染生活费，结构同账户页 acct-page：滚动区 + 底部按钮 + 居中空态；周期账单已移到设置 `settingsRecurringPage()`）；`renderAccounts()` 为主标签「账户」页（`refreshAccountsUI()`：在账户页就 `render()`，否则回设置子页）。旧 `allowance/budget/recurring` 仍可单独渲染。
- **账户对账** `reconcileAccount(id)`：读 `cur=accountBalance(id)`，弹出输入真实余额 → `delta=round((target-cur)*100)/100; a.init=round((init+delta)*100)/100; a.reconciledAt=Date.now()` → save/render/回设置。只调 `init`，不产生流水。
- **微信账单导入核对** `parseWxBillCsv(text)` + `handleWxBillText(text,fname)`：解析微信「用于个人对账」CSV（表头含 交易时间/收·支/金额/交易单号 等；跳过非收支、已全额退款、金额≤0），按 `t.extId` 交易单号去重（无 extId 按 type+date+amount 近似去重），confirmModal 预览后逐笔 push `{type, categoryId:支出?'wechat':'other_i', amount, note:sanitizeWxNote(prod||opp||'微信'), date, accountId:resolveWxAccountId()||null, extId}`。入口在设置「微信支付自动记账」子页 `#wxBillBtn`/`#wxBillFile`。
- **备份**：`buildBackup()` 生成版本化 JSON **信封**（`format:'moneybook-backup'`, `schemaVersion:2`, 单账本 scope）；`normalizeImported()` 兼容信封/裸db/更早单账本（缺字段一律补空数组，**保证读旧 json 不丢数据**）；合并走 `mergeDB()`（id 去重 + ledgerId 重映射 + 账户 id 重映射 accountId/fromId/toId），覆盖走 `replaceCurrentLedger()`。集合含 transactions/budgets/recurring/allowancePeriods/savingsGoals/**assets**/**accounts**/**transfers**。
- **安卓 JS 桥** `NativeBridge`（`typeof NativeBridge !== 'undefined'` 判断是否原生）：`isWxPayGranted/openWxPaySettings/platform/syncRecurring/get|setRecurringNotifyEnabled/saveBase64File/readBackupText/pickBackupFile`。

---

## 7. 发版（GitHub）

仓库：https://github.com/ppt0919/money-book （remote `origin main`）。
流程：改动 → 测试 → 打包 → `git add/commit/push` → 用 GitHub API 建 Release 挂 APK。
- Release 说明只放**功能列表**（用户要求）。
- 网络到 `api.github.com` 常间歇 000，**重试或轮询到 200 再操作**；`git push` 走 github.com。
- Token/凭据不要写进仓库文件。

---

## 8. 已知坑（血泪清单）

1. **缓存**：Safari/SW 顽固缓存，改前端后页面不变——换端口 / 强刷 Cmd+Shift+R / bump `?v=` 与 sw CACHE。SW 已改**网络优先**减少此问题。
2. **两个端口**：旧 `8765` 早关，只有 `8890` 在跑。别开错端口。
3. **安卓构建必须**：`unset ANDROID_SDK_HOME`（否则 `AndroidLocationsException`）；gradle 必须 `--no-daemon`。
4. **签名不变**：覆盖升级三要素 = applicationId 不变 + 同一 keystore + versionCode 递增。换签名手机装不上。
5. **assets 是副本**：只改 `01-web/`，打包时同步；手改 `02-android/.../assets` 会被覆盖。
6. **iOS 做不了**：环境无 Xcode，且 iOS 沙盒永远做不了微信支付自动记账。iOS 相关代码已删。
7. **时区**：见第 6 条，日期只用本地函数。
8. **测试过期**：老测试脚本可能断言旧行为，红了先看是不是断言过时，别急着改代码。
