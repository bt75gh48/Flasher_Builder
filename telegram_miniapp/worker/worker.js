/**
 * Cloudflare Worker Backend for Flasher Builder Macan Telegram Mini App
 *
 * Required Secrets (wrangler secret put <NAME>):
 * - GITHUB_PAT: GitHub Personal Access Token (Actions read/write)
 * - TELEGRAM_BOT_TOKEN: Bot token from @BotFather
 *
 * Optional Environment Variables:
 * - GITHUB_REPO: "owner/repo" (default: "bt75gh48/Flasher_Builder")
 * - GITHUB_BRANCH: Target git branch (default: "main")
 * - OWNER_TELEGRAM_ID: Owner Telegram ID (default: "1593626807")
 * - ALLOWED_TELEGRAM_USER_IDS: Comma-separated authorized admin IDs
 * - ENABLE_PUBLIC_ACTION_RUNS: "true" to allow public build/runs access
 */

const DEFAULT_REPO = 'bt75gh48/Flasher_Builder';
const DEFAULT_OWNER_ID = '1593626807';
const OTA_API = 'https://roms.danielspringer.at/api/ota.php';
const NA_API = 'https://roms.danielspringer.at/api/na.php';
const MAX_CACHE_ENTRIES = 100;

const BUILDER_MAP = new Set([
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
  'Extract Files|Ace6T|CN',
]);

const DEFAULT_EXTRACT_FILES = 'framework.jar,framework-res.apk,oplus-framework-res.apk,services.jar,Settings.apk,SystemUI.apk';

const DEVICE_ALIAS = {
  'Oneplus 15R': '15R',
  'Oneplus Ace 6T': 'Ace6T',
};

const WORKFLOW_FILES = ['build_macan.yml', 'build_ace6t_odm.yml', 'extract_rom_files2.yml'];

const linkCache = new Map();
const completedRunJobCache = new Map();

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: getCorsHeaders() });
    }

    const { pathname } = new URL(request.url);
    const { method } = request;

    if (pathname === '/api/auth-status' && method === 'GET') return handleAuthStatus(request, env);
    if (pathname === '/api/catalog' && method === 'GET') return handleGetCatalog(request);
    if (pathname === '/api/trigger' && method === 'POST') return handleTrigger(request, env);
    if (pathname === '/api/runs' && method === 'GET') return handleGetRuns(request, env);
    if (pathname === '/api/run-details' && method === 'GET') return handleGetRunDetails(request, env);
    if (pathname === '/api/cancel-run' && method === 'POST') return handleCancelRun(request, env);
    if (pathname === '/api/telegram-webhook') {
      if (method === 'POST') return handleTelegramWebhook(request, env);
      if (method === 'GET') return jsonResponse({ status: 'ok', message: 'Telegram Webhook Endpoint' });
    }
    if (pathname === '/api/set-webhook') return handleSetWebhook(request, env);
    if (pathname === '/api/webhook-info') return handleGetWebhookInfo(env);
    if (pathname === '/api/health') return jsonResponse({ status: 'ok', time: new Date().toISOString() });

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not Found', { status: 404 });
  }
};

// ============================================================================
// Shared Helpers
// ============================================================================

