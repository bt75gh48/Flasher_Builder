// Flasher Builder Macan • Telegram Mini App Client

const tg = window.Telegram?.WebApp;
const isInsideTelegram = Boolean(tg && (tg.initData || (tg.platform && tg.platform !== 'unknown')));

const state = {
  device: 'Oneplus 15R',
  flasher_type: 'Super Flasher',
  region: 'GLO',
  ota_version: 'latest',
  ota_url: '',
  bloat_static_odm: '0',
  upload_to: 'Gofile',
  gofile_api_key: '',
  notify_telegram: true,
  check_security_patch: true,
  prerelease: false,
  target_files: 'framework.jar,framework-res.apk,oplus-framework-res.apk,services.jar,Settings.apk,SystemUI.apk',
  partitions: '',
  isCustomUrl: false
};

let catalogData = null;
let isFetchingCatalog = false;
let authCheckDone = false;
let isUserWhitelisted = false;
let canUserTrigger = false;
let canUserViewRuns = false;
let canUserCancel = false;
let canUserViewGithub = false;
let canUserBuildOdmModule = false;
let canUserExtractFiles = false;
let activeTab = 'builder';
let runsPollInterval = null;
let isFetchingRuns = false;
let runsFetchSeq = 0;

const openStepDetails = new Set();
const cachedRunDetails = new Map();

const DEVICE_MAP = {
  'Oneplus 15R': { alias: '15R', otaName: 'OP 15R' },
  'Oneplus Ace 6T': { alias: 'Ace6T', otaName: 'OP ACE 6T' }
};

const BUILDER_SET = new Set([
  'Super Flasher|15R|EU',
  'Super Flasher|15R|GLO',
  'Super Flasher|15R|IN',
  'Super Flasher|Ace6T|CN',
  'Super Flasher|Ace6T|IN',
  'Super Flasher|Ace6T|GLO',
  'Regional Flasher|15R|IN',
  'Regional Flasher|15R|GLO',
  'Regional Flasher|15R|EU',
  'ODM Module|Ace6T|CN',
  'Extract Files|15R|EU',
  'Extract Files|15R|GLO',
  'Extract Files|15R|IN',
  'Extract Files|Ace6T|CN'
]);

const $ = (id) => document.getElementById(id);
const authHeaders = () => ({ 'Authorization': `tma ${tg?.initData || ''}` });

// =========================================================================
// Initialization & Auth
// =========================================================================

function initApp() {
  const inPageBtn = $('btn-trigger');
  if (tg) {
    tg.ready();
    tg.expand();
    if (tg.setHeaderColor) tg.setHeaderColor('secondary_bg_color');

    const user = tg.initDataUnsafe?.user;
    if (user) $('tg-username').textContent = user.first_name || user.username || 'User';

    if (isInsideTelegram && tg.MainButton) {
      tg.MainButton.setText('🚀 TRIGGER BUILD');
      tg.MainButton.show();
      tg.MainButton.onClick(handleTriggerBuild);
      if (inPageBtn) inPageBtn.classList.add('hidden');
    } else if (inPageBtn) {
      inPageBtn.classList.remove('hidden');
      inPageBtn.classList.add('flex');
      if (tg.MainButton) tg.MainButton.hide();
    }
  } else if (inPageBtn) {
    inPageBtn.classList.remove('hidden');
    inPageBtn.classList.add('flex');
  }

  setupEventListeners();
  validateMatrix();
  checkAuthStatus();
  fetchOtaCatalog();
}

async function checkAuthStatus() {
  const runsBtn = $('tab-runs-btn');
  const userBadge = $('user-badge');
  const runsSubtitle = $('runs-workflows-subtitle');
  const tgUser = tg?.initDataUnsafe?.user;

  try {
    const res = await fetch('/api/auth-status', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      if (data.ok) {
        authCheckDone = true;
        isUserWhitelisted = Boolean(data.is_whitelisted);
        canUserTrigger = Boolean(data.can_trigger);
        canUserViewRuns = Boolean(data.can_view_runs);
        canUserCancel = Boolean(data.can_cancel ?? data.can_trigger);
        canUserViewGithub = Boolean(data.can_view_github);
        canUserBuildOdmModule = Boolean(data.can_build_odm_module ?? data.is_owner ?? data.can_view_github);
        canUserExtractFiles = Boolean(data.can_extract_files ?? data.is_owner ?? data.can_view_github);

        runsBtn.classList.toggle('hidden', !canUserViewRuns);
        runsBtn.classList.toggle('flex', canUserViewRuns);
        if (runsSubtitle) {
          const wfNames = ['Build Macan'];
          if (canUserBuildOdmModule) wfNames.push('Ace 6T ODM');
          if (canUserExtractFiles) wfNames.push('Extract Files');
          runsSubtitle.textContent = wfNames.length > 1
            ? `Workflows: ${wfNames.join(' • ')}`
            : `Workflow: ${wfNames[0]}`;
        }
        validateMatrix();

        const isWeb = Boolean(data.user?.id === 'web_visitor' || !tg?.initData);
        const name = data.user?.first_name || (isWeb ? 'Web Visitor' : (tgUser?.first_name || 'User'));
        userBadge.innerHTML = isUserWhitelisted
          ? `<span class="w-2 h-2 rounded-full bg-emerald-400"></span>
             <span class="text-slate-300 font-medium">${escapeHtml(name)}</span>
             <span class="text-[9px] px-1 rounded bg-blue-500/20 text-blue-300 font-mono">Whitelisted</span>`
          : `<span class="w-2 h-2 rounded-full bg-blue-400"></span>
             <span class="text-slate-300 font-medium">${escapeHtml(name)}</span>
             <span class="text-[9px] px-1 rounded bg-slate-700 text-slate-300 font-mono">${isWeb ? 'Web' : 'Public'}</span>`;
        return;
      }
    }
  } catch (err) {
    console.warn('Auth check error:', err);
  }

  authCheckDone = true;
  isUserWhitelisted = false;
  canUserTrigger = false;
  canUserViewRuns = false;
  canUserViewGithub = false;
  canUserBuildOdmModule = false;
  canUserExtractFiles = false;
  if (runsSubtitle) runsSubtitle.textContent = 'Workflow: Build Macan';
  runsBtn.classList.add('hidden');
  runsBtn.classList.remove('flex');
  validateMatrix();

  const isWeb = !tg?.initData;
  const userId = tgUser?.id ? String(tgUser.id) : (isWeb ? 'Web' : 'Guest');
  const name = tgUser?.first_name || (isWeb ? 'Web Visitor' : 'Guest');
  userBadge.innerHTML = `
    <span class="w-2 h-2 rounded-full bg-amber-400"></span>
    <span class="text-slate-300 font-medium">${escapeHtml(name)}</span>
    <span class="text-[9px] px-1 rounded bg-amber-500/20 text-amber-300 font-mono">${isWeb ? 'No Access' : `ID: ${escapeHtml(userId)}`}</span>
  `;
}

