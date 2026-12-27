# BizTRAQ Self-Healing Dynamic Form Automation

Zero-dependency Node.js (`v20+`) automation engine for black-box testing of any sub-module form in the BizTRAQ Android app (`com.triulta.biztraq`).

## Why Dynamic & Self-Healing?

Every BizTRAQ sub-module (**Walk the Store**, **Stores**, **Licenses & Permits**, **Store Assets**, **IT Assets**, **Tickets**, etc.) renders a different form schema, section list, field order, and conditional structure. Instead of hardcoding field names or screen coordinates, this runner inspects Android's live UI accessibility tree (`uiautomator dump`) as it scrolls and adapts automatically:

| Field Type | How It Is Recognized Dynamically | Pre-Filled Guard & Fill Behavior |
|---|---|---|
| **Auto-filled / Calculated / Disabled** | Non-clickable `View` values (totals `0.00`, `21.00`, dates) or `enabled="false"` inputs | **Never modified** (`pre_filled`); final calculated totals captured before Save |
| **Collapsed Section** | Expandable section header with 0 mounted child controls | Automatically expanded and re-scanned |
| **Text / Multiline / Numeric** | `android.widget.EditText` | **Checks pre-filled first** (skips if non-empty & non-placeholder); generates context-aware data (name, caption, note, email, phone, numeric, date) respecting `Maximum N characters` hints; self-heals if tapping opens a Date/Time modal instead of keyboard; safely dismisses keyboard only when `mInputShown=true` |
| **Date / Date-Time / Time Picker** | Clickable fields matching date/datetime/time values or placeholders (`MM-DD-YYYY`, `Select Date`, `HH:MM`) | **Skips if already pre-filled** (e.g. `12-25-2026`); opens empty pickers and auto-confirms both 1-step (Date/Time) and 2-step (Date → OK → Time → OK) dialogs |
| **Dropdown / Selector** | Clickable selector container / placeholder (`Select...`, `Choose...`) | **Skips if already pre-filled** (e.g. `Beechnut Qmart`); opens empty pickers and selects first valid option (or custom override); self-heals if picker turns out to be a Date/Time modal |
| **Radio Group** | `android.widget.RadioGroup` or adjacent `RadioButton` clusters | **Skips if an option is already checked**; picks best positive option (`Yes`, `Pass`, `Good`, ...) or override; retries on Flutter focus-shift; re-scans immediately to discover conditional sub-fields |
| **Checkbox / Switch** | `CheckBox`, `Switch`, or `checkable=true` | **Skips if already checked or disabled**; checks unchecked boxes and verifies state |
| **Image Upload** | `Gallery` + `Camera` button pair (with optional `ImageView` / `HorizontalScrollView` thumbnails above) | **Skips if existing thumbnails already meet minimum count**; auto-generates & pushes dummy PNGs to `/sdcard/Pictures/`, uploads via **Gallery** by default (multi-selecting when min > 1) with automatic **Camera** fallback |
| **File / Document Upload** | `Upload File`, `Choose File`, `Attach File`, `Browse`, `Add Document` buttons | **Skips if a file attachment is already present**; pushes a dummy PDF (`/sdcard/Download/biztraq_dummy_doc.pdf`) & dummy PNGs and selects via Android File Picker / DocumentsUI / Gallery |
| **Signature Pad** | `Signature` container or `Draw` / `Upload` / `Type` / `Clear` buttons | **Checks inset canvas ink & typed signature first — never clears a pre-filled signature**; avoids scrolling through canvas; draws multi-stroke signature, verifies ink via pure-Node PNG pixel diff, falls back to `Type` tab if Draw registers no ink |

## File Structure

