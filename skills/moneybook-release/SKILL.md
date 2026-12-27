---
name: moneybook-release
description: 在小鳄有余 money-book 项目打包签名 Android APK、发布 GitHub 正式版或发布签名 Web 小更新时使用。区分仅打包和公开发布。所有检查在发布前完成，发布成功后同步 skills/agent.md，不做发布后检验。
---

# 小鳄有余发布

在 `ppt0919/money-book` 仓库根目录操作。按用户的明确授权执行。仅请求打包时交付本地文件，不推送源码或创建 Release。每次发布一个通用 APK、对应源码及校验文件，清单自动更新。发布小更新时只上传签名资源。原生桥、权限或 Android 工程变更需要新版 APK。

## 发布前

1. 读 `skills/agent.md` 的环境配置和打包说明，核对 `origin/main`、已用标签、草稿及本地改动。保留无关文件。发布凭据通过本机凭据管理器或受保护的环境注入，禁止写入脚本、日志和仓库。
2. 选择版本。APK 先改 `01-web/js/app.js` 的 `APP_VERSION`，由打包脚本同步 Gradle 并递增一次构建号。小更新保持原生版本，取未占用且递增的全局 `web-N` 序号。共享前端变更时同步 HTML、Service Worker 和注册 URL 的缓存版本。
3. 运行 `npm test`，按需 `npm run sync`。更新开发清单、安装说明和版本说明。公开说明用中文写用户可见的功能，APK 说明提示逐本导出、覆盖安装，无需选择 CPU 架构。只暂存本次源码、测试和文档，排除签名文件、账本、构建产物和本机临时目录。发布前提交并推送对应源码至 `origin/main`，使用完整提交 SHA。

## Android 安装包

在提交版本号之前运行 `bash 04-scripts/build-apk.sh "$VERSION"`。使用原签名与包名 `com.kern.moneybook`。构建失败先核对 Gradle 版本及已有产物，避免重复递增。正式版只交付一个 `MoneyBook-v<版本>-universal.apk`。若重新引入原生库，先确认通用包兼容四种 ABI。核对脚本的证书、版本、APK 完整性及内置资源检查。仅打包到此停止。

仅调整同一版本的附件时，若原 APK 已验证为同一通用二进制，复用签名、不更改版本或标签。先准备新附件及匹配的校验文件，仅按用户授权移除指定旧附件。最后编辑 Release 说明触发清单同步，随后同步 `skills/agent.md`。

新版本准备本机说明文件后，在源码推送完成时执行以下命令。脚本从 Gradle 读取版本，使用 Git 凭据助手或 `GH_TOKEN`。草稿阶段按线上文件名生成 `SHA256SUMS`，核对通用 APK 与校验文件两份附件的字节数及摘要。草稿仅复用相同标签、提交、标题及说明的匹配项。

```bash
RELEASE=skills/moneybook-release/scripts/android.py
python3 "$RELEASE" draft "$NOTES_FILE"
# 用草稿数据模拟旧版发现新包、新版不重复提示。必要的 CI 检查在此完成。
python3 "$RELEASE" publish "$NOTES_FILE"
```

## Web 小更新

使用 `node 04-scripts/resources-mac.mjs check`，再用 `node 04-scripts/resources-mac.mjs sign "$N" "$NOTES"`。发布前核对 `release/web.zip` 与 `release/description.md` 的目标原生版本、序号、签名和 SHA-256。用匹配的旧客户端模拟升级。推送对应源码后，创建 `web-N` 草稿，正文保留完整签名行，上传 `web.zip` 并核对草稿。以 `make_latest=false` 公开，保留 APK 的最新正式版位置。

## 发布成功后同步 agent.md

公开草稿的写请求是最后一次 Release 请求。GitHub 返回成功后，**每次都要同步 `skills/agent.md`**，包括新版 APK 和 Web 小更新。直接使用本次发布参数、提交 SHA 和成功响应，禁止为写文档重新查询线上状态。

1. 更新文档的 `updated` 和「项目现状与已确认方向」，写入发布日期、发布页链接、对应源码提交及主要改动。APK 更新 `baseline`、原生版本、构建号和内置资源版本。小更新保留原生基线，注明适用的 APK 版本和 `web-N`。
2. 仅提交并推送本次文档同步到 `origin/main`，保留指向发布源码的原标签。文档同步失败时说明具体状态，单独补同步，禁止重复发布。
3. 回复版本、下载链接、安装提示及文档同步结果。**不做发布后检验**，包括回下载、重算摘要、查询 Release 或标签、探测更新、读取清单、轮询 CI 和等待同步。`.github/workflows/update-index.yml` 自动维护 `codex/updates` 上的 `android.json`。不要宣称已验证同步或真机效果。

公开请求超时或结果不明时，说明状态未知，停止自动重试和查询。明确失败时保留草稿，修复失败原因后再继续。用户之后单独要求排查时再执行相应检查。