function setBounded(map, key, value, max = MAX_CACHE_ENTRIES) {
  if (map.size >= max && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function isPublicAccessEnabled(env) {
  const val = String(env.ENABLE_PUBLIC_ACTION_RUNS || '').trim().toLowerCase();
  return val === 'true' || val === '1' || val === 'yes';
}

function getRepo(env) {
  return String(env.GITHUB_REPO || DEFAULT_REPO).trim();
}

function getGithubPat(env) {
  return String(env.GITHUB_PAT || '').trim();
}

function ghHeaders(env, extra = {}) {
  const pat = getGithubPat(env);
  return {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'FlasherBuilder-MiniApp/2.0',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(pat ? { 'Authorization': `Bearer ${pat}` } : {}),
    ...extra
  };
}

function authFailureResponse(auth) {
  return jsonResponse({
    error: auth.error || 'Unauthorized',
    code: auth.expired ? 'SESSION_EXPIRED' : 'AUTH_INVALID'
  }, 401);
}

function accessDeniedResponse(error) {
  return jsonResponse({ error, code: 'ACCESS_DENIED' }, 403);
}

function githubUpstreamErrorResponse(status, errText) {
  const mappedStatus = (status === 401 || status === 403 || status === 429) ? 502 : status;
  const hint = status === 401
    ? ' (GITHUB_PAT secret is invalid or expired — refresh it with `npx wrangler secret put GITHUB_PAT`)'
    : '';
  return jsonResponse({
    error: `GitHub API error (${status})${hint}: ${errText}`,
    code: 'GITHUB_API_ERROR',
    upstream_status: status
  }, mappedStatus);
}

async function assertRunAccess(repo, runId, headers, auth) {
  if (auth.canBuildOdmModule && auth.canExtractFiles) return null;
  const runResp = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}`, { headers });
  if (runResp.ok) {
    const runData = await runResp.json();
    const runPath = String(runData.path || '');
    if (!auth.canBuildOdmModule && runPath.endsWith('/build_ace6t_odm.yml')) {
      return accessDeniedResponse('Access denied: ODM Module runs are restricted to the Owner.');
    }
    if (!auth.canExtractFiles && runPath.endsWith('/extract_rom_files2.yml')) {
      return accessDeniedResponse('Access denied: Extract Files runs are restricted to the Owner.');
    }
  }
  return null;
}

function computeJobProgress(job, fallbackStatus, fallbackConclusion, completedLabel = 'Completed successfully') {
  const steps = (job.steps || []).map(s => ({
    number: s.number,
    name: s.name,
    status: s.status,
    conclusion: s.conclusion,
    started_at: s.started_at,
    completed_at: s.completed_at
  }));
  const totalSteps = steps.length;
  const completedSteps = steps.filter(s => s.status === 'completed').length;
  const inProg = steps.find(s => s.status === 'in_progress');

  let activeStep;
  if (inProg) {
    activeStep = inProg.name;
  } else if (fallbackStatus === 'completed') {
    activeStep = fallbackConclusion === 'success' ? completedLabel : `Completed with ${fallbackConclusion}`;
  } else {
    activeStep = 'Queued on GitHub runner...';
  }

  let progressPercent = 0;
  if (fallbackStatus === 'completed') {
    progressPercent = 100;
  } else if (totalSteps > 0) {
    const rawPercent = Math.round((completedSteps / totalSteps) * 100);
    progressPercent = inProg ? Math.min(95, Math.max(5, rawPercent + Math.round(50 / totalSteps))) : rawPercent;
  }

  return { steps, totalSteps, completedSteps, activeStep, progressPercent };
}

function formatUserLabel(user) {
  const fullName = [user?.first_name || '', user?.last_name || ''].filter(Boolean).join(' ').trim();
  const label = fullName ? escapeHtml(fullName) : (user?.username ? `@${escapeHtml(user.username)}` : 'User');
  const handle = user?.username ? ` (@${escapeHtml(user.username)})` : '';
  return { label, handle, id: user?.id || 'Unknown' };
}

async function notifyOwner(env, origin, htmlText) {
  const ownerId = getOwnerId(env);
  const botToken = env.TELEGRAM_BOT_TOKEN;
  if (!ownerId || !botToken) return;
  await sendTelegramApi(botToken, 'sendMessage', {
    chat_id: ownerId,
    text: htmlText,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[{ text: '📊 Open Mini App Monitor', web_app: { url: origin } }]]
    }
  }).catch(err => console.error('Failed to notify owner:', err));
}

function launchKeyboard(origin) {
  return { inline_keyboard: [[{ text: '🚀 Launch Flasher Builder', web_app: { url: origin } }]] };
}

// ============================================================================
// API Handlers
// ============================================================================

async function handleAuthStatus(request, env) {
  const auth = await authenticateTelegram(request, env);
  const whitelistConfigured = Boolean(
    (env.ALLOWED_TELEGRAM_USER_IDS && env.ALLOWED_TELEGRAM_USER_IDS.trim()) ||
    (env.OWNER_TELEGRAM_ID && env.OWNER_TELEGRAM_ID.trim())
  );
  const publicAccess = isPublicAccessEnabled(env);

  if (!auth.ok) {
    return jsonResponse({
      ok: false,
      user: null,
      whitelist_configured: whitelistConfigured,
      public_access: publicAccess,
      is_whitelisted: false,
      can_trigger: false,
      can_view_runs: false,
      can_cancel: false,
      can_view_github: false,
      is_owner: false,
      can_build_odm_module: false,
      can_extract_files: false,
      error: auth.error
    });
  }

  return jsonResponse({
    ok: true,
    user: auth.user || null,
    whitelist_configured: whitelistConfigured,
    public_access: publicAccess,
    is_whitelisted: auth.isWhitelisted,
    can_trigger: auth.canTrigger,
    can_view_runs: auth.canViewRuns,
    can_cancel: auth.canCancel,
    can_view_github: auth.canViewGithub,
    is_owner: auth.isOwner,
    can_build_odm_module: auth.canBuildOdmModule,
    can_extract_files: auth.canExtractFiles
  });
}

async function handleTrigger(request, env) {
  const auth = await authenticateTelegram(request, env);
  if (!auth.ok) return authFailureResponse(auth);
  if (!auth.canTrigger) return accessDeniedResponse('Access denied: Build triggering is restricted to authorized users.');

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  const {
    device, flasher_type, region, ota_version, ota_url,
    bloat_static_odm, upload_to, gofile_api_key, notify_telegram,
    check_security_patch, prerelease,
    target_files, partitions
  } = body;

  const devShort = DEVICE_ALIAS[device];
  if (!devShort) return jsonResponse({ error: `Unknown device: "${device}"` }, 400);

  const isExtractFiles = flasher_type === 'Extract Files';
  if (!isExtractFiles && !BUILDER_MAP.has(`${flasher_type}|${devShort}|${region}`)) {
    return jsonResponse({ error: `Unsupported builder combination: ${device} • ${flasher_type} • ${region}` }, 400);
  }
  if (isExtractFiles && !ota_url && !BUILDER_MAP.has(`${flasher_type}|${devShort}|${region}`)) {
    return jsonResponse({ error: `Unsupported catalog combination: ${device} • ${flasher_type} • ${region} (provide a direct OTA URL or pick a supported region)` }, 400);
  }

  const isOdmModule = flasher_type === 'ODM Module';
  if (isOdmModule && !auth.canBuildOdmModule) {
    return accessDeniedResponse('Access denied: ODM Module builds are restricted to the Owner.');
  }
  if (isExtractFiles && !auth.canExtractFiles) {
    return accessDeniedResponse('Access denied: Extract Files runs are restricted to the Owner.');
  }

  const pat = getGithubPat(env);
  if (!pat) return jsonResponse({ error: 'Server misconfiguration: GITHUB_PAT secret is missing' }, 500);

  const repo = getRepo(env);
  const branch = env.GITHUB_BRANCH || 'main';
  const workflowFile = isOdmModule
    ? 'build_ace6t_odm.yml'
    : (isExtractFiles ? 'extract_rom_files2.yml' : 'build_macan.yml');

  const inputs = isOdmModule
    ? {
        ota_version: ota_url ? '' : String(ota_version || 'latest').trim(),
        ota_url: String(ota_url || '').trim(),
        check_security_patch: check_security_patch !== false && check_security_patch !== 'false',
        prerelease: prerelease === true || prerelease === 'true'
      }
    : isExtractFiles
    ? {
        device: String(device),
        region: String(region),
        ota_version: ota_url ? '' : String(ota_version || 'latest').trim(),
        ota_url: String(ota_url || '').trim(),
        target_files: String(target_files || DEFAULT_EXTRACT_FILES).trim() || DEFAULT_EXTRACT_FILES,
        partitions: String(partitions || '').trim(),
        upload_to: String(upload_to === 'Artifact Only' ? 'Artifact Only' : 'Gofile'),
        notify_telegram: notify_telegram === true || notify_telegram === 'true',
        ...(gofile_api_key && gofile_api_key.trim() ? { gofile_api_key: gofile_api_key.trim() } : {})
      }
    : {
        device: String(device),
        flasher_type: String(flasher_type),
        region: String(region),
        ota_version: ota_url ? '' : String(ota_version || 'latest').trim(),
        ota_url: String(ota_url || '').trim(),
        bloat_static_odm: String(bloat_static_odm === '1' ? '1' : '0'),
        upload_to: String(upload_to === 'Artifact Only' ? 'Artifact Only' : 'Gofile'),
        notify_telegram: notify_telegram === true || notify_telegram === 'true',
        ...(gofile_api_key && gofile_api_key.trim() ? { gofile_api_key: gofile_api_key.trim() } : {})
      };

  const ghResp = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`, {
    method: 'POST',
    headers: ghHeaders(env, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ ref: branch, inputs })
  });

  if (!ghResp.ok) {
    return githubUpstreamErrorResponse(ghResp.status, await ghResp.text());
  }

  const u = formatUserLabel(auth.user);
  const title = isOwner(auth.user?.id, env)
    ? '🚀 <b>Build Action Dispatched (Owner)</b>'
    : '🔔 <b>New Build Action Dispatched by User</b>';
  const otaInfo = inputs.ota_url
    ? `🔗 <b>Custom OTA URL:</b> <code>${escapeHtml(inputs.ota_url)}</code>`
    : `📦 <b>OTA Version:</b> <code>${escapeHtml(inputs.ota_version || 'latest')}</code>`;
  const extraInfo = isOdmModule
    ? `🛡️ <b>Security Patch Check:</b> ${inputs.check_security_patch ? 'Enabled' : 'Disabled'}\n` +
      `🏷️ <b>Release Type:</b> ${inputs.prerelease ? 'Prerelease' : 'Latest / Stable'}\n` +
      `☁️ <b>Destination:</b> GitHub Release`
    : isExtractFiles
    ? `📂 <b>Files:</b> <code>${escapeHtml(inputs.target_files)}</code>\n` +
      (inputs.partitions ? `🗂️ <b>Partitions:</b> <code>${escapeHtml(inputs.partitions)}</code>\n` : '') +
      `☁️ <b>Destination:</b> ${escapeHtml(inputs.upload_to)}`
    : `🧩 <b>Static ODM:</b> ${inputs.bloat_static_odm === '1' ? 'Enabled' : 'Disabled'}\n` +
      `☁️ <b>Destination:</b> ${escapeHtml(inputs.upload_to)}`;

  await notifyOwner(
    env,
    new URL(request.url).origin,
    `${title}\n\n` +
    `👤 <b>Triggered By:</b> ${u.label}${u.handle}\n` +
    `🆔 <b>User ID:</b> <code>${u.id}</code>\n` +
    `📱 <b>Device:</b> <code>${escapeHtml(device)}</code>\n` +
    `⚡ <b>Flasher:</b> <code>${escapeHtml(flasher_type)}</code>\n` +
    `🌍 <b>Region:</b> <code>${escapeHtml(region)}</code>\n` +
    `${otaInfo}\n${extraInfo}\n` +
    `⏰ <b>Time:</b> ${new Date().toUTCString()}`
  );

  return jsonResponse({
    ok: true,
    message: 'Build workflow triggered successfully',
    repo,
    branch,
    user: auth.user?.username || auth.user?.id
  });
}

