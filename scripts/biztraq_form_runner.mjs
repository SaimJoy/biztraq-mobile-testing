#!/usr/bin/env node
/**
 * BizTRAQ Self-Healing Dynamic Form Test Runner
 *
 * Works across ANY BizTRAQ (`com.triulta.biztraq`) sub-module form without hardcoded
 * field schemas, coordinates, or field order. Dynamically classifies every widget from
 * Android's live accessibility hierarchy, fills relevant data, saves the record, reopens
 * it, and verifies persistence.
 *
 * Examples:
 *   # Resume on an already-open Add Form screen:
 *   node scripts/biztraq_form_runner.mjs --resume
 *
 *   # Full E2E run on any sub-module (credentials via env vars):
 *   $env:BIZTRAQ_USER="nwp.support2"; $env:BIZTRAQ_PASS="..."
 *   node scripts/biztraq_form_runner.mjs --module "Operations > Walk the Store"
 *   node scripts/biztraq_form_runner.mjs --module "Operations > Tickets"
 */

import fs from 'node:fs';
import path from 'node:path';
import { AdbClient } from './lib/adb.mjs';
import { resolveCredentials } from './lib/clients.mjs';
import { DynamicFormEngine } from './lib/form_engine.mjs';

function parseArgs(argv) {
  const args = {
    resume: false,
    module: '',
    client: '',
    serial: '',
    adbPath: '',
    photoMode: 'gallery',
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
    else if (a === '--module' && argv[i + 1]) args.module = argv[++i];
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
  console.log(`BizTRAQ Self-Healing Dynamic Form Runner

Usage:
  node scripts/biztraq_form_runner.mjs [options]

Options:
  --resume                  Run directly on an already-open Add Form screen
  --module "<A > B>"        Navigate from Home through module path (e.g. "Operations > Walk the Store")
  --client <name>           Load stored client credentials from scripts/config/clients.local.json (e.g. btt, triulta)
  --serial <device>         Target adb device serial (auto-detects first online device if omitted)
  --adb <path>              Explicit adb executable path (auto-resolves SDK adb by default)
  --photo-mode <mode>       gallery (default, auto-falls back to camera), camera, or mixed
  --overrides <file.json>   Optional JSON map of label substring -> custom input value
  --report-dir <dir>        Directory for JSON/Markdown report & screenshots
  --no-scroll-top           Start filling from current scroll position instead of scrolling to top first
  --skip-save               Fill form without tapping Save
  --skip-verify             Save form without reopening record for verification
  --verify-only             Reopen and audit the newest record on the currently visible list screen
  -h, --help                Show this help

Environment variables (for full E2E login when not using --resume):
  BIZTRAQ_USER              BizTRAQ username
  BIZTRAQ_PASS              BizTRAQ password
`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.resume && !args.module && !args.verifyOnly)) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  let overrides = {};
  if (args.overridesPath) {
    overrides = JSON.parse(fs.readFileSync(path.resolve(args.overridesPath), 'utf8'));
  }

  const reportDir = args.reportDir
    ? path.resolve(args.reportDir)
    : path.resolve('reports', `biztraq_${new Date().toISOString().replace(/[:.]/g, '-')}`);

  const adb = new AdbClient({
    adbPath: args.adbPath || undefined,
    serial: args.serial || undefined,
    tmpDir: path.join(reportDir, 'tmp'),
  });

  const engine = new DynamicFormEngine(adb, {
    photoMode: args.photoMode,
    overrides,
    reportDir,
  });

  console.log(`Using adb: ${adb.adbPath} | device: ${adb.serial} | screen: ${adb.getScreenSize().width}x${adb.getScreenSize().height}`);
  console.log(`Report dir: ${reportDir}`);

  if (!args.resume && !args.verifyOnly) {
    const creds = resolveCredentials({ clientName: args.client });
    if (creds.label) {
      console.log(`Using credentials for: ${creds.label} (${creds.username})`);
    }
    engine.navigateToNewForm({
      modulePath: args.module,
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
    verifyResult = engine.reopenAndVerifyNewestRecord();
  }

  const { jsonPath, mdPath, payload } = engine.writeReports({
    module: args.module || (args.resume ? 'Active Form (--resume)' : 'Verify Only'),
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