// =========================================================================
// Matrix & Rules Validation
// =========================================================================

function needsMatchedOdm(device, kind, region) {
  return device === 'Oneplus Ace 6T' && kind === 'Super Flasher' && (region === 'IN' || region === 'GLO');
}

function getOtaTargets(device, kind, region) {
  if (needsMatchedOdm(device, kind, region)) {
    return { ota: ['OP 15R', region], donor: ['OP ACE 6T', 'CN'] };
  }
  return { ota: [DEVICE_MAP[device]?.otaName || device, region] };
}

function syncButtonChoices(selector, attr, activeValue) {
  document.querySelectorAll(selector).forEach(btn => {
    const isMatch = btn.getAttribute(attr) === activeValue;
    btn.classList.toggle('active-choice', isMatch);
    btn.classList.toggle('inactive-choice', !isMatch);
  });
}

function validateMatrix() {
  const devShort = DEVICE_MAP[state.device]?.alias || '15R';
  const regionalBtn = $('btn-regional-flasher');
  const extractBtn = $('btn-extract-files');
  const odmBtn = $('btn-odm-module');
  const ace6tNote = $('ace6t-flasher-note');
  const gloBtn = $('btn-region-glo');
  const euBtn = $('btn-region-eu');
  const inBtn = $('btn-region-in');
  const cnBtn = $('btn-region-cn');
  const regionWarn = $('region-warning');
  const odmOptionsCard = $('odm-module-options-card');
  const extractOptionsCard = $('extract-files-options-card');
  const bloatOdmGroup = $('bloat-odm-group');
  const advOptionsCard = $('advanced-options-card');

  if (odmBtn) odmBtn.classList.toggle('hidden', !canUserBuildOdmModule);
  if (extractBtn) extractBtn.classList.toggle('hidden', !canUserExtractFiles);
  if (!canUserBuildOdmModule && state.flasher_type === 'ODM Module') {
    state.flasher_type = 'Super Flasher';
    syncButtonChoices('.flasher-btn', 'data-flasher', state.flasher_type);
  }
  if (!canUserExtractFiles && state.flasher_type === 'Extract Files') {
    state.flasher_type = 'Super Flasher';
    syncButtonChoices('.flasher-btn', 'data-flasher', state.flasher_type);
  }

  if (devShort === 'Ace6T') {
    regionalBtn.classList.add('disabled-choice');
    if (odmBtn) odmBtn.classList.toggle('disabled-choice', !canUserBuildOdmModule);
    ace6tNote.classList.remove('hidden');
    if (state.flasher_type === 'Regional Flasher') {
      state.flasher_type = 'Super Flasher';
      syncButtonChoices('.flasher-btn', 'data-flasher', state.flasher_type);
    }
  } else {
    regionalBtn.classList.remove('disabled-choice');
    if (odmBtn) odmBtn.classList.add('disabled-choice');
    ace6tNote.classList.add('hidden');
    if (state.flasher_type === 'ODM Module') {
      state.flasher_type = 'Super Flasher';
      syncButtonChoices('.flasher-btn', 'data-flasher', state.flasher_type);
    }
  }

  const isOdmModule = canUserBuildOdmModule && state.flasher_type === 'ODM Module';
  const isExtractFiles = canUserExtractFiles && state.flasher_type === 'Extract Files';
  if (odmOptionsCard) odmOptionsCard.classList.toggle('hidden', !isOdmModule);
  if (extractOptionsCard) extractOptionsCard.classList.toggle('hidden', !isExtractFiles);
  if (bloatOdmGroup) bloatOdmGroup.classList.toggle('hidden', isExtractFiles);
  if (advOptionsCard) advOptionsCard.classList.toggle('hidden', isOdmModule);

  if (devShort === '15R') {
    gloBtn?.classList.remove('disabled-choice');
    inBtn?.classList.remove('disabled-choice');
    euBtn.classList.remove('disabled-choice');
    cnBtn.classList.add('disabled-choice');
    if (state.region === 'CN') {
      state.region = 'GLO';
      syncButtonChoices('.region-btn', 'data-region', state.region);
    }
  } else if (devShort === 'Ace6T') {
    euBtn.classList.add('disabled-choice');
    cnBtn.classList.remove('disabled-choice');
    if (isOdmModule || isExtractFiles) {
      gloBtn?.classList.add('disabled-choice');
      inBtn?.classList.add('disabled-choice');
      if (state.region !== 'CN') {
        state.region = 'CN';
        syncButtonChoices('.region-btn', 'data-region', state.region);
      }
      ace6tNote.innerHTML = isOdmModule
        ? '🧩 <b>ODM Module</b> extracts camera, sensor, thermal, fastchg &amp; permissions from Ace 6T CN <code>odm.img</code> and publishes a KernelSU Next / Magisk ZIP to GitHub Releases.'
        : '📂 <b>Extract Files</b> searches Ace 6T CN ColorOS partitions for your target APKs/JARs and uploads them to Gofile.';
    } else {
      gloBtn?.classList.remove('disabled-choice');
      inBtn?.classList.remove('disabled-choice');
      if (state.region === 'EU') {
        state.region = 'GLO';
        syncButtonChoices('.region-btn', 'data-region', state.region);
      }
      ace6tNote.innerHTML = canUserBuildOdmModule
        ? '⚠️ Ace 6T supports <b>Super Flasher</b> (with dynamic patch-matched ODM) and <b>ODM Module</b> (CN ColorOS).'
        : '⚠️ Ace 6T currently supports <b>Super Flasher</b> only (with dynamic patch-matched ODM).';
    }
  }

  const isSupported = BUILDER_SET.has(`${state.flasher_type}|${devShort}|${state.region}`);
  regionWarn.textContent = isSupported ? '' : `⚠️ Unsupported combination: ${state.device} • ${state.flasher_type} • ${state.region}`;
  regionWarn.classList.toggle('hidden', isSupported);

  populateOtaVersions();
  updateArtifactPreview();
  updateUploadDestinationUI();
}

