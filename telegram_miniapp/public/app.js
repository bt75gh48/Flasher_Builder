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
let activeRunFilter = 'all';
let lastRuns = [];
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

// Crisp monochrome inline SVG icons (Lucide-style, 1.9px stroke)
const ICONS = {
  check: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  checkCircle: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
  xCircle: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/></svg>',
  alertTriangle: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/></svg>',
  info: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  clock: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  spinner: '<svg class="icon icon-xs spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
  skip: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>',
  download: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>',
  copy: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  external: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" x2="21" y1="14" y2="3"/></svg>',
  list: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>',
  chevronDown: '<svg class="icon icon-xs chevron-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  stop: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="5" y="5" rx="2"/></svg>',
  package: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>',
  tag: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
  lock: '<svg class="icon icon-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  inbox: '<svg class="icon icon-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
  slash: '<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/></svg>'
};

const $ = (id) => document.getElementById(id);
const authHeaders = () => ({ 'Authorization': `tma ${tg?.initData || ''}` });

// =========================================================================
// Theme Sync & Initialization
// =========================================================================

function applyTheme() {
  const scheme = tg?.colorScheme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', scheme);
  const bg = scheme === 'light' ? '#f4f4f6' : '#09090b';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', bg);
  if (tg?.setHeaderColor) {
    try { tg.setHeaderColor(bg); } catch (_) {}
  }
  if (tg?.setBackgroundColor) {
    try { tg.setBackgroundColor(bg); } catch (_) {}
  }
}

function getMainButtonLabel() {
  if (state.flasher_type === 'ODM Module') return 'Build ODM Module';
  if (state.flasher_type === 'Extract Files') return 'Extract Files';
  return 'Trigger Build';
}

function syncMainButton() {
  const label = getMainButtonLabel();
  const btnText = $('btn-trigger-text');
  if (btnText && !$('btn-trigger')?.disabled) btnText.textContent = label;

  if (isInsideTelegram && tg?.MainButton) {
    tg.MainButton.setParams({
      text: label.toUpperCase(),
      color: state.flasher_type === 'ODM Module'
        ? '#7c3aed'
        : state.flasher_type === 'Extract Files'
          ? '#059669'
          : '#2563eb',
      text_color: '#ffffff'
    });
  }
}

function initApp() {
  applyTheme();
  const inPageBtn = $('btn-trigger');

  if (tg) {
    tg.ready();
    tg.expand();
    if (typeof tg.onEvent === 'function') tg.onEvent('themeChanged', applyTheme);

    const user = tg.initDataUnsafe?.user;
    if (user) $('tg-username').textContent = user.first_name || user.username || 'User';

    if (isInsideTelegram && tg.MainButton) {
      syncMainButton();
      tg.MainButton.show();
      tg.MainButton.onClick(handleTriggerBuild);
      if (inPageBtn) inPageBtn.classList.add('hidden');
    } else if (inPageBtn) {
      inPageBtn.classList.remove('hidden');
      if (tg.MainButton) tg.MainButton.hide();
    }
  } else if (inPageBtn) {
    inPageBtn.classList.remove('hidden');
  }

  setupEventListeners();
  validateMatrix();
  checkAuthStatus();
  fetchOtaCatalog();
}

// =========================================================================
// Auth Status
// =========================================================================

