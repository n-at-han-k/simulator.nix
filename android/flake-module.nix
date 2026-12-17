{ ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      start = pkgs.writeShellApplication {
        name = "android-start";
        runtimeInputs = [ pkgs.coreutils ];
        text = builtins.readFile ./start.sh;
      };
      stop = pkgs.writeShellApplication {
        name = "android-stop";
        runtimeInputs = [ pkgs.coreutils ];
        text = builtins.readFile ./stop.sh;
      };
    in
    {
      packages.android-start = start;
      packages.android-stop = stop;
      apps.android-start = {
        type = "app";
        program = "${start}/bin/android-start";
      };
      apps.android-stop = {
        type = "app";
        program = "${stop}/bin/android-stop";
      };
    };
}
