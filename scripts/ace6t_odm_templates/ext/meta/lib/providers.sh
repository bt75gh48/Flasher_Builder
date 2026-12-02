#!/system/bin/sh

normalize_meta_id() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    nomount|meta-nomount|no_mount|no-mount) echo "nomount" ;;
    hybrid_mount|hybrid-mount|hybridmount|hybrid|meta-hybrid|meta-hybrid_mount|meta-hybrid-mount) echo "hybrid_mount" ;;
    mountify|meta-mountify) echo "mountify" ;;
    mmrs|magic_mount_rs|magic-mount-rs|meta-magic_mount-rs|meta-mm) echo "magic_mount_rs" ;;
    meta-overlayfs|overlayfs) echo "meta-overlayfs" ;;
    builtin|folk|folk_mount|folk-mount) echo "builtin" ;;
    none|""|auto) echo "none" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

module_matches_provider() {
  dir="$1"
  raw_id=$(grep '^id=' "$dir/module.prop" 2>/dev/null | head -1 | cut -d= -f2- | tr -d ' \r')
  norm_id=$(normalize_meta_id "$raw_id")
  if [ "$norm_id" != "none" ] && [ "$norm_id" != "$raw_id" ]; then
    printf '%s\n' "$norm_id"
    return 0
  fi
  case "$norm_id" in
    nomount|hybrid_mount|mountify|magic_mount_rs|meta-overlayfs) printf '%s\n' "$norm_id"; return 0 ;;
  esac
  return 1
}

finasu_ksud() {
  for one in "$ADB_DIR/ksud" /data/adb/ksud; do
    [ -x "$one" ] && { echo "$one"; return 0; }
  done
  one=$(command -v ksud 2>/dev/null)
  [ -n "$one" ] && [ -x "$one" ] && { echo "$one"; return 0; }
  return 1
}

finasu_provider() {
  fk=$(finasu_ksud) || return 1
  fo=$("$fk" mount status 2>/dev/null) || return 1
  case "$(printf '%s\n' "$fo" | sed -n 's/^next_provider=//p' | head -1 | tr -d ' \r')" in
    builtin) echo "finasu_magic" ;;
    nomount) echo "finasu_vfs" ;;
    none) echo "finasu_off" ;;
    metamodule) echo "metamodule" ;;
    *) return 1 ;;
  esac
}

detect_meta() {
  META_DIR=""
  META_ID=""

  FINASU_NEXT=$(finasu_provider 2>/dev/null)
  case "$FINASU_NEXT" in
    finasu_magic|finasu_vfs|finasu_off)
      META_ID="$FINASU_NEXT"
      return 0
      ;;
  esac

  if [ -L "$ADB_DIR/metamodule" ]; then
    META_DIR=$(readlink -f "$ADB_DIR/metamodule" 2>/dev/null)
    [ -d "$META_DIR" ] && [ ! -f "$META_DIR/disable" ] && [ ! -f "$META_DIR/remove" ] || META_DIR=""
  fi

  if [ -z "$META_DIR" ]; then
    for candidate in "$ADB_DIR/modules"/*; do
      [ -f "$candidate/module.prop" ] || continue
      [ -f "$candidate/disable" ] && continue
      [ -f "$candidate/remove" ] && continue

      mm=$(grep -i '^metamodule=' "$candidate/module.prop" 2>/dev/null | head -1 | cut -d= -f2- | tr -d ' \r\n')
      case "$(printf '%s' "$mm" | tr '[:upper:]' '[:lower:]')" in
        1|true|yes|on|nomount|meta-nomount|no_mount|no-mount|hybrid_mount|hybrid-mount|meta-hybrid|mountify|magic_mount_rs|magic-mount-rs|mmrs|meta-overlayfs)
          META_DIR="$candidate"
          break
          ;;
      esac

      if module_matches_provider "$candidate" >/dev/null 2>&1; then
        META_DIR="$candidate"
        break
      fi
    done
  fi

  if [ -z "$META_DIR" ]; then
    for id in meta-nomount nomount meta-hybrid_mount hybrid_mount meta-hybrid mountify magic_mount_rs meta-overlayfs; do
      candidate="$ADB_DIR/modules/$id"
      [ -f "$candidate/module.prop" ] || continue
      [ -f "$candidate/disable" ] && continue
      [ -f "$candidate/remove" ] && continue
      META_DIR="$candidate"
      break
    done
  fi

  if [ -n "$META_DIR" ]; then
    META_ID=$(module_matches_provider "$META_DIR" 2>/dev/null)
    [ -z "$META_ID" ] && META_ID=$(grep '^id=' "$META_DIR/module.prop" 2>/dev/null | head -1 | cut -d= -f2- | tr -d ' \r\n')
    [ -z "$META_ID" ] && META_ID="${META_DIR##*/}"
    META_ID=$(normalize_meta_id "$META_ID")
  elif [ -n "${KSU_METAMODULE:-}" ]; then
    META_ID=$(normalize_meta_id "$KSU_METAMODULE")
  elif [ -f "$ADB_DIR/.magic_mount_enable" ]; then
    META_ID="builtin"
  fi

  [ -n "$META_ID" ] || META_ID="none"
}

meta_version() {
  [ -n "$META_DIR" ] || return 0
  grep '^version=' "$META_DIR/module.prop" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r'
}

meta_title() {
  case "$(normalize_meta_id "$1")" in
    finasu_magic) echo "FinaSU Magic Mount" ;;
    finasu_vfs) echo "FinaSU VFS (NoMount)" ;;
    finasu_off) echo "FinaSU (mounting off)" ;;
    nomount) echo "NoMount" ;;
    mountify) echo "Mountify" ;;
    hybrid_mount) echo "Hybrid Mount" ;;
    magic_mount_rs) echo "Magic Mount rs" ;;
    meta-overlayfs) echo "Meta OverlayFS" ;;
    builtin) echo "Folk Mount API" ;;
    none|"") echo "None" ;;
    *) echo "$1" ;;
  esac
}