async function checkAuthStatus() {
  const runsBtn = $('tab-runs-btn');
  const userBadge = $('user-badge');
  const runsSubtitle = $('runs-workflows-subtitle');
  const authBanner = $('auth-notice-banner');
  const authBannerText = $('auth-notice-text');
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
        if (runsSubtitle) {
          const wfNames = ['Build Macan'];
          if (canUserBuildOdmModule) wfNames.push('Ace 6T ODM');
          if (canUserExtractFiles) wfNames.push('Extract Files');
          runsSubtitle.textContent = wfNames.length > 1
            ? `Workflows: ${wfNames.join(' · ')}`
            : `Workflow: ${wfNames[0]}`;
        }

        if (authBanner) {
          const showReadOnly = !canUserTrigger;
          authBanner.classList.toggle('hidden', !showReadOnly);
          if (showReadOnly && authBannerText) {
            const isWeb = Boolean(data.user?.id === 'web_visitor' || !tg?.initData);
            authBannerText.innerHTML = isWeb
              ? '<strong>Read-only preview.</strong> Open this Mini App inside Telegram with an authorized account to trigger builds.'
              : '<strong>Authorization required.</strong> Request access via the bot to trigger GitHub Actions builds.';
          }
        }

        validateMatrix();

        const isWeb = Boolean(data.user?.id === 'web_visitor' || !tg?.initData);
        const isOwner = Boolean(data.is_owner);
        const name = data.user?.first_name || (isWeb ? 'Visitor' : (tgUser?.first_name || 'User'));

        if (isUserWhitelisted) {
          const roleLabel = isOwner ? 'Owner' : 'Authorized';
          userBadge.innerHTML = `
            <span class="status-dot dot-emerald"></span>
            <span class="user-pill-name">${escapeHtml(name)}</span>
            <span class="user-pill-role role-verified">${roleLabel}</span>`;
        } else {
          userBadge.innerHTML = `
            <span class="status-dot dot-blue"></span>
            <span class="user-pill-name">${escapeHtml(name)}</span>
            <span class="user-pill-role role-public">${isWeb ? 'Web' : 'Public'}</span>`;
        }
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
  if (authBanner) authBanner.classList.remove('hidden');
  validateMatrix();

  const isWeb = !tg?.initData;
  const userId = tgUser?.id ? String(tgUser.id) : '';
  const name = tgUser?.first_name || (isWeb ? 'Visitor' : 'Guest');
  const badgeText = isWeb ? 'No Access' : (userId ? `ID ${escapeHtml(userId)}` : 'Guest');
  userBadge.innerHTML = `
    <span class="status-dot dot-amber"></span>
    <span class="user-pill-name">${escapeHtml(name)}</span>
    <span class="user-pill-role role-warn">${badgeText}</span>`;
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
    btn.setAttribute('aria-pressed', String(isMatch));
  });
}

function validateMatrix() {
  const devShort = DEVICE_MAP[state.device]?.alias || '15R';
  const regionalBtn = $('btn-regional-flasher');
  const extractBtn = $('btn-extract-files');
  const odmBtn = $('btn-odm-module');
  const ace6tNote = $('ace6t-flasher-note');
  const ace6tNoteText = $('ace6t-flasher-note-text');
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
      if (ace6tNoteText) {
        ace6tNote.className = isOdmModule ? 'callout callout-violet' : 'callout callout-emerald';
        ace6tNoteText.innerHTML = isOdmModule
          ? '<strong>ODM Module</strong> extracts camera, sensor, thermal, fastchg &amp; permissions from Ace 6T CN <code>odm.img</code> and publishes a KernelSU Next / Magisk ZIP to GitHub Releases.'
          : '<strong>Extract Files</strong> searches Ace 6T CN ColorOS partitions for your target APKs/JARs and uploads them to Gofile.';
      }
    } else {
      gloBtn?.classList.remove('disabled-choice');
      inBtn?.classList.remove('disabled-choice');
      if (state.region === 'EU') {
        state.region = 'GLO';
        syncButtonChoices('.region-btn', 'data-region', state.region);
      }
      if (ace6tNoteText) {
        ace6tNote.className = 'callout callout-blue';
        ace6tNoteText.innerHTML = canUserBuildOdmModule
          ? 'Ace 6T supports <strong>Super Flasher</strong> (dynamic patch-matched ODM) and <strong>ODM Module</strong> (CN ColorOS).'
          : 'Ace 6T currently supports <strong>Super Flasher</strong> only (with dynamic patch-matched ODM).';
      }
    }
  }

  const isSupported = BUILDER_SET.has(`${state.flasher_type}|${devShort}|${state.region}`);
  regionWarn.innerHTML = isSupported
    ? ''
    : `${ICONS.alertTriangle}<span>Unsupported combination: <strong>${escapeHtml(state.device)}</strong> &middot; ${escapeHtml(state.flasher_type)} &middot; ${escapeHtml(state.region)}</span>`;
  regionWarn.classList.toggle('hidden', isSupported);

  populateOtaVersions();
  updateArtifactPreview();
  updateUploadDestinationUI();
  syncMainButton();
}