function updateUploadDestinationUI() {
  const gofileKeyGroup = $('gofile-key-group');
  if (gofileKeyGroup) gofileKeyGroup.classList.toggle('hidden', state.upload_to !== 'Gofile');
}

// =========================================================================
// Catalog & Artifact Preview
// =========================================================================

function cleanVersionString(val) {
  if (!val) return '';
  const str = String(val).trim();
  const matches = str.match(/\d+(?:\.\d+){1,4}/g);
  if (matches?.length) {
    return matches.reduce((longest, curr) => curr.length > longest.length ? curr : longest, '');
  }
  return str.replace(/[^\w.()+-]/g, '_').slice(0, 80);
}

function getSelectedCatalogEntry() {
  const [targetDev, targetReg] = getOtaTargets(state.device, state.flasher_type, state.region).ota;
  const entries = catalogData ? releasesFor(catalogData, targetDev, targetReg) : [];
  const isLatest = state.ota_version === 'latest' || !state.ota_version;
  const entry = isLatest
    ? (entries[0] || null)
    : (entries.find(e => e.version === state.ota_version) || entries[0] || null);
  return { targetDev, targetReg, entries, isLatest, entry };
}

function computeArtifactName() {
  let ver;
  if (state.isCustomUrl) {
    const urlMatches = state.ota_url ? state.ota_url.match(/\d+(?:\.\d+){1,4}/g) : null;
    ver = urlMatches?.length
      ? urlMatches.reduce((longest, curr) => curr.length > longest.length ? curr : longest, '')
      : 'custom';
  } else {
    const { entry } = getSelectedCatalogEntry();
    if (entry?.version) ver = cleanVersionString(entry.version);
    else if (state.ota_version && state.ota_version !== 'latest') ver = cleanVersionString(state.ota_version);
    else ver = 'latest';
  }

  if (state.flasher_type === 'ODM Module') {
    return `Ace6T_CN_ODM_Module_${ver}.zip`;
  }

  if (state.flasher_type === 'Extract Files') {
    const devModel = state.device === 'Oneplus Ace 6T' ? 'A6T' : '15R';
    const fileCount = String(state.target_files || '').split(/[,;\n]+/).filter(s => s.trim()).length || 6;
    return `ROM_Files_${devModel}_${state.region}_${ver}.zip (${fileCount} files)`;
  }

  const devModel = state.device === 'Oneplus Ace 6T' ? 'A6T' : '15R';
  const regionDisp = state.region === 'CN' ? 'COS' : state.region;

  if (devModel === 'A6T') {
    let osTag;
    if (state.region === 'CN') {
      osTag = 'COS';
    } else {
      const verMatch = String(ver).match(/(\d+)\.\d+/);
      const majorVer = verMatch ? parseInt(verMatch[1], 10) : 0;
      osTag = `${regionDisp} ${majorVer >= 17 ? 'COS+CN ODM' : 'OOS+COS ODM'}`;
    }
    return `${state.flasher_type} A6T ${osTag} ${ver}.zip`;
  }
  return `${state.flasher_type} 15R ${regionDisp} ${ver}.zip`;
}

function updateArtifactPreview() {
  const el = $('preview-artifact');
  if (el) el.textContent = computeArtifactName();
  const targetEl = $('preview-target-label');
  if (targetEl) targetEl.textContent = state.flasher_type === 'ODM Module' ? 'GitHub Release' : 'Target Output';
}

function releasesFor(data, device, region) {
  if (!data || !Array.isArray(data.releases)) return [];
  return data.releases
    .filter(e => e.device === device && e.region === region)
    .sort((a, b) => {
      if (Boolean(a.is_latest) !== Boolean(b.is_latest)) return a.is_latest ? -1 : 1;
      const aTime = String(a.build_timestamp || '');
      const bTime = String(b.build_timestamp || '');
      if (aTime && bTime && aTime !== bTime) return bTime.localeCompare(aTime);
      return compareVersionStrings(b.version, a.version);
    });
}

function compareVersionStrings(vA, vB) {
  const splitA = String(vA).split(/(\d+)/).filter(Boolean);
  const splitB = String(vB).split(/(\d+)/).filter(Boolean);
  const maxLen = Math.max(splitA.length, splitB.length);
  for (let i = 0; i < maxLen; i++) {
    const partA = splitA[i] || '';
    const partB = splitB[i] || '';
    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);
    if (isNumA && isNumB) {
      const diff = parseInt(partA, 10) - parseInt(partB, 10);
      if (diff !== 0) return diff;
    } else {
      const diff = partA.localeCompare(partB);
      if (diff !== 0) return diff;
    }
  }
  return 0;
}

function matchingOdm(data, targetRelease) {
  if (!data || !targetRelease?.security_patch) return null;
  const patch = targetRelease.security_patch;
  return releasesFor(data, 'OP ACE 6T', 'CN').find(e => e.security_patch === patch) || null;
}

async function fetchOtaCatalog() {
  if (isFetchingCatalog) return;
  isFetchingCatalog = true;

  const spinner = $('fetch-spinner');
  const icon = $('fetch-icon');
  const btnLabel = $('fetch-btn-label');
  const statusEl = $('ota-catalog-status');

  spinner.classList.remove('hidden');
  icon.classList.add('hidden');
  btnLabel.textContent = 'Fetching…';
  statusEl.textContent = 'Fetching available versions…';

  try {
    let data = null;
    try {
      const res = await fetch('/api/catalog');
      if (res.ok) data = await res.json();
    } catch (_) {}

    if (!data) {
      const directRes = await fetch('https://roms.danielspringer.at/api/ota.php');
      if (directRes.ok) data = await directRes.json();
    }

    if (!data || !Array.isArray(data.releases)) throw new Error('Invalid catalog format');

    catalogData = data;
    populateOtaVersions();
    haptic('success');
  } catch (err) {
    console.error('Catalog fetch error:', err);
    statusEl.textContent = 'Catalog fetch failed. Using latest mode.';
  } finally {
    isFetchingCatalog = false;
    spinner.classList.add('hidden');
    icon.classList.remove('hidden');
    btnLabel.textContent = 'Fetch versions';
  }
}

