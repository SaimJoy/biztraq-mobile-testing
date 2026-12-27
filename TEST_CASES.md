# BizTRAQ Mobile — Master Test Case Tracker

> Single unified test case file for `com.triulta.biztraq` (`BizTRAQ.apk`, v2.0.40309) across all clients (**NWP**, **BTT**, **Triulta**).
> Auto-generated from [CLIENT_MODULES.md](CLIENT_MODULES.md) by [generate_test_cases.mjs](scripts/generate_test_cases.mjs).
> **Rule:** Every sub-module form (open → input relevant data → save/submit → reopen verify) is **one single test case**. This file preserves **status only** (`PASSED` / `FAILED` / `PENDING`). All failed test reports and details live in [FAILED_REPORTS.md](FAILED_REPORTS.md).

*Last updated: 2026-12-27*

## Clients / Companies

| Client Key | Company / Client | Username | Test Cases |
|---|---|---|---:|
| `nwp` | NWP | `nwp.support2` | 6 |
| `btt` | BTT | `BTT.Support` | 85 |
| `triulta` | Triulta | `joy.triulta` | 63 |

## Quick Run Commands

```powershell
# List or search test cases
node scripts/run_test.mjs --list
node scripts/run_test.mjs --list --client btt --status PENDING
node scripts/run_test.mjs --find "licenses"

# Execute a single test case by ID, alias, or keyword
node scripts/run_test.mjs NWP-002              # by Test Case ID
node scripts/run_test.mjs TC-012               # by legacy alias
node scripts/run_test.mjs "btt store profiles" # by keyword
node scripts/run_test.mjs --client triulta "fleet"
node scripts/run_test.mjs BTT-001 --dry-run    # preview plan without running emulator
```

## Overall Status Summary

| Status | Count |
|---|---:|
| **PASSED** | 2 |
| **FAILED** | 1 |
| **PENDING** | 151 |
| **Total** | **154** |

---

## NWP (`nwp` — `nwp.support2`) — 6 Test Cases

PASSED: **2** · FAILED: **1** · PENDING: **3**

| ID | Aliases | Module | Sub-Module | Status |
|---|---|---|---|---|
| **NWP-001** | `TC-010`, `nwp-stores` | Operations | Stores | **PASSED** |
| **NWP-002** | `TC-012`, `nwp-licenses` | Operations | Licenses & Permits | **PENDING** |
| **NWP-003** | `TC-013`, `nwp-store-assets` | Operations | Store Assets | **PENDING** |
| **NWP-004** | `TC-014`, `nwp-it-assets` | Operations | IT Assets | **PENDING** |
| **NWP-005** | `TC-008`, `TC-015`, `nwp-tickets` | Operations | Tickets | **FAILED** |
| **NWP-006** | `TC-004`, `TC-002`, `TC-003`, `nwp-walk`, `walk-the-store` | Operations | Walk the Store | **PASSED** |

---

## BTT (`btt` — `BTT.Support`) — 85 Test Cases

PASSED: **0** · FAILED: **0** · PENDING: **85**

