#!/usr/bin/env bash
# Build the Linux AppImage with a self-contained GTK/WebKit/GStreamer runtime.
#
# Tauri's AppImage bundler stops at linuxdeploy's GTK plugin on NixOS because
# GTK's data files live in split /nix/store paths. This script lets Tauri build
# the binary and the AppDir skeleton, then finishes the AppDir using the paths
# exported by shell.nix and repacks it with linuxdeploy-plugin-appimage.
#
# Usage:
#   nix-shell --run 'npm run build:appimage'
#   nix-shell --run 'npm run build:appimage -- --skip-build'   # reuse AppDir

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
APPDIR="$ROOT/src-tauri/target/release/bundle/appimage/Guitarist Tools.AppDir"
TOOLS="$ROOT/src-tauri/target/release/bundle/appimage/tools"
OUTPUT_DIR="$ROOT/src-tauri/target/release/bundle/appimage"

skip_build=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) skip_build=true ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

require_var() {
  if [ -z "${!1:-}" ]; then
    echo "Missing $1. Run this command inside 'nix-shell'." >&2
    exit 1
  fi
}

for var in \
  GSTREAMER_CORE_PLUGINS_DIR \
  GSTREAMER_BASE_PLUGINS_DIR \
  GSTREAMER_GOOD_PLUGINS_DIR \
  GSTREAMER_BAD_PLUGINS_DIR \
  GSTREAMER_BAD_LIB_DIR \
  GSTREAMER_HELPERS_DIR \
  GTK_SCHEMAS_DIR \
  GDK_PIXBUF_DIR \
  GTK_MODULES_DIR \
  GI_TYPELIB_DIR \
  WEBKIT_HELPERS_DIR \
  ZLIB_LIB_DIR \
  ALSA_LIB_DIR \
  GCC_LIB_DIR \
  GPG_ERROR_LIB_DIR; do
  require_var "$var"
done

if [ "$skip_build" = false ]; then
  echo "==> Building the application and AppDir skeleton"
  set +e
  npm run tauri:build -- --bundles appimage
  tauri_status=$?
  set -e

  if [ ! -x "$APPDIR/usr/bin/guitarist-tools-desktop" ]; then
    echo "Tauri did not produce $APPDIR/usr/bin/guitarist-tools-desktop" >&2
    exit 1
  fi

  if [ "$tauri_status" -ne 0 ]; then
    echo "==> Tauri stopped during AppImage packaging (expected on NixOS); finishing it manually"
  fi
fi

if [ ! -x "$APPDIR/usr/bin/guitarist-tools-desktop" ]; then
  echo "No AppDir found at $APPDIR. Run without --skip-build first." >&2
  exit 1
fi

LINUXDEPLOY="$(find "$TOOLS" -maxdepth 1 -name 'linuxdeploy-*.AppImage' ! -name 'linuxdeploy-plugin-*' -print -quit)"
APPIMAGE_PLUGIN="$TOOLS/linuxdeploy-plugin-appimage.AppImage"
if [ -z "$LINUXDEPLOY" ] || [ ! -x "$APPIMAGE_PLUGIN" ]; then
  echo "Tauri's linuxdeploy tools are missing from $TOOLS" >&2
  exit 1
fi

echo "==> Installing GTK, WebKit and GStreamer runtime data"

chmod -R u+w "$APPDIR"

# Remove only the pieces this script owns, so repeated runs do not accumulate
# stale plugins or data from an older Nix store path.
rm -rf \
  "$APPDIR/usr/lib/gstreamer-1.0" \
  "$APPDIR/usr/lib/gstreamer1.0" \
  "$APPDIR/usr/lib/gdk-pixbuf-2.0" \
  "$APPDIR/usr/lib/gtk-3.0" \
  "$APPDIR/usr/lib/girepository-1.0" \
  "$APPDIR/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1" \
  "$APPDIR/usr/share/glib-2.0"

install -d "$APPDIR/usr/share/glib-2.0/schemas"
cp -a "$GTK_SCHEMAS_DIR"/. "$APPDIR/usr/share/glib-2.0/schemas/"
chmod -R u+w "$APPDIR/usr/share/glib-2.0"
glib-compile-schemas "$APPDIR/usr/share/glib-2.0/schemas" >/dev/null 2>&1 || true

