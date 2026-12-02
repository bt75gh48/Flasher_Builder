#!/system/bin/sh
[ -z "$MODPATH" ] && return 1

ui_print " "
ui_print "[1] Static bind-mount"

to_root || true
rm -rf "$MODPATH/system" "$MODPATH/overlay" "$MODPATH/odm_hidden" 2>/dev/null
rm -f "$MODPATH/odm.img" "$MODPATH/odm.img.hidden" 2>/dev/null
touch "$MODPATH/skip_mount"
echo "1" > "$MODPATH/mode.txt"
printf '%s\n' root > "$MODPATH/.odm_layout" 2>/dev/null

odm_perms

cat << 'EOF' > "$POST_FS_FILE"
#!/system/bin/sh
MODDIR="${0%/*}"
SRC_DIR="$MODDIR/odm"
TARGET_DIR="/odm"

[ -d "$SRC_DIR" ] || exit 0
[ -d "$TARGET_DIR" ] || exit 0

[ -d "$SRC_DIR/lib64/camera" ] && chcon -R u:object_r:vendor_file:s0 "$SRC_DIR/lib64/camera" 2>/dev/null
for dir in etc/camera etc/power_profile etc/devices_config etc/permissions etc/sensor etc/temperature_profile firmware; do
  [ -d "$SRC_DIR/$dir" ] && chcon -R u:object_r:vendor_configs_file:s0 "$SRC_DIR/$dir" 2>/dev/null
done

DIR_MOUNTS="
lib64/camera
etc/camera/config
etc/devices_config
etc/sensor
etc/permissions
etc/temperature_profile
firmware/fastchg
"

for rel_dir in $DIR_MOUNTS; do
  if [ -d "$SRC_DIR/$rel_dir" ] && [ -d "$TARGET_DIR/$rel_dir" ]; then
    mount --bind "$SRC_DIR/$rel_dir" "$TARGET_DIR/$rel_dir"
  fi
done

find "$SRC_DIR" -type f | while IFS= read -r src_file; do
  rel_path="${src_file#$SRC_DIR/}"
  case "$rel_path" in
    lib64/camera/*|etc/camera/config/*|etc/devices_config/*|etc/sensor/*|etc/permissions/*|etc/temperature_profile/*|firmware/fastchg/*)
      continue
      ;;
  esac
  target_file="$TARGET_DIR/$rel_path"
  if [ -f "$target_file" ]; then
    mount --bind "$src_file" "$target_file"
  fi
done

exit 0
EOF

chmod 0755 "$POST_FS_FILE"
ui_print "- Static bind-mount configured."