function updateUploadDestinationUI() {
  const gofileKeyGroup = $('gofile-key-group');
  if (gofileKeyGroup) gofileKeyGroup.classList.toggle('hidden', state.upload_to !== 'Gofile');
  const advSummary = $('advanced-summary');
  if (advSummary) {
    const parts = [state.upload_to === 'Gofile' ? 'Gofile' : 'Artifact'];
    if (state.flasher_type !== 'Extract Files' && state.bloat_static_odm === '1') parts.push('Static ODM');
    advSummary.textContent = parts.join(' · ');
  }
  updateSummaryChips();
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

function updateSummaryChips() {
  const chipsEl = $('preview-chips');
  if (!chipsEl) return;
  const devShort = state.device === 'Oneplus Ace 6T' ? 'Ace 6T' : '15R';
  const dest = state.flasher_type === 'ODM Module'
    ? (state.prerelease ? 'Prerelease' : 'GitHub Release')
    : (state.upload_to === 'Gofile' ? 'Gofile' : 'Artifact');
  const source = state.isCustomUrl ? 'Direct URL' : (state.ota_version === 'latest' ? 'Latest OTA' : state.ota_version);
  const items = [devShort, state.flasher_type, state.region, source, dest];
  chipsEl.innerHTML = items.map(item => `<span class="summary-chip">${escapeHtml(item)}</span>`).join('');
}

function updateArtifactPreview() {
  const el = $('preview-artifact');
  if (el) el.textContent = computeArtifactName();
  const targetEl = $('preview-target-label');
  if (targetEl) targetEl.textContent = state.flasher_type === 'ODM Module' ? 'GitHub Release' : 'ZIP Package';
  updateSummaryChips();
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
  const btn = $('btn-fetch-catalog');
  const btnLabel = $('fetch-btn-label');
  const statusEl = $('ota-catalog-status');

  spinner.classList.remove('hidden');
  icon.classList.add('hidden');
  btn.disabled = true;
  btnLabel.textContent = 'Syncing';
  statusEl.textContent = 'Fetching release catalog…';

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
    statusEl.textContent = 'Catalog unavailable · using latest';
  } finally {
    isFetchingCatalog = false;
    spinner.classList.add('hidden');
    icon.classList.remove('hidden');
    btn.disabled = false;
    btnLabel.textContent = 'Refresh';
  }
}

