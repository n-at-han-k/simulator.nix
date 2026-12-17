{ ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      pkg = pkgs.writeShellApplication {
        name = "android";
        text = ''
          exec ${pkgs.deno}/bin/deno run --quiet --no-prompt \
            --allow-run --allow-env --allow-read --allow-write --allow-net \
            ${../src}/android.ts "$@"
        '';
      };
    in
    {
      packages.android = pkg;
      apps.android = {
        type = "app";
        program = "${pkg}/bin/android";
      };
    };
}