| ID | Aliases | Module | Sub-Module | Status |
|---|---|---|---|---|
| **BTT-001** | — | CRM | Lead Generation | **PENDING** |
| **BTT-002** | — | CRM | Prospects | **PENDING** |
| **BTT-003** | — | CRM | Account Profiles | **PENDING** |
| **BTT-004** | — | CRM | Opportunities | **PENDING** |
| **BTT-005** | — | CRM | Sales Calendar | **PENDING** |
| **BTT-006** | — | Contract Management | Client Contracts | **PENDING** |
| **BTT-007** | — | Contract Management | LOI | **PENDING** |
| **BTT-008** | — | Contract Management | Vendor Contracts | **PENDING** |
| **BTT-009** | — | Contract Management | Partnership Agreements | **PENDING** |
| **BTT-010** | — | Contract Management | Contract Expiration Calendar | **PENDING** |
| **BTT-011** | — | Contract Management | Contracts in Negotiations | **PENDING** |
| **BTT-012** | — | Contract Management | Lease | **PENDING** |
| **BTT-013** | — | Contract Management | Utilities & Services Contracts | **PENDING** |
| **BTT-014** | — | Contract Management | NDAs | **PENDING** |
| **BTT-015** | — | Contract Management | Insurance Contracts | **PENDING** |
| **BTT-016** | — | Human Resource | Employees | **PENDING** |
| **BTT-017** | — | Human Resource | Applicants | **PENDING** |
| **BTT-018** | — | Human Resource | Forms | **PENDING** |
| **BTT-019** | — | Human Resource | Policies & Procedures | **PENDING** |
| **BTT-020** | — | Human Resource | Time-Off Setup | **PENDING** |
| **BTT-021** | — | Human Resource | I-9 | **PENDING** |
| **BTT-022** | — | Human Resource | Job Descriptions | **PENDING** |
| **BTT-023** | — | Human Resource | Time-off Requests | **PENDING** |
| **BTT-024** | — | Tickets, Tasks & Reviews | COBAIT | **PENDING** |
| **BTT-025** | — | Tickets, Tasks & Reviews | All Assignments | **PENDING** |
| **BTT-026** | — | Tickets, Tasks & Reviews | My Assignments | **PENDING** |
| **BTT-027** | — | Procurement | Quotation | **PENDING** |
| **BTT-028** | — | Procurement | Requisitions | **PENDING** |
| **BTT-029** | — | Procurement | Purchase Order | **PENDING** |
| **BTT-030** | — | Procurement | Quotes Line Items | **PENDING** |
| **BTT-031** | — | Procurement | Requisition Line Items | **PENDING** |
| **BTT-032** | — | Procurement | Purchase Order Line Items | **PENDING** |
| **BTT-033** | — | Asset Managment | Building & Real Estate | **PENDING** |
| **BTT-034** | — | Asset Managment | Vehicles | **PENDING** |
| **BTT-035** | — | Asset Managment | Site Assets | **PENDING** |
| **BTT-036** | — | Asset Managment | Machinery & Equipment | **PENDING** |
| **BTT-037** | — | Asset Managment | Furniture & Fixtures | **PENDING** |
| **BTT-038** | — | Asset Managment | IT Assets | **PENDING** |
| **BTT-039** | — | Asset Managment | Office Equipment | **PENDING** |
| **BTT-040** | — | Asset Managment | IT Software | **PENDING** |
| **BTT-041** | — | Corporate Governace | Corporate Articles, Bylaws & Agreements | **PENDING** |
| **BTT-042** | — | Corporate Governace | Policies & Procedures | **PENDING** |
| **BTT-043** | — | Store Opearations | Store Profiles | **PENDING** |
| **BTT-044** | — | Store Opearations | Store Assets | **PENDING** |
| **BTT-045** | — | Store Opearations | Vendor Contracts | **PENDING** |
| **BTT-046** | — | Store Opearations | Incident Report | **PENDING** |
| **BTT-047** | — | Store Opearations | Licenses | **PENDING** |
| **BTT-048** | — | Store Opearations | Permits | **PENDING** |
| **BTT-049** | — | Store Opearations | Fuel Data | **PENDING** |
| **BTT-050** | — | License & Permit Management | Licenses | **PENDING** |
| **BTT-051** | — | License & Permit Management | Permits | **PENDING** |
| **BTT-052** | — | Insurance Management | Insurance Policies | **PENDING** |
| **BTT-053** | — | Insurance Management | COI Tracker | **PENDING** |
| **BTT-054** | — | Insurance Management | Claims | **PENDING** |
| **BTT-055** | — | Healthcare Solutions | Vendor Contracts | **PENDING** |
| **BTT-056** | — | Healthcare Solutions | NDAs | **PENDING** |
| **BTT-057** | — | Healthcare Solutions | Business Associate Agreements | **PENDING** |
| **BTT-058** | — | Healthcare Solutions | Corporate Articles, Bylaws & Agreements | **PENDING** |
| **BTT-059** | — | Healthcare Solutions | Policies & Procedures | **PENDING** |
| **BTT-060** | — | Healthcare Solutions | Individual Credential Register | **PENDING** |
| **BTT-061** | — | Healthcare Solutions | Credentialing Requirements | **PENDING** |
| **BTT-062** | — | Healthcare Solutions | Insurance Policies | **PENDING** |
| **BTT-063** | — | Healthcare Solutions | COI Tracker | **PENDING** |
| **BTT-064** | — | Healthcare Solutions | Claims | **PENDING** |
| **BTT-065** | — | HIPAA | Policies & Procedures | **PENDING** |
| **BTT-066** | — | HIPAA | Business Continuity | **PENDING** |
| **BTT-067** | — | HIPAA | Assessment Reports | **PENDING** |
| **BTT-068** | — | Project Management | Construction Project | **PENDING** |
| **BTT-069** | — | Calendar | Time-Off Calendar | **PENDING** |
| **BTT-070** | — | Calendar | Expiration Calendar | **PENDING** |
| **BTT-071** | — | Calendar | Contract | **PENDING** |
| **BTT-072** | — | Case Management | Cases | **PENDING** |
| **BTT-073** | — | Case Management | Billing | **PENDING** |
| **BTT-074** | — | Credential & Certification | Individual Credential Register | **PENDING** |
| **BTT-075** | — | Credential & Certification | Credentialing Requirements | **PENDING** |
| **BTT-076** | — | Information Hub | Contracts & Agreements | **PENDING** |
| **BTT-077** | — | Information Hub | Invoices | **PENDING** |
| **BTT-078** | — | Information Hub | Assets & Equipment | **PENDING** |
| **BTT-079** | — | Information Hub | Employee Records (HR) | **PENDING** |
| **BTT-080** | — | Information Hub | Corporate Governance | **PENDING** |
| **BTT-081** | — | Information Hub | Compliance & Risk | **PENDING** |
| **BTT-082** | — | Information Hub | Documents | **PENDING** |
| **BTT-083** | — | Information Hub | Sub Invoices | **PENDING** |
| **BTT-084** | — | Data Room | Projects | **PENDING** |
| **BTT-085** | — | Data Room | Data Room Projects | **PENDING** |

