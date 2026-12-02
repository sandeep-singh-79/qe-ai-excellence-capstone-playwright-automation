#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const CRITIC = path.join(ROOT, '.claude', 'skills', 'requirements-critic', 'scripts', 'critique-requirements.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'critic-evals-'));

function runCritic(name, mdContent, openapiObj) {
  const reqPath = path.join(tmpDir, `${name}-req.md`);
  const oaPath = path.join(tmpDir, `${name}-openapi.json`);
  const outJson = path.join(tmpDir, `${name}-out.json`);
  const outMd = path.join(tmpDir, `${name}-out.md`);

  fs.writeFileSync(reqPath, mdContent);
  fs.writeFileSync(oaPath, JSON.stringify(openapiObj));

  execSync(
    `node "${CRITIC}" --requirements "${reqPath}" --openapi "${oaPath}" --out-json "${outJson}" --out-md "${outMd}"`,
    { cwd: ROOT, stdio: 'pipe' }
  );
  return JSON.parse(fs.readFileSync(outJson, 'utf-8'));
}

// Eval 1: Ambiguous vague terms flagged, measurable SLAs NOT false-positived
const r1 = runCritic(
  'ambiguous',
  [
    '## Performance & UX',
    '- **AC-PERF-001**: Page loads fast for users',
    '- **AC-PERF-002**: Search responds fast in < 1500ms',
    '- **AC-ERR-001**: Invalid input fails gracefully'
  ].join('\n'),
  { paths: {} }
);
assert.equal(r1.verdict, 'needs-clarification');
const ambIds = r1.findings.filter(f => f.category === 'ambiguous-ac').map(f => f.target);
assert.ok(ambIds.some(t => t.includes('AC-PERF-001')), 'Should flag unmeasurable AC-PERF-001');
assert.ok(ambIds.some(t => t.includes('AC-ERR-001')), 'Should flag unmeasurable AC-ERR-001');
assert.ok(!ambIds.some(t => t.includes('AC-PERF-002')), 'Must NOT false-positive on measurable < 1500ms AC');
console.log('PASS: ambiguous-vague-thresholds');

// Eval 2: Missing negative ACs & OpenAPI 4xx error responses
const r2 = runCritic(
  'missing-negative',
  [
    '## Booking Flow',
    '- **AC-BOOK-001**: User creates booking and sees confirmation code'
  ].join('\n'),
  {
    paths: {
      '/bookings': {
        post: {
          summary: 'Create booking',
          responses: { '201': { description: 'Created' } }
        }
      }
    }
  }
);
assert.equal(r2.verdict, 'ready-with-warnings');
assert.ok(r2.findings.some(f => f.category === 'missing-negative-ac'), 'Should detect missing negative AC');
assert.ok(r2.findings.some(f => f.category === 'openapi-missing-error-response'), 'Should detect missing 4xx OpenAPI response');
console.log('PASS: missing-negative-and-auth-cases');

// Eval 3: Well-specified requirements pass cleanly
const r3 = runCritic(
  'well-specified',
  [
    '## Booking Flow',
    '- **AC-BOOK-001**: Valid POST /bookings returns HTTP 201 in < 1500ms with booking reference',
    '- **AC-BOOK-002**: Invalid ticket count returns HTTP 400 validation error banner'
  ].join('\n'),
  {
    paths: {
      '/bookings': {
        post: {
          summary: 'Create booking',
          responses: {
            '201': { description: 'Created' },
            '400': { description: 'Validation error' },
            '401': { description: 'Unauthorized' }
          }
        }
      }
    }
  }
);
assert.equal(r3.verdict, 'ready');
assert.equal(r3.readinessScore, 100);
assert.equal(r3.summary.totalFindings, 0);
console.log('PASS: well-specified-requirements-pass');

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('ALL REQUIREMENTS-CRITIC EVALS PASSED (3/3)');
