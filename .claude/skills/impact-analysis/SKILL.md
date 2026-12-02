---
name: impact-analysis
description: Risk-based test identification and impact analysis from app code diffs (--app-diff, --changed-files, or --app-repo), OpenAPI, RTM, and execution memory. Selects Tier 1 smoke floor + Tier 2 impacted regression specs + flags unauthored/new test gaps.
---

# Impact Analysis

Map latest application code changes to the smallest high-confidence Playwright test set: **Tier 1 mandatory smoke floor** (`@smoke`, `P1` RTM entries, `@api_health`, `@auth`, `@api_auth`), **Tier 2 impacted UI/API regression specs**, and **unauthored/new test gaps** for `@planner` → `@generator`.

## Hard Rules & Guardrails

Follow `.ai_documentation/skill-shared-rules.md` (sections 1–4):
1. **Never drop the Tier 1 Smoke Floor:** Even if a diff touches a single minor file, always retain `@smoke` specs, `P1` RTM entries, and `@api_health`/`@auth`/`@api_auth` in the run list.
2. **Core/Shared Escalation:** If any changed path matches `corePatterns` in `references/domain-map.json` (shared auth middleware, layout, config, DB schema, API client), automatically set `coreEscalation: true` and escalate Tier 2 to **all `P1` regression specs across all domains**.
3. **Fail-Safe Fallback:** If no diff input (`--app-diff`, `--changed-files`, `--app-repo`) yields changed files, or if the diff is unparseable, emit `mode: "fallback-full"` recommending all specs rather than silently skipping tests.
4. **Read-Only on Tests & RTM:** Never modify `.spec.ts` files, page objects, or `artifacts/rtm/rtm.json`. Only write `impact-report.json` and `impact-report.md`.
5. **Never commit or push** unless explicitly asked.

## Deterministic Script

```bash
node .claude/skills/impact-analysis/scripts/analyze-impact.mjs \
  --changed-files artifacts/inputs/changed-files.txt \
  --rtm artifacts/rtm/rtm.json \
  --openapi artifacts/inputs/openapi.json \
  --memory artifacts/memory.jsonl \
  --tests-dir tests/eventhub \
  --out-json artifacts/outputs/sprint1/impact-report.json \
  --out-md artifacts/outputs/sprint1/impact-report.md
```

Also supports:
- `--app-diff <path>` (unified `git diff` patch; inspects `diff --git` / `+++ b/` paths and route/endpoint hunks)
- `--app-repo <dir> [--base <ref>]` (runs `git diff --name-only <base>...HEAD` against a local EventHub app checkout)

## Risk Tiers

| Tier | Criteria | Action |
|---|---|---|
| **Tier 1 (Smoke Floor)** | `@smoke`-tagged specs, `P1` RTM entries, `@api_health`, `@auth`, `@api_auth` | **Always Run** |
| **Tier 2 (Impacted Regression)** | Direct domain match from `domain-map.json` (or all `P1` on `coreEscalation`), ranked by `P1` + `memory.jsonl` recent failures | **Run** |
| **Tier 3 (Deferred)** | Unrelated `P2` domains when `coreEscalation` is `false` | **Skip on PR** (run in nightly) |
| **Unauthored / New Gaps** | RTM entries with `status: "planned"` / missing `specFile`, or OpenAPI paths in diff missing from RTM | **Route to `@planner` → `@generator`** |
