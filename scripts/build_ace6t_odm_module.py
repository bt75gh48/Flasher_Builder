#!/usr/bin/env python3
"""Download Ace 6T CN odm.img selectively and package a KernelSU Next / Magisk module."""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import sys
import zipfile

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from flasher_builder import backend, native_pipeline, ota_catalog

ODM_SUBTREES = (
    'etc/camera',
    'etc/devices_config',
    'etc/permissions',
    'etc/sensor',
    'etc/temperature_profile',
    'firmware/fastchg',
    'lib64/camera',
)

UPDATE_BINARY_SCRIPT = """#!/sbin/sh
umask 022

ui_print() {
  echo "$1"
}

require_new_magisk() {
  ui_print "*******************************"
  ui_print " Please install Magisk v20.4+! "
  ui_print "*******************************"
  exit 1
}

OUTFD=$2
ZIPFILE=$3

mount /data 2>/dev/null
[ -f /data/adb/magisk/util_functions.sh ] || require_new_magisk
. /data/adb/magisk/util_functions.sh
install_module
exit 0
"""

CUSTOMIZE_TEMPLATE = """#!/system/bin/sh
ui_print "****************************************"
ui_print "  OnePlus Ace 6T CN ODM Module"
ui_print "  OTA Version   : {ota_version}"
ui_print "  Security Patch: {security_patch}"
ui_print "  Extracted     : {file_count} files"
ui_print "****************************************"

set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm "$MODPATH/post-fs-data.sh" 0 0 0755

[ -d "$MODPATH/odm/lib64/camera" ] && chcon -R u:object_r:vendor_file:s0 "$MODPATH/odm/lib64/camera" 2>/dev/null
for dir in etc/camera etc/devices_config etc/permissions etc/sensor etc/temperature_profile firmware; do
  [ -d "$MODPATH/odm/$dir" ] && chcon -R u:object_r:vendor_configs_file:s0 "$MODPATH/odm/$dir" 2>/dev/null
done

ui_print "- Ready. Reboot to apply Ace 6T CN ODM files."
"""

POST_FS_DATA_SCRIPT = """#!/system/bin/sh
MODDIR="${0%/*}"
SRC_DIR="$MODDIR/odm"
TARGET_DIR="/odm"

[ -d "$SRC_DIR" ] || exit 0
[ -d "$TARGET_DIR" ] || exit 0

[ -d "$SRC_DIR/lib64/camera" ] && chcon -R u:object_r:vendor_file:s0 "$SRC_DIR/lib64/camera" 2>/dev/null
for dir in etc/camera etc/devices_config etc/permissions etc/sensor etc/temperature_profile firmware; do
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
"""


def extract_numeric_version(raw: str) -> str:
    text = str(raw or '').strip()
    matches = re.findall(r'\d+(?:\.\d+){1,4}', text)
    if matches:
        return max(matches, key=len)
    cleaned = re.sub(r'[^\w.()+-]', '_', text)[:80]
    return cleaned


def compute_version_code(ota_version: str) -> int:
    parts = [int(p) for p in re.findall(r'\d+', ota_version or '')[:4]]
    if not parts:
        return 1
    while len(parts) < 4:
        parts.append(0)
    a, b, c, d = parts
    if a <= 200 and b < 100 and c < 100 and d < 1000:
        return max(1, a * 10_000_000 + b * 100_000 + c * 1_000 + d)
    compact = ''.join(f'{p:02d}' for p in parts)[:9]
    return max(1, int(compact or '1'))


def select_cn_release(releases: list[dict], ver_query: str) -> dict:
    if not releases:
        raise ValueError('No OTA releases found in catalog for OP ACE 6T (CN).')
    query = (ver_query or '').strip()
    if not query or query.lower() == 'latest':
        return releases[0]
    q_lower = query.lower()
    matches = [
        r for r in releases
        if q_lower in (r['id'].lower(), r['version'].lower(), str(r.get('ota_version', '')).lower())
        or query in re.findall(r'\d+(?:\.\d+){1,4}', r['version'])
    ]
    if not matches:
        avail = ', '.join(r['version'] for r in releases[:10])
        raise ValueError(f'Could not find Ace 6T CN catalog version matching {query!r}. Available: {avail}')
    return matches[0]


def write_github_env(env_path: Path | None, values: dict[str, str]) -> None:
    if not env_path:
        return
    with env_path.open('a', encoding='utf-8', newline='\n') as f:
        for k, v in values.items():
            safe_val = str(v).replace('\r', ' ').replace('\n', ' ')
            f.write(f'{k}={safe_val}\n')


