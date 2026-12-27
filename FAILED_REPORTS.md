# BizTRAQ Failed Test Reports

> Dedicated failure log kept separate from [TEST_CASES.md](TEST_CASES.md).
> Auto-updated whenever `scripts/run_test.mjs` records a `FAILED` result (and cleared if the test later passes).

*Last updated: 2026-12-27*

## 1. Failed Sub-Module Test Cases (Auto-Tracked)

Total currently failing: **1**

| ID | Aliases | Client | Module / Sub-Module | Failure Summary | Last Run | Report / Issue |
|---|---|---|---|---|---|---|
| **NWP-005** | `TC-008`, `TC-015`, `nwp-tickets` | NWP | Operations > Tickets | Save & Close shows transient red snackbar "An unexpected error occurred. Please try again later." Deferred as separate testcase. | — | [issue](issues/ISSUE_new_ticket_save_unexpected_error.md) |

---

## 2. Historical & Defect Failure Reports (`TC-001`–`TC-015`)

| TC ID | Client | Module / Sub-Module | Failure Details & Evidence |
|---|---|---|---|
| **TC-003** | NWP | Walk the Store (Run 2) | Audit: `214 PASS / 15 FAIL / 8 unverified` (Restroom/Driveway skips due to post-Gallery auto-scroll + conditional photo app bug). Superseded by Run 3 (`TC-004` `PASSED`). |
| **TC-005** | NWP | Walk the Store (Conditional Photos) | **Confirmed app defect across Runs 1, 2, & 3:** sibling conditional `Comments` and radios persisted, but Car Wash outside photo + all 3 Maintenance conditional `Photo`/`Photos` returned `0 thumbnail(s) visible` on reopen. |
| **TC-006** | NWP | Walk the Store (Total Result Score) | **`Total Result (100%)` displayed `100.13`** when all 14 sections hit max points in Run 3 (exceeds `100.00`). |
| **TC-008** | NWP | Tickets (Assignments) | Spinner ~0.4s → transient red snackbar **`"An unexpected error occurred. Please try again later."`** at ~2.2s → auto-dismisses at ~5.7s. Reproduces with `Resolution` unchecked and without `35.png`. Full report: [ISSUE_new_ticket_save_unexpected_error.md](issues/ISSUE_new_ticket_save_unexpected_error.md). |
| **TC-011** | NWP | Stores (`Store Number` & `Dates`) | Visually observed blank `Store Number`, `Start Date`, and `End Date` on reopened **`Stores / Airport Burger King`** (`Form View`). Needs clean re-check to confirm whether app drops them or fill step missed them during lookup exit. |

---

## 3. Modules Flagged for Manual Discovery Re-Check

| ID | Client | Module | Reason |
|---|---|---|---|
| **TRI-043** | TRIULTA | Employee | Needs manual re-check — automated tap landed on `All Clients` ticket list while Home was scrolling |
| **TRI-047** | TRIULTA | CRM-new | Needs manual re-check — automated tap landed on `All Assignments` ticket list while Home was scrolling |

