#!/usr/bin/env bash
# Shut down a booted iOS simulator by name or UDID, or all simulators.
# macOS only.
#
#   ios-stop [NAME|UDID|all]
#
# Env: IOS_SIMULATOR.

target="${1:-${IOS_SIMULATOR:-}}"
if [[ "$target" == "all" ]]; then
  xcrun simctl shutdown all >/dev/null 2>&1 || true
  echo "stopped all simulators"
  exit 0
fi
if [[ -z "$target" ]]; then
  echo "usage: ios-stop <simulator-name-or-udid|all>" >&2
  exit 2
fi

udids="$(xcrun simctl list devices -j | jq -r --arg q "$target" '
  [.devices[][] | select(.isAvailable != false)] as $all
  | (($all | map(select(.udid == $q)) | map(.udid))
     + ($all | map(select(.name == $q and .state == "Booted")) | map(.udid)))
  | unique[]
')"

if [[ -z "$udids" ]]; then
  echo "ios-stop: no booted simulator matching \"$target\"" >&2
  exit 0
fi

while IFS= read -r udid; do
  xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
  echo "stopped $udid"
done <<<"$udids"
