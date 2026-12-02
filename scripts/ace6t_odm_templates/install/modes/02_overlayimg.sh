#!/system/bin/sh
[ -z "$MODPATH" ] && return 1

ui_print " "
ui_print "[2] OverlayFS Image"

find_mkfs_erofs() {
  for bin in "$(command -v mkfs.erofs 2>/dev/null)" /data/adb/ksu/bin/mkfs.erofs /data/adb/ap/bin/mkfs.erofs /system/bin/mkfs.erofs /vendor/bin/mkfs.erofs; do
    [ -n "$bin" ] && [ -x "$bin" ] && { echo "$bin"; return 0; }
  done
  return 1
}

MKFS_EROFS=$(find_mkfs_erofs)
if [ -z "$MKFS_EROFS" ]; then
  ui_print "! mkfs.erofs not found on device; falling back to Static bind-mount."
  . "$MODES_DIR/01_legacy.sh"
  return $?
fi

to_root || true
rm -rf "$MODPATH/system" "$MODPATH/overlay" "$MODPATH/odm_hidden" 2>/dev/null
rm -f "$MODPATH/odm.img" "$MODPATH/odm.img.hidden" 2>/dev/null
touch "$MODPATH/skip_mount"
odm_perms

if command -v setfattr >/dev/null 2>&1; then
  for rel_dir in etc/camera/config lib64/camera etc/devices_config etc/sensor etc/permissions etc/temperature_profile firmware/fastchg; do
    [ -d "$MODPATH/odm/$rel_dir" ] && setfattr -n trusted.overlay.opaque -v y "$MODPATH/odm/$rel_dir" 2>/dev/null
  done
fi

IMG_FILE="$MODPATH/odm.img"
ui_print "- Building EROFS odm.img..."
if ! "$MKFS_EROFS" -z lz4hc,12 -C 65536 -E fragments "$IMG_FILE" "$MODPATH/odm" >/dev/null 2>&1; then
  rm -f "$IMG_FILE"
  if ! "$MKFS_EROFS" "$IMG_FILE" "$MODPATH/odm" >/dev/null 2>&1; then
    ui_print "! mkfs.erofs failed; falling back to Static bind-mount."
    rm -f "$IMG_FILE"
    . "$MODES_DIR/01_legacy.sh"
    return $?
  fi
fi

[ -s "$IMG_FILE" ] || {
  ui_print "! odm.img is empty; falling back to Static bind-mount."
  rm -f "$IMG_FILE"
  . "$MODES_DIR/01_legacy.sh"
  return $?
}

chmod 0644 "$IMG_FILE"
rm -rf "$MODPATH/odm" 2>/dev/null
echo "2" > "$MODPATH/mode.txt"
printf '%s\n' image > "$MODPATH/.odm_layout" 2>/dev/null

cat << 'EOF' > "$POST_FS_FILE"
#!/system/bin/sh
[ "$(id -u)" = "0" ] || exit 0
MODDIR="${0%/*}"
IMG_FILE="$MODDIR/odm.img"
MNT_BASE="/mnt/ace6t_odm"
MNT_DIR="$MNT_BASE/odm"

[ -s "$IMG_FILE" ] || exit 0
mkdir -p "$MNT_DIR"
chown -R 0:0 "$MNT_BASE" 2>/dev/null
chmod -R 0755 "$MNT_BASE" 2>/dev/null
mount -o ro,loop -t erofs "$IMG_FILE" "$MNT_DIR" || exit 0
mount -t overlay overlay-ace6t-odm -o "lowerdir=$MNT_DIR:/odm" /odm
exit 0
EOF

chmod 0755 "$POST_FS_FILE"
ui_print "- OverlayFS Image configured."