function populateOtaVersions() {
  const versionSelect = $('select-ota-version');
  const statusEl = $('ota-catalog-status');
  const [targetDev, targetReg] = getOtaTargets(state.device, state.flasher_type, state.region).ota;
  const previousSelection = state.ota_version;

  versionSelect.innerHTML = '<option value="latest">⚡ Latest Catalog Release (Auto-detect in Action)</option>';

  if (!catalogData) {
    statusEl.textContent = `Tap 'Fetch versions' for ${targetDev} / ${targetReg}`;
    versionSelect.value = 'latest';
    state.ota_version = 'latest';
    updateOtaVersionDetails();
    return;
  }

  const entries = releasesFor(catalogData, targetDev, targetReg);
  statusEl.textContent = `${targetDev} / ${targetReg}: ${entries.length} versions found`;

  entries.forEach(entry => {
    const opt = document.createElement('option');
    opt.value = entry.version;
    const latestTag = entry.is_latest ? ' · Latest' : '';
    const patchTag = entry.security_patch ? ` · Patch ${entry.security_patch}` : '';
    opt.textContent = `${entry.version}${latestTag}${patchTag}`;
    versionSelect.appendChild(opt);
  });

  const matchingOpt = Array.from(versionSelect.options).find(o => o.value === previousSelection);
  if (matchingOpt) {
    versionSelect.value = previousSelection;
  } else if (entries.length > 0 && previousSelection !== 'latest') {
    versionSelect.value = entries[0].version;
    state.ota_version = entries[0].version;
  } else {
    versionSelect.value = 'latest';
    state.ota_version = 'latest';
  }

  updateOtaVersionDetails();
}

function updateOtaVersionDetails() {
  const versionSelect = $('select-ota-version');
  state.ota_version = versionSelect.value;

  const { targetDev, targetReg, isLatest, entry } = getSelectedCatalogEntry();
  const odmStatus = $('odm-matched-status');
  const odmIcon = $('odm-status-icon');
  const odmText = $('odm-status-text');

  $('detail-target-label').textContent = `Target: ${targetDev} / ${targetReg}`;

  if (entry) {
    $('detail-model-label').textContent = isLatest ? 'Auto-detect' : (entry.model || 'Unknown');
    $('detail-size-label').textContent = entry.size ? `${(entry.size / (1024 ** 3)).toFixed(2)} GiB` : '-- GiB';
    $('detail-patch-label').textContent = entry.security_patch || (isLatest ? 'Latest patch' : 'None');

    if (needsMatchedOdm(state.device, state.flasher_type, state.region)) {
      odmStatus.classList.remove('hidden');
      const donor = matchingOdm(catalogData, entry);
      if (donor) {
        odmStatus.className = 'pt-1.5 border-t border-slate-800/60 text-[10px] flex items-start space-x-1.5 text-emerald-400 bg-emerald-500/10 p-1.5 rounded-lg';
        odmIcon.textContent = '✅';
        odmText.innerHTML = `Matched Ace 6T CN ODM: <b>${escapeHtml(donor.version)}</b> (Patch: ${escapeHtml(donor.security_patch)})`;
      } else {
        odmStatus.className = 'pt-1.5 border-t border-slate-800/60 text-[10px] flex items-start space-x-1.5 text-amber-400 bg-amber-500/10 p-1.5 rounded-lg';
        odmIcon.textContent = '⚠️';
        odmText.innerHTML = `No Ace 6T CN OTA matches patch <b>${escapeHtml(entry.security_patch || 'unknown')}</b>. Static Bloat ODM=1 required in Advanced Options.`;
      }
    } else {
      odmStatus.classList.add('hidden');
    }
  } else {
    $('detail-model-label').textContent = 'Auto-detect';
    $('detail-size-label').textContent = '-- GiB';
    $('detail-patch-label').textContent = 'Latest patch';

    if (needsMatchedOdm(state.device, state.flasher_type, state.region)) {
      odmStatus.classList.remove('hidden');
      odmStatus.className = 'pt-1.5 border-t border-slate-800/60 text-[10px] flex items-start space-x-1.5 text-blue-400 bg-blue-500/5 p-1.5 rounded-lg';
      odmIcon.textContent = 'ℹ️';
      odmText.textContent = 'Action will auto-match latest 15R OTA with compatible Ace 6T CN ODM.';
    } else {
      odmStatus.classList.add('hidden');
    }
  }

  updateArtifactPreview();
}

// =========================================================================
// Event Handling & Navigation
// =========================================================================

function setOtaSourceMode(isCustom) {
  state.isCustomUrl = isCustom;
  const activeCls = 'px-2.5 py-0.5 rounded-md bg-blue-600 text-white font-medium transition-all';
  const inactiveCls = 'px-2.5 py-0.5 rounded-md text-slate-400 hover:text-white transition-all';
  $('tab-source-catalog').className = isCustom ? inactiveCls : activeCls;
  $('tab-source-url').className = isCustom ? activeCls : inactiveCls;
  $('ota-catalog-group').classList.toggle('hidden', isCustom);
  $('ota-url-group').classList.toggle('hidden', !isCustom);
  validateMatrix();
}

