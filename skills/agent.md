---
aliases:
  - 小鳄有余 · 开发指南
  - MoneyBook 开发指南
tags:
  - moneybook
  - moneybook/guide
project: MoneyBook
baseline: "v0.05"
updated: 2026-12-27
---

# 小鳄有余 · 开发指南

**开发指南** · [[live|进行中与待办]] · [[compete|已实现功能]]

> [!important] 开发约定
> 共享前端只改 `01-web/`。保留历史账单和旧 JSON 兼容性。未经用户明确要求不打包，小改动不升版本号。

[[#1. 项目现状与已确认方向|项目方向]] · [[#2. 目录结构|目录]] · [[#3. 本机环境与历史工具路径|环境]] · [[#4. 开发与测试|开发测试]] · [[#5. 数据结构与备份|数据结构]] · [[#6. 关键机制速查|机制速查]] · [[#7. 安卓发版|安卓发版]] · [[#8. 常见问题|常见问题]]

## 接手与维护

项目文档统一放在 `skills/`。先读本指南了解产品方向、数据兼容和构建约定，再按任务查阅以下两份清单。

| 文档 | 用途 | 何时更新 |
|---|---|---|
| [live.md · 进行中与待办](live.md) | 记录未完成需求、已知问题、待验收改动与验收标准。 | 新增需求、发现问题或进度发生变化时。 |
| [compete.md · 已实现功能](compete.md) | 记录已实现的行为、适用平台、代码入口和验证范围。 | 功能完成或行为发生变化时。 |

### 清单维护

1. 部分完成时，把已验证的部分写入 [[compete|已实现功能]]，其余工作保留在 [[live|进行中与待办]]。
2. 完成并验收后，移除对应待办并注明版本和验证范围。未发布的功能标明「未发布」。
3. 计划、临时原型和未执行的测试不能列为已交付成果。架构决策和长期约定在本指南维护。

---

## 1. 项目现状与已确认方向

小鳄有余（MoneyBook）面向个人和大学生，帮助用户快速记账、管理生活费、看懂支出并攒下存款。无需注册，账本保存在本机，核心功能离线可用。

**Android v0.05**，正式包名 `com.kern.moneybook`，`versionCode 10`。工作区采用 Capacitor Android、iOS 和 Web/PWA 共享 `01-web/`。移动端接入 SQLite，Web 使用 IndexedDB。旧数据只读迁移，保留原副本。可选的在线 AI 会向 DeepSeek 发送用户提交的内容。备份、更新和诊断不得上传账本或密钥。

> [!success] 2026-12-27 · Android v0.05 已发布 [资源 5（web-5）](https://github.com/ppt0919/money-book/releases/tag/web-5)
> [源码提交 1999d5a](https://github.com/ppt0919/money-book/commit/1999d5a5ce5656071be03957c84000260057889a) · [[compete#更新体验]]。前端缓存 `69`，原生构建号 10、内置资源 0、数据库版本 2 均不变。资源 5 包含资源 4，可从 v0.05 原包或资源 4 直接更新。
> 「我的 → 检查更新 → 立即检查」下载后完全退出再重开。新版默认在 Wi-Fi 下开始自动下载小更新，保留用户偏好，展示文件大小、下载进度与重试入口。新版通用 APK 经本地备份后通过浏览器下载。桌面小组件和原生安装流程仍在 [[live|待办]]。
> 发布前 48 项测试通过，浏览器模拟主接口、备用清单、升级和冷启动。真机验收见 [[live#待验收]]。

> [!success] 2026-12-27 · Android v0.05 已发布 [资源 4（web-4）](https://github.com/ppt0919/money-book/releases/tag/web-4)
> [源码提交 191a506](https://github.com/ppt0919/money-book/commit/191a506bf0d166ccb578ef0a571d21d4d5ca26b5) · [[compete#轻柔动效]]。页面切换、账户开合、统计图表、记账面板和保存反馈接入轻柔动效，遵循系统减少动态效果设置。前端缓存 `68`，原生构建号 10、数据库版本 2 不变。
> 已装 v0.05 时，进入「我的 → 检查更新 → 立即检查」，下载并完全退出后重开。发布前验证见 [[compete#轻柔动效]]，手机体验见 [[live#待验收]]。

> [!info] 2026-12-27 · Android v0.05 通用 APK · 构建号 10
> [源码提交 5084433](https://github.com/ppt0919/money-book/commit/5084433339677e6925667aa64c31a60e5aee5533) · 优化原子岛、状态栏配色、底部手势条和输入法避让。
> [发布页](https://github.com/ppt0919/money-book/releases/tag/v0.05) 已改为单个通用包和 `SHA256SUMS`，四个分架构附件已移除。APK 二进制、签名和构建号不变。已安装 v0.05 无需重装。[打包流程提交 0cb65f8](https://github.com/ppt0919/money-book/commit/0cb65f8)
> [通用 APK](https://github.com/ppt0919/money-book/releases/download/v0.05/MoneyBook-v0.05-universal.apk) 内置资源版本 0，含 v0.04 资源 3 的功能与[[compete#Android 系统栏适配]]。原生升级需覆盖安装。web-1 适用于 v0.03，web-2 和 web-3 适用于 v0.04。生产资源私钥保存在 macOS 登录钥匙串，`04-scripts/android-resources.spki` 是公钥。不要重建或替换密钥。
> [[compete#更新部署|发布记录]] · [[live|待验收]] · [[#本地预览|Mac 预览]]

### 1.1 产品方向

- 首页突出「今天还能花」，下方展示今日已花、本期余额与剩余天数。账户默认折叠，流水按天分组，储蓄进度仅在「计划」查看。正常启动进入首页，快捷入口直达记账。记账时按账本和收支类型带出上次成功保存的分类、账户与渠道，直接输金额即可保存。支出只显示 **餐饮、购物、其他**。保留历史分类 ID 和原始流水，统计按映射归类。微信、支付宝是支付渠道，实际扣款账户单独记录。
- 生活费到账日期不固定。按实际周期和储蓄目标计算可花金额，每天把结余或超支均摊到本期剩余天数。用户示例为每月约 2,000 元、目标存 300 元，预留后可花 1,700 元。金额和周期可调，预留与实际存入分开计算。取出存款前需确认。
- **界面和方向**。显示名称保留「小鳄有余」。保留简洁风格，不使用小鳄鱼插画与贴纸。资源 2 的[[compete#紧凑首页与快速记账|新版布局]]沿用浅绿色预算卡、彩色分类图标和四列数字键盘。资源 3 加入[[compete#统计与我的卡片布局|统计卡片和分账本个人资料]]。悬浮窗、截屏和 OCR 已删除，不恢复支付通知监听。保留微信账单导入和周期提醒。
- **记账规则**。见 [[compete#日常使用流程]]。停用账户保留余额与历史，新增流水时隐藏。确认提前到账后才调整上期截止日。删除周期或目标只解除关联，真实流水保留。撤销单笔存取同时撤销其对应的内部转账。
- **安卓验收**。用户已确认 v0.03 升级、自动检查、下载更新和草稿保存正常。原生异常回退和 v0.04 真机验收待做，详见 [[compete#安卓真机反馈]]。

### 1.2 目标架构与职责

用户选定 **Monorepo + Capacitor + SQLite + CI/CD + 开发实时刷新 + 可控资源更新**。保留现有单仓库和 Web 前端，分步迁移，避免同时维护多套业务规则。

| 层次 | 维护范围 |
|---|---|
| 共享界面与业务 | 从 `01-web/js/app.js` 逐步拆出页面和业务模块。交易、账户、分类、统计、生活费、储蓄和 JSON 兼容逻辑只维护一份。 |
| 平台适配 | 通过统一接口访问存储、文件、通知、权限和快捷入口。集中检测能力，迁移期封装现有 `NativeBridge`。Capacitor 提供 Android、iOS 容器和插件，专属能力留在各自原生工程。 |
| 本地数据 | 移动端采用 SQLite，Web 采用 IndexedDB。共用读写接口与数据语义。开发版、正式版使用独立数据目录，资源包与账本分离。 |
| 构建与发布 | 同一提交生成各端所需资源。分别记录应用版本、原生构建号、资源版本和数据库版本。同步前端文件由构建流程完成。 |

### 1.3 保存与更新原则

- 输入自动保留草稿。下滑金额栏、回车或点击保存时正式入账。点摘要调整分类与账户，点草稿菜单丢弃草稿或连续记账。等待写入成功后才更新余额并清理草稿。每日快照保留最近 7 个备份日，可预览后按账本恢复。详见 [[compete#数据、导入与自动化|数据与恢复]]。
- **正式版采用 D 方案（混合更新），支持自动检查更新。** 自动检查与自动下载分别控制，始终保留手动检查。兼容的小更新可静默应用，大版本或原生升级须提示用户确认。涉及数据库迁移时先备份，备份失败则暂停迁移。断网仍可记账，更新和回退不能覆盖账本。验收细节见 [[live#混合更新与自动检查|混合更新与自动检查]]。
- **开发与发布**。开发版实时刷新，CI 自动测试，资源发布与原生打包分开。沿用第 4 节的打包和版本约定。

---

## 2. 目录结构

> [!warning] 前端源文件
> 只修改 `01-web/` 中的共享前端。`npm run sync` 生成 `dist/` 并同步到各端的 `public/`。旧安卓前端副本不参与新构建。原生功能在对应平台工程维护。

> [!example]- 展开项目目录
>
> ```text
> money-book-app/
> ├── 01-web/                     # ★ 前端主战场（改功能基本都在这里）
> │   ├── index.html              # 单页外壳与五个底部入口
> │   ├── css/app.css             # 基础样式和双主题变量
> │   ├── css/dashboard.css       # 统计和个人页的卡片及深色模式
> │   ├── js/stat-data.js         # 统计日期、上期比较和收支分组
> │   ├── js/dashboard.js         # 统计图表、明细与个人页
> │   ├── js/profile.js           # 本机头像裁剪和分账本个人资料
> │   ├── js/entry.js · core.js   # 草稿、快速录入、分类、流水、每日额度
> │   ├── js/plan.js              # 生活费关联收入与目标转账
> │   ├── js/backup.js · storage.js # 导入、恢复与存储驱动
> │   ├── js/platform.js · updates.js # 平台能力与更新
> │   ├── js/app.js               # ★★ 主要应用逻辑（记账/预算/生活费/AI/备份/主题）
> │   ├── sw.js                   # Service Worker（版本化离线缓存）
> │   ├── manifest.webmanifest    # PWA 清单
> │   └── assets/icons/           # 图标（icon-1024/512/192、apple-touch、favicon）
> │
> ├── 02-android/                 # 安卓 Gradle 工程
> │   ├── app/build.gradle        # ★ 版本号/签名/依赖在这里
> │   ├── build.gradle · settings.gradle · gradle.properties
> │   ├── keystore/moneybook.keystore   # 签名文件（★ 不入库，见 .gitignore）
> │   └── app/src/main/
> │       ├── AndroidManifest.xml
> │       ├── assets/             # 由 01-web 构建时自动同步（不用手改）
> │       ├── java/com/kern/moneybook/
> │       │   ├── MainActivity.java            # WebView 壳 + JS 桥 NativeBridge
> │       │   ├── BookStorage.java         # SQLite 事务
> │       │   └── RecurringReminder.java       # 周期账单到期提醒（AlarmManager）
> │       └── res/                # values(主题/字符串) + mipmap(图标)
> │
> ├── 03-backend-gateway/         # 可选：微信/AI 网关对接层（Node.js）
> │   ├── ai-core.js              # 无 DOM 的 AI 记账核心（可复用）
> │   ├── server.js               # HTTP: POST /api/message、GET /api/health
> │   ├── wechaty-bridge.js       # wechaty 接入示例
> │   └── demo-offline.js
> │
> ├── 04-scripts/build-apk.sh     # ★ 一键打包脚本
> ├── 05-apk/                     # 安卓历史构建产物
> ├── 06-docs/                    # 安卓更新说明
> │
> ├── 08-ios/                     # Capacitor、SPM 和 SQLite 桥
> ├── tests/                      # 浏览器、临时 SQLite、性能和更新测试
> ├── .github/workflows/          # 检查、原生构建和资源发布
> └── skills/                     # 项目指南与状态清单
>     ├── agent.md                # 开发指南、架构决策和维护约定
>     ├── live.md                 # 进行中、待验收、已知问题与待办
>     └── compete.md              # 已实现功能与验证范围
> ```

---

## 3. 本机环境与历史工具路径

| 用途 | 路径 |
|---|---|
| Node / npm | 建议 Node 24，临时 SQLite 测试需支持 `node:sqlite`。本机使用 ChatGPT 内置 Node 和 `.tools/npm/bin` |
| Android | `.tools/jdk/Contents/Home`、`.tools/sdk`、`.tools/gradle-8.11.1/bin/gradle` |
| 签名 | `02-android/keystore/moneybook.keystore`。密码只从环境读取 |
| iOS | `08-ios/App/App.xcodeproj`，SPM，模拟器编译目标 iOS 15+ |

## 4. 开发与测试

### 本地预览

macOS 双击 [启动小鳄有余.command](../启动小鳄有余.command)，或运行 `node 04-scripts/dev.mjs --preview`。打开 [本地预览](http://127.0.0.1:8890/)。此地址只绑定本机，重复使用同一浏览器和地址才能读到之前的账本。

实时刷新用 `npm run dev`，默认 `127.0.0.1:5173`。安卓 USB 调试可用 `adb reverse tcp:5173 tcp:5173` 后在手机浏览器打开同一地址。开发站点独立于 8890 和正式包，不接入正式账本。不要用 `__demo.html` 操作真实数据。

### 逻辑测试

```bash
# 本机 npm 和 JDK 未加入 PATH 时
export PATH="$PWD/.tools/npm/bin:/Applications/ChatGPT.app/Contents/Resources:$PATH"
export JAVA_HOME="$PWD/.tools/jdk/Contents/Home"
export ANDROID_HOME="$PWD/.tools/sdk"
export GRADLE_USER_HOME="$PWD/.tools/gradle"
unset ANDROID_SDK_HOME
# 首次拉取依赖用 npm ci
npm test
npm run bench  # 可选，隔离浏览器性能对比
npm run sync
.tools/gradle-8.11.1/bin/gradle -p 02-android :app:compileDebugJavaWithJavac :app:processReleaseManifest :app:mergeDebugAssets
```

`npm test` 在独立浏览器上下文中运行，包含单账本 JSON 断言、模拟桥和离线缓存。临时 SQLite 和浏览器测试使用虚构数据。原生启动、系统权限和升级保留数据单独验收。Linux 环境用 `CHROME_PATH` 指定 Chrome。

### Android 打包

> [!danger] 仅在用户明确要求打包时执行
> 脚本自动递增 `versionCode`。只在阶段功能完成或发布时升版本，避免每次小改都升版本号。

```bash
# 在 money-book-app/ 目录
export JAVA_HOME="$PWD/.tools/jdk/Contents/Home"
export ANDROID_HOME="$PWD/.tools/sdk"
./04-scripts/build-apk.sh "${VERSION_NAME:?请先设置目标版本名}"  # versionCode 自动 +1
```

发版前在源码同步 `APP_VERSION`，设置 `MONEYBOOK_STORE_PASSWORD` 和必要的 `MONEYBOOK_KEY_PASSWORD`。脚本同步共享前端并构建一个通用 APK，检查证书指纹、包名、版本、ZIP、原生库架构（若有）与共享脚本。输出为 `05-apk/v<版本名>-<构建号>/MoneyBook-v<版本名>-universal.apk` 和 `SHA256SUMS`。无需选择 CPU 架构。

---

## 5. 数据结构与备份

### 主账本

`BookStore` 为统一入口。`moneybook.v1` 是旧版 localStorage 迁移来源，首次导入前先备份，逐条回读校验。Android 通过旧文件来源下的空白迁移页读取历史键。草稿按账本和操作分开，偏好与密钥不进入账本快照。

```js
// defaultDB()
{
  version: 1,
  currentLedger: "<ledgerId>",
  ledgers: [{ id, name, createdAt, pendingPayments? }],
  transactions: [{ id, ledgerId, type:'expense'|'income', categoryId, amount, note, date:'YYYY-MM-DD', accountId?, channel?, eventId?, commitToken?, extId?, createdAt }], // extId=微信交易单号，用于账单导入去重
  budgets: [{ id, ledgerId, categoryId, amount }],
  recurring: [{ id, ledgerId, name, amount, type, categoryId, freq, nextDate, ... }],
  allowancePeriods: [{ id, ledgerId, amount, reserve?, incomeId?, startDate, endDate, categoryBudgets:[{categoryId,amount}], createdAt }],
  savingsGoals: [{ id, ledgerId, name, target, saved, history:[{ id, type:'add'|'take', amount, date, note, transferId?, createdAt }], createdAt }],
  assets: [{ id, ledgerId, name, price, date:'YYYY-MM-DD', note, createdAt }], // 好物账（日均成本）
  accounts: [{ id, ledgerId, name, inactive?, type:'cash'|'bank'|'wechat'|'alipay'|'credit'|'huabei'|'other', init, note, createdAt }], // 多账户（余额：init+收入−支出+转入−转出）
  transfers: [{ id, ledgerId, fromId, toId, kind?, amount, date:'YYYY-MM-DD', note, createdAt }] // 账户间转账（不计入收支统计）
}
```

- `allowancePeriods[].incomeId` 指向本账本的一笔收入。预留只扣预算。新增周期可关联已有收入或自动新增一笔，旧周期不自动补记。
- `savingsGoals[].history[].transferId` 指向内部转账。`kind` 为 `saving` 或 `withdrawal` 时按转账日期计算本期净存，删除目标不抹掉转账。没有关联的旧存取保留原语义。
- `ledgerCollections` 在 `backup.js` 中定义。导入时每个账本分别映射账户、收入、转账和待确认记录的引用，编号冲突时保留两份独立数据。

### 其他本地存储键

- `moneybook.theme` = 'light'|'dark'|'auto'
- `moneybook.ai.chat`（AI 聊天记录，按账本存）
- DeepSeek Key/Model：`AI_KEY` / `AI_MODEL`（`aiKey`/`aiModel`，**不随备份导出**）
- `moneybook.notifseen`（浏览器周期提醒当天去重）
- `recentCats_<ledger>_<type>`（最近分类，最多 6 个）
- `mb.category.<type>:<ledger>`、`mb.account.<type>:<ledger>`、`mb.channel.<type>:<ledger>`（成功入账后的默认选择）
- `moneybook.draft:<ledger>:<operation>`（新增、编辑及核对草稿）
- `mb.charts:<ledger>`、`mb.assetHidden:<ledger>`（图表及卡片、个人页金额可见性，按账本保存在本机）
- `mb.profile:<ledger>`（同一条本机偏好保存昵称和裁剪后的头像，兼容旧的 `mb.nickname:<ledger>`。不写入账本 JSON，删除账本成功后清理）
- `update.failed.<APP_VERSION>`（已回退的资源序号，保留至更高版本）

### 备份兼容检查

> [!danger] 旧 JSON 必须可无损导入
> 只允许增量添加字段，保留已有字段的名称和语义。`normalizeImported()` 必须兼容裸数据库、版本化信封及早期单账本文件。

新增数组集合 `x` 时，逐项核对下表。

| 操作 | 代码入口 | 兼容要求 |
|---|---|---|
| 初始化 | `defaultDB()` | 新增 `x: []` |
| 读取 | `BookStore.start()` | 缺失时补齐 `if(!Array.isArray(d.x)) d.x=[]` |
| 导入 | `normalizeImported()` | 在兜底数组清单中加入 `'x'`，缺失时补空数组 |
| 导出 | `currentLedgerSlice()` | 添加 `x: keep(db.x)` |
| 合并 | `mergeDB()` | 数组循环清单加入 `'x'` |
| 覆盖与清空 | `replaceCurrentLedger()`、`clearCurrentLedger()` | 按 `ledgerId` 过滤 `x` |
| 导入预览 | `dbSummary()` | 增加集合计数 |

---

## 6. 关键机制速查

### 界面与输入

- **轻柔动效**。`01-web/js/motion.js` 和 `01-web/css/motion.css` 负责视觉反馈。写入成功后才播放金额变化。关闭面板时立即释放交互状态，避免在动画结束回调中保存或清除草稿。

- **底部导航**：`home / stats / ＋ / plan / me`。中间「＋」调用 `openAddTx()`，计划页管理生活费周期，「我的」提供账户管理和设置入口。

- **Android 系统栏**。启动和切换主题时，`applyTheme()` 经 `Platform.setSystemBars()` 请求 `MainActivity` 开启边到边显示。原生合并状态栏、导航栏与屏幕挖孔的安全距离，处理侧边与输入法。`onBookInsets` 将上下距离按设备像素比换算为 `--safe-top`、`--safe-bottom`。勿叠加 Capacitor 外边距或固定高度。旧 APK、iOS 和浏览器保留 CSS `env()`。详见 [[compete#Android 系统栏适配]]。

- **主题**：CSS `[data-theme="light"|"dark"]` 双套变量；JS `applyTheme/getThemePref/setThemePref/resolveTheme`。

- **日期**：**永远用本地日期函数** `todayStr()`/`fmtLocalDate()`，**绝不要用 `toISOString()`**（+08:00 会差一天，历史上踩过坑）。

- 弹层使用 `openModal/confirmModal/promptModal`，输入过程中保留草稿。

- **记账键盘**：`evalExpr()` 白名单正则 `^[0-9+\-*/.() ]+$` 防注入。

- **统计和我的**。[[compete#统计与我的卡片布局|卡片布局]]共用 `Dashboard`。收支统计只读取当前账本流水，`StatData.range` 按本地日期截到今天，图表与明细共用分组。个人页的记账天数按有收支记录的日期去重。

### 账户与数据

- **多账户**：`db.accounts` 按账本隔离；`accountBalance(id)=init+收入−支出+转入−转出`（当前账本过滤），`totalAssets()` 合计；交易可选 `accountId`；转账存 `db.transfers`（不计入收支统计）。首页 `renderHomeAccountsCard()`，设置 `settingsAccountsPage()`。

- **账户对账** `reconcileAccount(id)`：读 `cur=accountBalance(id)`，弹出输入真实余额 → `delta=round((target-cur)*100)/100; a.init=round((init+delta)*100)/100; a.reconciledAt=Date.now()` → save/render/回设置。只调 `init`，不产生流水。

- **备份**：`buildBackup()` 生成版本化 JSON **信封**（`format:'moneybook-backup'`, `schemaVersion:2`, 单账本 scope）；`normalizeImported()` 兼容信封/裸db/更早单账本（缺字段一律补空数组，**保证读旧 json 不丢数据**）；合并走 `mergeDB()`，冲突编号经 `copyLedger()` 重映射。文件覆盖和快照恢复都走 `restoreLedger()`，先成功备份再替换所选账本。集合含 transactions/budgets/recurring/allowancePeriods/savingsGoals/**assets**/**accounts**/**transfers**。

### 自动记账与导入

- AI 对话仅在有密钥并联网时使用 DeepSeek，本地关键词作为兜底。支出统一映射为 `food`、`shopping`、`other_e`，保留历史 ID。
- 「我的 → 导入微信账单」选择 CSV，优先按交易单号去重，没有单号时按完整交易特征和文件内出现次序区分。历史 `pendingPayments` 继续支持手动核对、撤销、忽略和备份。
- 微信、支付宝只表示支付渠道。余额仅对实际账户扣款，账户间还款记录为转账。

### 提醒与原生接口

- **周期提醒**：安卓 `RecurringReminder`（AlarmManager 每天 09:00 + 开机重排）；浏览器 `checkRecurringWebNotify()` 用 Notification/SW。

- `Platform` 管理能力和生命周期。安卓桥提供快捷入口、历史存储迁移、文件和周期提醒。勿恢复支付通知读取权限。iOS 通过 Capacitor 分享备份和安排提醒。

---

## 7. 安卓发版

> [!warning] 用户明确要求发布时使用 [moneybook-release](moneybook-release/SKILL.md)
> 仅打包时交付本地文件。发布 APK 或资源更新时按 Skill 执行，仓库为 [ppt0919/money-book](https://github.com/ppt0919/money-book)，源码分支为 `main`。所有检查均在公开之前完成。每次发布 APK 或 Web 小更新成功后，用发布参数及成功响应同步本文件的版本信息和发布记录，单独提交并推送文档。不要做发布后检验。

[同步工作流](../.github/workflows/update-index.yml) 自动维护 `codex/updates` 分支上的 [android.json](https://raw.githubusercontent.com/ppt0919/money-book/refs/heads/codex/updates/android.json)。不要等待或查询同步状态。

---

## 8. 常见问题

> [!tip]- 页面还在显示旧版
> Safari 或 Service Worker 可能保留旧缓存。先用 `Cmd+Shift+R` 强制刷新，再检查资源的 `?v=` 和 `sw.js` 中的 `CACHE`。PWA 使用版本化预缓存，开发服务器不注册 Service Worker。
>
> [[#本地预览]] 使用端口 `8890`。启动前检查端口占用。更换地址或端口时，浏览器可能使用独立的本地存储。

> [!warning]- Android 构建或覆盖安装失败
> - 构建前执行 `unset ANDROID_SDK_HOME` 以避免 `AndroidLocationsException`，运行 Gradle 时加 `--no-daemon`。
> - 覆盖安装须保持 `applicationId` 相同、使用同一签名，并递增 `versionCode`。
> - 只在 `01-web/` 修改共享前端。运行 `npm run sync` 生成各端资源。

> [!info]- iOS 适配
> 优先验证基础记账、重启恢复和系统分享。详见 [[live#多端开发]]。

> [!tip]- 日期差一天或旧测试失败
> - 账单日期只使用 [[#界面与输入|本地日期函数]]。
> - 旧测试失败时，先按 [[#逻辑测试]] 核对断言是否过期，再决定是否调整代码。