- `scripts/run_test.mjs` — **Unified CLI runner** to execute any single sub-module test case by **ID**, **alias**, or **keyword** (auto-updates status in registry & `TEST_CASES.md`)
- `scripts/generate_test_cases.mjs` — Idempotent generator that builds `scripts/registry/test_cases.json`, `TEST_CASES.md`, and `FAILED_REPORTS.md` from `CLIENT_MODULES.md`
- `scripts/registry/test_cases.json` — Single-source-of-truth registry (154 single-form test cases across `nwp`, `btt`, `triulta`)
- `scripts/lib/test_case_registry.mjs` — Registry loader, typo-aware ID/alias/keyword resolver, status updater, and Markdown catalog renderer
- `scripts/lib/profiles.mjs` — Form profile map (`default`, `walk_the_store`)
- `scripts/biztraq_form_runner.mjs` — Generic self-healing runner for any BizTRAQ sub-module (`--module "A > B"`)
- `scripts/walk_the_store_runner.mjs` — Dedicated runner for **Walk the Store** (uses `scripts/lib/walk_the_store_profile.mjs`)
- `scripts/lib/walk_the_store_profile.mjs` — Walk the Store–specific defaults, verify hints, and section-title resolver
- `scripts/lib/form_engine.mjs` — Shared fill / save / reopen / verify engine (handles cascading `Record Lookup`, Gallery uploads, signatures, one-word text inputs, pre-filled guards, post-save exit guard, scrolling module navigation, and `Data View` → `Form View` switching)
- `scripts/lib/ui_parser.mjs` — XML DOM parser, field-type classifier, placeholder detector, and one-word value generator
- `scripts/lib/adb.mjs` — Android SDK `adb` wrapper with stale XML dump protection, dummy PNG/PDF generators, and PNG pixel ink analyzer
- `scripts/record_clicks.mjs` — Touch event recorder for inspecting unfamiliar field interactions
- `scripts/test_field_classifier.mjs` — Offline unit & regression test suite for parser/engine
- `scripts/test_registry.mjs` — Offline unit test suite for registry generation, ID/alias/keyword resolution, and status persistence
- `TEST_CASES.md` (repo root) — **Single unified test case file** for all clients (NWP, BTT, Triulta; status only: `PASSED` / `FAILED` / `PENDING`)
- `FAILED_REPORTS.md` (repo root) — Dedicated separate file holding all failed test reports, error details, and evidence links

## Usage

### 0. Run any single sub-module test case by ID, alias, or keyword (recommended)
```powershell
# List / search
node scripts/run_test.mjs --list
node scripts/run_test.mjs --list --client btt --status PENDING
node scripts/run_test.mjs --find "walk the store"

# Execute a single test case
node scripts/run_test.mjs NWP-002                  # exact ID
node scripts/run_test.mjs TC-012                   # legacy alias
node scripts/run_test.mjs "btt store profiles"     # keyword (typo-tolerant!)
node scripts/run_test.mjs --client triulta "fleet" # client + keyword
node scripts/run_test.mjs BTT-045 --switch-client  # clean login switch to BTT
node scripts/run_test.mjs NWP-006 --resume         # run on already-open form
node scripts/run_test.mjs BTT-001 --dry-run        # preview without touching emulator

# Per-test field overrides (optional): create scripts/registry/overrides/<ID>.json
```

### 1. Walk the Store (dedicated NWP-only runner)
```powershell
node scripts/walk_the_store_runner.mjs
node scripts/walk_the_store_runner.mjs --resume
node scripts/walk_the_store_runner.mjs --verify-only
```

### 2. Any other sub-module (generic runner)
```powershell
# Use stored local client credentials (`btt` or `triulta` in gitignored scripts/config/clients.local.json)
node scripts/biztraq_form_runner.mjs --client btt --module "Operations > Stores"
node scripts/biztraq_form_runner.mjs --client triulta --module "Operations > Licenses & Permits"

# Or pass credentials via environment variables
$env:BIZTRAQ_USER = "your_username"
$env:BIZTRAQ_PASS = "your_password"
node scripts/biztraq_form_runner.mjs --module "Operations > Store Assets"
node scripts/biztraq_form_runner.mjs --module "Operations > IT Assets"
```

### 3. Record clicks on an unfamiliar field type
```powershell
node scripts/record_clicks.mjs --seconds 60 --out recorded_clicks.json
```

### 3. Optional custom field overrides (JSON)
Pass `--overrides overrides.json` with partial label keys to override generated values for specific fields:
```json
{
  "Type your Name": "NWP Support2",
  "Does your location have a car wash": "Yes"
}
```

### Output
Each run writes to `reports/` (or `--report-dir`):
- `report.md` — Markdown test case table (Section, Field, Type, Entered/Auto-Filled, Value After Reopen, Pass/Fail)
- `report.json` — Machine-readable audit trail
- `screenshots/` — Key visual evidence (top totals, signature before/after, post-save list, reopened record screens)