async function handleCancelRun(request, env) {
  const auth = await authenticateTelegram(request, env);
  if (!auth.ok) return authFailureResponse(auth);
  if (!auth.canCancel && !auth.canTrigger) {
    return accessDeniedResponse('Access denied: You do not have permission to cancel builds.');
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  const runId = body.run_id || body.runId;
  if (!runId || !/^\d+$/.test(String(runId))) {
    return jsonResponse({ error: 'Invalid or missing run_id parameter' }, 400);
  }

  if (!getGithubPat(env)) {
    return jsonResponse({ error: 'GitHub PAT is not configured on the server' }, 500);
  }

  const repo = getRepo(env);
  const headers = ghHeaders(env);

  try {
    const denied = await assertRunAccess(repo, runId, headers, auth);
    if (denied) return denied;

    const ghResp = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}/cancel`, {
      method: 'POST',
      headers
    });

    if (ghResp.status === 202) {
      const u = formatUserLabel(auth.user);
      const title = isOwner(auth.user?.id, env)
        ? '🛑 <b>Build Run Canceled (Owner)</b>'
        : '⚠️ <b>Build Run Canceled by User</b>';

      await notifyOwner(
        env,
        new URL(request.url).origin,
        `${title}\n\n` +
        `👤 <b>Canceled By:</b> ${u.label}${u.handle}\n` +
        `🆔 <b>User ID:</b> <code>${u.id}</code>\n` +
        `🔢 <b>Workflow Run:</b> <code>#${escapeHtml(runId)}</code>\n` +
        `⏰ <b>Time:</b> ${new Date().toUTCString()}`
      );

      return jsonResponse({ ok: true, message: `Cancellation requested for build run #${runId}.`, run_id: runId });
    }

    if (ghResp.status === 409) {
      return jsonResponse({ error: 'Run cannot be cancelled (it may have already completed or been cancelled).' }, 409);
    }

    return githubUpstreamErrorResponse(ghResp.status, await ghResp.text());
  } catch (err) {
    return jsonResponse({ error: `Failed to communicate with GitHub API: ${err.message}` }, 502);
  }
}

