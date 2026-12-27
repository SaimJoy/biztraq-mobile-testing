#!/usr/bin/env node
/**
 * Dedicated BizTRAQ "Walk the Store" Form Test Runner (NWP only)
 *
 * Walk the Store exists only in the NWP client. Keeps NWP Walk the Store defaults
 * and section-title rules separate from the generic cross-module runner
 * (`scripts/biztraq_form_runner.mjs`).
 *
 * Examples:
 *   # Resume on an already-open "Add Walk the Store" screen:
 *   node scripts/walk_the_store_runner.mjs --resume
 *
 *   # Full E2E run from launch/home through Save & Reopen verification:
 *   $env:BIZTRAQ_USER="nwp.support2"; $env:BIZTRAQ_PASS="..."
 *   node scripts/walk_the_store_runner.mjs
 *
 *   # Audit the newest saved Walk the Store record on the list screen:
 *   node scripts/walk_the_store_runner.mjs --verify-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { AdbClient } from './lib/adb.mjs';
import { resolveCredentials } from './lib/clients.mjs';
import { DynamicFormEngine } from './lib/form_engine.mjs';
import { walkTheStoreProfile } from './lib/walk_the_store_profile.mjs';

function parseArgs(argv) {
  const args = {
    resume: false,
    client: 'nwp',
    serial: '',
    adbPath: '',
    photoMode: walkTheStoreProfile.photoMode,
    overridesPath: '',
    reportDir: '',
    skipSave: false,
    skipVerify: false,
    verifyOnly: false,
    scrollToTopFirst: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--resume') args.resume = true;
    else if (a === '--client' && argv[i + 1]) args.client = argv[++i];
    else if (a === '--serial' && argv[i + 1]) args.serial = argv[++i];
    else if (a === '--adb' && argv[i + 1]) args.adbPath = argv[++i];
    else if (a === '--photo-mode' && argv[i + 1]) args.photoMode = argv[++i];
    else if (a === '--overrides' && argv[i + 1]) args.overridesPath = argv[++i];
    else if (a === '--report-dir' && argv[i + 1]) args.reportDir = argv[++i];
    else if (a === '--skip-save') args.skipSave = true;
    else if (a === '--skip-verify') args.skipVerify = true;
    else if (a === '--verify-only') args.verifyOnly = true;
    else if (a === '--no-scroll-top') args.scrollToTopFirst = false;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

function printHelp() {
  console.log(`BizTRAQ Walk the Store Test Runner

Usage:
  node scripts/walk_the_store_runner.mjs [options]

Options:
  --resume                  Run directly on an already-open "Add Walk the Store" screen
  --client <name>           Client credentials key (default: nwp; Walk the Store is NWP-only)
  --serial <device>         Target adb device serial (auto-detects first online device if omitted)
  --adb <path>              Explicit adb executable path (auto-resolves SDK adb by default)
  --photo-mode <mode>       gallery (default, auto-falls back to camera), camera, or mixed
  --overrides <file.json>   Optional JSON map of label substring -> custom input value
  --report-dir <dir>        Directory for JSON/Markdown report & screenshots
  --no-scroll-top           Start filling from current scroll position instead of scrolling to top first
  --skip-save               Fill form without tapping Save Record
  --skip-verify             Save record without reopening for verification
  --verify-only             Reopen and audit the newest record on the Walk the Store list screen
  -h, --help                Show this help

Environment variables (for full E2E login when not using --resume):
  BIZTRAQ_USER              BizTRAQ username
  BIZTRAQ_PASS              BizTRAQ password
`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  let overrides = {};
  if (args.overridesPath) {
    overrides = JSON.parse(fs.readFileSync(path.resolve(args.overridesPath), 'utf8'));
  }

  const reportDir = args.reportDir
    ? path.resolve(args.reportDir)
    : path.resolve('reports', `walk_the_store_${new Date().toISOString().replace(/[:.]/g, '-')}`);

  const adb = new AdbClient({
    adbPath: args.adbPath || undefined,
    serial: args.serial || undefined,
    tmpDir: path.join(reportDir, 'tmp'),
  });

  const engine = new DynamicFormEngine(adb, {
    photoMode: args.photoMode,
    overrides,
    reportDir,
    sectionTitleResolver: walkTheStoreProfile.sectionTitleResolver,
  });

  console.log(`=== Walk the Store Runner ===`);
  console.log(`Using adb: ${adb.adbPath} | device: ${adb.serial} | screen: ${adb.getScreenSize().width}x${adb.getScreenSize().height}`);
  console.log(`Report dir: ${reportDir}`);

  if (!args.resume && !args.verifyOnly) {
    const creds = resolveCredentials({ clientName: args.client });
    if (creds.label) {
      console.log(`Using credentials for: ${creds.label} (${creds.username})`);
    }
    engine.navigateToNewForm({
      modulePath: walkTheStoreProfile.modulePath,
      username: creds.username,
      password: creds.password,
    });
  }

  let saveResult = { saved: false, skipped: true, attempts: 0, errors: [] };
  let verifyResult = { opened: false, skipped: true };

  if (!args.verifyOnly) {
    engine.fillFormTopToBottom({ scrollToTopFirst: args.scrollToTopFirst });
    if (!args.skipSave) {
      saveResult = engine.saveFormWithRetry(2);
    }
  }

  if (!args.skipVerify && (args.verifyOnly || saveResult.saved)) {
    verifyResult = engine.reopenAndVerifyNewestRecord({
      matchHints: walkTheStoreProfile.verifyHints,
    });
  }

  const { jsonPath, mdPath, payload } = engine.writeReports({
    module: walkTheStoreProfile.modulePath,
    saveResult,
    verifyResult,
  });

  console.log('\n=== RUN COMPLETE ===');
  console.log(`Save: ${saveResult.saved ? 'PASS' : saveResult.skipped ? 'SKIPPED' : 'FAIL'}`);
  console.log(`Verify: ${verifyResult.opened ? `OPENED (${verifyResult.mode})` : verifyResult.skipped ? 'SKIPPED' : 'FAILED'}`);
  console.log(`Fields: total=${payload.stats.totalFields}, pass=${payload.stats.verifiedPass}, fail=${payload.stats.verifiedFail}, unverified=${payload.stats.unverified}`);
  console.log(`Markdown report: ${mdPath}`);
  console.log(`JSON report:     ${jsonPath}`);

  if (!args.skipSave && !args.verifyOnly && !saveResult.saved) {
    process.exit(2);
  }
}

main();
