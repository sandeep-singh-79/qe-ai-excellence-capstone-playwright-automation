---
name: requirements-critic
description: Shift-left requirements and OpenAPI critic. Audits requirements.md and openapi.json before @planner to catch ambiguous/untestable ACs, missing negative/boundary cases, and OpenAPI contract gaps.
---

# Requirements Critic

Audit `artifacts/inputs/requirements.md` and `artifacts/inputs/openapi.json` *before* test planning to surface untestable criteria, missing negative/auth flows, and specification drift early.

## Hard Rules & Guardrails

Follow `.ai_documentation/skill-shared-rules.md`:
1. **Read-Only on Inputs & Code:** Never modify `requirements.md`, `openapi.json`, `rtm.json`, or `.spec.ts` files. Only write `requirements-critique.json` and `requirements-critique.md`.
2. **Concrete Findings Only:** Every ambiguity finding must quote the exact vague term and AC/line, and only flag terms lacking a measurable oracle (numeric threshold, HTTP status, explicit DOM/URL state).
3. **Never invent requirements:** Suggest testable clarifications for human/PM approval rather than fabricating business rules.
4. **Never commit or push** unless explicitly asked.

## Deterministic Script

```bash
node .claude/skills/requirements-critic/scripts/critique-requirements.mjs \
  --requirements artifacts/inputs/requirements.md \
  --openapi artifacts/inputs/openapi.json \
  --out-json artifacts/outputs/sprint1/requirements-critique.json \
  --out-md artifacts/outputs/sprint1/requirements-critique.md
```