function populateOtaVersions() {
  const versionSelect = $('select-ota-version');
  const statusEl = $('ota-catalog-status');
  const [targetDev, targetReg] = getOtaTargets(state.device, state.flasher_type, state.region).ota;
  const previousSelection = state.ota_version;

  versionSelect.innerHTML = '<option value="latest">Latest catalog release (Auto-detect)</option>';

  if (!catalogData) {
    statusEl.textContent = `Refresh to load ${targetDev} / ${targetReg}`;
    versionSelect.value = 'latest';
    state.ota_version = 'latest';
    updateOtaVersionDetails();
    return;
  }

  const entries = releasesFor(catalogData, targetDev, targetReg);
  statusEl.textContent = `${entries.length} release${entries.length === 1 ? '' : 's'} for ${targetDev} / ${targetReg}`;

  entries.forEach(entry => {
    const opt = document.createElement('option');
    opt.value = entry.version;
    const latestTag = entry.is_latest ? ' [Latest]' : '';
    const patchTag = entry.security_patch ? ` · ${entry.security_patch}` : '';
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

  $('detail-target-label').textContent = `${targetDev} / ${targetReg}`;

  if (entry) {
    $('detail-model-label').textContent = isLatest ? 'Auto-detect' : (entry.model || 'Unknown');
    $('detail-size-label').textContent = entry.size ? `${(entry.size / (1024 ** 3)).toFixed(2)} GiB` : '-- GiB';
    $('detail-patch-label').textContent = entry.security_patch || (isLatest ? 'Latest' : 'None');

    if (needsMatchedOdm(state.device, state.flasher_type, state.region)) {
      odmStatus.classList.remove('hidden');
      const donor = matchingOdm(catalogData, entry);
      if (donor) {
        odmStatus.className = 'callout callout-emerald';
        odmIcon.innerHTML = ICONS.checkCircle;
        odmText.innerHTML = `Matched Ace 6T CN ODM: <strong>${escapeHtml(donor.version)}</strong> (patch ${escapeHtml(donor.security_patch)})`;
      } else {
        odmStatus.className = 'callout callout-amber';
        odmIcon.innerHTML = ICONS.alertTriangle;
        odmText.innerHTML = `No Ace 6T CN OTA matches patch <strong>${escapeHtml(entry.security_patch || 'unknown')}</strong>. Select <strong>Static legacy bloat</strong> in Advanced Options.`;
      }
    } else {
      odmStatus.classList.add('hidden');
    }
  } else {
    $('detail-model-label').textContent = 'Auto-detect';
    $('detail-size-label').textContent = '-- GiB';
    $('detail-patch-label').textContent = 'Latest';

    if (needsMatchedOdm(state.device, state.flasher_type, state.region)) {
      odmStatus.classList.remove('hidden');
      odmStatus.className = 'callout callout-blue';
      odmIcon.innerHTML = ICONS.info;
      odmText.textContent = 'Workflow will auto-match the latest 15R OTA with a compatible Ace 6T CN ODM.';
    } else {
      odmStatus.classList.add('hidden');
    }
  }

  updateArtifactPreview();
}

// =========================================================================
// Event Listeners & Navigation
// =========================================================================

function setOtaSourceMode(isCustom) {
  state.isCustomUrl = isCustom;
  $('tab-source-catalog').classList.toggle('is-active', !isCustom);
  $('tab-source-url').classList.toggle('is-active', isCustom);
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

  const urlInput = $('input-ota-url');
  const clearUrlBtn = $('btn-clear-url');
  urlInput.addEventListener('input', (e) => {
    state.ota_url = e.target.value.trim();
    clearUrlBtn?.classList.toggle('hidden', !e.target.value);
    validateMatrix();
  });
  clearUrlBtn?.addEventListener('click', () => {
    haptic('light');
    urlInput.value = '';
    state.ota_url = '';
    clearUrlBtn.classList.add('hidden');
    urlInput.focus();
    validateMatrix();
  });

  $('toggle-advanced').addEventListener('click', () => {
    haptic('light');
    const body = $('advanced-body');
    const isOpen = body.classList.toggle('is-open');
    $('advanced-arrow').classList.toggle('is-open', isOpen);
    $('toggle-advanced').setAttribute('aria-expanded', String(isOpen));
  });

  $('btn-toggle-gofile-key')?.addEventListener('click', () => {
    const input = $('input-gofile-key');
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    $('eye-icon-show')?.classList.toggle('hidden', isPassword);
    $('eye-icon-hide')?.classList.toggle('hidden', !isPassword);
  });

  $('btn-copy-preview')?.addEventListener('click', async () => {
    const btn = $('btn-copy-preview');
    const text = $('preview-artifact')?.textContent?.trim();
    if (!text) return;
    await copyToClipboard(text, 'Filename copied to clipboard');
    btn.classList.add('is-copied');
    btn.innerHTML = ICONS.check;
    setTimeout(() => {
      btn.classList.remove('is-copied');
      btn.innerHTML = ICONS.copy;
    }, 1500);
  });

  $('select-bloat').addEventListener('change', (e) => {
    state.bloat_static_odm = e.target.value;
    updateUploadDestinationUI();
  });
  $('input-gofile-key').addEventListener('input', (e) => { state.gofile_api_key = e.target.value.trim(); });
  $('toggle-tg-notify').addEventListener('change', (e) => { state.notify_telegram = e.target.checked; });
  $('toggle-check-patch')?.addEventListener('change', (e) => { state.check_security_patch = e.target.checked; });
  $('toggle-prerelease')?.addEventListener('change', (e) => {
    state.prerelease = e.target.checked;
    updateSummaryChips();
  });
  $('input-target-files')?.addEventListener('input', (e) => { state.target_files = e.target.value; updateArtifactPreview(); });
  $('input-extract-partitions')?.addEventListener('input', (e) => { state.partitions = e.target.value.trim(); });

  $('btn-trigger').addEventListener('click', handleTriggerBuild);
  $('tab-builder-btn').addEventListener('click', () => switchTab('builder'));
  $('tab-runs-btn').addEventListener('click', () => switchTab('runs'));
  $('btn-refresh-runs').addEventListener('click', () => { haptic('light'); fetchActionRuns(); });

  $('runs-filter-bar')?.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-filter]');
    if (!pill) return;
    haptic('light');
    activeRunFilter = pill.getAttribute('data-filter');
    document.querySelectorAll('#runs-filter-bar .filter-pill').forEach(el => {
      el.classList.toggle('is-active', el.getAttribute('data-filter') === activeRunFilter);
    });
    renderRunsList();
  });

  $('runs-list').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (action === 'toggle-steps') toggleStepDetails(Number(target.getAttribute('data-run-id')));
    else if (action === 'open-link') openExternalLink(target.getAttribute('data-url'));
    else if (action === 'copy-link') copyDownloadLink(target, target.getAttribute('data-url'));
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

  tabBuilderBtn.classList.toggle('is-active', isBuilder);
  tabBuilderBtn.setAttribute('aria-selected', String(isBuilder));
  tabRunsBtn.classList.toggle('is-active', !isBuilder);
  tabRunsBtn.setAttribute('aria-selected', String(!isBuilder));

  if (isBuilder) {
    stopPollingRuns();
    if (!canUserViewRuns) tabRunsBtn.classList.add('hidden');
    if (isInsideTelegram && tg?.MainButton) {
      syncMainButton();
      tg.MainButton.show();
    } else if (inPageBtn) {
      inPageBtn.classList.remove('hidden');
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
    showToast(`Invalid combination: ${state.device} · ${state.flasher_type} · ${state.region}`, true);
    return;
  }

  const spinner = $('spinner-icon');
  const btnText = $('btn-trigger-text');
  const triggerBtn = $('btn-trigger');

  spinner.classList.remove('hidden');
  btnText.textContent = 'Dispatching workflow…';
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
    showToast('Build dispatched to GitHub Actions');
    if (canUserViewRuns) setTimeout(() => switchTab('runs'), 1100);
  } catch (err) {
    console.error(err);
    haptic('error');
    showToast(err.message, true);
  } finally {
    spinner.classList.add('hidden');
    triggerBtn.disabled = false;
    syncMainButton();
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
  $('live-indicator')?.classList.remove('hidden');
  runsPollInterval = setInterval(() => fetchActionRuns(true), 4000);
}

