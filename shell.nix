{
  pkgs ? import <nixpkgs> { },
}:
let
  gst = pkgs.gst_all_1;

  runtimeLibs = with pkgs; [
    glib
    gtk3
    webkitgtk_4_1
    libsoup_3
    alsa-lib
    openssl
    libappindicator-gtk3
    librsvg
    gdk-pixbuf
    gobject-introspection
    gst.gstreamer.out
    gst.gst-plugins-base.out
    gst.gst-plugins-good.out
    gst.gst-plugins-bad.out
    gst.gst-plugins-ugly.out
    gst.gst-libav.out
    xz
  ];
in
pkgs.mkShell {
  nativeBuildInputs = with pkgs; [
    pkg-config
    nodejs
    cargo
    rustc
    patchelf
    file
    glib
    gdk-pixbuf
    gtk3
  ];

  buildInputs = runtimeLibs;

  shellHook = ''
    export APPIMAGE_EXTRACT_AND_RUN=1

    # Used by scripts/build-appimage.sh to assemble an AppImage whose GStreamer
    # installation is self-contained. The core plugins (filesrc, typefind,
    # fakesink, ...) are in gstreamer.out, not in gstreamer's default bin
    # output.
    export GSTREAMER_CORE_PLUGINS_DIR="${gst.gstreamer.out}/lib/gstreamer-1.0"
    export GSTREAMER_BASE_PLUGINS_DIR="${gst.gst-plugins-base.out}/lib/gstreamer-1.0"
    export GSTREAMER_GOOD_PLUGINS_DIR="${gst.gst-plugins-good.out}/lib/gstreamer-1.0"
    export GSTREAMER_BAD_PLUGINS_DIR="${gst.gst-plugins-bad.out}/lib/gstreamer-1.0"
    export GSTREAMER_BAD_LIB_DIR="${gst.gst-plugins-bad.out}/lib"
    export GSTREAMER_HELPERS_DIR="${gst.gstreamer.out}/libexec/gstreamer-1.0"

    export GTK_SCHEMAS_DIR="${pkgs.glib.dev}/share/glib-2.0/schemas"
    export GDK_PIXBUF_DIR="${pkgs.gdk-pixbuf.out}/lib/gdk-pixbuf-2.0"
    export GTK_MODULES_DIR="${pkgs.gtk3.out}/lib/gtk-3.0"
    export GI_TYPELIB_DIR="${pkgs.gobject-introspection.out}/lib/girepository-1.0"
    export WEBKIT_HELPERS_DIR="${pkgs.webkitgtk_4_1.out}/libexec/webkit2gtk-4.1"

    # linuxdeploy treats these as host libraries and skips them. The AppImage
    # must carry them itself: GStreamer needs zlib, audio needs ALSA, and the
    # Rust/WebKit binaries need the C++ runtime.
    export ZLIB_LIB_DIR="${pkgs.zlib.out}/lib"
    export ALSA_LIB_DIR="${pkgs.alsa-lib.out}/lib"
    export GCC_LIB_DIR="${pkgs.stdenv.cc.cc.lib}/lib"
    export GPG_ERROR_LIB_DIR="${pkgs.libgpg-error.out}/lib"

    # linuxdeploy and Tauri's bundled ELF tools need the full transitive
    # library closure, not only the direct buildInputs' lib directories.
    export LD_LIBRARY_PATH="$(
      for p in $(nix-store -qR ${pkgs.lib.concatStringsSep " " (map toString runtimeLibs)}); do
        for d in "$p/lib" "$p/lib64"; do
          [ -d "$d" ] && printf '%s:' "$d"
        done
      done
    )''${LD_LIBRARY_PATH:-}"
  '';
}
