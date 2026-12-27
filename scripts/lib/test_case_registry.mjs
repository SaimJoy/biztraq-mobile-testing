/**
 * BizTRAQ Test Case Registry — Load, search (ID / alias / keyword), update status,
 * and render the unified TEST_CASES.md file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');
export const DEFAULT_REGISTRY_PATH = path.resolve(__dirname, '..', 'registry', 'test_cases.json');
export const DEFAULT_CATALOG_MD_PATH = path.resolve(REPO_ROOT, 'TEST_CASES.md');
export const DEFAULT_FAILED_REPORTS_PATH = path.resolve(REPO_ROOT, 'FAILED_REPORTS.md');
export const DEFAULT_OVERRIDES_DIR = path.resolve(__dirname, '..', 'registry', 'overrides');

export function normalizeStatus(status) {
  const s = String(status || 'PENDING').trim().toUpperCase();
  if (s === 'PASS' || s === 'PASSED') return 'PASSED';
  if (s === 'FAIL' || s === 'FAILED' || s === 'PARTIAL') return 'FAILED';
  if (s === 'SKIP' || s === 'SKIPPED') return 'PENDING';
  if (s === 'BLOCKED') return 'PENDING';
  return 'PENDING';
}

const TYPO_CANONICAL_PAIRS = [
  [/\bopearations?\b/g, 'operations'],
  [/\bmanagment\b/g, 'management'],
  [/\bgovernace\b/g, 'governance'],
  [/\bassests?\b/g, 'asset'],
  [/\bassets\b/g, 'asset'],
];

/**
 * Normalizes labels & user queries so casing, punctuation, `&`/`and`, and known
 * app UI label typos ("Store Opearations", "IT Assest", etc.) all match smoothly.
 */
export function normalizeQuery(str) {
  let s = String(str || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[›>/\\_-]+/g, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [re, replacement] of TYPO_CANONICAL_PAIRS) {
    s = s.replace(re, replacement);
  }
  return s.replace(/\s+/g, ' ').trim();
}