function stopPollingRuns() {
  if (runsPollInterval) {
    clearInterval(runsPollInterval);
    runsPollInterval = null;
  }
  $('live-indicator')?.classList.add('hidden');
}

function renderSkeletonRuns() {
  const one = `
    <div class="skeleton-card" aria-hidden="true">
      <div class="skeleton-row">
        <div class="skeleton-line" style="width:55%;height:14px"></div>
        <div class="skeleton-line" style="width:76px;height:20px;border-radius:999px"></div>
      </div>
      <div class="skeleton-line" style="width:40%;height:10px"></div>
      <div class="skeleton-line" style="width:100%;height:34px;border-radius:9px"></div>
    </div>`;
  return one + one + one;
}

function renderStateCard(variant, iconSvg, title, desc, meta = '') {
  const cls = variant === 'warn' ? 'state-card state-warn'
    : variant === 'error' ? 'state-card state-error'
    : 'state-card';
  return `
    <div class="${cls}">
      <div class="state-icon">${iconSvg}</div>
      <h3 class="state-title">${escapeHtml(title)}</h3>
      <p class="state-desc">${escapeHtml(desc)}</p>
      ${meta ? `<span class="state-meta">${escapeHtml(meta)}</span>` : ''}
    </div>`;
}

function renderDownloadCard(run) {
  if (run.gofile_url) {
    const safeUrl = escapeHtml(run.gofile_url);
    return `
      <div class="artifact-card">
        <div class="artifact-card-head">
          <div class="artifact-card-title">${ICONS.package}<span>Gofile Package Ready</span></div>
          <span class="tag tag-emerald mono">Completed</span>
        </div>
        <div class="artifact-url selectable">${safeUrl}</div>
        <div class="artifact-actions">
          <button type="button" data-action="open-link" data-url="${safeUrl}" class="btn-download">
            ${ICONS.download}<span>Download</span>
          </button>
          <button type="button" data-action="copy-link" data-url="${safeUrl}" class="btn-copy-link">
            ${ICONS.copy}<span>Copy</span>
          </button>
        </div>
      </div>`;
  }

  const releaseUrl = run.release_download_url || run.release_url;
  if (!releaseUrl) return '';
  const safeUrl = escapeHtml(releaseUrl);
  const label = run.release_download_url ? 'Download ZIP' : 'Open Release';
  return `
    <div class="artifact-card is-release">
      <div class="artifact-card-head">
        <div class="artifact-card-title">${ICONS.tag}<span>GitHub Release Ready</span></div>
        <span class="tag tag-violet mono">KSU / Magisk</span>
      </div>
      <div class="artifact-url selectable">${safeUrl}</div>
      <div class="artifact-actions">
        <button type="button" data-action="open-link" data-url="${safeUrl}" class="btn-download">
          ${ICONS.download}<span>${label}</span>
        </button>
        <button type="button" data-action="copy-link" data-url="${safeUrl}" class="btn-copy-link">
          ${ICONS.copy}<span>Copy</span>
        </button>
      </div>
    </div>`;
}

