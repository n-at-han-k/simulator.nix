{ ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      darwin = pkgs.stdenv.hostPlatform.isDarwin;
      pkg = pkgs.writeShellApplication {
        name = "ios";
        text = ''
          exec ${pkgs.deno}/bin/deno run --quiet --no-prompt \
            --allow-run --allow-env --allow-read --allow-write --allow-net \
            ${../src}/ios.ts "$@"
        '';
      };
    in
    {
      packages = lib.optionalAttrs darwin {
        ios = pkg;
      };
      apps = lib.optionalAttrs darwin {
        ios = {
          type = "app";
          program = "${pkg}/bin/ios";
        };
      };
    };
}
