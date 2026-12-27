# Issue: New Ticket `Save & Close` Fails With "An unexpected error occurred. Please try again later."

- **Status:** Open (Reproducible)
- **Severity:** High (Blocks creating a new Ticket from the mobile app)
- **Reported Date:** 2026-12-26
- **Module / Screen:** `Operations › Tickets › All Assignments / New Ticket`
- **App:** `com.triulta.biztraq` (`BizTRAQ.apk`, v2.0.40309, release build)
- **Environment:** Android Emulator `medium_phone` (`emulator-5554`, 1080×2400)
- **Account:** `nwp.support2` *(password omitted)*

---

## Summary

Tapping **Save & Close** on the **All Assignments / New Ticket** form displays a brief loading spinner (~0.4s), then fails with a transient red snackbar:

> **`An unexpected error occurred. Please try again later.`**

The snackbar auto-dismisses after ~2–3 seconds, leaving the user on the **New Ticket** form with no field-level validation message, no actionable error detail, and no ticket created.

---

## Steps to Reproduce

1. Launch BizTRAQ and sign in as `nwp.support2`.
2. Navigate to **Operations → Tickets** (`All Assignments`).
3. Tap the top-right overflow menu (`⋮` / `Show menu`) → select **Ticket** to open **All Assignments / New Ticket**.
4. In the top checkboxes card, leave `Ticket Notification` checked and check `Client Ticket` and `Billable`.
5. Under **Ticket**:
   - Enter **`Title *`**: `Title verified ok`
   - Leave **`Summary`** empty (or note that entering text via the rich-text WebView editor does not persist visibly on the form preview).
   - Keep pre-filled values: **`Priority`**: `Low`, **`Submodule *`**: `All Assignments`, **`Type *`**: `Test`, **`Sub Type`**: `Test`, **`Created From`**: `Phone Call`.
6. Expand **Association** (observed pre-filled `Contact Group`: `NWP Group (My Company)`, `Company`: `Northwest Petroleum`, `Sites`: selected, `Associated Person(s)`: none).
7. Expand **Assignment** (observed `Assigned Company`: `Northwest Petroleum`, `Assigned To`: `Select...`).
8. Expand **Dates** and select **`Due Date`**: `12-26-2026` (`Days Remaining (Due Date) : 1`).
9. Expand **Status** (keep pre-filled **`Status *`**: `New`).
10. Expand **Documents & Notes**:
    - Leave **`Initial Note`** blank.
    - *(Optional — error reproduces both with and without these)* Check **`Resolution`** and attach a PNG from **Gallery** (e.g., `35.png`).
11. Tap **Save & Close**.

---

## Actual Result

- **~0.4s after tap:** `Cancel` disables and `Save & Close` shows a loading spinner.
- **~2.2s after tap:** Red snackbar appears at the bottom:
  `An unexpected error occurred. Please try again later.`
- **~5.7s after tap:** Snackbar auto-dismisses and the screen remains on **All Assignments / New Ticket**.
- No field is highlighted as invalid, and `logcat` for PID `4228` emits no Flutter/HTTP error details (release build strips debug logs).

---

## Expected Result

- If all required fields are valid, **Save & Close** should save the ticket and navigate back to `All Assignments` with the new ticket visible in the list.
- If a specific field or server rule rejects the request, the app should display a clear, persistent validation/error message explaining what failed instead of a generic transient snackbar.

---

## Isolation Checks Performed

| Test Variation | `Resolution` | Attachment (`35.png`) | Result |
|---|---|---|---|
| Original submission | Checked | Attached | Red snackbar: `An unexpected error occurred. Please try again later.` |
| Uncheck `Resolution` | Unchecked | Attached | Same failure; stayed on **New Ticket** |
| Uncheck `Resolution` + remove `35.png` | Unchecked | Removed | Red snackbar: `An unexpected error occurred. Please try again later.` |

**Conclusion:** Neither the `Resolution` checkbox nor the attached `35.png` file is the sole cause of the error.

### Additional Observations to Check on Backend / App Side
1. **Rich-text WebView fields (`Summary` and `Initial Note`)** remained empty (`Tap to enter summary...` / `Tap to enter note...`) after returning from the editor modal.
2. **`Assigned To`** was left at `Select...` and **`Associated Person(s)`** had no options (`No data found`).
3. **`Due Date`** (`12-26-2026`, same day as `Start Date`) showed `Days Remaining (Due Date) : 1`.
4. **`logcat` note:** Release build emits zero API/HTTP error logs; inspect backend API logs for the `New Ticket` create endpoint to capture the exact HTTP status code and exception stack trace.

---

## Evidence (Screenshots)

- Top form state before Save: [ticket_save_00_top_fields.png](evidence/ticket_save_00_top_fields.png)
- ~0.4s after tap (spinner active): [ticket_save_01_spinner.png](evidence/ticket_save_01_spinner.png)
- ~2.2s after tap (red error snackbar): [ticket_save_02_error_snackbar.png](evidence/ticket_save_02_error_snackbar.png)
- ~5.7s after tap (snackbar auto-dismissed): [ticket_save_03_snackbar_dismissed.png](evidence/ticket_save_03_snackbar_dismissed.png)
- Reproduced with `Resolution` unchecked & no attachment: [ticket_save_04_repro_no_attachment_no_resolution.png](evidence/ticket_save_04_repro_no_attachment_no_resolution.png)

---

## Automation Impact Note

During this test run, the dynamic form runner (`scripts/lib/form_engine.mjs`) missed the ~2–3s snackbar and retried Save because:
1. Its poll loop slept 2s + ~3s `uiautomator dump` per iteration (45 iterations ≈ ~3m 47s per attempt instead of 90s).
2. `validationErrors` did not match `"unexpected error"` / `"try again later"`.
3. `fillFormTopToBottom()` scrolled back to the top even when the Save button was in the footer (`Save & Close`).
