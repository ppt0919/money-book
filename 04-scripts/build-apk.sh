#!/bin/bash
# ============================================================
# 记账本 一键打安卓包（覆盖升级用）
# 用法：  ./04-scripts/build-apk.sh 0.01        # 只指定版本名，versionCode 自动 +1
#         ./04-scripts/build-apk.sh 0.01 10     # 同时手动指定 versionCode=10
# ------------------------------------------------------------
# 覆盖升级三要素（脚本自动保证前两个）：
#   1) applicationId 永远是 com.kern.moneybook（不要改）
#   2) 签名永远用同一把 keystore（不要换，换了旧版就装不上新版）
#   3) versionCode 必须比手机上装的大 —— 本脚本每次自动 +1
#
# 依赖环境变量（可用环境变量覆盖默认值）：
#   JAVA_HOME         JDK 17
#   ANDROID_HOME      Android SDK（含 build-tools 34.0.0 / platforms/android-35）
#   GRADLE_BIN        gradle 可执行文件（默认用 ANDROID_HOME 同级的 gradle-8.2/bin/gradle）
#   GRADLE_USER_HOME  gradle 缓存目录
#   ANDROID_USER_HOME android 用户目录（避免依赖 ~/.android）
#   MONEYBOOK_KEYSTORE 签名文件路径（默认 02-android/keystore/moneybook.keystore）
# ============================================================
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"          # money-book-app/
ANDROID_DIR="$ROOT/02-android"
WEB_DIR="$ROOT/01-web"
GRADLE_FILE="$ANDROID_DIR/app/build.gradle"

NEW_NAME="${1:-}"
NEW_CODE="${2:-}"

if [ -z "$NEW_NAME" ]; then
  echo "用法: $0 <versionName> [versionCode]"
  echo "例:   $0 0.01"
  exit 1
fi

CUR_CODE=$(grep -oE 'versionCode [0-9]+' "$GRADLE_FILE" | grep -oE '[0-9]+')
if [ -z "$NEW_CODE" ]; then
  NEW_CODE=$((CUR_CODE + 1))
fi

echo "==> 版本: $CUR_CODE -> $NEW_CODE ，versionName=$NEW_NAME"
perl -0pi -e "s/versionCode \d+/versionCode $NEW_CODE/" "$GRADLE_FILE"
perl -0pi -e "s/versionName \"[^\"]*\"/versionName \"$NEW_NAME\"/" "$GRADLE_FILE"

# 同步最新前端资源到安卓 assets（保持子目录结构 css/ js/ assets/）
echo "==> 同步前端资源到 assets/"
rm -rf "$ANDROID_DIR/app/src/main/assets"
mkdir -p "$ANDROID_DIR/app/src/main/assets"
cp -R "$WEB_DIR"/* "$ANDROID_DIR/app/src/main/assets/"

# 构建
cd "$ANDROID_DIR"
: "${JAVA_HOME:?请设置 JAVA_HOME 指向 JDK 17}"
: "${ANDROID_HOME:?请设置 ANDROID_HOME 指向 Android SDK}"
GRADLE_BIN="${GRADLE_BIN:-$(dirname "$ANDROID_HOME")/gradle-8.2/bin/gradle}"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$ANDROID_DIR/.gradle}"
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$ANDROID_DIR/androiddir}"
unset ANDROID_SDK_HOME
"$GRADLE_BIN" :app:assembleRelease --no-daemon

APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
sleep 1

# 校验
echo "==> 校验签名与版本"
"$ANDROID_HOME/build-tools/34.0.0/apksigner" verify --print-certs "$APK" 2>/dev/null | grep "SHA-256 digest"
"$ANDROID_HOME/build-tools/34.0.0/aapt2" dump badging "$APK" 2>/dev/null | grep -E "^package" | head -1

# 部署到 05-apk/
OUT_NAME="记账本-v${NEW_NAME}.apk"
mkdir -p "$ROOT/05-apk"
cp "$APK" "$ROOT/05-apk/$OUT_NAME"

echo ""
echo "✅ 完成：$OUT_NAME （versionCode=$NEW_CODE）"
echo "   位置： 05-apk/$OUT_NAME"
echo "   直接装到手机上即可覆盖升级，数据保留。"
