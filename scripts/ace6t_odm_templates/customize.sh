#!/system/bin/sh
CHECK_SECURITY_PATCH=__CHECK_SECURITY_PATCH__
MODULE_SECURITY_PATCH="__SECURITY_PATCH__"

command -v abort >/dev/null 2>&1 || abort() {
  ui_print "$1"
  exit 1
}

ui_print "****************************************"
ui_print "  OnePlus Ace 6T CN ODM Module"
ui_print "  OTA Version   : __OTA_VERSION__"
ui_print "  Security Patch: __SECURITY_PATCH__"
ui_print "  Extracted     : __FILE_COUNT__ files"
ui_print "****************************************"

if [ "$CHECK_SECURITY_PATCH" = "1" ]; then
  SYS_PATCH="$(getprop ro.build.version.security_patch 2>/dev/null | tr -d ' \r\n')"
  if [ -z "$SYS_PATCH" ]; then
    SYS_PATCH="$(getprop ro.system.build.security_patch 2>/dev/null | tr -d ' \r\n')"
  fi
  ui_print "- Checking system security patch..."
  ui_print "  System : ${SYS_PATCH:-unknown}"
  ui_print "  Module : $MODULE_SECURITY_PATCH"
  if [ -z "$SYS_PATCH" ] || [ "$SYS_PATCH" != "$MODULE_SECURITY_PATCH" ]; then
    abort "! Installation failed: system security patch (${SYS_PATCH:-unknown}) does not match module ODM ($MODULE_SECURITY_PATCH)."
  fi
  ui_print "- Security patch matched."
else
  ui_print "- Security patch check: skipped (disabled)"
fi

# Create empty override files matching Ace6TDV2_1_3/install/opt/cdr.sh
mkdir -p "$MODPATH/odm/etc/camera" 2>/dev/null
touch "$MODPATH/odm/etc/camera/oplus_camera_algo_traversal_config.json"
touch "$MODPATH/odm/etc/camera/tele_inv_mapxy_33x25.bin"
touch "$MODPATH/odm/etc/camera/tele_mapxy_33x25.bin"

# Patch battery capacity to 8300 mAh matching Ace6TDV2_1_3/install/opt/power.sh
DEV_ODM_POWER_XML="/odm/etc/power_profile/power_profile.xml"
if [ -f "$DEV_ODM_POWER_XML" ]; then
  mkdir -p "$MODPATH/odm/etc/power_profile" 2>/dev/null
  sed '/<item name="battery.capacity">/s/>[0-9]*</>8300</' "$DEV_ODM_POWER_XML" > "$MODPATH/odm/etc/power_profile/power_profile.xml"
  ui_print "- Patched power_profile.xml battery capacity to 8300 mAh."
fi

set_perm_recursive "$MODPATH" 0 0 0755 0644
find "$MODPATH" -type f -name '*.sh' -exec chmod 0755 {} + 2>/dev/null

MODDIR="$MODPATH"
EXT_DIR="$MODPATH/ext"
INSTALL_DIR="$MODPATH/install"
MODES_DIR="$INSTALL_DIR/modes"
POST_FS_FILE="$MODPATH/post-fs-data.sh"
export MODDIR EXT_DIR MODES_DIR POST_FS_FILE

. "$EXT_DIR/meta/lib/core.sh"
. "$INSTALL_DIR/ui/interface.sh"

echo "$CHOICE" > "$MODPATH/mode.txt"

case "$CHOICE" in
  1) . "$MODES_DIR/01_legacy.sh" ;;
  2) . "$MODES_DIR/02_overlayimg.sh" ;;
  3) . "$MODES_DIR/03_meta.sh" ;;
  *) . "$MODES_DIR/03_meta.sh" ;;
esac

rm -rf "$INSTALL_DIR" 2>/dev/null
chown -R 0:0 "$MODPATH" 2>/dev/null
find "$MODPATH" -type f -name '*.sh' -exec chmod 0755 {} + 2>/dev/null

if [ "${MODULE_HOT_INSTALL_REQUEST:-false}" = "true" ]; then
  ui_print "- Module ready (Hot Apply will run without reboot)."
else
  ui_print "- Ready. Reboot to apply Ace 6T CN ODM files."
fi