def prepare_odm(args) -> Path:
    repo = Path(args.repo).resolve()
    work_dir = Path(args.work_dir).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    worker = backend.Worker()

    raw_url = backend.clean_source(args.ota_url or '')
    chosen = None
    catalog_id = ''
    if raw_url:
        url = raw_url
    else:
        data = worker.metadata(ota_catalog.load_catalog, repo / '.ota-catalog', False, False)
        releases = ota_catalog.releases_for(data, 'OP ACE 6T', 'CN')
        chosen = select_cn_release(releases, args.ota_version)
        catalog_id = chosen['id']
        print(f"Selected catalog release: {chosen['device']} / {chosen['region']} / {chosen['version']} (patch: {chosen.get('security_patch', 'unknown')})", flush=True)
        url = worker.metadata(ota_catalog.resolve_link, chosen)

    print('Reading remote OTA metadata via HTTP ranges…', flush=True)
    metadata = worker.metadata(backend.ota_metadata, url, worker.check)
    full_version = (
        metadata.get('version_name')
        or metadata.get('ota_version')
        or (chosen['version'] if chosen else '')
        or metadata.get('post-build-incremental', '')
    )
    ota_version = extract_numeric_version(full_version)
    if not ota_version:
        raise ValueError('Could not determine OTA version from metadata.')
    security_patch = metadata.get('post-security-patch-level') or (chosen.get('security_patch', '') if chosen else '') or 'unknown'
    pre_device = metadata.get('pre-device', 'unknown')
    print(f'Verified Ace 6T CN OTA: {full_version} (version={ota_version}, patch={security_patch}, device={pre_device})', flush=True)

    print('Downloading ONLY odm.img from selected Ace 6T CN ColorOS OTA…', flush=True)
    odm_dir = native_pipeline.extract(worker, repo, url, work_dir / 'odm-download', ('odm',), strict=True)
    odm_img = odm_dir / 'odm.img'
    if not odm_img.is_file() or not odm_img.stat().st_size:
        raise RuntimeError('Selective extraction did not produce a valid odm.img.')
    size_mib = odm_img.stat().st_size / (1024 * 1024)
    print(f'Extracted odm.img: {odm_img} ({size_mib:.1f} MiB)', flush=True)

    write_github_env(Path(args.github_env) if args.github_env else None, {
        'ODM_IMG': str(odm_img),
        'OTA_VERSION': ota_version,
        'OTA_FULL_VERSION': full_version,
        'SECURITY_PATCH': security_patch,
        'CATALOG_ID': catalog_id,
    })
    return odm_img


def copy_odm_subtrees(odm_root: Path, dest_odm: Path) -> tuple[int, int, list[str]]:
    odm_root = odm_root.resolve()
    copied_files = 0
    copied_bytes = 0
    found_subtrees: list[str] = []

    for rel in ODM_SUBTREES:
        src_tree = odm_root / rel
        if not src_tree.is_dir():
            print(f'Warning: subtree not present in odm.img: {rel}', flush=True)
            continue
        subtree_files = 0
        for root, _, files in os.walk(src_tree):
            root_path = Path(root)
            for name in sorted(files):
                src_file = root_path / name
                try:
                    resolved = src_file.resolve(strict=True)
                except OSError:
                    print(f'Warning: skipping broken symlink: {src_file}', flush=True)
                    continue
                if not resolved.is_file():
                    continue
                try:
                    resolved.relative_to(odm_root)
                except ValueError:
                    print(f'Warning: skipping symlink outside odm root: {src_file}', flush=True)
                    continue
                rel_file = src_file.relative_to(odm_root)
                dst_file = dest_odm / rel_file
                dst_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(resolved, dst_file)
                copied_files += 1
                subtree_files += 1
                copied_bytes += dst_file.stat().st_size
        if subtree_files > 0:
            found_subtrees.append(f'{rel} ({subtree_files} files)')

    if copied_files == 0 or not ((dest_odm / 'lib64/camera').is_dir() or (dest_odm / 'etc/camera').is_dir()):
        raise RuntimeError(f'No Ace 6T ODM camera/config files found under {odm_root}.')

    return copied_files, copied_bytes, found_subtrees


def write_lf(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode('utf-8'))