async function handleGetRuns(request, env) {
  const auth = await authenticateTelegram(request, env);
  if (!auth.ok) return authFailureResponse(auth);
  if (!auth.canViewRuns) return accessDeniedResponse('Access denied: Action runs are restricted to authorized Telegram users.');

  const repo = getRepo(env);
  const headers = ghHeaders(env);
  const workflows = [
    'build_macan.yml',
    ...(auth.canBuildOdmModule ? ['build_ace6t_odm.yml'] : []),
    ...(auth.canExtractFiles ? ['extract_rom_files2.yml'] : []),
  ];

  const responses = await Promise.all(
    workflows.map(wf => fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/runs?per_page=10`, { headers }))
  );

  if (!responses[0].ok) {
    return githubUpstreamErrorResponse(responses[0].status, await responses[0].text());
  }

  const mergedRuns = [];
  let totalCount = 0;
  for (const resp of responses) {
    if (!resp.ok) continue;
    const wfData = await resp.json();
    totalCount += Number(wfData.total_count || 0);
    if (Array.isArray(wfData.workflow_runs)) mergedRuns.push(...wfData.workflow_runs);
  }
  mergedRuns.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const rawRuns = mergedRuns.slice(0, 12);

  const enrichedRuns = await Promise.all(
    rawRuns.map(async (r, index) => {
      const runItem = {
        id: r.id,
        name: r.name,
        display_title: r.display_title,
        run_number: r.run_number,
        status: r.status,
        conclusion: r.conclusion,
        html_url: auth.canViewGithub ? r.html_url : null,
        created_at: r.created_at,
        updated_at: r.updated_at,
        job_id: null,
        job_name: null,
        active_step: null,
        completed_steps: 0,
        total_steps: 0,
        progress_percent: r.status === 'completed' ? 100 : 0,
        gofile_url: null,
        release_url: null,
        release_download_url: null
      };

      if (r.status === 'in_progress' || r.status === 'queued' || index < 5) {
        if (r.status === 'completed' && completedRunJobCache.has(r.id)) {
          const cached = completedRunJobCache.get(r.id);
          return {
            ...runItem,
            ...cached,
            release_url: auth.canViewGithub ? cached.release_url : null
          };
        }

        try {
          const jResp = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${r.id}/jobs`, { headers });
          if (jResp.ok) {
            const job = (await jResp.json()).jobs?.[0];
            if (job) {
              const progress = computeJobProgress(job, r.status, r.conclusion);
              const links = job.id
                ? await fetchDownloadLinksForJob(repo, job.id, headers)
                : { gofile_url: null, release_url: null, release_download_url: null };

              const summary = {
                job_id: job.id,
                job_name: job.name || null,
                total_steps: progress.totalSteps,
                completed_steps: progress.completedSteps,
                active_step: progress.activeStep,
                progress_percent: progress.progressPercent,
                gofile_url: links.gofile_url,
                release_url: links.release_url,
                release_download_url: links.release_download_url
              };

              if (r.status === 'completed') setBounded(completedRunJobCache, r.id, summary);
              return {
                ...runItem,
                ...summary,
                release_url: auth.canViewGithub ? summary.release_url : null
              };
            }
          }
        } catch (_) {}
      }

      return runItem;
    })
  );

  return jsonResponse({
    total_count: totalCount,
    can_view_github: auth.canViewGithub,
    can_cancel: auth.canCancel,
    workflow_runs: enrichedRuns
  });
}

async function handleGetRunDetails(request, env) {
  const auth = await authenticateTelegram(request, env);
  if (!auth.ok) return authFailureResponse(auth);
  if (!auth.canViewRuns) return accessDeniedResponse('Access denied: Action runs are restricted to authorized users.');

  const runId = new URL(request.url).searchParams.get('run_id');
  if (!runId || !/^\d+$/.test(runId)) {
    return jsonResponse({ error: 'Invalid or missing run_id parameter' }, 400);
  }

  const repo = getRepo(env);
  const headers = ghHeaders(env);

  try {
    const denied = await assertRunAccess(repo, runId, headers, auth);
    if (denied) return denied;

    const jobsResp = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs`, { headers });
    if (!jobsResp.ok) return githubUpstreamErrorResponse(jobsResp.status, await jobsResp.text());

    const job = (await jobsResp.json()).jobs?.[0];
    if (!job) {
      return jsonResponse({
        ok: true,
        can_view_github: auth.canViewGithub,
        run_id: runId,
        status: 'queued',
        conclusion: null,
        steps: [],
        active_step: 'Waiting for GitHub runner...',
        progress_percent: 0,
        gofile_url: null
      });
    }

    const progress = computeJobProgress(job, job.status, job.conclusion);
    const links = job.id
      ? await fetchDownloadLinksForJob(repo, job.id, headers)
      : { gofile_url: null, release_url: null, release_download_url: null };

    return jsonResponse({
      ok: true,
      can_view_github: auth.canViewGithub,
      run_id: runId,
      job_id: job.id,
      job_name: job.name,
      status: job.status,
      conclusion: job.conclusion,
      steps: progress.steps,
      total_steps: progress.totalSteps,
      completed_steps: progress.completedSteps,
      active_step: progress.activeStep,
      progress_percent: progress.progressPercent,
      gofile_url: links.gofile_url,
      release_url: auth.canViewGithub ? links.release_url : null,
      release_download_url: links.release_download_url,
      started_at: job.started_at,
      completed_at: job.completed_at
    });
  } catch (err) {
    return jsonResponse({ error: `Failed to fetch run details: ${err.message}` }, 500);
  }
}

async function fetchDownloadLinksForJob(repo, jobId, headers) {
  if (linkCache.has(jobId)) return linkCache.get(jobId);

  const links = { gofile_url: null, release_url: null, release_download_url: null };
  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/check-runs/${jobId}/annotations`, { headers });
    if (resp.ok) {
      const annotations = await resp.json();
      if (Array.isArray(annotations)) {
        for (const ann of annotations) {
          const msg = (ann.message || '').trim();
          if (!msg) continue;
          if (ann.title === 'gofile_download_url') links.gofile_url = msg;
          else if (ann.title === 'release_url') links.release_url = msg;
          else if (ann.title === 'release_download_url') links.release_download_url = msg;
          else if (!links.gofile_url) {
            const match = msg.match(/https:\/\/gofile\.io\/d\/[a-zA-Z0-9_-]+/);
            if (match) links.gofile_url = match[0];
          }
        }
        if (links.gofile_url || links.release_url || links.release_download_url) {
          setBounded(linkCache, jobId, links);
        }
      }
    }
  } catch (err) {
    console.warn('Error querying annotations for download links:', err);
  }

  return links;
}

