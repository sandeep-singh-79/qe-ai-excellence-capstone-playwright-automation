# RCA Defect Clustering Report (FINAL)
**Generated:** 2026-12-02T12:23:54.330Z
**Failed Tests:** 2 | **Clusters:** 2 (heal: 2, escalate: 0, skip: 0)

## RCA-001: test-script-bug [P2] (known-recurring) -> `heal`
- **Signature:** `TypeError: Cannot read properties of undefined (reading 'id')`
- **Blast Radius:** 1 test(s), 1 spec(s), 0 AC(s)
- **Specs:** api-bookings.spec.ts
- **Prior Memory (2026-12-02T12:22:40.223Z):** decision=`heal` — Recurring test-script-bug already seen in prior memory (2026-12-02T11:12:30.735Z); avoid repeating failed fix.
- **Prior Notes:** RCA triage action=heal; inspect test-results error-context.md for api-bookings.spec.ts.
  - **decrements available seats atomically after booking** (`api-bookings.spec.ts`): TypeError: Cannot read properties of undefined (reading 'id') | TypeError: Cannot read properties of undefined (reading 'id') |     at C:\Users\Sandeep\OneDrive - R Systems International Ltd\Data\Projects\QE_AI_Excellence\Capstone\playwright-automation\tests\eventhub\api\api-bookings.spec.ts:62:40 | TypeError: Cannot read properties of undefined (reading 'id')
    - Trace: `npx playwright show-trace "test-results/eventhub-api-api-bookings--0d3f0-ts-atomically-after-booking-chromium/trace.zip"`
    - DOM Snapshot: `test-results/eventhub-api-api-bookings--0d3f0-ts-atomically-after-booking-chromium/error-context.md`

## RCA-002: test-script-bug [P2] (known-recurring) -> `heal`
- **Signature:** `TimeoutError: locator.click: Timeout <MS> exceeded. :: - waiting for getByRole('button', { name: '+', exact: true })`
- **Blast Radius:** 1 test(s), 1 spec(s), 0 AC(s)
- **Specs:** booking.spec.ts
- **Prior Memory (2026-12-02T12:22:40.223Z):** decision=`heal` — Recurring test-script-bug already seen in prior memory (2026-12-02T11:12:30.735Z); avoid repeating failed fix.
- **Prior Notes:** RCA triage action=heal; inspect test-results error-context.md for booking.spec.ts.
  - **total price follows the number of tickets selected** (`booking.spec.ts`): TimeoutError: locator.click: Timeout 10000ms exceeded. | Call log: |   - waiting for getByRole('button', { name: '+', exact: true }) |     - locator resolved to <button disabled type="button" class="w-9 h-9 rounded-lg border border-gray-300 flex items-center justify-center text-lg font-bold hover:bg-gray-100 transition-colors disabled:opacity-40">+</button>
    - Trace: `npx playwright show-trace "test-results/eventhub-ui-booking-Bookin-d2056--number-of-tickets-selected-chromium/trace.zip"`
    - DOM Snapshot: `test-results/eventhub-ui-booking-Bookin-d2056--number-of-tickets-selected-chromium/error-context.md`
    - Screenshot: `test-results/eventhub-ui-booking-Bookin-d2056--number-of-tickets-selected-chromium/test-failed-1.png`
