#!/usr/bin/env bash
# Stop an Android emulator started by android-start.
#
#   android-stop [SERIAL|PORT]
#
# Defaults to emulator-5554. Env: ANDROID_SERIAL, ANDROID_PORT.

target="${1:-${ANDROID_SERIAL:-${ANDROID_PORT:-5554}}}"
case "$target" in
  *[!0-9]*) serial="$target" ;;
  *) serial="emulator-$target" ;;
esac

adb=""
for dir in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Android/Sdk" "$HOME/Library/Android/sdk"; do
  if [[ -n "$dir" && -x "$dir/platform-tools/adb" ]]; then
    adb="$dir/platform-tools/adb"
    break
  fi
done
if [[ -z "$adb" ]]; then
  adb="$(command -v adb || true)"
fi
if [[ -z "$adb" ]]; then
  echo "android-stop: could not find adb (set ANDROID_HOME or put adb on PATH)" >&2
  exit 1
fi

devices="$("$adb" devices 2>/dev/null || true)"
if ! awk '{print $1}' <<<"$devices" | grep -Fxq -- "$serial"; then
  echo "android-stop: $serial is not connected" >&2
  exit 0
fi

"$adb" -s "$serial" emu kill >/dev/null 2>&1 || true

deadline=$(( $(date +%s) + 15 ))
while "$adb" -s "$serial" get-state >/dev/null 2>&1; do
  if (( $(date +%s) >= deadline )); then
    echo "android-stop: $serial is still connected after 15s" >&2
    exit 1
  fi
  sleep 1
done

echo "stopped $serial"
