# BizTRAQ Mobile Test Automation

Test automation for the BizTRAQ Android app (`com.triulta.biztraq`, API host `https://biztraqonline.com`).

This repository contains two test harnesses:
1. **Self-healing Node.js black-box automation** (`scripts/`) — dynamically discovers and fills BizTRAQ sub-module forms across clients using Android UI accessibility trees (`adb` / `uiautomator dump`).
2. **Flutter test harness** (`test/`, `patrol_test/`) — Riverpod unit/widget tests, Patrol E2E tests, and GitHub Actions workflow. Setup details are in [SETUP.md](SETUP.md).

---

## Key Documents

| File | Purpose |
|---|---|
| [TEST_CASES.md](TEST_CASES.md) | **Single unified test case file** for all clients (**NWP**: 6, **BTT**: 85, **Triulta**: 63 — **154** sub-module test cases + `TC-001`–`TC-015`). Preserves **status only** (`PASSED` / `FAILED` / `PENDING`). |
| [FAILED_REPORTS.md](FAILED_REPORTS.md) | Dedicated separate log for all **failed test reports**, defect details, and evidence links (auto-updated by `run_test.mjs`). |
| [CLIENT_MODULES.md](CLIENT_MODULES.md) | Discovered module & sub-module hierarchy for **NWP**, **BTT** (18 modules), and **Triulta** (12 modules). *(Note: `Walk the Store` is NWP-only.)* |
| [issues/](issues/) | Detailed bug reports & screenshot evidence (e.g. [ISSUE_new_ticket_save_unexpected_error.md](issues/ISSUE_new_ticket_save_unexpected_error.md)). |
| [scripts/README.md](scripts/README.md) | Architecture, field-type detection rules, and advanced automation flags. |

---

## Quick Start (Unified Test Case Runner)

Every sub-module form (**open → input relevant data → save/submit → reopen verify**) is registered as **one single test case** in [scripts/registry/test_cases.json](scripts/registry/test_cases.json) and can be executed by **ID**, **legacy alias**, or **keyword**.

### 1. List or search test cases
```powershell
node scripts/run_test.mjs --list
node scripts/run_test.mjs --list --client nwp
node scripts/run_test.mjs --list --client btt --status PENDING
node scripts/run_test.mjs --find "licenses"
```

### 2. Run a single test case (ID, alias, or keyword)
```powershell
node scripts/run_test.mjs NWP-002                  # by Test Case ID
node scripts/run_test.mjs TC-012                   # by legacy alias
node scripts/run_test.mjs "btt store profiles"     # by keyword (typo-tolerant)
node scripts/run_test.mjs --client triulta "fleet" # client + keyword
node scripts/run_test.mjs BTT-043 --switch-client  # clean login switch to BTT
node scripts/run_test.mjs NWP-006 --resume         # run directly on open form
node scripts/run_test.mjs BTT-001 --dry-run        # preview plan without emulator
```

### 3. Other useful scripts
```powershell
# Dedicated NWP-only Walk the Store runner
node scripts/walk_the_store_runner.mjs --resume

# Generic runner with explicit module path
node scripts/biztraq_form_runner.mjs --client btt --module "Store Opearations > Store Profiles"

# Discover modules/sub-modules for a client
node scripts/discover_modules.mjs --client btt --out reports/modules_btt.json

# Regenerate TEST_CASES.md, FAILED_REPORTS.md, and test_cases.json from CLIENT_MODULES.md
node scripts/generate_test_cases.mjs

# Record manual taps for unfamiliar field types
node scripts/record_clicks.mjs --seconds 60 --out recorded_clicks.json
```

### 4. Run offline unit tests
```powershell
node scripts/test_registry.mjs
node scripts/test_field_classifier.mjs
```

---

## Credentials Setup

Never commit passwords. Store client credentials in either:
- Local gitignored config `scripts/config/clients.local.json` (keys: `nwp`, `btt`, `triulta`), **or**
- Environment variables `BIZTRAQ_USER` and `BIZTRAQ_PASS`.

---

## Flutter Test Harness

See [SETUP.md](SETUP.md) for Flutter/Dart SDK setup, emulator configuration, and Patrol test execution.
