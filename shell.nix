{
  pkgs ? import <nixpkgs> { },
}:
pkgs.mkShell {
  nativeBuildInputs = with pkgs; [
    pkg-config
    nodejs
  ];
  buildInputs = with pkgs; [
    glib
    gtk3
    webkitgtk_4_1
    libsoup_3
    alsa-lib
    openssl
    libappindicator-gtk3
    librsvg
    patchelf
    file
  ];
}