function isRunActive(run) {
  return run.status === 'in_progress' || run.status === 'queued';
}

function matchesFilter(run, filter) {
  if (filter === 'active') return isRunActive(run);
  if (filter === 'success') return run.status === 'completed' && run.conclusion === 'success';
  if (filter === 'failed') return run.status === 'completed' && run.conclusion !== 'success';
  return true;
}

function updateFilterCounts(runs) {
  const filterBar = $('runs-filter-bar');
  if (!filterBar) return;
  filterBar.classList.toggle('hidden', runs.length === 0);
  const active = runs.filter(isRunActive).length;
  const success = runs.filter(r => r.status === 'completed' && r.conclusion === 'success').length;
  const failed = runs.filter(r => r.status === 'completed' && r.conclusion !== 'success').length;
  $('count-all').textContent = runs.length;
  $('count-active').textContent = active;
  $('count-success').textContent = success;
  $('count-failed').textContent = failed;
}

function renderRunsList() {
  const container = $('runs-list');
  const filtered = lastRuns.filter(r => matchesFilter(r, activeRunFilter)).slice(0, 15);

  if (!filtered.length) {
    const label = activeRunFilter === 'all' ? 'No recent workflow runs found.' : `No ${activeRunFilter} runs right now.`;
    container.innerHTML = renderStateCard('neutral', ICONS.inbox, 'Nothing to show', label);
    return;
  }

  container.innerHTML = filtered.map(run => {
    const statusBadge = getStatusBadge(run.status, run.conclusion);
    const timeAgo = formatTimeAgo(new Date(run.created_at));
    const duration = run.updated_at ? formatDuration(new Date(run.created_at), new Date(run.updated_at)) : '';
    const isActive = isRunActive(run);
    const isExpanded = openStepDetails.has(run.id);

    let progressBarHtml = '';
    if (isActive) {
      const percent = Math.min(100, Math.max(run.status === 'queued' ? 5 : 10, run.progress_percent || 0));
      const activeStepName = run.active_step || (run.status === 'queued' ? 'Waiting for GitHub runner…' : 'Building…');
      progressBarHtml = `
        <div class="progress-panel">
          <div class="progress-top">
            <div class="progress-step">
              <span class="status-dot dot-blue dot-pulse"></span>
              <span class="progress-step-name">${escapeHtml(activeStepName)}</span>
            </div>
            <span class="progress-pct">${percent}%</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${percent}%"></div>
          </div>
          <div class="progress-meta">
            <span>Step ${run.completed_steps || 0} of ${run.total_steps || '—'}</span>
            <span>Live tracking</span>
          </div>
        </div>`;
    }

    const totalSteps = run.total_steps || 0;
    const stepButtonText = totalSteps > 0 ? `Steps (${run.completed_steps || 0}/${totalSteps})` : 'Steps';
    const mainTitle = run.job_name || (run.display_title && run.display_title !== run.name ? run.display_title : `Run #${run.run_number}`);

    return `
      <article class="run-card ${isActive ? 'run-active' : ''}">
        <div class="run-head">
          <div class="run-title-block">
            <h3 class="run-title">${escapeHtml(mainTitle)}</h3>
            <div class="run-meta">
              <span class="run-num">#${escapeHtml(String(run.run_number))}</span>
              <span>${escapeHtml(run.name || 'Build Workflow')}</span>
            </div>
          </div>
          ${statusBadge}
        </div>

        ${progressBarHtml}
        ${renderDownloadCard(run)}

        ${isActive && canUserCancel ? `
          <button type="button" id="btn-cancel-${run.id}" data-action="cancel-run" data-run-id="${run.id}" data-run-number="${escapeHtml(String(run.run_number))}" class="btn-cancel">
            ${ICONS.stop}<span>Cancel Build</span>
          </button>` : ''}

        <div>
          <button type="button" data-action="toggle-steps" data-run-id="${run.id}" class="steps-toggle" aria-expanded="${isExpanded}">
            <span class="steps-toggle-left">${ICONS.list}<span>${stepButtonText}</span></span>
            <span id="step-arrow-${run.id}" class="chevron-icon ${isExpanded ? 'is-open' : ''}" style="display:inline-flex">
              <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
            </span>
          </button>
          <div id="step-details-${run.id}" class="steps-panel ${isExpanded ? '' : 'hidden'}">
            ${isExpanded ? renderCachedOrLoadingSteps(run.id) : ''}
          </div>
        </div>

        <div class="run-foot">
          <span class="run-time">${ICONS.clock}<span>${escapeHtml(timeAgo)}${duration ? ` &middot; ${escapeHtml(duration)}` : ''}</span></span>
          ${canUserViewGithub && run.html_url ? `
            <a href="${escapeHtml(run.html_url)}" target="_blank" rel="noopener noreferrer" class="github-link">
              <span>GitHub</span>${ICONS.external}
            </a>` : ''}
        </div>
      </article>`;
  }).join('');

  for (const runId of openStepDetails) {
    loadAndRenderStepDetails(runId);
  }
}

