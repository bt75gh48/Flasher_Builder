#!/usr/bin/env python3
"""Selectively search ROM partitions and extract target APK/JAR files."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from flasher_builder import backend, native_pipeline, ota_catalog, payload, remote_zip

DEFAULT_TARGET_FILES = (
    'framework.jar',
    'framework-res.apk',
    'oplus-framework-res.apk',
    'services.jar',
    'Settings.apk',
    'SystemUI.apk',
)

CANDIDATE_PARTITIONS = (
    'system',
    'system_ext',
    'product',
    'my_product',
    'my_stock',
    'my_heytap',
    'my_bigball',
    'my_region',
    'my_carrier',
    'my_engineering',
    'my_manifest',
    'vendor',
    'odm',
)

DEVICE_TO_OTA_NAME = {
    'Oneplus 15R': 'OP 15R',
    '15R': 'OP 15R',
    'Oneplus Ace 6T': 'OP ACE 6T',
    'Ace6T': 'OP ACE 6T',
}

DEVICE_TO_MODEL = {
    'Oneplus 15R': '15R',
    '15R': '15R',
    'Oneplus Ace 6T': 'A6T',
    'Ace6T': 'A6T',
}

EROFS_MAGIC = 0xE0F5E1E2
EXT4_MAGIC = 0xEF53
SPARSE_MAGIC = 0xED26FF3A


def parse_csv_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    seen: set[str] = set()
    items: list[str] = []
    for part in re.split(r'[,;\n]+', str(raw)):
        value = part.strip()
        if not value or value in seen:
            continue
        seen.add(value)
        items.append(value)
    return items


def extract_numeric_version(raw: str) -> str:
    text = str(raw or '').strip()
    matches = re.findall(r'\d+(?:\.\d+){1,4}', text)
    if matches:
        return max(matches, key=len)
    cleaned = re.sub(r'[^\w.()+-]', '_', text)[:80]
    return cleaned or 'unknown'


def write_github_env(env_path: Path | None, values: dict[str, str]) -> None:
    if not env_path:
        return
    with env_path.open('a', encoding='utf-8', newline='\n') as f:
        for key, value in values.items():
            safe_val = str(value).replace('\r', ' ').replace('\n', ' ')
            f.write(f'{key}={safe_val}\n')


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def parse_payload_partition_names(stream, payload_size: int) -> list[str]:
    """Read only the Android v2 payload manifest header and return partition names."""
    header = stream.read(24)
    if len(header) != 24 or header[:4] != b'CrAU':
        raise ValueError('Invalid Android payload header (missing CrAU magic).')
    major, manifest_len, signature_len = struct.unpack('>QQI', header[4:])
    data_start = 24 + manifest_len + signature_len
    if major != 2 or not 0 < manifest_len <= 16 * 1024**2 or data_start > payload_size:
        raise ValueError('Invalid Android payload manifest size or version.')
    manifest = stream.read(manifest_len)
    if len(manifest) != manifest_len:
        raise ValueError('Truncated Android payload manifest.')

    names: list[str] = []
    seen: set[str] = set()
    for field, value in payload.fields(manifest):
        if field != 13:
            continue
        info = dict(payload.fields(value))
        raw_name = info.get(1)
        if not isinstance(raw_name, bytes) or not raw_name:
            continue
        name = raw_name.decode('utf-8', errors='replace')
        if name not in seen:
            seen.add(name)
            names.append(name)
    if not names:
        raise ValueError('Payload manifest contains no partitions.')
    return names


def list_payload_partitions(source: str, cancel=None) -> list[str]:
    """List partition names inside a remote or local OTA zip payload.bin."""
    check = cancel if callable(cancel) else (lambda: None)
    if source.startswith(('http://', 'https://')):
        with remote_zip.RangeReader(source, check) as reader, zipfile.ZipFile(reader) as archive:
            info = archive.getinfo('payload.bin')
            if info.compress_type != zipfile.ZIP_STORED:
                raise ValueError('payload.bin is compressed inside the ZIP and cannot be inspected via HTTP ranges.')
            with archive.open(info, 'r') as stream:
                return parse_payload_partition_names(stream, info.file_size)
    local_path = Path(source)
    if local_path.is_file() and local_path.suffix.lower() == '.zip':
        with zipfile.ZipFile(local_path, 'r') as zf:
            info = zf.getinfo('payload.bin')
            with zf.open(info, 'r') as stream:
                return parse_payload_partition_names(stream, info.file_size)
    if local_path.is_file():
        with local_path.open('rb') as stream:
            return parse_payload_partition_names(stream, local_path.stat().st_size)
    raise ValueError(f'Unsupported ROM source: {source!r}')


def order_candidate_partitions(
    available: list[str],
    custom_partitions: list[str] | None = None,
) -> list[str]:
    """Return candidate partitions to search, ordered by priority."""
    available_set = set(available)
    if custom_partitions:
        return [p for p in custom_partitions if p in available_set]
    return [p for p in CANDIDATE_PARTITIONS if p in available_set]


def detect_image_fs(image_path: Path) -> str:
    """Detect filesystem type from partition image magic bytes."""
    with image_path.open('rb') as f:
        head = f.read(1280)
    if len(head) >= 4 and struct.unpack_from('<I', head, 0)[0] == SPARSE_MAGIC:
        return 'sparse'
    if len(head) >= 1028 and struct.unpack_from('<I', head, 1024)[0] == EROFS_MAGIC:
        return 'erofs'
    if len(head) >= 1082 and struct.unpack_from('<H', head, 1080)[0] == EXT4_MAGIC:
        return 'ext4'
    return 'unknown'


def search_image_tree(root_dir: Path, remaining_files: list[str]) -> dict[str, Path]:
    """Search a mounted or extracted directory tree for exact target filenames."""
    if not remaining_files:
        return {}
    wanted = set(remaining_files)
    wanted_lower = {name.lower(): name for name in remaining_files}
    found: dict[str, Path] = {}
    ci_candidates: dict[str, Path] = {}

    for dirpath, _dirnames, filenames in os.walk(root_dir):
        for fname in filenames:
            if fname in wanted and fname not in found:
                full = Path(dirpath) / fname
                if full.is_file():
                    found[fname] = full
                    if len(found) == len(wanted):
                        return found
            elif fname.lower() in wanted_lower:
                canonical = wanted_lower[fname.lower()]
                if canonical not in found and canonical not in ci_candidates:
                    full = Path(dirpath) / fname
                    if full.is_file():
                        ci_candidates[canonical] = full

    for canonical, path in ci_candidates.items():
        if canonical not in found:
            found[canonical] = path
    return found


def _parse_7z_slt_paths(output: str, remaining_files: list[str]) -> dict[str, str]:
    """Parse `7z l -slt` output and return {target_name: archive_path}."""
    wanted = set(remaining_files)
    wanted_lower = {name.lower(): name for name in remaining_files}
    found: dict[str, str] = {}
    ci_found: dict[str, str] = {}

    for line in output.splitlines():
        if not line.startswith('Path = '):
            continue
        rel = line[7:].strip()
        if not rel or rel.endswith('/'):
            continue
        name = Path(rel).name
        if name in wanted and name not in found:
            found[name] = rel
        elif name.lower() in wanted_lower:
            canonical = wanted_lower[name.lower()]
            if canonical not in found and canonical not in ci_found:
                ci_found[canonical] = rel

    for canonical, rel in ci_found.items():
        if canonical not in found:
            found[canonical] = rel
    return found


def _copy_matches(
    matches: dict[str, Path],
    root_dir: Path,
    output_dir: Path,
    partition: str,
) -> list[dict]:
    records: list[dict] = []
    output_dir.mkdir(parents=True, exist_ok=True)
    for name, src in sorted(matches.items()):
        dst = output_dir / name
        shutil.copy2(src, dst)
        rel = src.relative_to(root_dir).as_posix()
        size = dst.stat().st_size
        records.append({
            'file': name,
            'partition': partition,
            'path': f'/{partition}/{rel}' if not rel.startswith(f'{partition}/') else f'/{rel}',
            'size': size,
            'sha256': sha256_file(dst),
        })
        print(f'  [FOUND] {name} <- {partition}:{rel} ({size / (1024 * 1024):.2f} MiB)', flush=True)
    return records


def _extract_via_7z(
    image_path: Path,
    remaining_files: list[str],
    output_dir: Path,
    partition: str,
) -> list[dict]:
    seven = shutil.which('7zz') or shutil.which('7z')
    if not seven:
        return []
    listing = subprocess.run(
        [seven, 'l', '-slt', str(image_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    if listing.returncode != 0:
        return []
    hits = _parse_7z_slt_paths(listing.stdout, remaining_files)
    if not hits:
        return []

    records: list[dict] = []
    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f'fb_7z_{partition}_') as tmp:
        tmp_dir = Path(tmp)
        for name, rel in sorted(hits.items()):
            res = subprocess.run(
                [seven, 'x', '-y', f'-o{tmp_dir}', str(image_path), rel],
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode != 0:
                continue
            extracted = tmp_dir / rel
            if not extracted.is_file():
                matches = list(tmp_dir.rglob(name))
                extracted = matches[0] if matches else extracted
            if not extracted.is_file():
                continue
            dst = output_dir / name
            shutil.copy2(extracted, dst)
            size = dst.stat().st_size
            records.append({
                'file': name,
                'partition': partition,
                'path': f'/{partition}/{rel.replace(os.sep, "/")}',
                'size': size,
                'sha256': sha256_file(dst),
            })
            print(f'  [FOUND] {name} <- {partition}:{rel} ({size / (1024 * 1024):.2f} MiB)', flush=True)
    return records


def inspect_partition_image(
    image_path: Path,
    partition: str,
    remaining_files: list[str],
    output_dir: Path,
    work_dir: Path,
) -> list[dict]:
    """Search a partition image for remaining_files and copy matches into output_dir."""
    if not remaining_files:
        return []

    fs_type = detect_image_fs(image_path)
    print(f'Inspecting {partition}.img (fs={fs_type}) for {len(remaining_files)} remaining file(s)...', flush=True)

    # Strategy 1: Read-only loop mount (Linux runners — zero full extraction overhead)
    mount_bin = shutil.which('mount')
    umount_bin = shutil.which('umount')
    if os.name == 'posix' and mount_bin and umount_bin and fs_type in ('erofs', 'ext4'):
        mnt_dir = work_dir / f'mnt_{partition}'
        mnt_dir.mkdir(parents=True, exist_ok=True)
        sudo = ['sudo'] if os.geteuid() != 0 and shutil.which('sudo') else []
        mnt_res = subprocess.run(
            [*sudo, mount_bin, '-o', 'ro,loop', str(image_path), str(mnt_dir)],
            capture_output=True,
            text=True,
            check=False,
        )
        if mnt_res.returncode == 0:
            try:
                matches = search_image_tree(mnt_dir, remaining_files)
                return _copy_matches(matches, mnt_dir, output_dir, partition)
            finally:
                subprocess.run([*sudo, umount_bin, str(mnt_dir)], capture_output=True, check=False)
                shutil.rmtree(mnt_dir, ignore_errors=True)

    # Strategy 2: fsck.erofs extraction fallback for EROFS images
    fsck_erofs = shutil.which('fsck.erofs')
    if fs_type == 'erofs' and fsck_erofs:
        ext_dir = work_dir / f'ext_{partition}'
        shutil.rmtree(ext_dir, ignore_errors=True)
        try:
            res = subprocess.run(
                [fsck_erofs, f'--extract={ext_dir}', str(image_path)],
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode == 0:
                matches = search_image_tree(ext_dir, remaining_files)
                return _copy_matches(matches, ext_dir, output_dir, partition)
            print(f'  [WARN] fsck.erofs failed on {partition}.img: {res.stderr.strip()}', flush=True)
        finally:
            shutil.rmtree(ext_dir, ignore_errors=True)

    # Strategy 3: 7-Zip listing + selective extraction (works on ext4 & recent EROFS)
    records = _extract_via_7z(image_path, remaining_files, output_dir, partition)
    if records:
        return records

    print(f'  [MISS] No remaining target files found in {partition}.img', flush=True)
    return []


def select_catalog_release(releases: list[dict], ver_query: str, device: str, region: str) -> dict:
    if not releases:
        raise ValueError(f'No OTA releases found in catalog for {device} ({region}).')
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
        raise ValueError(f'Could not find {device}/{region} catalog version matching {query!r}. Available: {avail}')
    return matches[0]


def resolve_ota_source(repo: Path, device: str, region: str, ota_version: str, ota_url: str, worker) -> tuple[str, dict | None]:
    raw_url = backend.clean_source(ota_url or '')
    if raw_url:
        return raw_url, None
    ota_dev = DEVICE_TO_OTA_NAME.get(device, device)
    data = worker.metadata(ota_catalog.load_catalog, repo / '.ota-catalog', False, False)
    releases = ota_catalog.releases_for(data, ota_dev, region)
    chosen = select_catalog_release(releases, ota_version, ota_dev, region)
    print(
        f"Selected catalog release: {chosen['device']} / {chosen['region']} / {chosen['version']} "
        f"(patch: {chosen.get('security_patch', 'unknown')})",
        flush=True,
    )
    url = worker.metadata(ota_catalog.resolve_link, chosen)
    return url, chosen


def cmd_extract(args) -> int:
    repo = Path(args.repo).resolve()
    work_dir = Path(args.work_dir).resolve()
    output_dir = Path(args.output_dir).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)

    targets = parse_csv_list(args.files) or list(DEFAULT_TARGET_FILES)
    custom_partitions = parse_csv_list(args.partitions)
    worker = backend.Worker()

    url, chosen = resolve_ota_source(
        repo=repo,
        device=args.device,
        region=args.region,
        ota_version=args.ota_version,
        ota_url=args.ota_url,
        worker=worker,
    )

    print('Reading remote OTA metadata via HTTP ranges...', flush=True)
    metadata = worker.metadata(backend.ota_metadata, url, worker.check)
    full_version = (
        metadata.get('version_name')
        or metadata.get('ota_version')
        or (chosen['version'] if chosen else '')
        or metadata.get('post-build-incremental', '')
    )
    ota_version = extract_numeric_version(full_version)
    security_patch = metadata.get('post-security-patch-level') or (chosen.get('security_patch', '') if chosen else '') or 'unknown'
    print(f'Verified OTA: {full_version} (version={ota_version}, patch={security_patch})', flush=True)

    print('Listing available partitions from payload.bin manifest...', flush=True)
    available_partitions = list_payload_partitions(url, worker.check)
    available_map = {p.lower(): p for p in available_partitions}

    # Split requested targets into direct raw partition images (*.img) vs inner files (*.apk/*.jar/etc.)
    image_targets = [t for t in targets if t.lower().endswith('.img')]
    file_targets = [t for t in targets if not t.lower().endswith('.img')]

    remaining: list[str] = []
    found_records: list[dict] = []
    searched_partitions: list[str] = []

    if image_targets:
        img_to_part: dict[str, str] = {}
        for target in image_targets:
            part_key = target[:-4].lower()
            actual_part = available_map.get(part_key)
            if actual_part:
                img_to_part[target] = actual_part
            else:
                print(f'  [MISS] Partition image {target} not found in payload.bin', flush=True)
                remaining.append(target)

        if img_to_part:
            raw_parts = list(dict.fromkeys(img_to_part.values()))
            print(f'\nExtracting {len(raw_parts)} raw partition image(s): {", ".join(raw_parts)}...', flush=True)
            img_work = work_dir / 'dl_raw_images'
            shutil.rmtree(img_work, ignore_errors=True)
            try:
                extracted_dir = native_pipeline.extract(worker, repo, url, img_work, tuple(raw_parts), strict=True)
                for target, part in img_to_part.items():
                    src = extracted_dir / f'{part}.img'
                    if not src.is_file() or not src.stat().st_size:
                        print(f'  [WARN] {part}.img was not produced; marking {target} missing.', flush=True)
                        remaining.append(target)
                        continue
                    dst = output_dir / target
                    shutil.copy2(src, dst)
                    size = dst.stat().st_size
                    searched_partitions.append(part)
                    found_records.append({
                        'file': target,
                        'partition': part,
                        'path': f'/{part}.img',
                        'size': size,
                        'sha256': sha256_file(dst),
                    })
                    print(f'  [FOUND] {target} <- payload:{part}.img ({size / (1024 * 1024):.2f} MiB)', flush=True)
            finally:
                shutil.rmtree(img_work, ignore_errors=True)

    if file_targets:
        search_order = order_candidate_partitions(available_partitions, custom_partitions or None)
        if not search_order:
            if not image_targets:
                raise ValueError(
                    f'No matching candidate partitions found. Available: {", ".join(available_partitions)}'
                )
            print(f'  [WARN] No matching candidate partitions found for: {", ".join(file_targets)}', flush=True)
            remaining.extend(file_targets)
        else:
            print(f'Search order ({len(search_order)} partitions): {", ".join(search_order)}', flush=True)
            file_remaining = list(file_targets)

            for partition in search_order:
                if not file_remaining:
                    break
                searched_partitions.append(partition)
                print(
                    f'\n[{len(searched_partitions)}/{len(search_order)}] Extracting {partition}.img '
                    f'(remaining targets: {", ".join(file_remaining)})...',
                    flush=True,
                )
                part_work = work_dir / f'dl_{partition}'
                shutil.rmtree(part_work, ignore_errors=True)
                try:
                    extracted_dir = native_pipeline.extract(worker, repo, url, part_work, (partition,), strict=True)
                    img_path = extracted_dir / f'{partition}.img'
                    if not img_path.is_file() or not img_path.stat().st_size:
                        print(f'  [WARN] {partition}.img was not produced; skipping.', flush=True)
                        continue
                    hits = inspect_partition_image(img_path, partition, file_remaining, output_dir, work_dir)
                    if hits:
                        found_records.extend(hits)
                        found_names = {h['file'] for h in hits}
                        file_remaining = [f for f in file_remaining if f not in found_names]
                finally:
                    shutil.rmtree(part_work, ignore_errors=True)
            remaining.extend(file_remaining)

    model = DEVICE_TO_MODEL.get(args.device, args.device)
    bundle_name = f'ROM_Files_{model}_{args.region}_{ota_version}'
    manifest = {
        'device': args.device,
        'region': args.region,
        'ota_version': ota_version,
        'full_version': full_version,
        'security_patch': security_patch,
        'target_files': targets,
        'searched_partitions': searched_partitions,
        'found': found_records,
        'missing': remaining,
    }
    manifest_path = output_dir / 'manifest.json'
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding='utf-8')

    zip_path_str = ''
    if args.zip_output and found_records:
        zip_path = output_dir.parent / f'{bundle_name}.zip'
        with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as zf:
            for rec in found_records:
                f_path = output_dir / rec['file']
                if f_path.is_file():
                    zf.write(f_path, arcname=rec['file'])
            zf.write(manifest_path, arcname='manifest.json')
        zip_path_str = str(zip_path)
        print(f'Created bundle ZIP: {zip_path} ({zip_path.stat().st_size / (1024 * 1024):.1f} MiB)', flush=True)

    print('\n=== Extraction Summary ===', flush=True)
    print(f'Found: {len(found_records)}/{len(targets)}', flush=True)
    for rec in found_records:
        print(f"  - {rec['file']} ({rec['path']}, {rec['size'] / (1024 * 1024):.2f} MiB)", flush=True)
    if remaining:
        print(f"Missing ({len(remaining)}): {', '.join(remaining)}", flush=True)

    write_github_env(Path(args.github_env) if args.github_env else None, {
        'OTA_VERSION': ota_version,
        'OTA_FULL_VERSION': full_version,
        'SECURITY_PATCH': security_patch,
        'BUNDLE_NAME': bundle_name,
        'OUTPUT_DIR': str(output_dir),
        'ZIP_FILE': zip_path_str,
        'FOUND_COUNT': str(len(found_records)),
        'TOTAL_COUNT': str(len(targets)),
        'MISSING_FILES': ','.join(remaining),
        'SEARCHED_PARTITIONS': ','.join(searched_partitions),
    })

    if not found_records:
        print('ERROR: None of the target files were found in the searched partitions.', file=sys.stderr, flush=True)
        return 1
    if args.strict and remaining:
        print(f"ERROR: Missing target files: {', '.join(remaining)}", file=sys.stderr, flush=True)
        return 1
    return 0


def _get_gofile_server() -> str:
    try:
        req = urllib.request.Request(
            'https://api.gofile.io/servers',
            headers={'User-Agent': 'FlasherBuilder/1.0', 'Accept': 'application/json'},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode('utf-8'))
        servers = [s['name'] for s in data.get('data', {}).get('servers', []) if s.get('name')]
        if servers:
            chosen = random.choice(servers)
            print(f'Selected Gofile server: {chosen}.gofile.io (from {len(servers)} available)', flush=True)
            return f'{chosen}.gofile.io'
    except Exception as exc:
        print(f'Could not fetch Gofile server list ({exc}); using upload.gofile.io', flush=True)
    return 'upload.gofile.io'


def cmd_upload_gofile(args) -> int:
    api_key = (args.api_key or os.environ.get('GOFILE_API_KEY') or '').strip()
    if api_key:
        print(f'::add-mask::{api_key}', flush=True)

    paths: list[Path] = []
    for raw in args.paths:
        p = Path(raw).resolve()
        if p.is_file():
            paths.append(p)
        elif p.is_dir():
            paths.extend(sorted(child for child in p.iterdir() if child.is_file()))
    if not paths:
        raise ValueError('No files found to upload to Gofile.')

    curl = shutil.which('curl')
    if not curl:
        raise RuntimeError('curl is required to upload files to Gofile.')

    server = _get_gofile_server()
    upload_url = f'https://{server}/contents/uploadfile'
    folder_id = ''
    download_page = ''

    for idx, file_path in enumerate(paths, start=1):
        file_bytes = file_path.stat().st_size
        size_mb = file_bytes / (1024 * 1024)
        print(f'[{idx}/{len(paths)}] Uploading {file_path.name} ({size_mb:.2f} MiB) to https://{server}...', flush=True)
        start_time = time.monotonic()
        with tempfile.NamedTemporaryFile(prefix='gofile_resp_', suffix='.json', delete=False) as tmp:
            resp_path = Path(tmp.name)
        try:
            cmd = [curl, '-fL', '--progress-meter', '--retry', '3', '--retry-delay', '5']
            if api_key:
                cmd += ['-H', f'Authorization: Bearer {api_key}']
            if folder_id:
                cmd += ['-F', f'folderId={folder_id}']
            cmd += ['-F', f'file=@{file_path}', upload_url, '-o', str(resp_path)]
            res = subprocess.run(cmd, check=False)
            if res.returncode != 0:
                # Fallback to legacy endpoint path if contents/uploadfile failed
                fallback_url = f'https://{server}/uploadfile'
                cmd_fb = [fallback_url if part == upload_url else part for part in cmd]
                subprocess.run(cmd_fb, check=True)
            duration = max(0.001, time.monotonic() - start_time)
            print(
                f'Uploaded {file_path.name} in {duration:.1f}s (average rate: {size_mb / duration:.2f} MiB/s)',
                flush=True,
            )
            data = json.loads(resp_path.read_text(encoding='utf-8'))
            if data.get('status') != 'ok':
                raise RuntimeError(f'Gofile upload failed for {file_path.name}: {data}')
            payload_data = data.get('data', {})
            if not folder_id:
                folder_id = str(payload_data.get('parentFolder') or payload_data.get('parentFolderId') or '').strip()
            if not download_page:
                download_page = str(payload_data.get('downloadPage') or '').strip()
        finally:
            resp_path.unlink(missing_ok=True)

    if not download_page:
        raise RuntimeError('Gofile response did not include a downloadPage URL.')

    print(f'Gofile Download URL: {download_page}', flush=True)
    print(f'::notice title=gofile_download_url::{download_page}', flush=True)
    write_github_env(Path(args.github_env) if args.github_env else None, {
        'GOFILE_DOWNLOAD_URL': download_page,
        'GOFILE_FOLDER_ID': folder_id,
    })
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description='Extract target APK/JAR files from a ROM OTA and upload to Gofile.')
    sub = parser.add_subparsers(dest='command', required=True)

    p_ext = sub.add_parser('extract', help='Search candidate partitions and extract target files.')
    p_ext.add_argument('--repo', default=str(PROJECT_ROOT))
    p_ext.add_argument('--work-dir', required=True)
    p_ext.add_argument('--output-dir', required=True)
    p_ext.add_argument('--device', default='Oneplus 15R')
    p_ext.add_argument('--region', default='GLO')
    p_ext.add_argument('--ota-version', default='latest')
    p_ext.add_argument('--ota-url', default='')
    p_ext.add_argument('--files', default=','.join(DEFAULT_TARGET_FILES))
    p_ext.add_argument('--partitions', default='')
    p_ext.add_argument('--zip-output', action='store_true')
    p_ext.add_argument('--strict', action='store_true')
    p_ext.add_argument('--github-env', default='')
    p_ext.set_defaults(func=cmd_extract)

    p_up = sub.add_parser('upload-gofile', help='Upload extracted files or a bundle ZIP to Gofile.')
    p_up.add_argument('--api-key', default='')
    p_up.add_argument('--github-env', default='')
    p_up.add_argument('paths', nargs='+')
    p_up.set_defaults(func=cmd_upload_gofile)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == '__main__':
    raise SystemExit(main())
