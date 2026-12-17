# simulator.nix

Minimal, Deno-based Nix flake apps to start and stop an Android emulator or an
iOS Simulator. Two outputs: `android` and `ios`, each with `start` and `stop`
subcommands. The lifecycle logic is vendored from
[serve-emu](https://github.com/jiunshinn/serve-emu) (Android) and
[serve-sim](https://github.com/EvanBacon/serve-sim) (iOS), stripped down to
boot/verify/stop handling.

## Android

```sh
nix run .#android -- start Pixel_9_API_35
nix run .#android -- start --avd Pixel_9_API_35 --port 5556 --restart
nix run .#android -- stop emulator-5554       # or 5554; defaults to emulator-5554
nix run .#android -- stop all
```

`android start` finds the SDK via `ANDROID_HOME`, `ANDROID_SDK_ROOT`,
`~/Android/Sdk`, or `~/Library/Android/sdk` (or `emulator`/`adb` on `PATH`),
allocates a free console port in 5554–5682, launches the emulator detached with
`-read-only`, waits for `sys.boot_completed=1` and verifies the booted AVD is
the one requested before printing the serial. If the AVD is already running it
is reused (unless `--restart`). Headless (cold boot, SwiftShader) in CI, over
SSH, or when Linux has no display; `ANDROID_HEADLESS=1`/`0` or
`--window`/`--no-window` override it. `--gpu MODE` and `--boot-timeout SECONDS`
override the defaults. Logs go to `$TMPDIR/android-simulator-<port>.log`.

`android stop` asks the console to kill the emulator and waits for it to vanish
from `adb devices`.

## iOS (macOS only)

```sh
nix run .#ios -- start "iPhone 17"
nix run .#ios -- start "iPhone 17" --show-window
nix run .#ios -- stop "iPhone 17"
nix run .#ios -- stop all
```

`ios start` resolves the simulator by name or UDID (or picks a booted iOS
simulator / the newest available iPhone when omitted), runs `simctl boot` if
needed, and waits with `simctl bootstatus <udid>` (without `-b`) only for a
boot it requested. `--show-window` / `IOS_SHOW_WINDOW=1` opens Simulator.app.
`--device-set PATH` / `IOS_DEVICE_SET` targets a CoreSimulator device set.

## Development

```sh
nix flake check
nix develop --command deno check packages/android/main.ts packages/ios/main.ts tests/android_test.ts tests/ios_test.ts
nix develop --command deno test -A tests/
nix develop --command deno fmt packages/android packages/ios packages/desktop tests
```
