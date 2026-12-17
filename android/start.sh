#!/usr/bin/env bash
# Start an Android emulator, wait for it to finish booting, and print its
# serial. The emulator keeps running in the background after this exits.
#
#   android-start [AVD] [PORT]
#
# Env: ANDROID_AVD, ANDROID_PORT, ANDROID_HEADLESS (auto|1|0),
#      ANDROID_BOOT_TIMEOUT (seconds, default 300)

avd="${1:-${ANDROID_AVD:-}}"
port="${2:-${ANDROID_PORT:-5554}}"

if [[ -z "$avd" ]]; then
  echo "usage: android-start [AVD] [PORT]" >&2
  exit 2
fi

if (( port < 5554 || port > 5682 || port % 2 != 0 )); then
  echo "android-start: port must be even and between 5554 and 5682 (got $port)" >&2
  exit 2
fi

find_sdk() {
  local dir
  for dir in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Android/Sdk" "$HOME/Library/Android/sdk"; do
    if [[ -n "$dir" && -x "$dir/emulator/emulator" ]]; then
      printf '%s\n' "$dir"
      return 0
    fi
  done
  return 1
}

sdk="$(find_sdk || true)"
if [[ -n "$sdk" ]]; then
  emulator="$sdk/emulator/emulator"
  adb="$sdk/platform-tools/adb"
  [[ -x "$adb" ]] || adb="$(command -v adb || true)"
else
  emulator="$(command -v emulator || true)"
  adb="$(command -v adb || true)"
fi

if [[ -z "$emulator" ]]; then
  echo "android-start: could not find the Android emulator (set ANDROID_HOME or put emulator on PATH)" >&2
  exit 1
fi
if [[ -z "$adb" ]]; then
  echo "android-start: could not find adb (set ANDROID_HOME or put adb on PATH)" >&2
  exit 1
fi

avds="$("$emulator" -list-avds 2>/dev/null | tr -d '\r' || true)"
if ! grep -Fxq -- "$avd" <<<"$avds"; then
  echo "android-start: AVD \"$avd\" not found. Available AVDs:" >&2
  if [[ -n "$avds" ]]; then printf '%s\n' "$avds" >&2; else echo "  (none)" >&2; fi
  exit 1
fi

serial="emulator-$port"

state="$("$adb" -s "$serial" get-state 2>/dev/null || true)"
if [[ "$state" == "device" ]]; then
  boot="$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [[ "$boot" == "1" ]]; then
    echo "$serial"
    exit 0
  fi
fi

headless="${ANDROID_HEADLESS:-auto}"
if [[ "$headless" == "auto" ]]; then
  if [[ -n "${CI:-}" || -n "${SSH_CONNECTION:-}" || -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    headless=1
  else
    headless=0
  fi
fi

args=(-avd "$avd" -port "$port" -read-only -no-snapshot-save -no-boot-anim -no-audio -no-metrics -crash-report-mode never)
if [[ "$headless" == "1" ]]; then
  args+=(-no-window -no-snapshot-load -gpu swiftshader_indirect)
fi

log="${TMPDIR:-/tmp}/emulator-$port.log"
nohup "$emulator" "${args[@]}" </dev/null >"$log" 2>&1 &
pid=$!

timeout="${ANDROID_BOOT_TIMEOUT:-300}"
deadline=$(( $(date +%s) + timeout ))

while true; do
  boot="$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [[ "$boot" == "1" ]]; then
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "android-start: emulator exited during boot. Last log lines ($log):" >&2
    tail -n 20 "$log" >&2 || true
    exit 1
  fi
  if (( $(date +%s) >= deadline )); then
    echo "android-start: $serial did not boot within ${timeout}s (log: $log)" >&2
    tail -n 20 "$log" >&2 || true
    exit 1
  fi
  sleep 1
done

echo "$serial"
