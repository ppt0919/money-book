#!/bin/bash
# Run only on a new, disposable simulator. Never modifies an installed app.
set -eu
sim="${1:?Missing test simulator UDID}"
app=".tools/ios/Build/Products/Debug-iphonesimulator/App.app"
id=com.kern.moneybook.dev
if xcrun simctl get_app_container "$sim" "$id" data >/dev/null 2>&1; then exit 1; fi
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")" = "$id"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
cp -R "$app" "$temp/App.app"
cp tests/ios-smoke.js "$temp/App.app/public/"
sed -i '' 's@</body>@<script src="ios-smoke.js"></script></body>@' "$temp/App.app/public/index.html"
xcrun simctl install "$sim" "$temp/App.app"
data=$(xcrun simctl get_app_container "$sim" "$id" data)
for expected in first second; do
  xcrun simctl launch "$sim" "$id"
  for ((i=0; i<180; i++)); do
    result=$(cat "$data/Documents/qa.txt" 2>/dev/null || true)
    if [[ "$result" == "$expected" || "$result" == error* ]]; then break; fi
    sleep 1
  done
  echo "Expected $expected. Observed $result"
  test "$result" = "$expected"
  xcrun simctl terminate "$sim" "$id"
done
