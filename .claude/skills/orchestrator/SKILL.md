---
name: orchestrator
description: Lightweight deterministic CLI runner that chains Planner → Generator → Review → Healer agents in a unified workflow. Outputs orchestrator-state.json with pipeline state and final results.
---
# Orchestrator — OpenCode Skill Wrapper

**Canonical source:** `.claude/agents/orchestrator.md` (read that file for the full agent definition and workflow logic).

This skill documents the CLI entry point (`scripts/orchestrate.ts` and `.agents/skills/orchestrator/scripts/orchestrator.ps1`) for running the full test generation and healing pipeline.

## Invocation

Triggered as `@orchestrator` via OpenCode, or load via `skill` tool with id `orchestrator`.

## Wrapper Script

Use `.agents/skills/orchestrator/scripts/orchestrator.ps1` to invoke the orchestrator workflow:

```powershell
# Planner only
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 -Workflow planner-only

# Manual review workflow
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 -Workflow manual-review

# Full pipeline (Planner -> Generator -> Review -> Healer)
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 -Workflow full -RequirementsPath artifacts/inputs/requirements.md -OpenApiPath artifacts/inputs/openapi.json -MaxHealingAttempts 2

# Heal only (on existing findings)
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 -Workflow heal -MaxHealingAttempts 2
```

## Workflow Flags (`orchestrator.ps1` / `orchestrate.ts`)

| PowerShell Parameter | `orchestrate.ts` Flag | Description | Example |
|---|---|---|---|
| `-Workflow` | `<stage>` (positional) | `critique`, `impact`, `planner`, `planner-only`, `generator`, `review`, `heal`, `rca`, `release-gate`, `manual-review`, `full`, `route` | `-Workflow full` |
| `-RequirementsPath` | `--requirements` | Path to requirements markdown | `-RequirementsPath artifacts/inputs/requirements.md` |
| `-OpenApiPath` | `--openapi` | Path to OpenAPI JSON spec | `-OpenApiPath artifacts/inputs/openapi.json` |
| `-VariantMode` | `--variant-mode` | Variant generation mode: `automatic` (default) or `manual` | `-VariantMode automatic` |
| `-MaxGapIterations` | `--max-gap-iterations` | Max gap analysis loop iterations (default: `3`) | `-MaxGapIterations 3` |
| `-GapAnalysis` | `--gap-analysis` | Enable gap analysis loop (default: `true`) | `-GapAnalysis true` |
| `-ReviewerIntegration` | `--reviewer-integration` | Enable reviewer stage after gap clearance (default: `true`) | `-ReviewerIntegration true` |
| `-MaxHealingAttempts` | `--maxAttempts` | Max healing attempts per test (default: `2`) | `-MaxHealingAttempts 2` |
| `-RunPlaywright` | `--run-playwright` | Execute live Playwright tests (`true` \| `false`, default: `false`) | `-RunPlaywright true` |
| `-PlaywrightScope` | `--playwright-scope` | Live test scope (`generated` \| `all` \| `impacted`, default: `generated`) | `-PlaywrightScope generated` |
| `-MaxDurationMs` | `--max-duration-ms` | Hard pipeline latency budget in ms (default: `300000`) | `-MaxDurationMs 300000` |
| `-MaxTokens` | `--max-tokens` | Hard token expenditure budget (default: `100000`) | `-MaxTokens 100000` |
| `-StatePath` | `--statePath` | Path to persist orchestrator state | `-StatePath artifacts/outputs/sprint1/orchestrator-state.json` |

**Usage example (PowerShell from playwright-automation/):**
```powershell
# Full end-to-end pipeline
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 `
  -Workflow full `
  -RequirementsPath artifacts/inputs/requirements.md `
  -OpenApiPath artifacts/inputs/openapi.json `
  -MaxHealingAttempts 2

# Full pipeline with gap analysis (default: automatic variants, 3 max iterations)
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 `
  -Workflow full `
  -RequirementsPath artifacts/inputs/requirements.md `
  -OpenApiPath artifacts/inputs/openapi.json `
  -GapAnalysis true `
  -MaxGapIterations 3

# Full pipeline with manual variant review (no auto-generation)
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 `
  -Workflow full `
  -RequirementsPath artifacts/inputs/requirements.md `
  -OpenApiPath artifacts/inputs/openapi.json `
  -GapAnalysis true `
  -MaxGapIterations 3 `
  -VariantMode manual

# Generator-only with automatic variant mode
.\.agents\skills\orchestrator\scripts\orchestrator.ps1 `
  -Workflow generator `
  -RequirementsPath artifacts/inputs/requirements.md `
  -OpenApiPath artifacts/inputs/openapi.json `
  -VariantMode automatic
```