export function tokenize(str) {
  const norm = normalizeQuery(str);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

export function loadRegistry(registryPath = DEFAULT_REGISTRY_PATH) {
  if (!fs.existsSync(registryPath)) {
    throw new Error(
      `Test case registry not found: ${registryPath}. Run "node scripts/generate_test_cases.mjs" first.`,
    );
  }
  return JSON.parse(fs.readFileSync(registryPath, 'utf8'));
}

export function saveRegistry(registry, registryPath = DEFAULT_REGISTRY_PATH) {
  fs.mkdirSync(path.dirname(registryPath), { recursive: true });
  registry.updatedAt = new Date().toISOString();
  fs.writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  return registryPath;
}

export function filterTestCases(testCases, { client, module: moduleFilter, status } = {}) {
  let list = Array.isArray(testCases) ? testCases : [];
  if (client) {
    const c = String(client).trim().toLowerCase();
    list = list.filter(tc => String(tc.client).toLowerCase() === c);
  }
  if (moduleFilter) {
    const modNorm = normalizeQuery(moduleFilter);
    const modTokens = tokenize(moduleFilter);
    list = list.filter(tc => {
      const target = normalizeQuery(tc.module);
      return target.includes(modNorm) || modTokens.every(t => target.includes(t));
    });
  }
  if (status) {
    const s = normalizeStatus(status);
    list = list.filter(tc => normalizeStatus(tc.status) === s);
  }
  return list;
}

function buildSearchHaystack(tc) {
  const parts = [
    tc.id,
    ...(tc.aliases || []),
    tc.client,
    tc.clientName || '',
    tc.module,
    tc.subModule,
    tc.modulePath,
    ...(tc.keywords || []),
    tc.title || '',
    tc.notes || '',
  ];
  return normalizeQuery(parts.join(' '));
}

/**
 * Resolves a user-provided ID, legacy alias, or keyword phrase against the registry.
 * Returns `{ mode, matches }` where mode is one of:
 *   - 'exact_id' | 'exact_alias' | 'exact_path' | 'exact_submodule' | 'all_tokens' | 'partial' | 'none'
 */
export function resolveTestCases(query, testCases, filters = {}) {
  const pool = filterTestCases(testCases, filters);
  const raw = String(query || '').trim();
  if (!raw) return { mode: 'none', matches: [] };

  const rawLower = raw.toLowerCase();

  // 1. Exact ID match
  const exactId = pool.filter(tc => String(tc.id).toLowerCase() === rawLower);
  if (exactId.length > 0) return { mode: 'exact_id', matches: exactId };

  // 2. Exact alias match (e.g. TC-012, TC-010, TC-004)
  const exactAlias = pool.filter(tc => (tc.aliases || []).some(a => String(a).toLowerCase() === rawLower));
  if (exactAlias.length > 0) return { mode: 'exact_alias', matches: exactAlias };

  const normQuery = normalizeQuery(raw);
  const qTokens = tokenize(raw);
  if (qTokens.length === 0) return { mode: 'none', matches: [] };

  // 3. Exact normalized modulePath match
  const exactPath = pool.filter(tc => normalizeQuery(tc.modulePath) === normQuery);
  if (exactPath.length > 0) return { mode: 'exact_path', matches: exactPath };

  // 4. Exact normalized subModule match
  const exactSub = pool.filter(tc => normalizeQuery(tc.subModule) === normQuery);
  if (exactSub.length > 0) return { mode: 'exact_submodule', matches: exactSub };

  // 5. All query tokens match (AND match)
  const allTokenHits = [];
  const partialHits = [];
  for (const tc of pool) {
    const hay = buildSearchHaystack(tc);
    const hayTokens = new Set(hay.split(' '));
    const subNorm = normalizeQuery(tc.subModule);
    const modNorm = normalizeQuery(tc.module);
    const matchedCount = qTokens.filter(t => hayTokens.has(t) || hay.includes(t)).length;
    if (matchedCount === 0) continue;

    // Score boosts exact submodule / module hits so the best match sorts first
    let score = matchedCount * 10;
    if (subNorm === normQuery) score += 100;
    else if (subNorm.includes(normQuery)) score += 45;
    if (modNorm.includes(normQuery)) score += 20;
    if (qTokens.every(t => subNorm.includes(t) || t === normalizeQuery(tc.client))) score += 25;
    if (tc.directList) score += 2;
    if (!tc.needsDiscovery) score += 1;
    // Prefer shorter/more specific submodule titles when tied
    score -= Math.min(subNorm.length, 40) * 0.05;

    const entry = { tc, score, matchedCount };
    if (matchedCount === qTokens.length) allTokenHits.push(entry);
    else partialHits.push(entry);
  }

  if (allTokenHits.length > 0) {
    allTokenHits.sort((a, b) => b.score - a.score);
    return { mode: 'all_tokens', matches: allTokenHits.map(x => x.tc) };
  }

  if (partialHits.length > 0) {
    partialHits.sort((a, b) => b.score - a.score);
    return { mode: 'partial', matches: partialHits.slice(0, 15).map(x => x.tc) };
  }

  return { mode: 'none', matches: [] };
}

/**
 * Persists a single test case run outcome into the registry JSON.
 * Keeps TEST_CASES.md strictly status-only (PASSED / FAILED / PENDING)
 * and writes all failure details & report links into FAILED_REPORTS.md.
 */
export function updateTestCaseResult(
  id,
  { status, lastRunAt, lastReport, summary, notes },
  {
    registryPath = DEFAULT_REGISTRY_PATH,
    catalogPath = DEFAULT_CATALOG_MD_PATH,
    failedReportsPath = DEFAULT_FAILED_REPORTS_PATH,
    writeCatalog = true,
  } = {},
) {
  const registry = loadRegistry(registryPath);
  const tc = registry.testCases.find(t => String(t.id).toLowerCase() === String(id).toLowerCase());
  if (!tc) {
    throw new Error(`Test case ID not found in registry: ${id}`);
  }
  const normalized = normalizeStatus(status);
  tc.status = normalized;
  tc.lastRunAt = lastRunAt || new Date().toISOString();
  if (lastReport !== undefined) tc.lastReport = lastReport;
  if (normalized === 'FAILED') {
    if (summary !== undefined) tc.summary = summary;
    if (notes !== undefined) tc.notes = notes;
  } else if (normalized === 'PASSED') {
    tc.summary = '';
    tc.lastReport = lastReport !== undefined ? lastReport : tc.lastReport;
  }
  saveRegistry(registry, registryPath);
  if (writeCatalog) {
    fs.writeFileSync(catalogPath, renderSubmoduleMarkdown(registry), 'utf8');
    fs.writeFileSync(failedReportsPath, renderFailedReportsMarkdown(registry), 'utf8');
  }
  return tc;
}

export function computeRegistryStats(testCases) {
  const counts = { PASSED: 0, FAILED: 0, PENDING: 0 };
  for (const tc of testCases) {
    const s = normalizeStatus(tc.status);
    counts[s] = (counts[s] || 0) + 1;
  }
  return { total: testCases.length, counts };
}

function mdCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function renderSubmoduleMarkdown(registry) {
  const all = registry.testCases || [];
  const overall = computeRegistryStats(all);
  const dateStr = (registry.updatedAt || new Date().toISOString()).slice(0, 10);

  const clientOrder = ['nwp', 'btt', 'triulta'];
  const presentClients = [
    ...clientOrder.filter(c => all.some(tc => tc.client === c)),
    ...[...new Set(all.map(tc => tc.client))].filter(c => !clientOrder.includes(c)),
  ];

  const clientLabels = {
    nwp: 'NWP (`nwp` — `nwp.support2`)',
    btt: 'BTT (`btt` — `BTT.Support`)',
    triulta: 'Triulta (`triulta` — `joy.triulta`)',
  };

  const lines = [
    '# BizTRAQ Mobile — Master Test Case Tracker',
    '',
    '> Single unified test case file for `com.triulta.biztraq` (`BizTRAQ.apk`, v2.0.40309) across all clients (**NWP**, **BTT**, **Triulta**).',
    '> Auto-generated from [CLIENT_MODULES.md](CLIENT_MODULES.md) by [generate_test_cases.mjs](scripts/generate_test_cases.mjs).',
    '> **Rule:** Every sub-module form (open → input relevant data → save/submit → reopen verify) is **one single test case**. This file preserves **status only** (`PASSED` / `FAILED` / `PENDING`). All failed test reports and details live in [FAILED_REPORTS.md](FAILED_REPORTS.md).',
    '',
    `*Last updated: ${dateStr}*`,
    '',
    '## Clients / Companies',
    '',
    '| Client Key | Company / Client | Username | Test Cases |',
    '|---|---|---|---:|',
    `| \`nwp\` | NWP | \`nwp.support2\` | ${all.filter(t => t.client === 'nwp').length} |`,
    `| \`btt\` | BTT | \`BTT.Support\` | ${all.filter(t => t.client === 'btt').length} |`,
    `| \`triulta\` | Triulta | \`joy.triulta\` | ${all.filter(t => t.client === 'triulta').length} |`,
    '',
    '## Quick Run Commands',
    '',
    '```powershell',
    '# List or search test cases',
    'node scripts/run_test.mjs --list',
    'node scripts/run_test.mjs --list --client btt --status PENDING',
    'node scripts/run_test.mjs --find "licenses"',
    '',
    '# Execute a single test case by ID, alias, or keyword',
    'node scripts/run_test.mjs NWP-002              # by Test Case ID',
    'node scripts/run_test.mjs TC-012               # by legacy alias',
    'node scripts/run_test.mjs "btt store profiles" # by keyword',
    'node scripts/run_test.mjs --client triulta "fleet"',
    'node scripts/run_test.mjs BTT-001 --dry-run    # preview plan without running emulator',
    '```',
    '',
    '## Overall Status Summary',
    '',
    '| Status | Count |',
    '|---|---:|',
    `| **PASSED** | ${overall.counts.PASSED || 0} |`,
    `| **FAILED** | ${overall.counts.FAILED || 0} |`,
    `| **PENDING** | ${overall.counts.PENDING || 0} |`,
    `| **Total** | **${overall.total}** |`,
    '',
  ];

  for (const clientKey of presentClients) {
    const items = all.filter(tc => tc.client === clientKey);
    const st = computeRegistryStats(items);
    lines.push('---');
    lines.push('');
    lines.push(`## ${clientLabels[clientKey] || clientKey.toUpperCase()} — ${items.length} Test Cases`);
    lines.push('');
    lines.push(`PASSED: **${st.counts.PASSED || 0}** · FAILED: **${st.counts.FAILED || 0}** · PENDING: **${st.counts.PENDING || 0}**`);
    lines.push('');
    lines.push('| ID | Aliases | Module | Sub-Module | Status |');
    lines.push('|---|---|---|---|---|');
    for (const tc of items) {
      const aliases = (tc.aliases || []).length ? tc.aliases.map(a => `\`${a}\``).join(', ') : '—';
      lines.push(
        `| **${tc.id}** | ${aliases} | ${mdCell(tc.module)} | ${mdCell(tc.subModule)} | **${normalizeStatus(tc.status)}** |`,
      );
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## Historical NWP Detailed Test Cases (`TC-001`–`TC-015`)');
  lines.push('');
  lines.push('| ID | Client | Module / Sub-Module | Test Case Title | Steps | Expected Result | Status |');
  lines.push('|---|---|---|---|---|---|---|');
  lines.push('| **TC-001** | NWP | Auth / Navigation | Launch app & sign in | 1. Launch app. 2. Sign in as `nwp.support2`. 3. Tap **Operations**. | Opens **Operations** sub-modules grid. | **PASSED** |');
  lines.push('| **TC-002** | NWP | Walk the Store | Add new record — Run 1 (initial E2E) | 1. Open **Walk the Store → +**. 2. Fill fields & signature. 3. Save & reopen. | Record saves and entered fields persist. | **PASSED** |');
  lines.push('| **TC-003** | NWP | Walk the Store | Add new record — Run 2 (Gallery + pre-filled guards) | 1. Open **Walk the Store → +**. 2. Fill with Gallery photos. 3. Save & reopen. | All fields filled with 0 skips and persisted. | **FAILED** |');
  lines.push('| **TC-004** | NWP | Walk the Store | Add new record — Run 3 (one-word inputs + recovery) | 1. Open **Walk the Store → +**. 2. Fill all 14 sections. 3. Save & verify. | Zero skips; all 14 sections at 100%; signature persists. | **PASSED** |');
  lines.push('| **TC-005** | NWP | Walk the Store | Conditional photo persistence (Car Wash & Maintenance) | 1. Select `Yes` & upload conditional photos. 2. Save & reopen. | Conditional photos remain visible on reopen. | **FAILED** |');
  lines.push('| **TC-006** | NWP | Walk the Store | Total Result score calculation boundary check | 1. Answer `Yes` to all scoring radios. 2. Save & reopen. | `Total Result (100%)` equals `100.00`. | **FAILED** |');
  lines.push('| **TC-007** | NWP | Walk the Store | Date format consistency (Add vs Reopen) | 1. Check date on Add form. 2. Save & compare on reopen. | Same calendar date preserved. | **PASSED** |');
  lines.push('| **TC-008** | NWP | Tickets (Assignments) | New Ticket `Save & Close` submission | 1. Open **Tickets → ⋮ → Ticket**. 2. Fill fields. 3. Tap **Save & Close**. | Ticket saves and returns to list. | **FAILED** |');
  lines.push('| **TC-009** | NWP | Stores | Cascading `Record Lookup` (`Store Name *`) | 1. Open **Stores → +**. 2. Tap `Store Name *`. 3. Select Company → Site → **OK**. | `Store Name *` populates with selected site. | **PASSED** |');
  lines.push('| **TC-010** | NWP | Stores | Add new record E2E (`Save Record` + `Form View`) | 1. Open **Stores → +**. 2. Fill & save. 3. Reopen newest record in `Form View`. | Saves on Attempt 1 with no infinite scrolling. | **PASSED** |');
  lines.push('| **TC-011** | NWP | Stores | `Store Number` & `Dates` persistence after Save | 1. Enter `Store Number` & `Dates`. 2. Save & reopen in `Form View`. | Values persist in `Form View`. | **FAILED** |');
  lines.push('| **TC-012** | NWP | Licenses & Permits | Add new record E2E (`Record Lookup` + `Upload File`) | 1. Run `node scripts/run_test.mjs NWP-002`. | Saves and persists on reopen. | **PENDING** |');
  lines.push('| **TC-013** | NWP | Store Assets | Add new record E2E | 1. Run `node scripts/run_test.mjs NWP-003`. | Saves and persists on reopen. | **PENDING** |');
  lines.push('| **TC-014** | NWP | IT Assets | Add new record E2E | 1. Run `node scripts/run_test.mjs NWP-004`. | Saves and persists on reopen. | **PENDING** |');
  lines.push('| **TC-015** | NWP | Tickets (Assignments) | Retest New Ticket after backend fix | 1. Re-run `NWP-005` after fix. | Ticket saves cleanly. | **PENDING** |');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## Linked Files');
  lines.push('');
  lines.push('- **Failed Test Reports (separate log):** [FAILED_REPORTS.md](FAILED_REPORTS.md)');
  lines.push('- **Client Modules Map:** [CLIENT_MODULES.md](CLIENT_MODULES.md)');
  lines.push('- **Machine-Readable Registry:** [test_cases.json](scripts/registry/test_cases.json)');
  lines.push('- **Unified Runner (ID / alias / keyword):** [run_test.mjs](scripts/run_test.mjs) · [generate_test_cases.mjs](scripts/generate_test_cases.mjs)');
  lines.push('- **Dedicated Walk the Store Runner (NWP only):** [walk_the_store_runner.mjs](scripts/walk_the_store_runner.mjs) · [walk_the_store_profile.mjs](scripts/lib/walk_the_store_profile.mjs)');
  lines.push('- **Generic Runner (direct `--module` mode):** [biztraq_form_runner.mjs](scripts/biztraq_form_runner.mjs)');
  lines.push('- **Click Recorder (for new field types):** [record_clicks.mjs](scripts/record_clicks.mjs)');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

/**
 * Generates FAILED_REPORTS.md — dedicated separate file holding all failed test reports,
 * failure summaries, app defects, and links to evidence/report artifacts.
 */
export function renderFailedReportsMarkdown(registry) {
  const all = registry.testCases || [];
  const failed = all.filter(tc => normalizeStatus(tc.status) === 'FAILED');
  const needsDiscovery = all.filter(tc => tc.needsDiscovery);
  const dateStr = (registry.updatedAt || new Date().toISOString()).slice(0, 10);

  const lines = [
    '# BizTRAQ Failed Test Reports',
    '',
    '> Dedicated failure log kept separate from [TEST_CASES.md](TEST_CASES.md).',
    '> Auto-updated whenever `scripts/run_test.mjs` records a `FAILED` result (and cleared if the test later passes).',
    '',
    `*Last updated: ${dateStr}*`,
    '',
    '## 1. Failed Sub-Module Test Cases (Auto-Tracked)',
    '',
    `Total currently failing: **${failed.length}**`,
    '',
  ];

  if (failed.length === 0) {
    lines.push('_No failed sub-module test cases recorded._');
  } else {
    lines.push('| ID | Aliases | Client | Module / Sub-Module | Failure Summary | Last Run | Report / Issue |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const tc of failed) {
      const aliases = (tc.aliases || []).length ? tc.aliases.map(a => `\`${a}\``).join(', ') : '—';
      const detail = tc.summary || tc.notes || 'Failed during automated execution.';
      const when = tc.lastRunAt ? String(tc.lastRunAt).slice(0, 19).replace('T', ' ') + 'Z' : '—';
      const links = [];
      if (tc.lastReport) links.push(`[report](${String(tc.lastReport).replace(/\\/g, '/')})`);
      if (tc.issueFile) links.push(`[issue](${String(tc.issueFile).replace(/\\/g, '/')})`);
      lines.push(
        `| **${tc.id}** | ${aliases} | ${tc.client.toUpperCase()} | ${mdCell(tc.modulePath)} | ${mdCell(detail)} | ${when} | ${links.join(' · ') || '—'} |`,
      );
    }
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 2. Historical & Defect Failure Reports (`TC-001`–`TC-015`)');
  lines.push('');
  lines.push('| TC ID | Client | Module / Sub-Module | Failure Details & Evidence |');
  lines.push('|---|---|---|---|');
  lines.push('| **TC-003** | NWP | Walk the Store (Run 2) | Audit: `214 PASS / 15 FAIL / 8 unverified` (Restroom/Driveway skips due to post-Gallery auto-scroll + conditional photo app bug). Superseded by Run 3 (`TC-004` `PASSED`). |');
  lines.push('| **TC-005** | NWP | Walk the Store (Conditional Photos) | **Confirmed app defect across Runs 1, 2, & 3:** sibling conditional `Comments` and radios persisted, but Car Wash outside photo + all 3 Maintenance conditional `Photo`/`Photos` returned `0 thumbnail(s) visible` on reopen. |');
  lines.push('| **TC-006** | NWP | Walk the Store (Total Result Score) | **`Total Result (100%)` displayed `100.13`** when all 14 sections hit max points in Run 3 (exceeds `100.00`). |');
  lines.push('| **TC-008** | NWP | Tickets (Assignments) | Spinner ~0.4s → transient red snackbar **`"An unexpected error occurred. Please try again later."`** at ~2.2s → auto-dismisses at ~5.7s. Reproduces with `Resolution` unchecked and without `35.png`. Full report: [ISSUE_new_ticket_save_unexpected_error.md](issues/ISSUE_new_ticket_save_unexpected_error.md). |');
  lines.push('| **TC-011** | NWP | Stores (`Store Number` & `Dates`) | Visually observed blank `Store Number`, `Start Date`, and `End Date` on reopened **`Stores / Airport Burger King`** (`Form View`). Needs clean re-check to confirm whether app drops them or fill step missed them during lookup exit. |');

  if (needsDiscovery.length > 0) {
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('## 3. Modules Flagged for Manual Discovery Re-Check');
    lines.push('');
    lines.push('| ID | Client | Module | Reason |');
    lines.push('|---|---|---|---|');
    for (const tc of needsDiscovery) {
      lines.push(
        `| **${tc.id}** | ${tc.client.toUpperCase()} | ${mdCell(tc.module)} | ${mdCell(tc.notes || 'Automated tap landed on wrong list while scrolling Home.')} |`,
      );
    }
  }

  lines.push('');
  return `${lines.join('\n')}\n`;
}

export function findPerTestOverridesPath(id, overridesDir = DEFAULT_OVERRIDES_DIR) {
  const candidate = path.join(overridesDir, `${String(id).toUpperCase()}.json`);
  return fs.existsSync(candidate) ? candidate : '';
}