def package_module(args) -> Path:
    odm_root = Path(args.odm_root).resolve()
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    ota_version = extract_numeric_version(args.ota_version) or 'unknown'
    full_version = (args.full_version or ota_version).strip()
    security_patch = (args.security_patch or 'unknown').strip()
    module_version = (args.module_version or '').strip() or f'v{ota_version}'
    version_code = compute_version_code(ota_version)
    release_tag = (args.release_tag or '').strip() or f'ace6t-odm-{ota_version}'

    stage_dir = output_dir / 'module_stage'
    shutil.rmtree(stage_dir, ignore_errors=True)
    stage_dir.mkdir(parents=True)

    file_count, total_bytes, found_subtrees = copy_odm_subtrees(odm_root, stage_dir / 'odm')

    module_name = f'Ace 6T CN ODM ({ota_version})'
    module_prop = (
        f'id=ace6t_cn_odm\n'
        f'name={module_name}\n'
        f'version={module_version}\n'
        f'versionCode={version_code}\n'
        f'author=Flasher_Builder\n'
        f'description=OnePlus Ace 6T China ColorOS ({ota_version}, patch {security_patch}) ODM camera, sensor, thermal, fastchg & permissions module for KernelSU Next & Magisk.\n'
    )
    write_lf(stage_dir / 'module.prop', module_prop)
    write_lf(stage_dir / 'system.prop', 'ro.vendor.oplus.market.name=OnePlus Ace 6T\n')
    write_lf(stage_dir / 'skip_mount', '')
    write_lf(
        stage_dir / 'customize.sh',
        CUSTOMIZE_TEMPLATE.format(
            ota_version=ota_version,
            security_patch=security_patch,
            file_count=file_count,
        ),
    )
    write_lf(stage_dir / 'post-fs-data.sh', POST_FS_DATA_SCRIPT)
    write_lf(stage_dir / 'META-INF/com/google/android/updater-script', '#MAGISK\n')
    write_lf(stage_dir / 'META-INF/com/google/android/update-binary', UPDATE_BINARY_SCRIPT)

    zip_name = f'Ace6T_CN_ODM_{ota_version}.zip'
    zip_path = output_dir / zip_name
    zip_path.unlink(missing_ok=True)

    exec_paths = {
        'customize.sh',
        'post-fs-data.sh',
        'META-INF/com/google/android/update-binary',
    }
    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for file_path in sorted(p for p in stage_dir.rglob('*') if p.is_file()):
            arcname = file_path.relative_to(stage_dir).as_posix()
            info = zipfile.ZipInfo(arcname)
            info.compress_type = zipfile.ZIP_DEFLATED
            mode = 0o755 if arcname in exec_paths else 0o644
            info.external_attr = (0o100000 | mode) << 16
            zf.writestr(info, file_path.read_bytes())

    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    sha_file = output_dir / f'{zip_name}.sha256'
    write_lf(sha_file, f'{digest}  {zip_name}\n')

    size_mib = zip_path.stat().st_size / (1024 * 1024)
    raw_mib = total_bytes / (1024 * 1024)
    tree_lines = '\n'.join(f'- `odm/{item}`' for item in found_subtrees)
    notes = (
        f'## Ace 6T CN ODM Module ({ota_version})\n\n'
        f'- **Source OTA:** `{full_version}` (China ColorOS)\n'
        f'- **Security Patch:** `{security_patch}`\n'
        f'- **Compatibility:** KernelSU Next & Magisk\n'
        f'- **Module ID:** `ace6t_cn_odm` (`{module_version}` / `{version_code}`)\n'
        f'- **Extracted ODM Files:** {file_count} files ({raw_mib:.2f} MiB uncompressed, {size_mib:.2f} MiB ZIP)\n'
        f'- **SHA-256:** `{digest}`\n\n'
        f'### Included ODM Subtrees\n'
        f'{tree_lines}\n'
    )
    notes_file = output_dir / 'release-notes.md'
    write_lf(notes_file, notes)

    shutil.rmtree(stage_dir, ignore_errors=True)
    print(f'Built module: {zip_path} ({size_mib:.2f} MiB, {file_count} ODM files)', flush=True)
    print(f'SHA-256: {digest}', flush=True)

    write_github_env(Path(args.github_env) if args.github_env else None, {
        'MODULE_ZIP': str(zip_path),
        'MODULE_SHA256_FILE': str(sha_file),
        'MODULE_SHA256': digest,
        'RELEASE_NOTES_FILE': str(notes_file),
        'RELEASE_TAG': release_tag,
        'MODULE_NAME': module_name,
        'FILE_COUNT': str(file_count),
    })
    return zip_path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest='command', required=True)

    prep = subparsers.add_parser('prepare-odm', help='Stream only odm.img from selected Ace 6T CN OTA.')
    prep.add_argument('--repo', default=str(PROJECT_ROOT))
    prep.add_argument('--work-dir', required=True)
    prep.add_argument('--ota-version', default='latest')
    prep.add_argument('--ota-url', default='')
    prep.add_argument('--github-env', default='')

    pkg = subparsers.add_parser('package-module', help='Extract target ODM files and pack KSU Next / Magisk ZIP.')
    pkg.add_argument('--odm-root', required=True)
    pkg.add_argument('--output-dir', required=True)
    pkg.add_argument('--ota-version', required=True)
    pkg.add_argument('--full-version', default='')
    pkg.add_argument('--security-patch', default='')
    pkg.add_argument('--module-version', default='')
    pkg.add_argument('--release-tag', default='')
    pkg.add_argument('--github-env', default='')

    args = parser.parse_args()
    if args.command == 'prepare-odm':
        prepare_odm(args)
    elif args.command == 'package-module':
        package_module(args)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
