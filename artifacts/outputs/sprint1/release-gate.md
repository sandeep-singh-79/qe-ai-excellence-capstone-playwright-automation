# Deterministic Release Gate & HITL Sign-Off Brief
**Generated:** 2026-12-02T12:23:54.357Z | **Verdict:** `NO-GO` | **Blocking Failures:** 1

## Policy Checks
| Check | Status | Actual | Threshold | Blocking |
|---|---|---|---|---|
| Latency & Token Guardrails Clear (`GATE-GUARDRAILS`) | PASS | durationExceeded=false, budgetExceeded=false | both false | yes |
| Static & OpenAPI Review Pass Rate (`GATE-REVIEW`) | PASS | 100.0% | >= 95% | yes |
| Live Playwright Pass / Heal Rate (`GATE-LIVE-PASS`) | PASS | 95.8% | >= 90% (live run required) | yes |
| Zero Open P1 Product Defects (`GATE-P1-DEFECTS`) | PASS | 0 P1 product-defect(s) | 0 | yes |
| Zero Unauthored App-Diff Gaps (`GATE-UNAUTHORED-GAPS`) | FAIL | 2 unauthored gap(s) | 0 | yes |

## Human-in-the-Loop (HITL) Notes
- 2 healable cluster(s) remain open for @healer.
