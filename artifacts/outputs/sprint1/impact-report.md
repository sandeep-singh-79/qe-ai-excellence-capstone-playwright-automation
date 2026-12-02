# Impact Analysis & Risk-Based Test Selection Report
**Generated:** 2026-12-02T11:17:20.730Z | **Mode:** `targeted` | **Core Escalation:** `false`
**Changed Files:** 3 | **Impacted Domains:** bookings
**Selected:** 11 / 23 specs (Tier 1 Smoke: 6, Tier 2 Impacted: 5, Deferred: 12)

## Tier 1 — Mandatory Smoke Floor
- `tests/eventhub/api/api-auth.spec.ts` (score=100, mandatory-smoke-floor)
- `tests/eventhub/api/api-health.spec.ts` (score=100, mandatory-smoke-floor)
- `tests/eventhub/api/gen_auth.spec.ts` (score=100, mandatory-smoke-floor)
- `tests/eventhub/api/gen_health.spec.ts` (score=100, mandatory-smoke-floor)
- `tests/eventhub/ui/auth.spec.ts` (score=100, mandatory-smoke-floor)
- `tests/eventhub/ui/gen_auth.spec.ts` (score=100, mandatory-smoke-floor)

## Tier 2 — Impacted Regression (Risk-Ranked)
- `tests/eventhub/ui/booking.spec.ts` (score=120, domain:bookings, tag:bookings, memory:recurring(5))
- `tests/eventhub/api/api-bookings.spec.ts` (score=110, domain:bookings, tag:bookings, memory:recurring(2))
- `tests/eventhub/ui/gen_user-profile-my-bookings.spec.ts` (score=100, domain:bookings, rtm:P1, memory:recurring(4))
- `tests/eventhub/api/gen_bookings.spec.ts` (score=80, domain:bookings, memory:recurring(5))
- `tests/eventhub/ui/gen_booking-flow.spec.ts` (score=80, domain:bookings, memory:recurring(10))

## Unauthored / New Test Gaps
- **NEW-bookings-waitlist** [P1] (app-diff): Route /bookings/waitlist detected in app diff but absent from openapi.json/rtm.json
- **MOD-DELETE-bookings-id** [P1] (app-diff-modified): Existing route DELETE /bookings/:id behavior modified in diff; review for new boundary/negative cases
