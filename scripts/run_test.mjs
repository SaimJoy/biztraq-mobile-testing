#!/usr/bin/env node
/**
 * BizTRAQ Unified Sub-Module Test Case Runner
 *
 * Every sub-module form (open -> input relevant data -> save/submit -> reopen verify)
 * is registered as ONE single test case in `scripts/registry/test_cases.json`.
 *
 * Execute any test case by ID, legacy alias, or keyword phrase:
 *   node scripts/run_test.mjs NWP-002
 *   node scripts/run_test.mjs TC-012
 *   node scripts/run_test.mjs "btt store profiles"
 *   node scripts/run_test.mjs --client triulta "fleet"
 *
 * Inspect / search without launching the emulator:
 *   node scripts/run_test.mjs --list
 *   node scripts/run_test.mjs --list --client btt --status PENDING
 *   node scripts/run_test.mjs --find "licenses"
 *   node scripts/run_test.mjs BTT-001 --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import { AdbClient } from './lib/adb.mjs';
import { describeCredentialAvailability, resolveCredentials } from './lib/clients.mjs';
import { DynamicFormEngine } from './lib/form_engine.mjs';
import { getFormProfile } from './lib/profiles.mjs';
import {
  computeRegistryStats,
  DEFAULT_REGISTRY_PATH,
  filterTestCases,
  findPerTestOverridesPath,
  loadRegistry,
  REPO_ROOT,
  resolveTestCases,
  updateTestCaseResult,
} from './lib/test_case_registry.mjs';

function parseArgs(argv) {
  const args = {
    queryParts: [],
    list: false,
    find: '',
    all: false,
    dryRun: false,
    client: '',
    module: '',
    status: '',
    switchClient: false,
    resume: false,
    verifyOnly: false,
    skipSave: false,
    skipVerify: false,
    noScrollTop: false,
    noUpdateStatus: false,
    photoMode: '',
    overridesPath: '',
    reportDir: '',
    registryPath: DEFAULT_REGISTRY_PATH,
    serial: '',
    adbPath: '',
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') args.list = true;
    else if (a === '--find' && argv[i + 1]) args.find = argv[++i];
    else if (a === '--all') args.all = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--client' && argv[i + 1]) args.client = argv[++i];
    else if (a === '--module' && argv[i + 1]) args.module = argv[++i];
    else if (a === '--status' && argv[i + 1]) args.status = argv[++i];
    else if (a === '--switch-client') args.switchClient = true;
    else if (a === '--resume') args.resume = true;
    else if (a === '--verify-only') args.verifyOnly = true;
    else if (a === '--skip-save') args.skipSave = true;
    else if (a === '--skip-verify') args.skipVerify = true;
    else if (a === '--no-scroll-top') args.noScrollTop = true;
    else if (a === '--no-update-status') args.noUpdateStatus = true;
    else if (a === '--photo-mode' && argv[i + 1]) args.photoMode = argv[++i];
    else if (a === '--overrides' && argv[i + 1]) args.overridesPath = argv[++i];
    else if (a === '--report-dir' && argv[i + 1]) args.reportDir = argv[++i];
    else if (a === '--registry' && argv[i + 1]) args.registryPath = path.resolve(argv[++i]);
    else if (a === '--serial' && argv[i + 1]) args.serial = argv[++i];
    else if (a === '--adb' && argv[i + 1]) args.adbPath = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
    else if (!a.startsWith('-')) args.queryParts.push(a);
    else {
      throw new Error(`Unknown flag: ${a} (use --help for usage)`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`BizTRAQ Unified Test Case Runner (ID / Alias / Keyword)

Usage:
  node scripts/run_test.mjs <ID | alias | keyword...> [options]
  node scripts/run_test.mjs --list [--client nwp|btt|triulta] [--module "..."] [--status PENDING]
  node scripts/run_test.mjs --find "<keyword>" [--client nwp|btt|triulta]
  node scripts/run_test.mjs --all --client <client> [--module "..."] [--dry-run]

Examples:
  node scripts/run_test.mjs NWP-002
  node scripts/run_test.mjs TC-012
  node scripts/run_test.mjs "btt store profiles"
  node scripts/run_test.mjs --client triulta "fleet"
  node scripts/run_test.mjs BTT-045 --dry-run
  node scripts/run_test.mjs NWP-006 --resume

Options:
  --list                    List registered test cases
  --find <keyword>          Search and rank matching test cases without running
  --all                     Run all test cases matching --client / --module / --status filters
  --dry-run                 Show execution plan without touching the emulator
  --client <name>           Filter by client (nwp, btt, triulta)
  --module <name>           Filter by module substring (e.g. "Operations", "CRM")
  --status <STATUS>         Filter by status (PASSED, FAILED, PENDING)
  --switch-client           Clear app session before launch so login switches cleanly to the test case's client
  --resume                  Execute directly on an already-open Add Form screen
  --verify-only             Reopen and audit the newest saved record on the list screen
  --photo-mode <mode>       Override profile photo mode (gallery | camera | mixed)
  --overrides <file.json>   Custom field value overrides JSON (auto-loads scripts/registry/overrides/<ID>.json if present)
  --skip-save               Fill form without tapping Save
  --skip-verify             Save form without reopening record to verify
  --no-scroll-top           Start filling from current scroll position
  --no-update-status        Do not update registry, TEST_CASES.md, or FAILED_REPORTS.md
  --report-dir <dir>        Custom output directory for report & screenshots
  --serial <device>         Target adb device serial
  --adb <path>              Explicit adb executable path
  -h, --help                Show this help
`);
}

function printTable(list) {
  if (list.length === 0) {
    console.log('(no matching test cases)');
    return;
  }
  const st = computeRegistryStats(list);
  for (const tc of list) {
    const aliasStr = (tc.aliases || []).length ? ` [${tc.aliases.join(', ')}]` : '';
    const flagStr = tc.needsDiscovery ? ' (needs discovery)' : tc.directList ? ' (direct list)' : '';
    console.log(
      `${tc.id.padEnd(8)} | ${tc.client.padEnd(7)} | ${String(tc.status).padEnd(7)} | ${tc.modulePath}${flagStr}${aliasStr}`,
    );
  }
  console.log(
    `\nShowing ${st.total} test case(s) — PASSED:${st.counts.PASSED || 0} FAILED:${st.counts.FAILED || 0} PENDING:${st.counts.PENDING || 0}`,
  );
}

function relativeRepoPath(absPath) {
  const rel = path.relative(REPO_ROOT, absPath);
  return rel && !rel.startsWith('..') ? rel.replace(/\\/g, '/') : absPath;
}

function executeSingleTestCase(tc, args, sharedAdb = null) {
  const profile = getFormProfile(tc.profile);
  const effectivePhotoMode = args.photoMode || tc.photoMode || profile.photoMode || 'gallery';
  const perTestOverrides = findPerTestOverridesPath(tc.id);
  const overridesPath = args.overridesPath ? path.resolve(args.overridesPath) : perTestOverrides;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportDir = args.reportDir
    ? path.resolve(args.reportDir)
    : path.resolve(REPO_ROOT, 'reports', tc.id, timestamp);

  console.log(`\n========================================`);
  console.log(`Test Case:   ${tc.id} — ${tc.clientName || tc.client.toUpperCase()} / ${tc.modulePath}`);
  console.log(`Title:       ${tc.title}`);
  if ((tc.aliases || []).length) console.log(`Aliases:     ${tc.aliases.join(', ')}`);
  console.log(`Profile:     ${profile.name} | Photo mode: ${effectivePhotoMode}`);
  console.log(`Overrides:   ${overridesPath || '(none)'}`);
  console.log(`Report dir:  ${relativeRepoPath(reportDir)}`);
  if (tc.needsDiscovery) {
    console.log(`Warning:     Flagged as needing manual discovery re-check (${tc.notes})`);
  }

  const credCheck = describeCredentialAvailability(tc.client);
  console.log(`Credentials: ${credCheck.available ? `${credCheck.username} (${credCheck.source})` : 'MISSING (add to clients.local.json or set BIZTRAQ_USER/BIZTRAQ_PASS)'}`);
  console.log(`========================================`);

  if (args.dryRun) {
    console.log('[DRY RUN] Skipped emulator execution and status update.');
    return { tc, status: 'DRY_RUN', exitCode: 0 };
  }

  if (tc.needsDiscovery && !args.resume && !args.verifyOnly) {
    throw new Error(
      `${tc.id} (${tc.modulePath}) is flagged as needing manual discovery re-check before automated navigation. ` +
      `Re-check the module on Home or run with --resume on the open form.`,
    );
  }

  const overrides = overridesPath ? JSON.parse(fs.readFileSync(overridesPath, 'utf8')) : {};

  const adb =
    sharedAdb ||
    new AdbClient({
      adbPath: args.adbPath || undefined,
      serial: args.serial || undefined,
      tmpDir: path.join(reportDir, 'tmp'),
    });

  if (sharedAdb) {
    adb.tmpDir = path.join(reportDir, 'tmp');
    fs.mkdirSync(adb.tmpDir, { recursive: true });
  }

  const engine = new DynamicFormEngine(adb, {
    photoMode: effectivePhotoMode,
    overrides,
    reportDir,
    sectionTitleResolver: profile.sectionTitleResolver,
  });

  if (!args.resume && !args.verifyOnly) {
    const creds = resolveCredentials({ clientName: tc.client });
    console.log(`Using credentials for: ${creds.label} (${creds.username})`);
    engine.navigateToNewForm({
      modulePath: tc.modulePath,
      username: creds.username,
      password: creds.password,
      freshLogin: args.switchClient,
    });
  }

  let saveResult = { saved: false, skipped: true, attempts: 0, errors: [] };
  let verifyResult = { opened: false, skipped: true };

  if (!args.verifyOnly) {
    engine.fillFormTopToBottom({ scrollToTopFirst: !args.noScrollTop });
    if (!args.skipSave) {
      saveResult = engine.saveFormWithRetry(2);
    }
  }

  if (!args.skipVerify && (args.verifyOnly || saveResult.saved)) {
    verifyResult = engine.reopenAndVerifyNewestRecord({
      matchHints: profile.verifyHints,
    });
  }

  const { jsonPath, mdPath, payload } = engine.writeReports({
    testCaseId: tc.id,
    client: tc.client,
    module: tc.modulePath,
    saveResult,
    verifyResult,
  });

  let derivedStatus = tc.status || 'PENDING';
  if (args.verifyOnly) {
    derivedStatus = verifyResult.opened && payload.stats.verifiedFail === 0 ? 'PASSED' : 'FAILED';
  } else if (!args.skipSave) {
    if (saveResult.saved && (args.skipVerify || (verifyResult.opened && payload.stats.verifiedFail === 0))) {
      derivedStatus = 'PASSED';
    } else {
      derivedStatus = 'FAILED';
    }
  }

  const summary =
    `Save: ${saveResult.saved ? 'PASSED' : saveResult.skipped ? 'SKIPPED' : 'FAILED'} · ` +
    `Verify: ${verifyResult.opened ? verifyResult.mode : verifyResult.skipped ? 'SKIPPED' : 'FAILED'} · ` +
    `Fields: ${payload.stats.verifiedPass} pass / ${payload.stats.verifiedFail} fail / ${payload.stats.unverified} unverified`;

  console.log(`\n=== ${tc.id} COMPLETE: ${derivedStatus} ===`);
  if (derivedStatus === 'FAILED') {
    console.log(summary);
  }
  console.log(`Markdown report: ${mdPath}`);
  console.log(`JSON report:     ${jsonPath}`);

  if (!args.noUpdateStatus) {
    updateTestCaseResult(
      tc.id,
      {
        status: derivedStatus,
        lastReport: relativeRepoPath(mdPath),
        summary: derivedStatus === 'FAILED' ? summary : '',
      },
      { registryPath: args.registryPath },
    );
    console.log(
      derivedStatus === 'FAILED'
        ? `Updated ${tc.id} -> FAILED (failure report logged in FAILED_REPORTS.md)`
        : `Updated ${tc.id} -> ${derivedStatus} in registry & TEST_CASES.md`,
    );
  }

  const exitCode = derivedStatus === 'FAILED' ? 2 : 0;
  return { tc, status: derivedStatus, exitCode, mdPath, jsonPath };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const registry = loadRegistry(args.registryPath);
  const filters = { client: args.client, module: args.module, status: args.status };

  if (args.list) {
    const filtered = filterTestCases(registry.testCases, filters);
    printTable(filtered);
    return;
  }

  if (args.find) {
    const { mode, matches } = resolveTestCases(args.find, registry.testCases, filters);
    console.log(`Search "${args.find}" (match mode: ${mode}):`);
    printTable(matches);
    return;
  }

  if (args.all) {
    const targets = filterTestCases(registry.testCases, filters);
    if (targets.length === 0) {
      console.error('No test cases match the supplied filters.');
      process.exit(1);
    }
    if (!args.client && !args.module && !args.dryRun) {
      console.error('Refusing to run every client un-filtered without --client or --module (or add --dry-run).');
      process.exit(1);
    }
    let failed = 0;
    let sharedAdb = null;
    if (!args.dryRun) {
      sharedAdb = new AdbClient({
        adbPath: args.adbPath || undefined,
        serial: args.serial || undefined,
      });
    }
    for (const tc of targets) {
      try {
        const res = executeSingleTestCase(tc, args, sharedAdb);
        if (res.exitCode !== 0) failed++;
      } catch (err) {
        console.error(`[ERROR] ${tc.id}: ${err.message}`);
        failed++;
      }
    }
    console.log(`\nBatch complete: ${targets.length - failed}/${targets.length} succeeded.`);
    if (failed > 0) process.exit(2);
    return;
  }

  const query = args.queryParts.join(' ').trim();
  if (!query) {
    printHelp();
    process.exit(1);
  }

  const { mode, matches } = resolveTestCases(query, registry.testCases, filters);
  if (matches.length === 0) {
    console.error(`No test case matched "${query}". Run "node scripts/run_test.mjs --list" to inspect available IDs.`);
    process.exit(1);
  }

  if (matches.length > 1) {
    console.error(`Ambiguous query "${query}" matched ${matches.length} test cases (mode: ${mode}). Specify an ID or narrow with --client / --module:\n`);
    printTable(matches);
    process.exit(1);
  }

  const res = executeSingleTestCase(matches[0], args);
  if (res.exitCode !== 0) process.exit(res.exitCode);
}

main();