install -d "$APPDIR/usr/lib/gdk-pixbuf-2.0"
cp -a "$GDK_PIXBUF_DIR"/. "$APPDIR/usr/lib/gdk-pixbuf-2.0/"
chmod -R u+w "$APPDIR/usr/lib/gdk-pixbuf-2.0"
gdk_pixbuf_loaders="$APPDIR/usr/lib/gdk-pixbuf-2.0/2.10.0/loaders"
gdk_pixbuf_cache="$APPDIR/usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache"
GDK_PIXBUF_MODULEDIR="$gdk_pixbuf_loaders" gdk-pixbuf-query-loaders > "$gdk_pixbuf_cache"
sed -i "s|$gdk_pixbuf_loaders/||g" "$gdk_pixbuf_cache"

install -d "$APPDIR/usr/lib/gtk-3.0"
cp -a "$GTK_MODULES_DIR"/. "$APPDIR/usr/lib/gtk-3.0/"
chmod -R u+w "$APPDIR/usr/lib/gtk-3.0"
gtk_immodules_cache="$APPDIR/usr/lib/gtk-3.0/3.0.0/immodules.cache"
gtk-query-immodules-3.0 > "$gtk_immodules_cache" 2>/dev/null || true
sed -i "s|$GTK_MODULES_DIR/3.0.0/immodules/||g" "$gtk_immodules_cache" 2>/dev/null || true

install -d "$APPDIR/usr/lib/girepository-1.0"
cp -a "$GI_TYPELIB_DIR"/. "$APPDIR/usr/lib/girepository-1.0/"
chmod -R u+w "$APPDIR/usr/lib/girepository-1.0"

install -d "$APPDIR/usr/lib/x86_64-linux-gnu"
cp -a "$WEBKIT_HELPERS_DIR" "$APPDIR/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1"
chmod -R u+w "$APPDIR/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1"

