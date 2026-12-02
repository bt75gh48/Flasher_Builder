#!/system/bin/sh
# Volume-key mount mode selection UI (5-second timeout defaults to Mode 3)

mode_label_for() {
  case "$1" in
    1) echo "Static bind-mount" ;;
    2) echo "OverlayFS Image" ;;
    3) echo "Metamodule (auto) (Default)" ;;
    *) echo "Unknown" ;;
  esac
}

keycheck() {
  local line count=0
  logcat -c 2>/dev/null
  while [ "$count" -lt 25 ]; do
    line=$(logcat -d 2>/dev/null | grep -E -i "volume_up|volume_down|keycode_volume_up|keycode_volume_down|key 24|key 25|key_volumeup|key_volumedown" | tail -n 1)
    if [ -n "$line" ]; then
      logcat -c 2>/dev/null
      sleep 0.13
      if printf '%s' "$line" | grep -qE -i "volume_up|key 24|keycode_volume_up|key_volumeup"; then
        return 115
      elif printf '%s' "$line" | grep -qE -i "volume_down|key 25|keycode_volume_down|key_volumedown"; then
        return 116
      fi
    fi
    sleep 0.2
    count=$((count + 1))
  done
  return 100
}

print_menu_options() {
  local selected="$1" id label
  for id in 1 2 3; do
    label=$(mode_label_for "$id")
    if [ "$id" -eq "$selected" ]; then
      ui_print " > [$id] $label"
    else
      ui_print "   [$id] $label"
    fi
  done
  ui_print " "
}

ask_keep_previous_mode() {
  local old_mode="$1"
  ui_print " "
  ui_print "- Previous mount mode found: [$old_mode] $(mode_label_for "$old_mode")"
  ui_print "  Keep previous mode? (Auto-keeping in 5 seconds)"
  ui_print "  [Volume +] Yes, keep   |   [Volume -] Choose another"
  keycheck
  local key=$?
  [ "$key" -eq 100 ] && { ui_print "- [Timeout]: Keeping mode [$old_mode]."; return 0; }
  [ "$key" -eq 115 ] && return 0
  return 1
}

choose_mount_mode() {
  local selected=3 key
  ui_print " "
  ui_print "== MOUNT MODE SELECTION =="
  ui_print "Controls: [Volume +] Change, [Volume -] Confirm"
  ui_print "- [Timer]: Selecting default [3] in 5 seconds if no key pressed..."
  ui_print "----------------------------------------"
  print_menu_options "$selected"

  while true; do
    keycheck
    key=$?
    if [ "$key" -eq 100 ]; then
      ui_print "- [Timeout]: Selected mode [$selected] $(mode_label_for "$selected")."
      CHOICE="$selected"
      return 0
    elif [ "$key" -eq 115 ]; then
      selected=$((selected + 1))
      [ "$selected" -gt 3 ] && selected=1
      ui_print "----------------------------------------"
      print_menu_options "$selected"
    elif [ "$key" -eq 116 ]; then
      ui_print "- Selected mode [$selected] $(mode_label_for "$selected")."
      CHOICE="$selected"
      return 0
    fi
  done
}

OLD_MODPATH="/data/adb/modules/${MODPATH##*/}"
CHOICE=""

if [ -f "$OLD_MODPATH/mode.txt" ]; then
  OLD_MODE=$(tr -d ' \r\n' < "$OLD_MODPATH/mode.txt" 2>/dev/null)
  case "$OLD_MODE" in
    1|2|3)
      if [ "${NONINTERACTIVE:-0}" = "1" ]; then
        ui_print "- Keeping previous mount mode [$OLD_MODE] (non-interactive)."
        CHOICE="$OLD_MODE"
      elif ask_keep_previous_mode "$OLD_MODE"; then
        CHOICE="$OLD_MODE"
      else
        choose_mount_mode
      fi
      ;;
    *)
      if [ "${NONINTERACTIVE:-0}" = "1" ]; then
        CHOICE=3
      else
        choose_mount_mode
      fi
      ;;
  esac
else
  if [ "${NONINTERACTIVE:-0}" = "1" ]; then
    CHOICE=3
  else
    choose_mount_mode
  fi
fi
