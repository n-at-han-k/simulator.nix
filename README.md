# simulator.nix

Minimal Nix flake apps to start and stop an Android emulator or an iOS Simulator.

## Android

Finds the Android SDK via `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `~/Android/Sdk`,
or `~/Library/Android/sdk` (or `emulator`/`adb` on `PATH`).

```sh
nix run .#android-start -- Pixel_9_API_35        # optional second arg: port (default 5554)
nix run .#android-stop -- emulator-5554          # or just 5554; defaults to emulator-5554
```

`android-start` launches the emulator with `-read-only`, waits for
`sys.boot_completed=1`, and prints the serial. It runs headless (cold boot,
SwiftShader) in CI, over SSH, or without a display; set `ANDROID_HEADLESS=1` or
`ANDROID_HEADLESS=0` to force either mode. `ANDROID_BOOT_TIMEOUT` defaults to
300 seconds.

## iOS (macOS only)

```sh
nix run .#ios-start -- "iPhone 17"
IOS_SHOW_WINDOW=1 nix run .#ios-start -- "iPhone 17"
nix run .#ios-stop -- "iPhone 17"
nix run .#ios-stop -- all
```

`ios-start` resolves the simulator by name or UDID and runs
`xcrun simctl bootstatus <udid> -b` (boots if needed, waits until ready),
printing the UDID.