function setupEventListeners() {
  document.querySelectorAll('.device-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      haptic('light');
      state.device = btn.getAttribute('data-device');
      syncButtonChoices('.device-btn', 'data-device', state.device);
      validateMatrix();
    });
  });

  document.querySelectorAll('.flasher-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('disabled-choice')) return;
      haptic('light');
      state.flasher_type = btn.getAttribute('data-flasher');
      syncButtonChoices('.flasher-btn', 'data-flasher', state.flasher_type);
      validateMatrix();
    });
  });

  document.querySelectorAll('.region-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('disabled-choice')) return;
      haptic('light');
      state.region = btn.getAttribute('data-region');
      syncButtonChoices('.region-btn', 'data-region', state.region);
      validateMatrix();
    });
  });

  document.querySelectorAll('.upload-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      haptic('light');
      state.upload_to = btn.getAttribute('data-upload');
      syncButtonChoices('.upload-btn', 'data-upload', state.upload_to);
      updateUploadDestinationUI();
    });
  });

  $('tab-source-catalog').addEventListener('click', () => { haptic('light'); setOtaSourceMode(false); });
  $('tab-source-url').addEventListener('click', () => { haptic('light'); setOtaSourceMode(true); });
  $('btn-fetch-catalog').addEventListener('click', () => { haptic('light'); fetchOtaCatalog(); });
  $('select-ota-version').addEventListener('change', () => { haptic('light'); updateOtaVersionDetails(); });
  $('input-ota-url').addEventListener('input', (e) => { state.ota_url = e.target.value.trim(); validateMatrix(); });

  $('toggle-advanced').addEventListener('click', () => {
    haptic('light');
    $('advanced-content').classList.toggle('hidden');
    $('advanced-arrow').classList.toggle('rotate-180');
  });

  $('select-bloat').addEventListener('change', (e) => { state.bloat_static_odm = e.target.value; });
  $('input-gofile-key').addEventListener('input', (e) => { state.gofile_api_key = e.target.value.trim(); });
  $('toggle-tg-notify').addEventListener('change', (e) => { state.notify_telegram = e.target.checked; });
  $('toggle-check-patch')?.addEventListener('change', (e) => { state.check_security_patch = e.target.checked; });
  $('toggle-prerelease')?.addEventListener('change', (e) => { state.prerelease = e.target.checked; });
  $('input-target-files')?.addEventListener('input', (e) => { state.target_files = e.target.value; updateArtifactPreview(); });
  $('input-extract-partitions')?.addEventListener('input', (e) => { state.partitions = e.target.value.trim(); });

  $('btn-trigger').addEventListener('click', handleTriggerBuild);
  $('tab-builder-btn').addEventListener('click', () => switchTab('builder'));
  $('tab-runs-btn').addEventListener('click', () => switchTab('runs'));
  $('btn-refresh-runs').addEventListener('click', () => { haptic('light'); fetchActionRuns(); });

  // Single delegated click handler for dynamic Action Runs cards
  $('runs-list').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (action === 'toggle-steps') toggleStepDetails(Number(target.getAttribute('data-run-id')));
    else if (action === 'open-link') openExternalLink(target.getAttribute('data-url'));
    else if (action === 'copy-link') copyToClipboard(target.getAttribute('data-url'));
    else if (action === 'cancel-run') confirmCancelRun(Number(target.getAttribute('data-run-id')), target.getAttribute('data-run-number'));
  });
}

function switchTab(tab) {
  haptic('light');
  const isBuilder = tab === 'builder';
  const tabBuilderBtn = $('tab-builder-btn');
  const tabRunsBtn = $('tab-runs-btn');
  const inPageBtn = $('btn-trigger');

  if (!isBuilder && !canUserViewRuns) {
    haptic('error');
    showToast('Action runs are restricted to authorized users', true);
    return;
  }

  activeTab = tab;
  $('tab-builder').classList.toggle('hidden', !isBuilder);
  $('tab-runs').classList.toggle('hidden', isBuilder);

  const activeCls = ['bg-blue-600', 'text-white', 'shadow', 'font-semibold'];
  const inactiveCls = ['text-slate-400', 'hover:text-slate-200'];
  tabBuilderBtn.classList.toggle(activeCls[0], isBuilder);
  tabBuilderBtn.classList.toggle(activeCls[1], isBuilder);
  tabBuilderBtn.classList.toggle(activeCls[2], isBuilder);
  tabBuilderBtn.classList.toggle(activeCls[3], isBuilder);
  tabBuilderBtn.classList.toggle(inactiveCls[0], !isBuilder);
  tabBuilderBtn.classList.toggle(inactiveCls[1], !isBuilder);

  tabRunsBtn.classList.toggle(activeCls[0], !isBuilder);
  tabRunsBtn.classList.toggle(activeCls[1], !isBuilder);
  tabRunsBtn.classList.toggle(activeCls[2], !isBuilder);
  tabRunsBtn.classList.toggle(activeCls[3], !isBuilder);
  tabRunsBtn.classList.toggle(inactiveCls[0], isBuilder);
  tabRunsBtn.classList.toggle(inactiveCls[1], isBuilder);

  if (isBuilder) {
    stopPollingRuns();
    if (!canUserViewRuns) {
      tabRunsBtn.classList.add('hidden');
      tabRunsBtn.classList.remove('flex');
    }
    if (isInsideTelegram && tg?.MainButton) tg.MainButton.show();
    else if (inPageBtn) {
      inPageBtn.classList.remove('hidden');
      inPageBtn.classList.add('flex');
    }
  } else {
    if (tg?.MainButton) tg.MainButton.hide();
    if (inPageBtn) inPageBtn.classList.add('hidden');
    fetchActionRuns();
  }
}

// =========================================================================
// Dispatch Workflow Run
// =========================================================================

async function handleTriggerBuild() {
  if (!authCheckDone) {
    showToast('Verifying authorization…', true);
    return;
  }
  if (!canUserTrigger) {
    haptic('error');
    showToast('Build trigger is restricted to authorized users', true);
    return;
  }
  if (state.flasher_type === 'ODM Module' && !canUserBuildOdmModule) {
    haptic('error');
    showToast('ODM Module builds are restricted to the Owner', true);
    return;
  }
  if (state.flasher_type === 'Extract Files' && !canUserExtractFiles) {
    haptic('error');
    showToast('Extract Files runs are restricted to the Owner', true);
    return;
  }

  const devShort = DEVICE_MAP[state.device]?.alias || '15R';
  if (!BUILDER_SET.has(`${state.flasher_type}|${devShort}|${state.region}`)) {
    haptic('error');
    showToast(`Invalid combination: ${state.device} • ${state.flasher_type} • ${state.region}`, true);
    return;
  }

  const spinner = $('spinner-icon');
  const btnText = $('btn-trigger-text');
  const triggerBtn = $('btn-trigger');

  spinner.classList.remove('hidden');
  btnText.textContent = 'Dispatching GitHub Action...';
  triggerBtn.disabled = true;
  if (tg?.MainButton) {
    tg.MainButton.showProgress();
    tg.MainButton.disable();
  }

  const payload = {
    device: state.device,
    flasher_type: state.flasher_type,
    region: state.region,
    ota_version: state.isCustomUrl ? '' : (state.ota_version || 'latest'),
    ota_url: state.isCustomUrl ? state.ota_url : '',
    bloat_static_odm: state.bloat_static_odm,
    upload_to: state.upload_to,
    gofile_api_key: state.gofile_api_key,
    notify_telegram: state.notify_telegram,
    check_security_patch: state.check_security_patch,
    prerelease: state.prerelease,
    target_files: state.target_files,
    partitions: state.partitions
  };

  try {
    const res = await fetch('/api/trigger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to dispatch GitHub Action');

    haptic('success');
    showToast('🚀 Action build triggered successfully!');
    setTimeout(() => switchTab('runs'), 1200);
  } catch (err) {
    console.error(err);
    haptic('error');
    showToast(err.message, true);
  } finally {
    spinner.classList.add('hidden');
    btnText.textContent = '🚀 Trigger Action Build';
    triggerBtn.disabled = false;
    if (tg?.MainButton) {
      tg.MainButton.hideProgress();
      tg.MainButton.enable();
    }
  }
}

