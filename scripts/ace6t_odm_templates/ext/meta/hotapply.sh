#!/system/bin/sh
METADIR=$(CDPATH='' cd -- "${0%/*}" && pwd) || exit 1
MODDIR=${METADIR%/ext/meta}
EXT_DIR="$MODDIR/ext"
export MODDIR EXT_DIR

. "$EXT_DIR/meta/lib/core.sh" || exit 1

fail() {
  printf '! %s\n' "$1"
  exit 1
}

camera_name() {
  tr '\000' '\n' < "/proc/$1/cmdline" 2>/dev/null | head -1
}

camera_pids() {
  for entry in /proc/[0-9]*/cmdline; do
    dir=${entry%/*}
    pid=${dir##*/}
    case "$pid" in ''|*[!0-9]*) continue ;; esac
    case "$(camera_name "$pid")" in com.oplus.camera|com.oplus.camera:*) printf '%s\n' "$pid" ;; esac
  done
}

camera_signal() {
  for pid in $1; do
    [ "$pid" -gt 1 ] && [ "$pid" != "$$" ] || return 1
    case "$(camera_name "$pid")" in com.oplus.camera|com.oplus.camera:*) ;; *) continue ;; esac
    kill "-$2" "$pid" 2>/dev/null || return 1
  done
}

camera_command() {
  command -v timeout >/dev/null 2>&1 || return 124
  timeout 4 "$@"
}

stop_camera() {
  output=$(camera_command am force-stop com.oplus.camera 2>&1)
  rc=$?
  case "$output" in *'Failure calling service'*|*'Failed transaction'*) rc=1 ;; esac
  [ "$rc" = 0 ] && return 0

  output=$(camera_command cmd activity force-stop com.oplus.camera 2>&1)
  rc=$?
  case "$output" in *'Failure calling service'*|*'Failed transaction'*) rc=1 ;; esac
  [ "$rc" = 0 ] && return 0

  pids=$(camera_pids) || return 1
  [ -n "$pids" ] || return 0
  camera_signal "$pids" TERM || return 1
  for _ in 1 2 3 4 5; do
    sleep 0.2
    pids=$(camera_pids) || return 1
    [ -n "$pids" ] || return 0
  done
  camera_signal "$pids" KILL || return 1
  for _ in 1 2 3 4 5; do
    sleep 0.2
    pids=$(camera_pids) || return 1
    [ -n "$pids" ] || return 0
  done
  return 1
}

restart_camera_service() {
  service="$1"
  before=$(getprop "init.svc_debug_pid.$service" 2>/dev/null)
  state=$(getprop "init.svc.$service" 2>/dev/null)
  stopped=0
  case "$state" in ''|running) ;; *) stopped=1 ;; esac
  output=$(setprop ctl.restart "$service" 2>&1) || {
    printf '. ctl.restart %s: %s\n' "$service" "$output"
    return 1
  }
  attempt=0
  while [ "$attempt" -lt 50 ]; do
    attempt=$((attempt + 1))
    sleep 0.2
    state=$(getprop "init.svc.$service" 2>/dev/null)
    after=$(getprop "init.svc_debug_pid.$service" 2>/dev/null)
    if [ "$state" = running ]; then
      if [ "$stopped" = 1 ]; then
        printf '. %s: running\n' "$service"
        return 0
      fi
      case "$before:$after" in *[!0-9:]*|:*|*:) ;; *)
        if [ "$before" -gt 0 ] && [ "$before" != "$after" ] && [ "$after" -gt 0 ]; then
          printf '. %s: PID %s -> %s\n' "$service" "$before" "$after"
          return 0
        fi
        ;;
      esac
    elif [ -n "$state" ]; then
      stopped=1
    fi
  done
  printf '. %s: restart not confirmed (state=%s, PID=%s -> %s)\n' "$service" "$state" "$before" "$after"
  return 1
}

[ "$(tr -d ' \r\n' < "$MODDIR/mode.txt" 2>/dev/null)" = "3" ] || fail "Hot Apply requires Metamodule mode"
[ ! -f "$MODDIR/disable" ] && [ ! -f "$MODDIR/remove" ] || fail "Module is disabled or pending removal"
[ ! -f "$MODDIR/update" ] && [ ! -d "$ADB_DIR/modules_update/${MODDIR##*/}" ] || fail "Module update pending reboot"

detect_meta
meta_hot "$META_ID" || fail "Active engine does not support Hot Apply"
TOOL=$(engine_tool "$META_ID") || fail "VFS engine CLI tool not found"
engine_ready "$TOOL" || engine_try_load "$TOOL" || fail "VFS engine is not ready"
SRC=$(odm_src)
[ -n "$SRC" ] && [ -d "$SRC" ] || fail "Module ODM tree not found"

