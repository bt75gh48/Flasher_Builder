#!/system/bin/sh
ADB_DIR="${ADB_DIR:-/data/adb}"
ODM_DIR="${ODM_DIR:-/odm}"
ODM_SCAN="lib64/camera etc/camera/config"

. "$EXT_DIR/meta/lib/providers.sh" || return 1

layout_now() {
  if [ -d "$MODDIR/system/odm" ] && [ ! -L "$MODDIR/system/odm" ]; then
    echo "system"
  elif [ -d "$MODDIR/odm" ] && [ ! -L "$MODDIR/odm" ]; then
    echo "root"
  elif [ -f "$MODDIR/odm.img" ]; then
    echo "image"
  else
    echo "none"
  fi
}

odm_src() {
  if [ -d "$MODDIR/system/odm" ] && [ ! -L "$MODDIR/system/odm" ]; then
    echo "$MODDIR/system/odm"
  elif [ -d "$MODDIR/odm" ] && [ ! -L "$MODDIR/odm" ]; then
    echo "$MODDIR/odm"
  fi
}

has_odm_content() {
  [ -d "$1" ] || return 1
  find "$1" -mindepth 1 -print -quit 2>/dev/null | grep -q .
}

to_system() {
  [ -d "$MODDIR/system/odm" ] && [ ! -L "$MODDIR/system/odm" ] && return 0
  [ -d "$MODDIR/odm" ] || return 1
  if [ -d "$MODDIR/system/odm" ]; then
    has_odm_content "$MODDIR/system/odm" && return 1
    rm -rf "$MODDIR/system/odm" || return 1
  fi
  mkdir -p "$MODDIR/system" || return 1
  mv -f "$MODDIR/odm" "$MODDIR/system/odm" || return 1
  return 0
}

to_root() {
  [ -d "$MODDIR/odm" ] && [ ! -L "$MODDIR/odm" ] && return 0
  [ -d "$MODDIR/system/odm" ] || return 1
  if [ -d "$MODDIR/odm" ]; then
    has_odm_content "$MODDIR/odm" && return 1
    rm -rf "$MODDIR/odm" || return 1
  fi
  mkdir -p "$MODDIR" || return 1
  mv -f "$MODDIR/system/odm" "$MODDIR/odm" || return 1
  rmdir "$MODDIR/system" 2>/dev/null || true
  return 0
}

apply_layout() {
  case "$(meta_layout "$1")" in
    root) to_root ;;
    system) to_system ;;
    *) return 1 ;;
  esac
}

odm_perms() {
  src=$(odm_src)
  [ -n "$src" ] || return 1
  chown -R 0:0 "$src" 2>/dev/null
  find "$src" -type d -exec chmod 0755 {} + 2>/dev/null
  find "$src" -type f -exec chmod 0644 {} + 2>/dev/null
  command -v ui_print >/dev/null 2>&1 && ui_print "- Setting up SELinux security contexts..."
  [ -d "$src/lib64/camera" ] && chcon -R u:object_r:vendor_file:s0 "$src/lib64/camera" 2>/dev/null
  for dir in etc/camera etc/power_profile etc/devices_config etc/permissions etc/sensor etc/temperature_profile firmware; do
    [ -d "$src/$dir" ] && chcon -R u:object_r:vendor_configs_file:s0 "$src/$dir" 2>/dev/null
  done
  return 0
}

stub_from_list() {
  base="$1"
  src="$2"
  made=0
  while IFS= read -r item; do
    [ -n "$item" ] || continue
    sub=${item#"$base"/}
    [ -e "$src/$sub" ] && continue
    parent=${sub%/*}
    [ "$parent" = "$sub" ] || mkdir -p "$src/$parent" 2>/dev/null
    mknod "$src/$sub" c 0 0 2>/dev/null && made=$((made + 1))
  done
  echo "$made"
}

hide_leftovers() {
  src="$1"
  prev="$2"
  [ -d "$src" ] || { echo 0; return 0; }
  hidden=0
  for old in "$prev/system/odm" "$prev/odm"; do
    [ -d "$old" ] || continue
    made=$(find "$old" -type c 2>/dev/null | stub_from_list "$old" "$src")
    hidden=$((hidden + made))
    break
  done
  for rel in $ODM_SCAN; do
    [ -d "$ODM_DIR/$rel" ] && [ -d "$src/$rel" ] || continue
    made=$(find "$ODM_DIR/$rel" -type f 2>/dev/null | stub_from_list "$ODM_DIR" "$src")
    hidden=$((hidden + made))
  done
  echo "$hidden"
}

meta_deploy() {
  meta_dir="$EXT_DIR/meta"
  for name in lib/core.sh lib/providers.sh boot.sh hotapply.sh; do
    [ -f "$meta_dir/$name" ] || return 1
  done
  chmod 0755 "$meta_dir/boot.sh" "$meta_dir/hotapply.sh" 2>/dev/null
  return 0
}