install -d "$APPDIR/usr/lib/gstreamer-1.0"
for plugins_dir in \
  "$GSTREAMER_CORE_PLUGINS_DIR" \
  "$GSTREAMER_BASE_PLUGINS_DIR" \
  "$GSTREAMER_GOOD_PLUGINS_DIR"; do
  cp -Lf "$plugins_dir"/*.so "$APPDIR/usr/lib/gstreamer-1.0/"
done

# gst-plugins-bad is huge. These cover H.264/AAC/MP4 playback plus Opus
# parsing without pulling in the full libav/FFmpeg dependency tree.
for plugin in \
  libgstopenh264.so \
  libgstfaad.so \
  libgstvideoparsersbad.so \
  libgstopusparse.so; do
  if [ -f "$GSTREAMER_BAD_PLUGINS_DIR/$plugin" ]; then
    cp -Lf "$GSTREAMER_BAD_PLUGINS_DIR/$plugin" "$APPDIR/usr/lib/gstreamer-1.0/"
  fi
done
if [ -f "$GSTREAMER_BAD_LIB_DIR/libgstcodecparsers-1.0.so.0" ]; then
  cp -Lf "$GSTREAMER_BAD_LIB_DIR/libgstcodecparsers-1.0.so.0" "$APPDIR/usr/lib/"
fi

install -d "$APPDIR/usr/lib/gstreamer1.0/gstreamer-1.0"
for helper in gst-plugin-scanner gst-ptp-helper; do
  cp -Lf "$GSTREAMER_HELPERS_DIR/$helper" "$APPDIR/usr/lib/gstreamer1.0/gstreamer-1.0/"
done
chmod -R u+w "$APPDIR/usr/lib/gstreamer-1.0" "$APPDIR/usr/lib/gstreamer1.0"

for lib in \
  "$ZLIB_LIB_DIR/libz.so.1" \
  "$ALSA_LIB_DIR/libasound.so.2" \
  "$GCC_LIB_DIR/libstdc++.so.6" \
  "$GCC_LIB_DIR/libgcc_s.so.1" \
  "$GPG_ERROR_LIB_DIR/libgpg-error.so.0"; do
  if [ -e "$lib" ]; then
    cp -Lf "$lib" "$APPDIR/usr/lib/"
  fi
done
chmod -R u+w "$APPDIR/usr/lib"

for plugin in "$APPDIR"/usr/lib/gstreamer-1.0/*.so; do
  patchelf --set-rpath '$ORIGIN/..:$ORIGIN' "$plugin"
done
for helper in "$APPDIR"/usr/lib/gstreamer1.0/gstreamer-1.0/*; do
  if file -b "$helper" | grep -q ELF; then
    patchelf --set-rpath '$ORIGIN/../..' "$helper"
  fi
done

chmod -R u+w "$APPDIR"
echo "==> Deploying shared-library dependencies"
APPIMAGE_EXTRACT_AND_RUN=1 "$LINUXDEPLOY" --appdir "$APPDIR"

# linuxdeploy normalises every rpath to $ORIGIN; restore the plugin/helper
# locations after dependency deployment.
for plugin in "$APPDIR"/usr/lib/gstreamer-1.0/*.so; do
  patchelf --set-rpath '$ORIGIN/..:$ORIGIN' "$plugin"
done
for helper in "$APPDIR"/usr/lib/gstreamer1.0/gstreamer-1.0/*; do
  if file -b "$helper" | grep -q ELF; then
    patchelf --set-rpath '$ORIGIN/../..' "$helper"
  fi
done

chmod -R u+w "$APPDIR"
echo "==> Installing AppRun hooks"
install -d "$APPDIR/apprun-hooks"

cat > "$APPDIR/apprun-hooks/linuxdeploy-plugin-gtk.sh" <<'EOF'
#! /usr/bin/env bash

export APPDIR="${APPDIR:-"$(dirname "$(realpath "$0")")"}"
export GTK_DATA_PREFIX="$APPDIR"
export XDG_DATA_DIRS="$APPDIR/usr/share:/usr/share:$XDG_DATA_DIRS"
export GSETTINGS_SCHEMA_DIR="$APPDIR/usr/share/glib-2.0/schemas"
export GI_TYPELIB_PATH="$APPDIR/usr/lib/girepository-1.0"
export GIO_MODULE_DIR="$APPDIR/usr/lib/gio/modules"
export GTK_EXE_PREFIX="$APPDIR/usr"
export GTK_PATH="$APPDIR/usr/lib/gtk-3.0"
export GTK_IM_MODULE_FILE="$APPDIR/usr/lib/gtk-3.0/3.0.0/immodules.cache"
export GDK_PIXBUF_MODULE_FILE="$APPDIR/usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache"
EOF

cat > "$APPDIR/apprun-hooks/linuxdeploy-plugin-gstreamer.sh" <<'EOF'
#! /usr/bin/env bash

export GST_REGISTRY_REUSE_PLUGIN_SCANNER="no"
export GST_PLUGIN_SYSTEM_PATH_1_0="${APPDIR}/usr/lib/gstreamer-1.0"
export GST_PLUGIN_PATH_1_0="${APPDIR}/usr/lib/gstreamer-1.0"
export GST_PLUGIN_SCANNER_1_0="${APPDIR}/usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"
export GST_PTP_HELPER_1_0="${APPDIR}/usr/lib/gstreamer1.0/gstreamer-1.0/gst-ptp-helper"
EOF

if file -b "$APPDIR/AppRun" | grep -q ELF; then
  mv -f "$APPDIR/AppRun" "$APPDIR/AppRun.wrapped"
fi

cat > "$APPDIR/AppRun" <<'EOF'
#! /usr/bin/env bash
set -e

this_dir="$(readlink -f "$(dirname "$0")")"

source "$this_dir"/apprun-hooks/"linuxdeploy-plugin-gtk.sh"
source "$this_dir"/apprun-hooks/"linuxdeploy-plugin-gstreamer.sh"

exec "$this_dir"/AppRun.wrapped "$@"
EOF

chmod +x "$APPDIR/AppRun" "$APPDIR"/*.sh "$APPDIR/apprun-hooks"/*.sh "$APPDIR/AppRun.wrapped" 2>/dev/null || true

echo "==> Packing AppImage"
chmod -R a+rX "$APPDIR"
build_dir="$(mktemp -d)"
trap 'rm -rf "$build_dir"' EXIT
(
  cd "$build_dir"
  APPIMAGE_EXTRACT_AND_RUN=1 ARCH=x86_64 LINUXDEPLOY_OUTPUT_VERSION="$VERSION" \
    "$APPIMAGE_PLUGIN" --appdir="$APPDIR"
)
artifact="$(find "$build_dir" -maxdepth 1 -name '*.AppImage' -print -quit)"
if [ -z "$artifact" ]; then
  echo "linuxdeploy-plugin-appimage did not produce an AppImage" >&2
  exit 1
fi

install -m 0755 "$artifact" "$OUTPUT_DIR/Guitarist_Tools-$VERSION-x86_64.AppImage"
echo "==> Built $OUTPUT_DIR/Guitarist_Tools-$VERSION-x86_64.AppImage"
sha256sum "$OUTPUT_DIR/Guitarist_Tools-$VERSION-x86_64.AppImage"