if [ "$(normalize_meta_id "$META_ID")" = finasu_vfs ]; then
  INJECT=$("$TOOL" nomount inject 2>&1) || fail "FinaSU NoMount inject failed"
  printf '. %s\n' "$(printf '%s\n' "$INJECT" | head -1)"
else
  WORK=$(mktemp -d "$MODDIR/.hot.XXXXXX") || exit 1
  rollback() {
    [ -f "$WORK/applied" ] || return 0
    while IFS= read -r virtual; do
      old=$(awk -F'|' -v v="$virtual" '$1==v {print $2;exit}' "$WORK/old")
      engine_del "$TOOL" "$virtual" >/dev/null 2>&1
      [ -z "$old" ] || engine_add "$TOOL" "$virtual" "$old" >/dev/null 2>&1
    done < "$WORK/applied"
  }
  cleanup() { [ "${COMMITTED:-0}" = 1 ] || rollback; rm -rf "$WORK"; }
  trap cleanup 0
  trap 'fail "Interrupted"' 1 2 3 15

  case "$(normalize_meta_id "$META_ID")" in
    hybrid_mount) hm_rule_rows "$TOOL" | awk -F'|' '$3!=1 && $2!="" {print $1 "|" $2}' > "$WORK/all" ;;
    *) "$TOOL" rule list > "$WORK/raw" || fail "Failed listing NoMount rules"; awk '/ -> / {split($0,a," -> ");print a[1] "|" a[2]}' "$WORK/raw" > "$WORK/all" ;;
  esac

  awk -F'|' -v path="$MODDIR/" -v id="/${MODDIR##*/}/" -v prefix="$ODM_DIR/" 'index($1,prefix)==1 && (index($2,path)==1 || index($2,id)>0)' "$WORK/all" > "$WORK/old"
  find -L "$SRC" \( -type f -o -type l \) > "$WORK/files" || fail "Failed scanning module ODM files"
  : > "$WORK/applied"
  : > "$WORK/planned"
  TOTAL=$(wc -l < "$WORK/files")
  [ "$TOTAL" -gt 0 ] || fail "No module ODM files found"

  while IFS= read -r path; do
    rel=${path#"$SRC"/}
    virtual="$ODM_DIR/$rel"
    existing=$(awk -F'|' -v v="$virtual" '$1==v {print $2;exit}' "$WORK/all")
    owned=$(awk -F'|' -v v="$virtual" '$1==v {print $2;exit}' "$WORK/old")
    [ -z "$existing" ] || [ -n "$owned" ] || fail "Rule conflict: $virtual"
    [ -z "$owned" ] || engine_del "$TOOL" "$virtual" >/dev/null 2>&1 || fail "Failed deleting rule: $virtual"
    printf '%s\n' "$virtual" >> "$WORK/applied"
    engine_add "$TOOL" "$virtual" "$path" >/dev/null 2>&1 || fail "Failed adding rule: $virtual"
    printf '%s\n' "$virtual" >> "$WORK/planned"
  done < "$WORK/files"

  while IFS='|' read -r virtual _; do
    grep -Fxq "$virtual" "$WORK/planned" && continue
    printf '%s\n' "$virtual" >> "$WORK/applied"
    engine_del "$TOOL" "$virtual" >/dev/null 2>&1 || fail "Failed pruning stale rule: $virtual"
  done < "$WORK/old"

  find "$SRC" -type c > "$WORK/whiteouts" || fail "Failed scanning whiteouts"
  while IFS= read -r path; do
    virtual="$ODM_DIR/${path#"$SRC"/}"
    engine_whiteouts "$TOOL" | grep -Fxq "$virtual" && continue
    printf '%s\n' "$virtual" >> "$WORK/applied"
    engine_whiteout "$TOOL" "$virtual" >/dev/null 2>&1 || fail "Failed adding whiteout: $virtual"
  done < "$WORK/whiteouts"
  COMMITTED=1
fi

if [ -f "$MODDIR/system.prop" ] && command -v resetprop >/dev/null 2>&1; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue ;; esac
    name=${line%%=*}
    [ "$name" != "$line" ] || continue
    resetprop -n "$name" "${line#*=}" || fail "Failed applying prop: $name"
  done < "$MODDIR/system.prop"
fi

stop_camera || fail "Failed stopping camera app"
services=$(getprop 2>/dev/null | sed -n 's/^\[init\.svc\.\([A-Za-z0-9_.-]*camera-provider[A-Za-z0-9_.-]*\)\]: \[running\]$/\1/p' | sort -u)
[ -n "$services" ] || fail "No running camera-provider service found"
for service in $services cameraserver; do
  restart_camera_service "$service" || fail "Failed restarting $service"
done

sh "$METADIR/boot.sh" >/dev/null 2>&1 || fail "Failed updating boot layout"
exit 0
