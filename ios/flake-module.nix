{ ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      darwin = pkgs.stdenv.hostPlatform.isDarwin;
      start = pkgs.writeShellApplication {
        name = "ios-start";
        runtimeInputs = [ pkgs.jq ];
        text = builtins.readFile ./start.sh;
      };
      stop = pkgs.writeShellApplication {
        name = "ios-stop";
        runtimeInputs = [ pkgs.jq ];
        text = builtins.readFile ./stop.sh;
      };
    in
    {
      packages = lib.optionalAttrs darwin {
        ios-start = start;
        ios-stop = stop;
      };
      apps = lib.optionalAttrs darwin {
        ios-start = {
          type = "app";
          program = "${start}/bin/ios-start";
        };
        ios-stop = {
          type = "app";
          program = "${stop}/bin/ios-stop";
        };
      };
    };
}
