# Agentic QA Framework — Agent & Skill Registry

This repository's canonical agent and skill definitions live in `.claude/` (`agents/` and `skills/`), with thin wrappers in `.agents/` for Antigravity, OpenCode, and Cursor compatibility.

## Registered Agents

When a user or workflow invokes one of these agents (e.g., `@orchestrator`, `@planner`, `@generator`, `@reviewer`, `@healer`, `@rca`), load its canonical `.md` definition from `.claude/agents/` and run it as a subagent (using `define_subagent` + `invoke_subagent` in Antigravity, or native subagent delegation in Claude Code / Cursor):

| Agent | Canonical Definition | Role |
|---|---|---|
| `@orchestrator` | `.claude/agents/orchestrator.md` | Coordinates Planner -> Generator -> Reviewer -> Healer workflows and `workflow-router` |
| `@planner` | `.claude/agents/planner.md` | Parses `artifacts/inputs/requirements.md` and `artifacts/inputs/openapi.json` into UI & API scenarios + `artifacts/rtm/rtm.json` |
| `@generator` | `.claude/agents/generator.md` | Generates manual cases and Playwright `.spec.ts` files (`tests/eventhub/ui/` and `tests/eventhub/api/`) using `@add-playwright-test` |
| `@reviewer` | `.claude/agents/reviewer.md` | Adversarially reviews specs (14 rules + `artifacts/inputs/openapi.json`) and manual cases (`source: "manual"`) using `@review-framework-code` |
| `@healer` | `.claude/agents/healer.md` | Classifies and repairs failing tests using `@script-healer` and `@failure-analysis` |
| `@rca` | `.claude/agents/rca.md` | Cross-suite defect clustering and root-cause analysis (`triage` & `final`) using `@rca-clustering` |
| `@impact-analyzer` | `.claude/agents/impact-analyzer.md` | Risk-based test identification & impact analysis from app diffs (`--changed-files`, `--app-diff`, `--app-repo`) using `@impact-analysis` |
| `@requirements-critic` | `.claude/agents/requirements-critic.md` | Shift-left requirements & OpenAPI critic auditing ambiguity, negative coverage, and contract gaps using `@requirements-critic` |

## Canonical Skills & Paths

- **Skills:** `.claude/skills/<name>/SKILL.md` (`add-playwright-test`, `failure-analysis`, `git-commit`, `impact-analysis`, `orchestrator`, `rca-clustering`, `requirements-critic`, `review-framework-code`, `script-healer`, `workflow-router`) — wrapped in `.agents/skills/`
- **Inputs:** `artifacts/inputs/requirements.md`, `artifacts/inputs/openapi.json`
- **Cross-Sprint RTM:** `artifacts/rtm/rtm.json`
- **Sprint Outputs:** `artifacts/outputs/sprint<N>/` (`orchestrator-state.json`, `summary-report.md`, `manual-cases.json`, `review-findings.json`, `healer-analysis.json`, `rca-report.json`, `rca-report.md`, `impact-report.json`, `impact-report.md`, `requirements-critique.json`, `requirements-critique.md`, `release-gate.json`, `release-gate.md`, `playwright-results.json`, `planner/`, `generator/`)
- **Playwright Specs:** `tests/eventhub/ui/` and `tests/eventhub/api/`
- **Framework Conventions:** `.ai_documentation/README.md`