meta_layout() {
  case "$(normalize_meta_id "$1")" in
    nomount|hybrid_mount) echo "root" ;;
    *) echo "system" ;;
  esac
}

meta_hot() {
  case "$(normalize_meta_id "$1")" in
    nomount|hybrid_mount|finasu_vfs) return 0 ;;
  esac
  return 1
}

nm_tool() {
  for one in "$META_DIR/bin/nm" "$META_DIR/bin/arm64-v8a/nm" "$META_DIR/bin/aarch64/nm" "$META_DIR/bin/arm64/nm" "$ADB_DIR/metamodule/bin/nm" "$ADB_DIR/modules/meta-nomount/bin/nm" "$ADB_DIR/modules/nomount/bin/nm"; do
    [ -x "$one" ] && { echo "$one"; return 0; }
  done
  for one in "$ADB_DIR/modules/meta-nomount/bin/"*/nm "$ADB_DIR/modules/nomount/bin/"*/nm; do
    [ -x "$one" ] && { echo "$one"; return 0; }
  done
  return 1
}

hm_tool() {
  for one in "$META_DIR/hybrid-mount" "$META_DIR/bin/hybrid-mount" "$META_DIR/bin/arm64-v8a/hybrid-mount" "$META_DIR/bin/aarch64/hybrid-mount" "$META_DIR/bin/arm64/hybrid-mount" "$ADB_DIR/metamodule/hybrid-mount" "$ADB_DIR/metamodule/bin/hybrid-mount" "$ADB_DIR/modules/hybrid_mount/hybrid-mount" "$ADB_DIR/modules/hybrid_mount/bin/hybrid-mount" "$ADB_DIR/modules/meta-hybrid_mount/hybrid-mount" "$ADB_DIR/modules/meta-hybrid/hybrid-mount" "$ADB_DIR/hybrid-mount/hybrid-mount"; do
    [ -x "$one" ] && { echo "$one"; return 0; }
  done
  one=$(command -v hybrid-mount 2>/dev/null)
  [ -n "$one" ] && [ -x "$one" ] && { echo "$one"; return 0; }
  for root in "$META_DIR" "$ADB_DIR/metamodule" "$ADB_DIR/modules/hybrid_mount" "$ADB_DIR/modules/meta-hybrid_mount" "$ADB_DIR/modules/meta-hybrid"; do
    [ -n "$root" ] && [ -d "$root" ] || continue
    one=$(find "$root" -maxdepth 3 -type f -name hybrid-mount 2>/dev/null | head -1)
    [ -n "$one" ] && [ -x "$one" ] && { echo "$one"; return 0; }
  done
  return 1
}

engine_tool() {
  case "$(normalize_meta_id "${1:-$META_ID}")" in
    nomount) nm_tool ;;
    hybrid_mount) hm_tool ;;
    finasu_vfs) finasu_ksud ;;
    *) return 1 ;;
  esac
}

engine_ready() {
  tool="$1"
  [ -n "$tool" ] && [ -x "$tool" ] || return 1
  case "$(normalize_meta_id "$META_ID")" in
    nomount) "$tool" version >/dev/null 2>&1 ;;
    hybrid_mount) "$tool" vfs version >/dev/null 2>&1 ;;
    finasu_vfs) "$tool" nomount status 2>/dev/null | grep -q '^api_ok=true' ;;
    *) return 1 ;;
  esac
}

engine_try_load() {
  tool="$1"
  [ "$(normalize_meta_id "$META_ID")" = hybrid_mount ] || return 1
  [ -n "$tool" ] && [ -x "$tool" ] || return 1
  "$tool" vfs load >/dev/null 2>&1
  engine_ready "$tool"
}

engine_add() {
  case "$(normalize_meta_id "$META_ID")" in
    hybrid_mount) "$1" vfs rule add "$2" "$3" ;;
    *) "$1" rule add "$2" "$3" ;;
  esac
}

engine_whiteout() {
  case "$(normalize_meta_id "$META_ID")" in
    hybrid_mount) "$1" vfs rule add --whiteout "$2" ;;
    *) "$1" rule add --whiteout "$2" ;;
  esac
}

engine_del() {
  case "$(normalize_meta_id "$META_ID")" in
    hybrid_mount) "$1" vfs rule del "$2" ;;
    *) "$1" rule del "$2" ;;
  esac
}

hm_rule_rows() {
  "$1" vfs rule list --json 2>/dev/null | awk 'BEGIN { RS = "}" } { gsub(/[\r\n]/, " "); print }' | while IFS= read -r obj; do
    v=$(printf '%s' "$obj" | sed -n 's/.*"virtual_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
    [ -n "$v" ] || continue
    r=$(printf '%s' "$obj" | sed -n 's/.*"real_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
    w=0
    printf '%s' "$obj" | grep -q '"whiteout"[[:space:]]*:[[:space:]]*true' && w=1
    printf '%s|%s|%s\n' "$v" "$r" "$w"
  done
}

engine_whiteouts() {
  tool="$1"
  case "$(normalize_meta_id "$META_ID")" in
    hybrid_mount)
      hm_rule_rows "$tool" | while IFS='|' read -r v r w; do
        [ "$w" = 1 ] && printf '%s\n' "$v"
      done
      ;;
    *)
      "$tool" rule list 2>/dev/null | while IFS= read -r line; do
        case "$line" in
          *"(whiteout)"*) printf '%s\n' "${line%% *}" ;;
        esac
      done
      ;;
  esac
}
