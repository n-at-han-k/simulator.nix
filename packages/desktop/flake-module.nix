{ ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      pname = "simulator-desktop";
      version = "0.1.0";
      src = lib.cleanSourceWith {
        src = ./.;
        filter = path: type: lib.cleanSourceFilter path type;
      };

      # `deno desktop` requires Deno 2.9+; nixpkgs 26.05 has 2.8.3 and we stay
      # on 26.05 for x86_64-darwin support, so use the upstream release binary.
      denoVersion = "2.9.8";
      laufeyVersion = "0.7.0";
      targets = {
        x86_64-linux = {
          triple = "x86_64-unknown-linux-gnu";
          denoHash = "sha256-6JCXW8JUmAe7zAtYT/r9pyzHyTNJ3ZnIBIPdeE9sRgk=";
          libdenortHash = "sha256-K6KeOvGYNy80h0zF5uRetr7OgAuerBenMRJL79Saj7I=";
          laufeyHash = "sha256-b0xeBfk0Eowdd/ehzI6FkzEXHPiomg0uGfXAfPCBsjU=";
        };
        aarch64-linux = {
          triple = "aarch64-unknown-linux-gnu";
          denoHash = "sha256-1JWWwguXiM+PXY3fZEED1L3lbtI5dT8L25K6k2HVGQU=";
          libdenortHash = "sha256-LoEFOAeZ5rFiWWB3HQuZOwcC66YLcnCu6W9soHZKgUY=";
          laufeyHash = "sha256-vX14KKh3k7JuwyNPNrE82wr7di2qlNdGHDfeNm2prMw=";
        };
        x86_64-darwin = {
          triple = "x86_64-apple-darwin";
          denoHash = "sha256-Sy9e3SY5t0cPA0I4syHXAC2N+0cm2FWPUsF6+sNw6yw=";
          libdenortHash = "sha256-TwArlxTHkUEg1VxjXYb18nJkSxKRvym2oAglDlJVh4I=";
          laufeyHash = "sha256-Rt0LQxTQ7V+T9e0Ws7TJ4frwUfxvzLNz+eIzwlPUmqI=";
        };
        aarch64-darwin = {
          triple = "aarch64-apple-darwin";
          denoHash = "sha256-nwv2YDk9our/BEzcdETLCMc/I1hJth0iTYJaGUznyY4=";
          libdenortHash = "sha256-te2zeKBVPSYBjVg81FtCULXTXlEvlrZSjFduN561ehw=";
          laufeyHash = "sha256-8ayUr2G7w8ZLtOd0K4/TMzcEzkVGwrJ5YWoPAK5eZCI=";
        };
      };
      system = pkgs.stdenv.hostPlatform.system;
      target =
        targets.${system}
          or (throw "simulator-desktop: unsupported system ${system}");
      isLinux = pkgs.stdenv.hostPlatform.isLinux;
      isDarwin = pkgs.stdenv.hostPlatform.isDarwin;

      deno = pkgs.stdenvNoCC.mkDerivation {
        pname = "deno";
        version = denoVersion;
        src = pkgs.fetchurl {
          url =
            "https://github.com/denoland/deno/releases/download/v${denoVersion}/deno-${target.triple}.zip";
          hash = target.denoHash;
        };
        nativeBuildInputs = [ pkgs.unzip ]
          ++ lib.optional isLinux pkgs.autoPatchelfHook;
        buildInputs = lib.optionals isLinux [
          pkgs.glibc
          pkgs.stdenv.cc.cc.lib
        ];
        dontConfigure = true;
        dontBuild = true;
        dontUnpack = true;
        dontStrip = true;
        installPhase = ''
          runHook preInstall
          mkdir -p $out/bin $TMPDIR/deno-unpack
          unzip -q "$src" -d $TMPDIR/deno-unpack
          install -m 0755 $TMPDIR/deno-unpack/deno $out/bin/deno
          runHook postInstall
        '';
      };

      libdenortZip = pkgs.fetchurl {
        url =
          "https://dl.deno.land/release/v${denoVersion}/libdenort-${target.triple}.zip";
        hash = target.libdenortHash;
      };
      laufeyTarball = pkgs.fetchurl {
        url =
          "https://github.com/littledivy/laufey/releases/download/v${laufeyVersion}/laufey-webview-${target.triple}.tar.gz";
        hash = target.laufeyHash;
      };

      outputName = if isDarwin then "${pname}.app" else pname;

      pkg = pkgs.stdenv.mkDerivation {
        inherit pname version src;
        nativeBuildInputs = [ deno pkgs.unzip ]
          ++ lib.optionals isLinux [
            pkgs.autoPatchelfHook
            pkgs.makeWrapper
            pkgs.wrapGAppsHook3
          ]
          ++ lib.optionals isDarwin [
            pkgs.makeWrapper
          ];
        buildInputs = lib.optionals isLinux [
          pkgs.gtk3
          pkgs.cairo
          pkgs.glib
          pkgs.webkitgtk_4_1
          pkgs.libsoup_3
          pkgs.glib-networking
          pkgs.stdenv.cc.cc.lib
        ];
        dontConfigure = true;
        dontStrip = true;
        dontWrapGApps = true;
        buildPhase = ''
          runHook preBuild
          export HOME=$TMPDIR
          export DENO_DIR=$TMPDIR/deno

          mkdir -p $TMPDIR/denort
          unzip -q ${libdenortZip} -d $TMPDIR/denort
          export DENORT_DESKTOP_BIN=$(echo $TMPDIR/denort/libdenort*)

          laufeyDir=$DENO_DIR/laufey/${laufeyVersion}/webview/${target.triple}
          mkdir -p $laufeyDir
          tar xzf ${laufeyTarball} -C $laufeyDir
          echo v${laufeyVersion} > $laufeyDir/.downloaded

          deno desktop --no-lock --allow-read --allow-write --allow-env --allow-net --allow-run \
            --backend webview --output ./${outputName} main.ts
          runHook postBuild
        '';
        installPhase = if isLinux then ''
          runHook preInstall
          mkdir -p $out/lib $out/share/applications
          cp -r ./${pname} $out/lib/${pname}
          mv $out/lib/${pname}/*.desktop $out/share/applications/
          runHook postInstall
        '' else ''
          runHook preInstall
          mkdir -p $out/Applications
          cp -r ./${pname}.app $out/Applications/${pname}.app
          runHook postInstall
        '';
        postFixup = lib.optionalString isLinux ''
          makeWrapper $out/lib/${pname}/${pname} $out/bin/${pname} \
            "''${gappsWrapperArgs[@]}" \
            --set LAUFEY_RUNTIME_PATH $out/lib/${pname}/${pname}.so
        '' + lib.optionalString isDarwin ''
          makeWrapper $out/Applications/${pname}.app/Contents/MacOS/${pname} $out/bin/${pname}
        '';
        meta.mainProgram = pname;
      };
    in
    {
      packages.desktop = pkg;
      apps.desktop = {
        type = "app";
        program = "${pkg}/bin/${pname}";
      };
      devShells.desktop = pkgs.mkShell {
        packages = [ deno ];
      };
      checks.desktop-typecheck = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-typecheck";
        inherit src;
        nativeBuildInputs = [ deno ];
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME=$TMPDIR
          deno check main.ts
          runHook postBuild
        '';
        installPhase = "touch $out";
      };
    };
}