async function handleGetCatalog(request) {
  const isNa = new URL(request.url).searchParams.get('na');
  const targetUrl = (isNa === '1' || isNa === 'true') ? NA_API : OTA_API;

  try {
    const resp = await fetch(targetUrl, {
      headers: { 'User-Agent': 'FlasherBuilder/1.0', 'Accept': 'application/json' },
      cf: { cacheTtl: 900, cacheEverything: true }
    });
    if (!resp.ok) {
      return jsonResponse({ error: `OTA catalog service returned HTTP ${resp.status}` }, resp.status);
    }
    const data = await resp.json();
    return jsonResponse(data, 200, { 'Cache-Control': 'public, max-age=900, s-maxage=900' });
  } catch (err) {
    return jsonResponse({ error: `Could not reach OTA catalog service: ${err.message}` }, 502);
  }
}

// ============================================================================
// Auth & KV Storage
// ============================================================================

function getOwnerId(env) {
  return String(env.OWNER_TELEGRAM_ID || DEFAULT_OWNER_ID).trim();
}

function isOwner(userId, env) {
  const uid = String(userId || '').trim();
  const ownerId = getOwnerId(env);
  return Boolean(uid && ownerId && uid === ownerId);
}

function getAdminIds(env) {
  const owner = getOwnerId(env);
  const ids = String(env.ALLOWED_TELEGRAM_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (owner && !ids.includes(owner)) ids.push(owner);
  return ids;
}

function isOwnerOrAdmin(userId, env) {
  const uid = String(userId || '').trim();
  return Boolean(uid && getAdminIds(env).includes(uid));
}

async function isUserAuthorized(userId, env) {
  const uid = String(userId || '').trim();
  if (!uid) return false;
  if (isOwnerOrAdmin(uid, env)) return true;

  if (env.AUTH_KV) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return Boolean(await env.AUTH_KV.get(`user:${uid}`));
      } catch (err) {
        console.warn(`KV read error (attempt ${attempt + 1}):`, err);
      }
    }
  }
  return false;
}

async function saveAuthorizedUser(userObj, env, approvedBy = 'admin') {
  const uid = String(userObj.id || userObj.userId || '').trim();
  if (!uid || !env.AUTH_KV) return false;

  const data = {
    id: uid,
    username: userObj.username || '',
    first_name: userObj.first_name || '',
    last_name: userObj.last_name || '',
    approved_by: String(approvedBy),
    approved_at: new Date().toISOString()
  };

  try {
    await env.AUTH_KV.put(`user:${uid}`, JSON.stringify(data));
    await env.AUTH_KV.delete(`pending:${uid}`).catch(() => {});
    return true;
  } catch (err) {
    console.error('KV write error:', err);
    return false;
  }
}

async function revokeAuthorizedUser(userId, env) {
  const uid = String(userId || '').trim();
  if (!uid || !env.AUTH_KV) return false;

  try {
    await env.AUTH_KV.delete(`user:${uid}`);
    return true;
  } catch (err) {
    console.error('KV delete error:', err);
    return false;
  }
}

async function listAllAuthorizedUsers(env) {
  const list = [];
  if (!env.AUTH_KV) return list;

  try {
    const keysRes = await env.AUTH_KV.list({ prefix: 'user:' });
    for (const k of keysRes?.keys || []) {
      const val = await env.AUTH_KV.get(k.name);
      if (!val) continue;
      try { list.push(JSON.parse(val)); } catch (_) {}
    }
  } catch (err) {
    console.warn('KV list error:', err);
  }
  return list;
}

async function checkUserPermissions(user, env, devMode = false) {
  const publicAccess = isPublicAccessEnabled(env);
  const userId = String(user?.id || '');
  const isWhitelisted = devMode ? true : (userId ? await isUserAuthorized(userId, env) : false);
  const canAccess = isWhitelisted || publicAccess;
  const isOwnerUser = devMode ? true : isOwner(userId, env);

  return {
    isWhitelisted,
    canTrigger: canAccess,
    canViewRuns: canAccess,
    canCancel: canAccess,
    canViewGithub: isOwnerUser,
    isOwner: isOwnerUser,
    canBuildOdmModule: isOwnerUser,
    canExtractFiles: isOwnerUser,
    publicAccess
  };
}

