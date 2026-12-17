{
  description = "Start and stop Android emulators and iOS simulators";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
    flake-parts.url = "github:hercules-ci/flake-parts";
  };

  outputs =
    inputs@{ flake-parts, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      imports = [
        ./packages/android/flake-module.nix
        ./packages/ios/flake-module.nix
        ./packages/desktop/flake-module.nix
      ];

      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];

      perSystem =
        { pkgs, lib, ... }:
        let
          src = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [
              ./packages/android
              ./packages/ios
              ./tests
              ./deno.json
            ];
          };
          mkCheck = name: buildPhase: pkgs.stdenvNoCC.mkDerivation {
            inherit name src;
            nativeBuildInputs = [ pkgs.deno ];
            dontConfigure = true;
            buildPhase = ''
              runHook preBuild
              export HOME=$TMPDIR
              export DENO_DIR=$TMPDIR/deno
              export DENO_NO_UPDATE_CHECK=1
              ${buildPhase}
              runHook postBuild
            '';
            installPhase = "touch $out";
          };
        in
        {
          devShells.default = pkgs.mkShell {
            packages = [ pkgs.deno ];
          };

          checks.typecheck = mkCheck "simulator-typecheck" ''
            deno check --no-remote --no-lock packages/android/main.ts packages/ios/main.ts \
              tests/android_test.ts tests/ios_test.ts
          '';

          checks.test = mkCheck "simulator-test" ''
            deno test --cached-only --no-remote --no-lock -A tests/
          '';
        };
    };
}