// =========================================================================
// Action Runs & Progress Tracking
// =========================================================================

function startPollingRuns() {
  if (runsPollInterval || activeTab !== 'runs') return;
  const liveIndicator = $('live-indicator');
  if (liveIndicator) {
    liveIndicator.classList.remove('hidden');
    liveIndicator.classList.add('flex');
  }
  runsPollInterval = setInterval(() => fetchActionRuns(true), 4000);
}

function stopPollingRuns() {
  if (runsPollInterval) {
    clearInterval(runsPollInterval);
    runsPollInterval = null;
  }
  const liveIndicator = $('live-indicator');
  if (liveIndicator) {
    liveIndicator.classList.add('hidden');
    liveIndicator.classList.remove('flex');
  }
}

function renderDownloadCard(run) {
  if (run.gofile_url) {
    const safeUrl = escapeHtml(run.gofile_url);
    return `
      <div class="mt-2.5 p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30 space-y-2">
        <div class="flex items-center justify-between">
          <div class="flex items-center space-x-1.5 text-emerald-400 font-semibold text-xs">
            <span class="text-sm">📦</span><span>Gofile Download Ready</span>
          </div>
          <span class="px-1.5 py-0.5 rounded text-[9px] bg-emerald-500/20 text-emerald-300 font-mono">Completed</span>
        </div>
        <div class="text-[10px] text-slate-300 bg-slate-950/80 p-1.5 rounded-lg border border-emerald-500/20 truncate font-mono">${safeUrl}</div>
        <div class="flex items-center space-x-2 pt-0.5">
          <button type="button" data-action="open-link" data-url="${safeUrl}" class="flex-1 py-1.5 px-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold rounded-lg text-xs shadow-md shadow-emerald-950 flex items-center justify-center space-x-1.5 transition-all active:scale-[0.98]">
            <span>⬇️ Download Package</span>
          </button>
          <button type="button" data-action="copy-link" data-url="${safeUrl}" class="py-1.5 px-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium rounded-lg text-xs flex items-center space-x-1 transition-colors">
            <span>📋 Copy</span>
          </button>
        </div>
      </div>`;
  }

  const releaseUrl = run.release_download_url || run.release_url;
  if (!releaseUrl) return '';
  const safeUrl = escapeHtml(releaseUrl);
  const label = run.release_download_url ? '⬇️ Download Module ZIP' : '🏷️ Open GitHub Release';
  return `
    <div class="mt-2.5 p-3 rounded-xl bg-purple-950/30 border border-purple-500/30 space-y-2">
      <div class="flex items-center justify-between">
        <div class="flex items-center space-x-1.5 text-purple-300 font-semibold text-xs">
          <span class="text-sm">🧩</span><span>GitHub Release Ready</span>
        </div>
        <span class="px-1.5 py-0.5 rounded text-[9px] bg-purple-500/20 text-purple-200 font-mono">KSU Next / Magisk</span>
      </div>
      <div class="text-[10px] text-slate-300 bg-slate-950/80 p-1.5 rounded-lg border border-purple-500/20 truncate font-mono">${safeUrl}</div>
      <div class="flex items-center space-x-2 pt-0.5">
        <button type="button" data-action="open-link" data-url="${safeUrl}" class="flex-1 py-1.5 px-3 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold rounded-lg text-xs shadow-md shadow-purple-950 flex items-center justify-center space-x-1.5 transition-all active:scale-[0.98]">
          <span>${label}</span>
        </button>
        <button type="button" data-action="copy-link" data-url="${safeUrl}" class="py-1.5 px-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium rounded-lg text-xs flex items-center space-x-1 transition-colors">
          <span>📋 Copy</span>
        </button>
      </div>
    </div>`;
}