async function fetchActionRuns(silent = false) {
  const container = $('runs-list');
  const refreshIcon = $('refresh-runs-icon');
  if (silent && isFetchingRuns) return;

  if (!canUserViewRuns) {
    stopPollingRuns();
    $('runs-filter-bar')?.classList.add('hidden');
    container.innerHTML = renderStateCard(
      'warn',
      ICONS.lock,
      'Access Restricted',
      'Action runs are only visible to authorized users.',
      `ID: ${String(tg?.initDataUnsafe?.user?.id || 'Unknown')}`
    );
    return;
  }

  if (!silent && !lastRuns.length) {
    container.innerHTML = renderSkeletonRuns();
  }
  if (!silent && refreshIcon) refreshIcon.classList.add('spin');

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
          $('runs-filter-bar')?.classList.add('hidden');
          container.innerHTML = renderStateCard('warn', ICONS.lock, 'Session Expired', msg);
        }
        showToast(msg, true);
        return;
      }

      if (isAuthDenial) {
        stopPollingRuns();
        canUserViewRuns = false;
        $('tab-runs-btn').classList.add('hidden');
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

    lastRuns = Array.isArray(workflow_runs) ? workflow_runs : [];
    const activeRunsCount = lastRuns.filter(isRunActive).length;

    if (activeTab === 'runs' && activeRunsCount > 0) startPollingRuns();
    else stopPollingRuns();

    const badge = $('runs-badge');
    badge.textContent = activeRunsCount;
    badge.classList.toggle('hidden', activeRunsCount === 0);

    updateFilterCounts(lastRuns);
    renderRunsList();
  } catch (err) {
    if (!silent) {
      $('runs-filter-bar')?.classList.add('hidden');
      container.innerHTML = renderStateCard('error', ICONS.alertTriangle, 'Unable to load runs', err.message);
    }
  } finally {
    isFetchingRuns = false;
    if (refreshIcon) refreshIcon.classList.remove('spin');
  }
}

// =========================================================================
// Step Details & Actions
// =========================================================================

