#!/usr/bin/env bash
# Boot an iOS simulator if needed, wait until it is ready, and print its UDID.
# macOS only.
#
#   ios-start [NAME|UDID]
#
# Env: IOS_SIMULATOR, IOS_SHOW_WINDOW=1 (open Simulator.app).

query="${1:-${IOS_SIMULATOR:-}}"
if [[ -z "$query" ]]; then
  echo "usage: ios-start <simulator-name-or-udid>" >&2
  exit 2
fi

udid="$(xcrun simctl list devices available -j | jq -r --arg q "$query" '
  [.devices[][] | select(.isAvailable != false)] as $all
  | ($all | map(select(.udid == $q)) | .[0].udid)
    // ($all | map(select(.name == $q)) | (map(select(.state == "Booted")) + .)[0].udid)
    // empty
')"

if [[ -z "$udid" ]]; then
  echo "ios-start: no available simulator matching \"$query\"" >&2
  xcrun simctl list devices available >&2 || true
  exit 1
fi

xcrun simctl bootstatus "$udid" -b

if [[ "${IOS_SHOW_WINDOW:-0}" == "1" && -z "${CI:-}" ]]; then
  open -a Simulator --args -CurrentDeviceUDID "$udid"
fi

echo "$udid"
