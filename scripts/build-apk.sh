#!/usr/bin/env bash
# Build the Nexus7 Arena Android app as a signed RELEASE apk (no Gradle needed).
#
#   npm run apk                                   -> dist/android/nexus7-arena-v<version>.apk
#   NX7_APP_URL=https://your-site.com npm run apk -> the app opens that address straight away (else it asks once)
#
# Needs: Java (javac), Android build-tools (aapt2, zipalign, apksigner), android.jar (API 23+) and a dexer
# (d8 or dalvik-exchange). On Ubuntu/Debian:  sudo apt-get install android-sdk android-sdk-platform-23 dalvik-exchange
#
# Signing: NX7_KEYSTORE=/path/release.keystore NX7_KEY_ALIAS=nexus7 NX7_KS_PASS=... (password from the environment,
# never stored in the repo). Without NX7_KEYSTORE a keystore is created ONCE in ~/.nexus7/ (outside the repo) and
# reused. Keep that keystore safe: updates to an installed app must be signed with the same key.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/android"
OUT="$ROOT/dist/android"
B="$ROOT/dist/android/build"
SDK="${ANDROID_SDK:-${ANDROID_HOME:-/usr/lib/android-sdk}}"
BT="${ANDROID_BUILD_TOOLS:-$(ls -d "$SDK"/build-tools/*/ 2>/dev/null | sort -V | tail -1)}"
JAR="${ANDROID_JAR:-$(ls "$SDK"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)}"
AAPT2="${BT}aapt2"; ZIPALIGN="${BT}zipalign"; APKSIGNER="${BT}apksigner"
[ -x "$AAPT2" ] || AAPT2="$(command -v aapt2)"; [ -x "$ZIPALIGN" ] || ZIPALIGN="$(command -v zipalign)"; [ -x "$APKSIGNER" ] || APKSIGNER="$(command -v apksigner)"
[ -f "$JAR" ] || { echo "android.jar not found (set ANDROID_JAR)"; exit 1; }

VERSION="$(node -p "require('$ROOT/package.json').version")"
IFS=. read -r MA MI PA <<< "$VERSION"
CODE=$(( ${MA:-0} * 10000 + ${MI:-0} * 100 + ${PA:-0} ))
APP_URL="${NX7_APP_URL:-}"
case "$APP_URL" in ""|https://*) ;; *) echo "NX7_APP_URL must start with https://"; exit 1 ;; esac

echo "Nexus7 Arena apk v$VERSION (code $CODE) — android.jar: $JAR"
rm -rf "$B"; mkdir -p "$B/gen/com/nexus7arena/app" "$B/classes" "$OUT"

# Build constants (version + optional default site address)
cat > "$B/gen/com/nexus7arena/app/BuildInfo.java" <<EOF
package com.nexus7arena.app;
final class BuildInfo {
    static final String VERSION = "$VERSION";
    static final String DEFAULT_URL = "$APP_URL";
    private BuildInfo() { }
}
EOF

# 1. resources + manifest
"$AAPT2" compile --dir "$SRC/res" -o "$B/res.zip"
"$AAPT2" link -o "$B/base.apk" -I "$JAR" --manifest "$SRC/AndroidManifest.xml" -A "$SRC/assets" --java "$B/gen" \
  --min-sdk-version 23 --target-sdk-version 34 --version-code "$CODE" --version-name "$VERSION" "$B/res.zip"

# 2. Java -> classes -> dex
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -classpath "$JAR" -d "$B/classes" \
  $(find "$SRC/src" "$B/gen" -name '*.java')
if command -v d8 >/dev/null 2>&1; then d8 --release --min-api 23 --lib "$JAR" --output "$B" $(find "$B/classes" -name '*.class')
else dalvik-exchange --dex --min-sdk-version=23 --output="$B/classes.dex" "$B/classes"; fi

# 3. package, align, sign
cp "$B/base.apk" "$B/unsigned.apk"
(cd "$B" && zip -q -X unsigned.apk classes.dex)
"$ZIPALIGN" -f -p 4 "$B/unsigned.apk" "$B/aligned.apk"

KS="${NX7_KEYSTORE:-$HOME/.nexus7/release.keystore}"; ALIAS="${NX7_KEY_ALIAS:-nexus7}"
if [ -z "${NX7_KEYSTORE:-}" ]; then
  mkdir -p "$HOME/.nexus7"; chmod 700 "$HOME/.nexus7"
  if [ ! -f "$KS" ]; then
    head -c 24 /dev/urandom | base64 | tr -d '/+=' > "$HOME/.nexus7/release.pass"; chmod 600 "$HOME/.nexus7/release.pass"
    keytool -genkeypair -keystore "$KS" -storetype PKCS12 -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 10000 \
      -dname "CN=Nexus7 Arena, O=Nexus7 Arena, C=BD" -storepass "$(cat "$HOME/.nexus7/release.pass")" 2>/dev/null
    echo "Created a release keystore at $KS (password in $HOME/.nexus7/release.pass). Back both up privately."
  fi
  export NX7_KS_PASS="$(cat "$HOME/.nexus7/release.pass")"
fi
: "${NX7_KS_PASS:?Set NX7_KS_PASS for the keystore}"
APK="$OUT/nexus7-arena-v$VERSION.apk"
"$APKSIGNER" sign --ks "$KS" --ks-key-alias "$ALIAS" --ks-pass env:NX7_KS_PASS --out "$APK" "$B/aligned.apk"
"$APKSIGNER" verify --print-certs "$APK" | grep -E "Signer #1 certificate (DN|SHA-256)" || true
rm -f "$APK.idsig"
echo "APK: $APK ($(du -h "$APK" | cut -f1))"
