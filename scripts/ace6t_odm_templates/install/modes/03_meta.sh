#!/system/bin/sh
[ -z "$MODPATH" ] && return 1

ui_print " "
ui_print "[3] Metamodule (auto)"

meta_deploy || {
  ui_print "! Metamodule runtime scripts missing; falling back to Static bind-mount."
  . "$MODES_DIR/01_legacy.sh"
  return $?
}

detect_meta

if [ "$META_ID" = "none" ]; then
  ui_print "! No active metamodule or built-in VFS engine detected."
  if command -v mkfs.erofs >/dev/null 2>&1 || [ -x /data/adb/ksu/bin/mkfs.erofs ]; then
    ui_print "- Falling back to [2] OverlayFS Image..."
    . "$MODES_DIR/02_overlayimg.sh"
  else
    ui_print "- Falling back to [1] Static bind-mount..."
    . "$MODES_DIR/01_legacy.sh"
  fi
  return $?
fi

ui_print "[✓] Provider: $(meta_title "$META_ID") $(meta_version)"
echo "3" > "$MODPATH/mode.txt"
printf '%s\n' "$META_ID" > "$MODPATH/.meta_provider" 2>/dev/null
rm -f "$MODPATH/skip_mount" "$MODPATH/odm.img" "$MODPATH/odm.img.hidden" 2>/dev/null

if ! apply_layout "$META_ID"; then
  ui_print "! Failed to apply metamodule layout; falling back to Static bind-mount."
  . "$MODES_DIR/01_legacy.sh"
  return $?
fi

LAYOUT=$(layout_now)
printf '%s\n' "$LAYOUT" > "$MODPATH/.odm_layout" 2>/dev/null
ui_print "[i] Layout: $LAYOUT"

SRC=$(odm_src)
HIDDEN=$(hide_leftovers "$SRC" "$ADB_DIR/modules/${MODPATH##*/}")
[ "$HIDDEN" -gt 0 ] && ui_print "[i] Whiteouts created for $HIDDEN host-only files"

odm_perms

cat << 'EOF' > "$POST_FS_FILE"
#!/system/bin/sh
MODDIR="${0%/*}"
[ -f "$MODDIR/ext/meta/boot.sh" ] && sh "$MODDIR/ext/meta/boot.sh"
exit 0
EOF

chmod 0755 "$POST_FS_FILE"
ui_print "- Metamodule (auto) configured."