---

## Triulta (`triulta` — `joy.triulta`) — 63 Test Cases

PASSED: **0** · FAILED: **0** · PENDING: **63**

| ID | Aliases | Module | Sub-Module | Status |
|---|---|---|---|---|
| **TRI-001** | — | Task Management | Task Assignment | **PENDING** |
| **TRI-002** | — | Task Management | Feature List | **PENDING** |
| **TRI-003** | — | Task Management | All Assignments | **PENDING** |
| **TRI-004** | — | Task Management | My Assignments | **PENDING** |
| **TRI-005** | — | Task Management | All Clients | **PENDING** |
| **TRI-006** | — | Task Management | Biztraq QA- Notes | **PENDING** |
| **TRI-007** | — | Development | Task Assignment | **PENDING** |
| **TRI-008** | — | Development | Feature List | **PENDING** |
| **TRI-009** | — | Development | Released | **PENDING** |
| **TRI-010** | — | Development | Task In QA | **PENDING** |
| **TRI-011** | — | Development | All Assignments | **PENDING** |
| **TRI-012** | — | Development | My Assignments | **PENDING** |
| **TRI-013** | — | HRM Solution | Employee | **PENDING** |
| **TRI-014** | — | HRM Solution | Candidates | **PENDING** |
| **TRI-015** | — | All Field | T_5_All_field | **PENDING** |
| **TRI-016** | — | All Field | T_6_all | **PENDING** |
| **TRI-017** | — | All Field | Test_1 | **PENDING** |
| **TRI-018** | — | All Field | T_WF_C_asgnmnt | **PENDING** |
| **TRI-019** | — | All Field | T_WF_all | **PENDING** |
| **TRI-020** | — | All Field | List | **PENDING** |
| **TRI-021** | — | All Field | Issue Report | **PENDING** |
| **TRI-022** | — | All Field | Medicine List | **PENDING** |
| **TRI-023** | — | All Field | Testing Rules of Field | **PENDING** |
| **TRI-024** | — | All Field | Admission | **PENDING** |
| **TRI-025** | — | All Field | T_2_ccc | **PENDING** |
| **TRI-026** | — | All Field | Dup_2 | **PENDING** |
| **TRI-027** | — | All Field | Dup of library | **PENDING** |
| **TRI-028** | — | All Field | Test _RT_dropdown | **PENDING** |
| **TRI-029** | — | All Field | T_WF_E-mail_SMS | **PENDING** |
| **TRI-030** | — | All Field | T_3 | **PENDING** |
| **TRI-031** | — | All Field | T_4 | **PENDING** |
| **TRI-032** | — | All Field | T7_all | **PENDING** |
| **TRI-033** | — | All Field | Work | **PENDING** |
| **TRI-034** | — | All Field | PDF Setup test | **PENDING** |
| **TRI-035** | — | Asset Management | Store Assest | **PENDING** |
| **TRI-036** | — | Asset Management | IT Assest | **PENDING** |
| **TRI-037** | — | Asset Management | Real Estate | **PENDING** |
| **TRI-038** | — | Asset Management | Vehicles | **PENDING** |
| **TRI-039** | — | Asset Management | Machine and Equipments | **PENDING** |
| **TRI-040** | — | Asset Management | Furnitures | **PENDING** |
| **TRI-041** | — | Asset Management | Office Equipments | **PENDING** |
| **TRI-042** | — | Asset Management | Software | **PENDING** |
| **TRI-043** | — | Employee | Employee | **PENDING** |
| **TRI-044** | — | SLP Asset Management | Fleet | **PENDING** |
| **TRI-045** | — | SLP Asset Management | Store Assets | **PENDING** |
| **TRI-046** | — | SLP Asset Management | IT Assets | **PENDING** |
| **TRI-047** | — | CRM-new | CRM-new | **PENDING** |
| **TRI-048** | — | CRM-TEST | All Assignments | **PENDING** |
| **TRI-049** | — | CRM-TEST | Wish List | **PENDING** |
| **TRI-050** | — | CRM-TEST | Build Dates | **PENDING** |
| **TRI-051** | — | CRM-TEST | Modules | **PENDING** |
| **TRI-052** | — | Leave | Test Cases | **PENDING** |
| **TRI-053** | — | Leave | Testing | **PENDING** |
| **TRI-054** | — | Leave | Requirements | **PENDING** |
| **TRI-055** | — | Invoicing | Line Item (Quotes) | **PENDING** |
| **TRI-056** | — | Invoicing | Quotation | **PENDING** |
| **TRI-057** | — | Invoicing | Requisitions | **PENDING** |
| **TRI-058** | — | Invoicing | Purchase Order | **PENDING** |
| **TRI-059** | — | Invoicing | Quotes Line Items | **PENDING** |
| **TRI-060** | — | Invoicing | Requisition Line Items | **PENDING** |
| **TRI-061** | — | Invoicing | Purchase Order Line Items | **PENDING** |
| **TRI-062** | — | PMO | Project Managment | **PENDING** |
| **TRI-063** | — | PMO | Project Task | **PENDING** |

