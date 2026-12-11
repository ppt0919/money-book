# 记账本 (MoneyBook)

一个**纯本地、隐私优先**的手机记账工具。优先做成安卓 App（WebView 壳 + 前端），也支持安装为 PWA 在浏览器使用。数据全部保存在本机，不上传任何服务器。

> 版本：**v0.02**（多期生活费切换、攒钱明细弹层删除、账户对账、微信账单导入、导航精简等）

## ✨ 功能

- **极速手动记账**：自定义数字键盘 + 算式计算（如 `12.5+8`），最近分类置顶，支持"保存并再记一笔"连续记账
- **多账本**：可建多个账本，互相独立；清空 / 导出 / 导入均以**单个账本**为单位
- **多账户 / 转账**：现金 / 银行卡 / 微信 / 支付宝 / 信用卡等账户分别记账，按账本自动算余额（期初 + 收入 − 支出 + 转入 − 转出）；支持账户间转账；账户可「对账」（填入真实余额自动校正账面）；首页显示各账户余额与合计
- **预算与生活费周期**：面向大学生"发生活费就开一期"的周期记账——本期还能花多少、日均可用、提前花完预警、分类预算、攒钱目标
- **收支分类统计**：按月 / 本周期 / 按年统计，日均支出
- **好物账 · 日均成本**：记录电脑/手机/相机等好物，自动算出「从买到今天平均每天花了多少钱」（日均/月均/年均成本、已用天数），用得越久越"回本"，直观判断值不值
- **AI 对话记账（DeepSeek）**：像聊天一样说"午饭 35"，自动解析成记录；联网且有 Key 时用 DeepSeek，离线/无 Key 时用本地关键词解析兜底
- **微信支付自动记账**（仅安卓）：读取系统"微信支付"通知，自动记成支出（不登录微信、不碰账号，无封号风险）；可绑定记入指定账户，默认自动匹配「微信」类账户；可导入微信账单 CSV 逐笔核对（按交易单号去重）
- **周期账单到期提醒**：安卓用系统通知（App 关闭也能提醒），浏览器用 Web Notification
- **数据备份**：导出为版本化 JSON 文件，可合并导入 / 覆盖导入
- **双主题**：极简白 / 暗夜墨 / 跟随系统
- **多界面设置**：设置页改为菜单式入口（主题外观 / AI 记账 / 微信支付自动记账 / 周期账单提醒 / 数据备份与恢复 / 关于 App），每项点进独立子页；「关于 App」显示版本号与简要说明
- **底部 5 个标签**：首页 / 统计 / ＋ / 计划 / 我的（「计划」为生活费周期页，顶部可切换/更改任意多期、无周期时自动创建本期；「我的」= 账户管理 + 设置入口，周期账单在 我的 → 周期账单）

## 📁 目录结构

```
money-book-app/
├── 01-web/                  # 前端（PWA / WebView 共用）
│   ├── index.html
│   ├── css/app.css
│   ├── js/app.js            # 全部应用逻辑（记账/预算/生活费/好物账/账户/AI/备份/主题）
│   ├── sw.js                # Service Worker（离线缓存，网络优先）
│   ├── manifest.webmanifest # PWA 清单
│   └── assets/icons/        # 应用图标（各尺寸）
│
├── 02-android/              # 安卓原生壳工程（Gradle）
│   ├── app/build.gradle
│   ├── build.gradle / settings.gradle / gradle.properties
│   ├── keystore/            # 签名文件（不入库，见 .gitignore）
│   └── app/src/main/
│       ├── AndroidManifest.xml
│       ├── assets/          # 由 01-web 拷贝进来（构建时同步）
│       ├── java/com/kern/moneybook/
│       │   ├── MainActivity.java            # WebView 壳 + 原生桥
│       │   ├── WeChatPayListenerService.java# 微信支付通知监听
│       │   └── RecurringReminder.java       # 周期账单到期提醒
│       └── res/             # 图标、主题、字符串
│
├── 03-backend-gateway/      # 微信/AI 网关对接层（Node.js，可选）
│   ├── ai-core.js           # 无 DOM 的 AI 记账核心（可复用）
│   ├── server.js            # HTTP 网关：POST /api/message
│   ├── wechaty-bridge.js    # wechaty 接入示例
│   └── demo-offline.js
│
├── 04-scripts/              # 构建脚本
│   └── build-apk.sh         # 一键同步 assets + 升版本号 + 打包 + 校验
│
├── 05-apk/                  # 构建产物（APK）
├── 06-docs/                 # 文档（安卓更新说明等）
└── 07_design/               # 设计稿 / 预览图
```

## 🚀 开发与构建

### 前端（网页 / PWA）
直接用任意静态服务器打开 `01-web/` 即可，例如：

```bash
cd 01-web
python3 -m http.server 8890 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8890/
```

### 安卓 App
需要 JDK 17 + Android SDK（API 35）+ Gradle 8.2。先准备签名文件 `02-android/keystore/moneybook.keystore`，然后：

```bash
cd 02-android
# 同步前端资源到 app/src/main/assets（脚本里已包含此步）
../04-scripts/build-apk.sh
```

产物输出到 `05-apk/`。**覆盖升级要求**：`applicationId` 不变（`com.kern.moneybook`）、签名证书不变、`versionCode` 递增。

## 🔐 隐私

- 所有数据保存在本机（安卓 App 私有目录 / 浏览器 localStorage），**不上传任何服务器**
- DeepSeek API Key 只保存在本机，不随备份导出
- 微信支付自动记账只读取系统通知，不登录微信、不触碰账号

## 📄 许可

[Apache License 2.0](LICENSE)
