#!/system/bin/sh
METADIR=$(CDPATH='' cd -- "${0%/*}" && pwd) || exit 1
MODDIR=${METADIR%/ext/meta}
EXT_DIR="$MODDIR/ext"
export MODDIR EXT_DIR

[ -w "$MODDIR" ] || exit 1
[ -f "$MODDIR/disable" ] && exit 0
[ -f "$MODDIR/remove" ] && exit 0
[ "$(tr -d ' \r\n' < "$MODDIR/mode.txt" 2>/dev/null)" = "3" ] || exit 0

. "$EXT_DIR/meta/lib/core.sh" || exit 0

detect_meta
if [ "$META_ID" != "none" ]; then
  CURRENT=$(layout_now)
  EXPECTED=$(meta_layout "$META_ID")
  if [ "$CURRENT" != "$EXPECTED" ]; then
    apply_layout "$META_ID" || exit 1
  fi
fi

printf '%s\n' "$(layout_now)" > "$MODDIR/.odm_layout" 2>/dev/null
exit 0