---

## Historical NWP Detailed Test Cases (`TC-001`–`TC-015`)

| ID | Client | Module / Sub-Module | Test Case Title | Steps | Expected Result | Status |
|---|---|---|---|---|---|---|
| **TC-001** | NWP | Auth / Navigation | Launch app & sign in | 1. Launch app. 2. Sign in as `nwp.support2`. 3. Tap **Operations**. | Opens **Operations** sub-modules grid. | **PASSED** |
| **TC-002** | NWP | Walk the Store | Add new record — Run 1 (initial E2E) | 1. Open **Walk the Store → +**. 2. Fill fields & signature. 3. Save & reopen. | Record saves and entered fields persist. | **PASSED** |
| **TC-003** | NWP | Walk the Store | Add new record — Run 2 (Gallery + pre-filled guards) | 1. Open **Walk the Store → +**. 2. Fill with Gallery photos. 3. Save & reopen. | All fields filled with 0 skips and persisted. | **FAILED** |
| **TC-004** | NWP | Walk the Store | Add new record — Run 3 (one-word inputs + recovery) | 1. Open **Walk the Store → +**. 2. Fill all 14 sections. 3. Save & verify. | Zero skips; all 14 sections at 100%; signature persists. | **PASSED** |
| **TC-005** | NWP | Walk the Store | Conditional photo persistence (Car Wash & Maintenance) | 1. Select `Yes` & upload conditional photos. 2. Save & reopen. | Conditional photos remain visible on reopen. | **FAILED** |
| **TC-006** | NWP | Walk the Store | Total Result score calculation boundary check | 1. Answer `Yes` to all scoring radios. 2. Save & reopen. | `Total Result (100%)` equals `100.00`. | **FAILED** |
| **TC-007** | NWP | Walk the Store | Date format consistency (Add vs Reopen) | 1. Check date on Add form. 2. Save & compare on reopen. | Same calendar date preserved. | **PASSED** |
| **TC-008** | NWP | Tickets (Assignments) | New Ticket `Save & Close` submission | 1. Open **Tickets → ⋮ → Ticket**. 2. Fill fields. 3. Tap **Save & Close**. | Ticket saves and returns to list. | **FAILED** |
| **TC-009** | NWP | Stores | Cascading `Record Lookup` (`Store Name *`) | 1. Open **Stores → +**. 2. Tap `Store Name *`. 3. Select Company → Site → **OK**. | `Store Name *` populates with selected site. | **PASSED** |
| **TC-010** | NWP | Stores | Add new record E2E (`Save Record` + `Form View`) | 1. Open **Stores → +**. 2. Fill & save. 3. Reopen newest record in `Form View`. | Saves on Attempt 1 with no infinite scrolling. | **PASSED** |
| **TC-011** | NWP | Stores | `Store Number` & `Dates` persistence after Save | 1. Enter `Store Number` & `Dates`. 2. Save & reopen in `Form View`. | Values persist in `Form View`. | **FAILED** |
| **TC-012** | NWP | Licenses & Permits | Add new record E2E (`Record Lookup` + `Upload File`) | 1. Run `node scripts/run_test.mjs NWP-002`. | Saves and persists on reopen. | **PENDING** |
| **TC-013** | NWP | Store Assets | Add new record E2E | 1. Run `node scripts/run_test.mjs NWP-003`. | Saves and persists on reopen. | **PENDING** |
| **TC-014** | NWP | IT Assets | Add new record E2E | 1. Run `node scripts/run_test.mjs NWP-004`. | Saves and persists on reopen. | **PENDING** |
| **TC-015** | NWP | Tickets (Assignments) | Retest New Ticket after backend fix | 1. Re-run `NWP-005` after fix. | Ticket saves cleanly. | **PENDING** |

---

## Linked Files

- **Failed Test Reports (separate log):** [FAILED_REPORTS.md](FAILED_REPORTS.md)
- **Client Modules Map:** [CLIENT_MODULES.md](CLIENT_MODULES.md)
- **Machine-Readable Registry:** [test_cases.json](scripts/registry/test_cases.json)
- **Unified Runner (ID / alias / keyword):** [run_test.mjs](scripts/run_test.mjs) · [generate_test_cases.mjs](scripts/generate_test_cases.mjs)
- **Dedicated Walk the Store Runner (NWP only):** [walk_the_store_runner.mjs](scripts/walk_the_store_runner.mjs) · [walk_the_store_profile.mjs](scripts/lib/walk_the_store_profile.mjs)
- **Generic Runner (direct `--module` mode):** [biztraq_form_runner.mjs](scripts/biztraq_form_runner.mjs)
- **Click Recorder (for new field types):** [record_clicks.mjs](scripts/record_clicks.mjs)