async function authenticateTelegram(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  const initData = authHeader.startsWith('tma ') ? authHeader.slice(4).trim() : '';

  if (!env.TELEGRAM_BOT_TOKEN) {
    const devUser = { id: 999999999, first_name: 'DevAdmin', username: 'devadmin' };
    return { ok: true, devMode: true, user: devUser, ...(await checkUserPermissions(devUser, env, true)) };
  }

  if (!initData) {
    if (isPublicAccessEnabled(env)) {
      const webUser = { id: 'web_visitor', first_name: 'Web Visitor', username: 'guest' };
      return { ok: true, user: webUser, isWebGuest: true, ...(await checkUserPermissions(webUser, env, false)) };
    }
    return { ok: false, error: 'Access restricted: Direct web access is disabled. Please launch this app via the Telegram Bot.' };
  }

  const verification = await verifyTelegramWebAppData(initData, env.TELEGRAM_BOT_TOKEN);
  if (!verification.valid) {
    return { ok: false, expired: Boolean(verification.expired), error: `Unauthorized: ${verification.reason}` };
  }

  return { ok: true, user: verification.user, ...(await checkUserPermissions(verification.user, env, false)) };
}

async function verifyTelegramWebAppData(telegramInitData, botToken) {
  try {
    const params = new URLSearchParams(telegramInitData);
    const hash = (params.get('hash') || '').toLowerCase();
    if (!hash) return { valid: false, reason: 'Missing hash parameter' };

    const authDate = parseInt(params.get('auth_date') || '0', 10);
    const now = Math.floor(Date.now() / 1000);
    if (authDate > 0 && now - authDate > 86400) {
      return { valid: false, expired: true, reason: 'Session expired (older than 24 hours)' };
    }

    params.delete('hash');
    const dataCheckString = Array.from(params.keys()).sort().map(k => `${k}=${params.get(k)}`).join('\n');

    const encoder = new TextEncoder();
    const keyMat = await crypto.subtle.importKey('raw', encoder.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const secretBuf = await crypto.subtle.sign('HMAC', keyMat, encoder.encode(botToken));
    const secretKey = await crypto.subtle.importKey('raw', secretBuf, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('HMAC', secretKey, encoder.encode(dataCheckString));

    const calculatedHash = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
    if (calculatedHash !== hash) {
      return { valid: false, reason: 'HMAC signature verification failed' };
    }

    let user = null;
    const userStr = params.get('user');
    if (userStr) {
      try { user = JSON.parse(userStr); } catch (_) {}
    }
    return { valid: true, user };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

// ============================================================================
// Telegram Bot Webhook
// ============================================================================

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function sendTelegramApi(token, method, payload) {
  if (!token) return { ok: false, error: 'No Telegram bot token configured' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  } catch (err) {
    console.error(`Telegram API error (${method}):`, err);
    return { ok: false, error: err.message };
  }
}

async function handleTelegramWebhook(request, env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return jsonResponse({ error: 'TELEGRAM_BOT_TOKEN not configured' }, 500);

  let update;
  try { update = await request.json(); } catch { return jsonResponse({ error: 'Invalid JSON body' }, 400); }

  const origin = new URL(request.url).origin;
  try {
    if (update.message) await handleWebhookMessage(update.message, env, token, origin);
    else if (update.callback_query) await handleWebhookCallbackQuery(update.callback_query, env, token, origin);
  } catch (err) {
    console.error('Webhook processing error:', err);
  }
  return jsonResponse({ ok: true });
}

async function handleWebhookMessage(message, env, token, origin) {
  const chatId = message.chat?.id;
  const from = message.from;
  const text = (message.text || '').trim();
  if (!chatId || !from) return;

  const userId = String(from.id);

  if (text.startsWith('/start')) {
    const isAuthorized = await isUserAuthorized(userId, env);
    const reply = isAuthorized
      ? {
          text:
            `⚡ <b>Flasher Builder-Macan</b>\n\n` +
            `Welcome back, <b>${escapeHtml(from.first_name || from.username || 'User')}</b>!\n` +
            `Your account is authorized and ready to build.\n\n` +
            `🆔 <b>Telegram ID:</b> <code>${userId}</code>\n` +
            `✅ <b>Status:</b> Authorized\n\n` +
            `Tap below to launch the Flasher Builder Mini App:`,
          reply_markup: {
            inline_keyboard: [
              [{ text: '🚀 Launch Flasher Builder', web_app: { url: origin } }],
              [{ text: '🔄 Check Status', callback_data: `check_status:${userId}` }]
            ]
          }
        }
      : {
          text:
            `🔒 <b>Authorization Required</b>\n\n` +
            `Welcome to <b>Flasher Builder Macan</b>.\n` +
            `This bot requires administrator authorization before you can trigger builds.\n\n` +
            `👤 <b>Name:</b> ${escapeHtml(from.first_name || 'User')}${from.username ? ` (@${escapeHtml(from.username)})` : ''}\n` +
            `🆔 <b>Your Telegram ID:</b> <code>${userId}</code>\n` +
            `⚠️ <b>Status:</b> Not Authorized\n\n` +
            `Tap <b>Request Authorization</b> below to send an access request to the administrator.`,
          reply_markup: {
            inline_keyboard: [
              [{ text: '📩 Request Authorization', callback_data: `req_auth:${userId}` }],
              [{ text: '🔄 Check Status', callback_data: `check_status:${userId}` }]
            ]
          }
        };

    await sendTelegramApi(token, 'sendMessage', { chat_id: chatId, parse_mode: 'HTML', ...reply });
    return;
  }

  if (isOwnerOrAdmin(userId, env)) {
    if (text === '/whitelist') return sendAdminWhitelist(chatId, env, token);

    if (text.startsWith('/auth ')) {
      const targetId = text.replace('/auth', '').trim();
      if (!/^\d+$/.test(targetId)) {
        await sendTelegramApi(token, 'sendMessage', {
          chat_id: chatId,
          text: '❌ Invalid user ID. Usage: <code>/auth &lt;TELEGRAM_USER_ID&gt;</code>',
          parse_mode: 'HTML'
        });
        return;
      }

      const saved = await saveAuthorizedUser({ id: targetId, first_name: 'Manual Auth', username: '' }, env, userId);
      if (!saved) {
        await sendTelegramApi(token, 'sendMessage', {
          chat_id: chatId,
          text: '❌ Failed to save authorization (AUTH_KV missing or write error).',
          parse_mode: 'HTML'
        });
        return;
      }

      await sendTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `✅ <b>User Authorized</b>\nID: <code>${targetId}</code> has been approved.`,
        parse_mode: 'HTML'
      });
      await sendTelegramApi(token, 'sendMessage', {
        chat_id: targetId,
        text: `🎉 <b>Access Granted!</b>\nAn administrator has authorized your account.\nYou can now launch Flasher Builder:`,
        parse_mode: 'HTML',
        reply_markup: launchKeyboard(origin)
      }).catch(() => {});
      return;
    }

    if (text.startsWith('/revoke ')) {
      const targetId = text.replace('/revoke', '').trim();
      if (!/^\d+$/.test(targetId)) {
        await sendTelegramApi(token, 'sendMessage', {
          chat_id: chatId,
          text: '❌ Invalid user ID. Usage: <code>/revoke &lt;TELEGRAM_USER_ID&gt;</code>',
          parse_mode: 'HTML'
        });
        return;
      }

      await revokeAuthorizedUser(targetId, env);
      await sendTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🗑 <b>User Revoked</b>\nID: <code>${targetId}</code> authorization has been removed.`,
        parse_mode: 'HTML'
      });
      await sendTelegramApi(token, 'sendMessage', {
        chat_id: targetId,
        text: `⚠️ <b>Authorization Revoked</b>\nYour access to Flasher Builder has been revoked by an administrator.`,
        parse_mode: 'HTML'
      }).catch(() => {});
      return;
    }

    if (text === '/help') {
      await sendTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text:
          `🛠 <b>Admin Commands:</b>\n\n` +
          `• <code>/whitelist</code> - View all authorized users & admins\n` +
          `• <code>/auth &lt;id&gt;</code> - Manually authorize a user ID\n` +
          `• <code>/revoke &lt;id&gt;</code> - Revoke a user ID\n` +
          `• <code>/start</code> - Check bot status & open Mini App`,
        parse_mode: 'HTML'
      });
      return;
    }
  } else if (text.startsWith('/')) {
    await sendTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: `ℹ️ Send /start to check your authorization status or open the Mini App.`,
      parse_mode: 'HTML'
    });
  }
}

async function handleWebhookCallbackQuery(callbackQuery, env, token, origin) {
  const queryId = callbackQuery.id;
  const from = callbackQuery.from;
  const data = callbackQuery.data || '';
  const chatId = callbackQuery.message?.chat?.id;
  const messageId = callbackQuery.message?.message_id;
  const senderId = String(from.id);

  if (data.startsWith('req_auth:')) {
    if (await isUserAuthorized(senderId, env)) {
      await sendTelegramApi(token, 'answerCallbackQuery', { callback_query_id: queryId, text: '✅ You are already authorized!' });
      if (chatId && messageId) {
        await sendTelegramApi(token, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: `🎉 <b>You are Authorized!</b>\n\nYou can launch Flasher Builder right now:`,
          parse_mode: 'HTML',
          reply_markup: launchKeyboard(origin)
        });
      }
      return;
    }

    if (env.AUTH_KV) {
      await env.AUTH_KV.put(`pending:${senderId}`, JSON.stringify({
        id: senderId,
        first_name: from.first_name || '',
        last_name: from.last_name || '',
        username: from.username || '',
        requested_at: new Date().toISOString()
      })).catch(err => console.warn('KV pending save error:', err));
    }

    const u = formatUserLabel(from);
    const ownerNotice =
      `🔔 <b>Authorization Request</b>\n\n` +
      `A user is requesting access to Flasher Builder:\n\n` +
      `👤 <b>User:</b> ${u.label}${u.handle}\n` +
      `🆔 <b>User ID:</b> <code>${senderId}</code>\n` +
      `⏰ <b>Requested:</b> ${new Date().toUTCString()}\n\n` +
      `Choose an action:`;

    const adminKeyboard = {
      inline_keyboard: [[
        { text: '✅ Authorize', callback_data: `auth_appr:${senderId}` },
        { text: '❌ Reject', callback_data: `auth_rejc:${senderId}` }
      ]]
    };

    for (const aId of getAdminIds(env)) {
      await sendTelegramApi(token, 'sendMessage', {
        chat_id: aId, text: ownerNotice, parse_mode: 'HTML', reply_markup: adminKeyboard
      }).catch(err => console.error(`Failed sending request to admin ${aId}:`, err));
    }

    await sendTelegramApi(token, 'answerCallbackQuery', { callback_query_id: queryId, text: '📨 Request forwarded to owner!' });
    if (chatId && messageId) {
      await sendTelegramApi(token, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text:
          `⏳ <b>Authorization Request Sent</b>\n\n` +
          `Your access request has been sent to the administrator.\n` +
          `🆔 <b>Your ID:</b> <code>${senderId}</code>\n\n` +
          `You will receive a notification as soon as it is approved.`,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '🔄 Check Status', callback_data: `check_status:${senderId}` }]] }
      });
    }
    return;
  }

  if (data.startsWith('auth_appr:')) {
    if (!isOwnerOrAdmin(senderId, env)) {
      await sendTelegramApi(token, 'answerCallbackQuery', {
        callback_query_id: queryId, text: '❌ Access Denied: Only administrators can approve requests.', show_alert: true
      });
      return;
    }

    const targetUserId = data.split(':')[1];
    let userDetails = { id: targetUserId };
    if (env.AUTH_KV) {
      try {
        const raw = await env.AUTH_KV.get(`pending:${targetUserId}`);
        if (raw) userDetails = JSON.parse(raw);
      } catch (err) {
        console.warn('KV pending get error:', err);
      }
    }

    const saved = await saveAuthorizedUser(userDetails, env, senderId);
    if (!saved) {
      await sendTelegramApi(token, 'answerCallbackQuery', {
        callback_query_id: queryId, text: '❌ Failed to save user in AUTH_KV.', show_alert: true
      });
      return;
    }

    await sendTelegramApi(token, 'answerCallbackQuery', { callback_query_id: queryId, text: `✅ User ${targetUserId} approved!` });

    if (chatId && messageId) {
      const uDisplay = userDetails.first_name ? `${escapeHtml(userDetails.first_name)} ` : '';
      const uName = userDetails.username ? `(@${escapeHtml(userDetails.username)}) ` : '';
      await sendTelegramApi(token, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text:
          `✅ <b>User Authorized!</b>\n\n` +
          `👤 <b>User:</b> ${uDisplay}${uName}\n` +
          `🆔 <b>User ID:</b> <code>${targetUserId}</code>\n` +
          `👑 <b>Approved By:</b> ${escapeHtml(from.first_name || 'Admin')} (<code>${senderId}</code>)\n` +
          `⏰ <b>Date:</b> ${new Date().toUTCString()}`,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '🗑 Revoke Access', callback_data: `auth_rejc:${targetUserId}` }]] }
      });
    }

    await sendTelegramApi(token, 'sendMessage', {
      chat_id: targetUserId,
      text:
        `🎉 <b>Access Granted!</b>\n\n` +
        `Your authorization request has been approved by the administrator.\n` +
        `You can now launch Flasher Builder and start builds!`,
      parse_mode: 'HTML',
      reply_markup: launchKeyboard(origin)
    }).catch(err => console.warn(`Could not notify approved user ${targetUserId}:`, err));
    return;
  }

  if (data.startsWith('auth_rejc:')) {
    if (!isOwnerOrAdmin(senderId, env)) {
      await sendTelegramApi(token, 'answerCallbackQuery', {
        callback_query_id: queryId, text: '❌ Access Denied: Only administrators can reject/revoke.', show_alert: true
      });
      return;
    }

    const targetUserId = data.split(':')[1];
    await revokeAuthorizedUser(targetUserId, env);
    await sendTelegramApi(token, 'answerCallbackQuery', { callback_query_id: queryId, text: `User ${targetUserId} rejected/revoked.` });

    if (chatId && messageId) {
      await sendTelegramApi(token, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text:
          `❌ <b>Authorization Rejected / Revoked</b>\n\n` +
          `🆔 <b>User ID:</b> <code>${targetUserId}</code>\n` +
          `👮 <b>Action By:</b> ${escapeHtml(from.first_name || 'Admin')} (<code>${senderId}</code>)\n` +
          `⏰ <b>Date:</b> ${new Date().toUTCString()}`,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '✅ Re-Authorize', callback_data: `auth_appr:${targetUserId}` }]] }
      });
    }

    await sendTelegramApi(token, 'sendMessage', {
      chat_id: targetUserId,
      text: `❌ <b>Access Denied</b>\n\nYour authorization request was rejected or revoked by the administrator.`,
      parse_mode: 'HTML'
    }).catch(() => {});
    return;
  }

  if (data.startsWith('check_status:')) {
    if (await isUserAuthorized(senderId, env)) {
      await sendTelegramApi(token, 'answerCallbackQuery', { callback_query_id: queryId, text: '✅ You are authorized!' });
      if (chatId && messageId) {
        await sendTelegramApi(token, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text:
            `⚡ <b>Access Approved!</b>\n\n` +
            `Your account (ID: <code>${senderId}</code>) is authorized.\n` +
            `Tap the button below to launch the Mini App:`,
          parse_mode: 'HTML',
          reply_markup: launchKeyboard(origin)
        });
      }
    } else {
      await sendTelegramApi(token, 'answerCallbackQuery', {
        callback_query_id: queryId, text: '⏳ Still pending or not authorized.', show_alert: true
      });
    }
  }
}

async function sendAdminWhitelist(chatId, env, token) {
  const adminIds = getAdminIds(env);
  const authorizedUsers = await listAllAuthorizedUsers(env);

  let text = `📋 <b>Authorized Users & Admins</b>\n\n👑 <b>Administrators:</b>\n`;
  for (const aId of adminIds) text += ` • <code>${aId}</code>\n`;

  text += `\n👥 <b>Approved Users (${authorizedUsers.length}):</b>\n`;
  if (authorizedUsers.length === 0) {
    text += ` <i>No additional users authorized yet.</i>\n`;
  } else {
    for (const u of authorizedUsers) {
      const uName = u.username ? ` (@${escapeHtml(u.username)})` : '';
      const fName = u.first_name ? `${escapeHtml(u.first_name)} ` : '';
      text += ` • <code>${escapeHtml(u.id)}</code> - ${fName}${uName}(by ${escapeHtml(u.approved_by || 'admin')})\n`;
    }
  }
  text += `\n<i>Commands: /auth &lt;id&gt; | /revoke &lt;id&gt;</i>`;

  await sendTelegramApi(token, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
}

async function handleSetWebhook(request, env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return jsonResponse({ error: 'TELEGRAM_BOT_TOKEN secret is missing' }, 500);

  const webhookUrl = `${new URL(request.url).origin}/api/telegram-webhook`;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl, drop_pending_updates: true, allowed_updates: ['message', 'callback_query'] })
    });
    return jsonResponse({ registered_url: webhookUrl, telegram_response: await resp.json() });
  } catch (err) {
    return jsonResponse({ error: `Failed to set webhook: ${err.message}` }, 500);
  }
}

async function handleGetWebhookInfo(env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return jsonResponse({ error: 'TELEGRAM_BOT_TOKEN secret is missing' }, 500);

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
    return jsonResponse(await resp.json());
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...getCorsHeaders(), ...extraHeaders }
  });
}

function getCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };
}