async function fetchActionRuns(silent = false) {
  const container = $('runs-list');
  if (silent && isFetchingRuns) return;

  if (!canUserViewRuns) {
    stopPollingRuns();
    container.innerHTML = `
      <div class="p-6 text-center text-xs space-y-2 bg-amber-950/20 rounded-xl border border-amber-900/40 text-amber-300">
        <div class="text-sm font-bold">🔒 Access Restricted</div>
        <p class="text-slate-400">Action runs are only visible to authorized users.</p>
        <p class="text-[10px] text-slate-500 font-mono">Your ID: ${escapeHtml(String(tg?.initDataUnsafe?.user?.id || 'Unknown'))}</p>
      </div>`;
    return;
  }

  if (!silent && (!container.children.length || container.querySelector('.animate-pulse'))) {
    container.innerHTML = '<div class="p-6 text-center text-xs text-slate-500 animate-pulse">Fetching workflow runs from GitHub...</div>';
  }

  const seq = ++runsFetchSeq;
  isFetchingRuns = true;

  try {
    const res = await fetch('/api/runs', { headers: authHeaders() });
    if (seq !== runsFetchSeq) return;

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const isSessionExpired = res.status === 401 && err.code === 'SESSION_EXPIRED';
      const isAuthDenial = (res.status === 401 || res.status === 403) &&
        (err.code === 'ACCESS_DENIED' || err.code === 'AUTH_INVALID');

      if (isSessionExpired) {
        stopPollingRuns();
        const msg = 'Telegram session expired — please close and reopen the Mini App.';
        if (!silent) {
          container.innerHTML = `
            <div class="p-6 text-center text-xs space-y-2 bg-amber-950/20 rounded-xl border border-amber-900/40 text-amber-300">
              <div class="text-sm font-bold">⏱️ Session Expired</div>
              <p class="text-slate-400">${escapeHtml(msg)}</p>
            </div>`;
        }
        showToast(msg, true);
        return;
      }

      if (isAuthDenial) {
        stopPollingRuns();
        canUserViewRuns = false;
        const runsBtn = $('tab-runs-btn');
        runsBtn.classList.add('hidden');
        runsBtn.classList.remove('flex');
        switchTab('builder');
        showToast('Action runs are only visible to authorized users', true);
        return;
      }

      throw new Error(err.error || `Failed to fetch runs (HTTP ${res.status})`);
    }

    const runsData = await res.json();
    if (seq !== runsFetchSeq) return;

    const { workflow_runs } = runsData;
    if (typeof runsData.can_view_github === 'boolean') canUserViewGithub = runsData.can_view_github;
    if (typeof runsData.can_cancel === 'boolean') canUserCancel = runsData.can_cancel;

    if (!workflow_runs || workflow_runs.length === 0) {
      stopPollingRuns();
      container.innerHTML = '<div class="p-6 text-center text-xs text-slate-500">No recent workflow runs found</div>';
      return;
    }

    const activeRunsCount = workflow_runs.filter(r => r.status === 'in_progress' || r.status === 'queued').length;
    if (activeTab === 'runs' && activeRunsCount > 0) startPollingRuns();
    else stopPollingRuns();

    const badge = $('runs-badge');
    badge.textContent = activeRunsCount;
    badge.classList.toggle('hidden', activeRunsCount === 0);

    container.innerHTML = workflow_runs.slice(0, 10).map(run => {
      const statusBadge = getStatusBadge(run.status, run.conclusion);
      const timeAgo = formatTimeAgo(new Date(run.created_at));
      const duration = run.updated_at ? formatDuration(new Date(run.created_at), new Date(run.updated_at)) : '';
      const isActive = run.status === 'in_progress' || run.status === 'queued';
      const isExpanded = openStepDetails.has(run.id);

      let progressBarHtml = '';
      if (isActive) {
        const percent = Math.min(100, Math.max(run.status === 'queued' ? 5 : 10, run.progress_percent || 0));
        const activeStepName = run.active_step || (run.status === 'queued' ? 'Queued on GitHub runner...' : 'Building...');
        progressBarHtml = `
          <div class="mt-2.5 p-3 rounded-xl bg-slate-950/70 border border-blue-500/25 space-y-2">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-blue-300 font-semibold flex items-center space-x-1.5 truncate">
                <span class="w-2 h-2 rounded-full bg-blue-400 animate-ping"></span>
                <span class="truncate">${escapeHtml(activeStepName)}</span>
              </span>
              <span class="text-blue-400 font-mono font-bold ml-2 shrink-0">${percent}%</span>
            </div>
            <div class="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-800">
              <div class="bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-400 h-full rounded-full transition-all duration-500 ease-out" style="width: ${percent}%"></div>
            </div>
            <div class="flex items-center justify-between text-[10px] text-slate-400 pt-0.5">
              <span>Step ${run.completed_steps || 0} of ${run.total_steps || '—'}</span>
              <span>⚡ Live Tracker</span>
            </div>
          </div>`;
      }

      const totalSteps = run.total_steps || 0;
      const stepButtonText = totalSteps > 0 ? `Steps Details (${run.completed_steps || 0}/${totalSteps})` : 'Steps Details';
      const mainTitle = run.job_name || (run.display_title && run.display_title !== run.name ? run.display_title : `Run #${run.run_number}`);

      return `
        <div class="bg-slate-900/90 border border-slate-800/80 rounded-2xl p-3.5 shadow-lg space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white flex items-center space-x-1.5 min-w-0 pr-2">
              <span class="truncate">${escapeHtml(mainTitle)}</span>
            </span>
            ${statusBadge}
          </div>
          <div class="text-[11px] text-slate-400 font-medium flex items-center space-x-1.5">
            <span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">#${escapeHtml(String(run.run_number))}</span>
            <span class="truncate">${escapeHtml(run.name || 'Build Workflow')}</span>
          </div>
          ${progressBarHtml}
          ${renderDownloadCard(run)}
          ${isActive && canUserCancel ? `
            <div class="pt-0.5">
              <button type="button" id="btn-cancel-${run.id}" data-action="cancel-run" data-run-id="${run.id}" data-run-number="${escapeHtml(String(run.run_number))}" class="w-full py-2 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 active:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold text-xs flex items-center justify-center space-x-1.5 transition-all active:scale-[0.98]">
                <span>🛑</span><span>Cancel Action Build</span>
              </button>
            </div>` : ''}
          <div class="pt-1">
            <button type="button" data-action="toggle-steps" data-run-id="${run.id}" class="w-full py-1.5 px-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-950 border border-slate-800/80 text-[11px] text-slate-300 font-medium flex items-center justify-between transition-colors">
              <span class="flex items-center space-x-1.5"><span>📋</span><span>${stepButtonText}</span></span>
              <span id="step-arrow-${run.id}" class="text-[10px] text-slate-500 transform transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}">▼</span>
            </button>
            <div id="step-details-${run.id}" class="${isExpanded ? 'block' : 'hidden'} mt-2 pt-2 border-t border-slate-800/60 space-y-1.5">
              ${isExpanded ? renderCachedOrLoadingSteps(run.id) : ''}
            </div>
          </div>
          <div class="flex items-center justify-between pt-1 border-t border-slate-800/60 text-[10px] text-slate-400">
            <span>⏱️ ${escapeHtml(timeAgo)}${duration ? ` • ${escapeHtml(duration)}` : ''}</span>
            ${canUserViewGithub && run.html_url ? `
              <a href="${escapeHtml(run.html_url)}" target="_blank" rel="noopener noreferrer" class="text-blue-400 hover:text-blue-300 font-medium flex items-center space-x-1">
                <span>View GitHub</span>
                <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/>
                </svg>
              </a>` : ''}
          </div>
        </div>`;
    }).join('');

    for (const runId of openStepDetails) {
      loadAndRenderStepDetails(runId);
    }
  } catch (err) {
    if (!silent) {
      container.innerHTML = `
        <div class="p-6 text-center text-xs text-rose-400 bg-rose-950/20 rounded-xl border border-rose-900/40">
          ${escapeHtml(err.message)}
        </div>`;
    }
  } finally {
    isFetchingRuns = false;
  }
}

// =========================================================================
// Step Details & Actions
// =========================================================================

function renderCachedOrLoadingSteps(runId) {
  if (cachedRunDetails.has(runId)) return generateStepsListHtml(cachedRunDetails.get(runId));
  return `
    <div class="py-2 text-center text-[10px] text-slate-500 animate-pulse flex items-center justify-center space-x-1.5">
      <svg class="w-3 h-3 text-blue-400 animate-spin" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg>
      <span>Loading step execution details...</span>
    </div>`;
}

async function toggleStepDetails(runId) {
  haptic('light');
  const detailsEl = $(`step-details-${runId}`);
  const arrowEl = $(`step-arrow-${runId}`);
  if (!detailsEl) return;

  const isOpen = openStepDetails.has(runId);
  if (isOpen) openStepDetails.delete(runId);
  else openStepDetails.add(runId);

  detailsEl.classList.toggle('hidden', isOpen);
  detailsEl.classList.toggle('block', !isOpen);
  if (arrowEl) arrowEl.classList.toggle('rotate-180', !isOpen);
  if (!isOpen) await loadAndRenderStepDetails(runId);
}

