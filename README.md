# simulator.nix

Packages [callstack/agent-device](https://github.com/callstack/agent-device)
as a Nix flake app. agent-device is a CLI, daemon, MCP server, and Node.js
API that lets AI coding agents inspect, control, and verify apps on iOS,
Android, macOS, Linux, TV, and web targets — via token-efficient
accessibility snapshots (`@e2 [button] "Add"`) instead of screenshots alone.
It boots simulators/emulators itself (`boot`, or implicitly via `open`) and
shuts down only devices it booted (`close`, `close --shutdown`).

Outputs: `.#default` (also `.#agent-device`) is generic agent-device;
`#android` defaults to Android and `#ios` (macOS only) defaults to iOS,
via `AGENT_DEVICE_PLATFORM` — an explicit `--platform` still wins.

```sh
nix run .# -- doctor
nix run .#ios -- open Contacts
nix run .#ios -- press @e2 --settle
nix run .#ios -- screenshot ./evidence.png
nix run .#ios -- close
nix run .#android -- devices
```

Or expose it as MCP tools to your agent (`agent-device mcp`, stdio).

## Packaging

Upstream ships only an npm tarball: zero runtime dependencies (bundled by
tsdown), prebuilt signed Android helper APKs, and the Apple
runner/snapshot-bridge **sources**, which `xcodebuild` compiles on the host
at first use. So this flake pins the tarball by hash (`fetchurl`), preserves
its layout verbatim in the store, and wraps `bin/agent-device.mjs` with
Node 24 (`>=22.12` required; web needs `>=24`). On Linux, `adb` from
nixpkgs `android-tools` is put on `PATH`; the `emulator` binary and Xcode
(`xcrun`/`xcodebuild`) still come from the host Android SDK / Xcode install.

Runtime state (daemon registry, sessions, runner builds) lives in
`~/.agent-device` (override: `AGENT_DEVICE_STATE_DIR`) — it must be a real
writable directory, never a Nix store path. The update notifier is disabled
in the wrapper (`AGENT_DEVICE_NO_UPDATE_NOTIFIER=1`); `plugins add` still
runs real `npm install` for first-party plugins (macOS/Linux/web/cloud
providers) unless you pre-provision them.

agent-device is pre-1.0 (0.22.x) with breaking changes between minors.
To bump: edit `version` and `hash` in
`packages/agent-device/flake-module.nix`, e.g. with
`nix store prefetch-file https://registry.npmjs.org/agent-device/-/agent-device-<version>.tgz`.

## Development

```sh
nix flake check
nix build .#default .#android
./result/bin/agent-device doctor
```

This repo previously carried ad-hoc Deno lifecycle CLIs for Android/iOS, a
desktop display/MCP app, and a vendored Tapsmith SDK. All of that was
removed in favour of agent-device.