function renderCachedOrLoadingSteps(runId) {
  if (cachedRunDetails.has(runId)) return generateStepsListHtml(cachedRunDetails.get(runId));
  return `
    <div style="display:flex;align-items:center;justify-content:center;gap:7px;padding:10px 0;font-size:11.5px;color:var(--text-tertiary)">
      ${ICONS.spinner}<span>Loading steps…</span>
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
  if (arrowEl) arrowEl.classList.toggle('is-open', !isOpen);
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
      detailsEl.innerHTML = `<div style="padding:6px 8px;font-size:11px;color:var(--rose-text)">Failed to load steps: ${escapeHtml(err.message)}</div>`;
    }
  }
}

function generateStepsListHtml(data) {
  const steps = data.steps || [];
  if (!steps.length) {
    return '<div style="padding:8px;text-align:center;font-size:11px;color:var(--text-tertiary)">No step records available yet</div>';
  }

  return steps.map(step => {
    let icon = ICONS.clock;
    let iconColor = 'var(--text-tertiary)';
    let nameCls = '';
    let durationText = '';

    if (step.status === 'completed') {
      if (step.conclusion === 'success') {
        icon = ICONS.checkCircle;
        iconColor = 'var(--emerald-text)';
        nameCls = 'step-ok';
      } else if (step.conclusion === 'skipped') {
        icon = ICONS.skip;
        iconColor = 'var(--text-tertiary)';
        nameCls = 'step-skip';
      } else {
        icon = ICONS.xCircle;
        iconColor = 'var(--rose-text)';
        nameCls = 'step-fail';
      }
      if (step.started_at && step.completed_at) {
        durationText = formatDuration(new Date(step.started_at), new Date(step.completed_at));
      }
    } else if (step.status === 'in_progress') {
      icon = ICONS.spinner;
      iconColor = 'var(--accent-text)';
      nameCls = 'step-run';
      durationText = 'running';
    }

    return `
      <div class="step-row">
        <div class="step-left">
          <span class="step-icon" style="color:${iconColor}">${icon}</span>
          <span class="step-name ${nameCls}">${escapeHtml(step.name)}</span>
        </div>
        ${durationText ? `<span class="step-dur">${escapeHtml(durationText)}</span>` : ''}
      </div>`;
  }).join('');
}

function openExternalLink(url) {
  if (!url) return;
  haptic('light');
  if (tg?.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

async function copyDownloadLink(btn, url) {
  const ok = await copyToClipboard(url, 'Download link copied to clipboard');
  if (ok && btn) {
    btn.classList.add('is-copied');
    btn.innerHTML = `${ICONS.check}<span>Copied</span>`;
    setTimeout(() => {
      btn.classList.remove('is-copied');
      btn.innerHTML = `${ICONS.copy}<span>Copy</span>`;
    }, 1600);
  }
}

async function copyToClipboard(text, successMsg = 'Copied to clipboard') {
  if (!text) return false;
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
    showToast(successMsg);
    return true;
  } catch {
    showToast('Failed to copy to clipboard', true);
    return false;
  }
}

function confirmCancelRun(runId, runNumber) {
  haptic('medium');
  const msg = `Cancel Action Build #${runNumber}?`;
  if (tg && typeof tg.showConfirm === 'function') {
    tg.showConfirm(msg, (confirmed) => { if (confirmed) cancelWorkflowRun(runId, runNumber); });
  } else if (window.confirm(msg)) {
    cancelWorkflowRun(runId, runNumber);
  }
}

function resetCancelButton(btn) {
  if (!btn) return;
  btn.disabled = false;
  btn.innerHTML = `${ICONS.stop}<span>Cancel Build</span>`;
}

async function cancelWorkflowRun(runId, runNumber) {
  const btn = $(`btn-cancel-${runId}`);
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `${ICONS.spinner}<span>Cancelling…</span>`;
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
      showToast(`Cancellation requested for build #${runNumber}`);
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
    return '<span class="badge badge-queued"><span class="status-dot dot-amber"></span>Queued</span>';
  }
  if (status === 'in_progress') {
    return `<span class="badge badge-running">${ICONS.spinner}Building</span>`;
  }
  if (status === 'completed') {
    if (conclusion === 'success') {
      return '<span class="badge badge-success"><span class="status-dot dot-emerald"></span>Succeeded</span>';
    }
    if (conclusion === 'cancelled') {
      return '<span class="badge badge-cancelled"><span class="status-dot"></span>Cancelled</span>';
    }
    return `<span class="badge badge-failed"><span class="status-dot dot-rose"></span>${escapeHtml(conclusion ? conclusion.charAt(0).toUpperCase() + conclusion.slice(1) : 'Failed')}</span>`;
  }
  return `<span class="badge badge-cancelled">${escapeHtml(status)}</span>`;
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
  $('toast-icon').innerHTML = isError ? ICONS.xCircle : ICONS.checkCircle;
  toast.classList.toggle('is-error', isError);
  toast.classList.toggle('is-success', !isError);
  toast.classList.add('is-visible');

  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('is-visible'), 3400);
}

window.addEventListener('DOMContentLoaded', initApp);
