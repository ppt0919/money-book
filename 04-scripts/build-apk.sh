#!/bin/bash
# ============================================================
# 小鳄有余 按 CPU 架构生成四个安卓包（覆盖升级用）
# 用法：  ./04-scripts/build-apk.sh 0.01        # 只指定版本名，versionCode 自动 +1
#         ./04-scripts/build-apk.sh 0.01 10     # 同时手动指定 versionCode=10
# ------------------------------------------------------------
# 覆盖升级三要素（脚本自动保证前两个）：
#   1) applicationId 永远是 com.kern.moneybook（不要改）
#   2) 签名永远用同一把 keystore（不要换，换了旧版就装不上新版）
#   3) versionCode 必须比手机上装的大 —— 本脚本每次自动 +1
#
# 依赖环境变量（可用环境变量覆盖默认值）：
#   JAVA_HOME         JDK 21
#   ANDROID_HOME      Android SDK（含 build-tools 34.0.0 / platforms/android-35）
#   GRADLE_BIN        gradle 可执行文件（默认用 ANDROID_HOME 同级的 gradle-8.11.1/bin/gradle）
#   GRADLE_USER_HOME  gradle 缓存目录
#   ANDROID_USER_HOME android 用户目录（避免依赖 ~/.android）
#   MONEYBOOK_KEYSTORE 签名文件路径（默认 02-android/keystore/moneybook.keystore）
# ============================================================
set -eo pipefail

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

cd "$ROOT"
[[ "$NEW_NAME" =~ ^[0-9]+(\.[0-9]+)+$ && "$NEW_CODE" =~ ^[1-9][0-9]*$ && "$NEW_CODE" -gt "$CUR_CODE" ]] || { echo "请核对版本号及递增的构建号"; exit 1; }
grep -Fq "const APP_VERSION = '$NEW_NAME'" "$WEB_DIR/js/app.js" || { echo "请先同步 APP_VERSION"; exit 1; }
: "${MONEYBOOK_STORE_PASSWORD:?请配置签名密码}"
test -s 04-scripts/android-resources.spki || { echo "缺少安卓资源验签公钥"; exit 1; }
export RESOURCE_BUILD=0
npm run build:web
./node_modules/.bin/cap sync android

OUT="$ROOT/05-apk/v${NEW_NAME}-${NEW_CODE}"
if [ -e "$OUT" ]; then echo "输出目录已存在：$OUT"; exit 1; fi

echo "==> 版本: $CUR_CODE -> $NEW_CODE ，versionName=$NEW_NAME"
perl -0pi -e "s/versionCode \d+/versionCode $NEW_CODE/" "$GRADLE_FILE"
perl -0pi -e "s/versionName \"[^\"]*\"/versionName \"$NEW_NAME\"/" "$GRADLE_FILE"

# 构建
cd "$ANDROID_DIR"
: "${JAVA_HOME:?请设置 JAVA_HOME 指向 JDK 21}"
: "${ANDROID_HOME:?请设置 ANDROID_HOME 指向 Android SDK}"
GRADLE_BIN="${GRADLE_BIN:-$(dirname "$ANDROID_HOME")/gradle-8.11.1/bin/gradle}"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$ANDROID_DIR/.gradle}"
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$ANDROID_DIR/androiddir}"
unset ANDROID_SDK_HOME
"$GRADLE_BIN" :app:assembleRelease -PsplitAbis=true --no-daemon --max-workers=2

TOOLS="$ANDROID_HOME/build-tools/34.0.0"
mkdir -p "$ROOT/05-apk"
STAGE=$(mktemp -d "$ROOT/05-apk/.staging-XXXXXX")
trap 'rm -rf "$STAGE"' EXIT
APK_DIR="$ANDROID_DIR/app/build/outputs/apk/release"
for ABI in arm64-v8a armeabi-v7a x86 x86_64; do
  APK="$APK_DIR/app-$ABI-release.apk"
  # Some Gradle configurations collapse identical outputs when the app has no native code.
  if [ ! -f "$APK" ]; then
    APK="$APK_DIR/app-release.apk"
    test -f "$APK" || { echo "缺少 $ABI 对应的构建产物"; exit 1; }
    unzip -Z1 "$APK" > "$STAGE/files.txt"
    if grep -q '^lib/[^/]*/.*\.so$' "$STAGE/files.txt"; then
      echo "通用包包含原生库，不能替代 $ABI 分包"
      exit 1
    fi
  fi
  "$TOOLS/apksigner" verify --print-certs "$APK" > "$STAGE/cert.txt"
  grep -Fqx 'Signer #1 certificate SHA-256 digest: 3fb12d830544c24c44e888dd46cb25bfab4c37ca24dfa0ab125ee3f4361d9d89' "$STAGE/cert.txt"
  "$TOOLS/aapt2" dump badging "$APK" > "$STAGE/badging.txt"
  grep -F "package: name='com.kern.moneybook' versionCode='$NEW_CODE' versionName='$NEW_NAME'" "$STAGE/badging.txt"
  unzip -tq "$APK" > /dev/null
  unzip -Z1 "$APK" > "$STAGE/files.txt"
  # With no native libraries the same bytecode supports every ABI.
  if grep -q '^lib/[^/]*/.*\.so$' "$STAGE/files.txt"; then
    grep -Fx "native-code: '$ABI'" "$STAGE/badging.txt"
  fi
  for JS in app updates entry plan backup; do
    unzip -p "$APK" "assets/public/js/$JS.js" | cmp - "$ROOT/dist/js/$JS.js"
  done
  cp "$APK" "$STAGE/小鳄有余-v${NEW_NAME}-$ABI.apk"
done
rm "$STAGE/cert.txt" "$STAGE/badging.txt" "$STAGE/files.txt"
(cd "$STAGE" && shasum -a 256 ./*.apk > SHA256SUMS && shasum -a 256 -c SHA256SUMS)
mv "$STAGE" "$OUT"
trap - EXIT
echo "已生成四个独立 APK（versionCode=${NEW_CODE}）"
echo "位置：$OUT"
echo "按设备架构选择一个安装包。升级前请逐本导出账本。"