async function loadAndRenderStepDetails(runId) {
  const detailsEl = $(`step-details-${runId}`);
  if (!detailsEl) return;

  try {
    const res = await fetch(`/api/run-details?run_id=${runId}`, { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to load steps');

    if (cachedRunDetails.size >= 30 && !cachedRunDetails.has(runId)) {
      const oldest = cachedRunDetails.keys().next().value;
      if (oldest !== undefined) cachedRunDetails.delete(oldest);
    }
    cachedRunDetails.set(runId, data);
    if (openStepDetails.has(runId)) detailsEl.innerHTML = generateStepsListHtml(data);
  } catch (err) {
    if (openStepDetails.has(runId)) {
      detailsEl.innerHTML = `<div class="py-1 text-[10px] text-rose-400">Failed to load step details: ${escapeHtml(err.message)}</div>`;
    }
  }
}

function generateStepsListHtml(data) {
  const steps = data.steps || [];
  if (!steps.length) return '<div class="py-1 text-[10px] text-slate-500">No step records available yet</div>';

  return steps.map(step => {
    let icon = '⏳';
    let statusClass = 'text-slate-400';
    let durationText = '';

    if (step.status === 'completed') {
      if (step.conclusion === 'success') {
        icon = '✅';
        statusClass = 'text-emerald-400';
      } else if (step.conclusion === 'skipped') {
        icon = '⏭️';
        statusClass = 'text-slate-500 line-through';
      } else {
        icon = '❌';
        statusClass = 'text-rose-400 font-semibold';
      }
      if (step.started_at && step.completed_at) {
        durationText = formatDuration(new Date(step.started_at), new Date(step.completed_at));
      }
    } else if (step.status === 'in_progress') {
      icon = '<span class="inline-block animate-spin">⚙️</span>';
      statusClass = 'text-blue-300 font-semibold';
      durationText = 'running...';
    }

    return `
      <div class="flex items-center justify-between text-[11px] py-1 px-2 rounded-lg bg-slate-950/40 border border-slate-800/40">
        <div class="flex items-center space-x-1.5 min-w-0">
          <span class="shrink-0 text-xs">${icon}</span>
          <span class="truncate ${statusClass}">${escapeHtml(step.name)}</span>
        </div>
        ${durationText ? `<span class="text-[9px] text-slate-500 font-mono shrink-0 ml-2">${escapeHtml(durationText)}</span>` : ''}
      </div>`;
  }).join('');
}

function openExternalLink(url) {
  if (!url) return;
  haptic('light');
  if (tg?.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

async function copyToClipboard(text) {
  if (!text) return;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const input = document.createElement('input');
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    haptic('light');
    showToast('📋 Copied download link to clipboard!');
  } catch {
    showToast('Failed to copy to clipboard', true);
  }
}

function confirmCancelRun(runId, runNumber) {
  haptic('medium');
  const msg = `Are you sure you want to cancel Action Build #${runNumber}?`;
  if (tg && typeof tg.showConfirm === 'function') {
    tg.showConfirm(msg, (confirmed) => { if (confirmed) cancelWorkflowRun(runId, runNumber); });
  } else if (window.confirm(msg)) {
    cancelWorkflowRun(runId, runNumber);
  }
}

function resetCancelButton(btn) {
  if (!btn) return;
  btn.disabled = false;
  btn.classList.remove('opacity-60', 'cursor-not-allowed');
  btn.innerHTML = '<span>🛑</span><span>Cancel Action Build</span>';
}

async function cancelWorkflowRun(runId, runNumber) {
  const btn = $(`btn-cancel-${runId}`);
  if (btn) {
    btn.disabled = true;
    btn.classList.add('opacity-60', 'cursor-not-allowed');
    btn.innerHTML = `
      <svg class="w-3.5 h-3.5 text-rose-400 animate-spin" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
      </svg>
      <span>Cancelling build...</span>`;
  }

  try {
    const res = await fetch('/api/cancel-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ run_id: runId })
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      haptic('success');
      showToast(`Build #${runNumber} cancellation requested.`);
      if (tg?.showAlert) tg.showAlert(`Cancellation requested for Build #${runNumber}.`);
      setTimeout(() => fetchActionRuns(true), 1200);
    } else {
      haptic('error');
      const errMsg = data.error || 'Failed to cancel build.';
      showToast(errMsg, true);
      if (tg?.showAlert) tg.showAlert(`Error: ${errMsg}`);
      resetCancelButton(btn);
      setTimeout(() => fetchActionRuns(true), 1000);
    }
  } catch (err) {
    haptic('error');
    showToast(`Network error: ${err.message}`, true);
    resetCancelButton(btn);
  }
}

// =========================================================================
// UI Utility Helpers
// =========================================================================

function getStatusBadge(status, conclusion) {
  if (status === 'queued') {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">⏳ Queued</span>';
  }
  if (status === 'in_progress') {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30 animate-pulse">⚙️ Building...</span>';
  }
  if (status === 'completed') {
    if (conclusion === 'success') {
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">✅ Succeeded</span>';
    }
    if (conclusion === 'cancelled') {
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700/90 text-slate-300 border border-slate-600/50">⏹️ Cancelled</span>';
    }
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">❌ ${escapeHtml(conclusion || 'Failed')}</span>`;
  }
  return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700 text-slate-300">${escapeHtml(status)}</span>`;
}

function formatTimeAgo(date) {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return `${Math.max(0, seconds)}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function formatDuration(start, end) {
  const seconds = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function haptic(type = 'light') {
  if (!tg?.HapticFeedback) return;
  if (type === 'success' || type === 'error') tg.HapticFeedback.notificationOccurred(type);
  else tg.HapticFeedback.impactOccurred(type);
}

let toastTimeout;
function showToast(message, isError = false) {
  const toast = $('toast');
  $('toast-message').textContent = message;
  $('toast-icon').textContent = isError ? '❌' : '✅';
  toast.classList.remove('opacity-0', 'pointer-events-none');
  toast.classList.toggle('border-rose-500/50', isError);
  toast.classList.toggle('bg-rose-950/90', isError);
  toast.classList.toggle('border-slate-700', !isError);
  toast.classList.toggle('bg-slate-900', !isError);

  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.add('opacity-0', 'pointer-events-none'), 3500);
}

window.addEventListener('DOMContentLoaded', initApp);
