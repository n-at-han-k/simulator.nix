{ ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      version = "0.22.6";
      # Upstream publishes only an npm tarball (no Nix packaging). It is
      # self-contained: zero runtime dependencies, everything bundled by
      # tsdown, plus prebuilt Android helper APKs and the Apple runner /
      # snapshot-bridge sources (compiled on the host at first use).
      # Keep the unpacked layout verbatim: the Apple runner project
      # resolves apple/snapshot-bridge relative to itself.
      src = pkgs.fetchurl {
        url = "https://registry.npmjs.org/agent-device/-/agent-device-${version}.tgz";
        hash = "sha256-qPHGFdI0p2cSic1LOPlVaWVcQ4PO4vzNG+4DupyvdYk=";
      };
      mkPkg =
        platform:
        pkgs.stdenvNoCC.mkDerivation {
          pname = "agent-device${lib.optionalString (platform != null) "-${platform}"}";
          inherit version src;
          nativeBuildInputs = [ pkgs.makeWrapper ];
          sourceRoot = "package";
          installPhase =
            let
              platformFlag = lib.optionalString (platform != null) "--set AGENT_DEVICE_PLATFORM ${platform}";
              linuxFlag = lib.optionalString pkgs.stdenv.hostPlatform.isLinux "--prefix PATH : ${lib.getBin pkgs.android-tools}/bin";
              extraFlags = lib.concatStringsSep " " (lib.filter (s: s != "") [ platformFlag linuxFlag ]);
            in
            ''
              runHook preInstall
              mkdir -p $out/lib/agent-device $out/bin
              cp -r . $out/lib/agent-device/
              makeWrapper ${lib.getExe pkgs.nodejs_24} $out/bin/agent-device --add-flags $out/lib/agent-device/bin/agent-device.mjs --set AGENT_DEVICE_NO_UPDATE_NOTIFIER 1 ${extraFlags}
              runHook postInstall
            '';
          meta = {
            description = "CLI, daemon and MCP server letting AI agents control apps on iOS, Android and other devices";
            homepage = "https://github.com/callstack/agent-device";
            license = lib.licenses.mit;
            mainProgram = "agent-device";
          };
        };
      mkApp = pkg: {
        type = "app";
        program = "${pkg}/bin/agent-device";
        meta.description = pkg.meta.description;
      };
      defaultPkg = mkPkg null;
      androidPkg = mkPkg "android";
      iosPkg = mkPkg "ios";
      isDarwin = pkgs.stdenv.hostPlatform.isDarwin;
    in
    {
      # .#default and .#agent-device: generic agent-device.
      # .#android: defaults to --platform android (AGENT_DEVICE_PLATFORM).
      # .#ios: defaults to --platform ios; darwin only, like upstream
      # (the daemon must run on macOS to drive iOS simulators).
      packages = {
        default = defaultPkg;
        agent-device = defaultPkg;
        android = androidPkg;
      } // lib.optionalAttrs isDarwin { ios = iosPkg; };

      apps = {
        default = mkApp defaultPkg;
        agent-device = mkApp defaultPkg;
        android = mkApp androidPkg;
      } // lib.optionalAttrs isDarwin { ios = mkApp iosPkg; };

      checks.agent-device = pkgs.runCommand "agent-device-smoke" { } ''
        export HOME=$TMPDIR
        ${lib.getExe defaultPkg} --help > /dev/null
        ${lib.getExe defaultPkg} help commands > /dev/null
        ${lib.getExe androidPkg} --help > /dev/null
        touch $out
      '';
    };
}
