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
const CLUSTER = path.join(ROOT, '.claude', 'skills', 'rca-clustering', 'scripts', 'cluster-failures.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rca-evals-'));

function runRca(name, resultsObj, rtmArr, memoryArr, phase = 'final') {
  const resultsPath = path.join(tmpDir, `${name}-results.json`);
  const rtmPath = path.join(tmpDir, `${name}-rtm.json`);
  const memPath = path.join(tmpDir, `${name}-memory.jsonl`);
  const outJson = path.join(tmpDir, `${name}-out.json`);
  const outMd = path.join(tmpDir, `${name}-out.md`);

  fs.writeFileSync(resultsPath, JSON.stringify(resultsObj));
  fs.writeFileSync(rtmPath, JSON.stringify(rtmArr));
  fs.writeFileSync(memPath, memoryArr.map(m => JSON.stringify(m)).join('\n'));

  execSync(
    `node "${CLUSTER}" --results "${resultsPath}" --rtm "${rtmPath}" --memory "${memPath}" --phase ${phase} --out-json "${outJson}" --out-md "${outMd}"`,
    { cwd: ROOT, stdio: 'pipe' }
  );
  return JSON.parse(fs.readFileSync(outJson, 'utf-8'));
}

// Eval 1: 1.045025 contrast float must NOT falsely match 502 infra-flake
const r1 = runRca(
  'contrast-not-502',
  {
    suites: [
      {
        file: 'eventhub/ui/gen_accessibility.spec.ts',
        specs: [
          {
            file: 'eventhub/ui/gen_accessibility.spec.ts',
            title: 'AC-ACC-001: Color contrast meets WCAG AA',
            tests: [
              {
                title: 'AC-ACC-001: Color contrast meets WCAG AA',
                results: [
                  {
                    status: 'failed',
                    error: { message: 'Error: expect(received).toBeGreaterThanOrEqual(expected)\nExpected: >= 4.5\nReceived: 1.045025824' },
                    attachments: []
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  },
  [{ acId: 'AC-ACC-001', priority: 'P2', specFile: 'gen_accessibility.spec.ts', status: 'needs-human' }],
  []
);
assert.equal(r1.clusters.length, 1);
assert.equal(r1.clusters[0].category, 'product-defect', '1.045025 must classify as product-defect, not 502 infra-flake');
assert.equal(r1.clusters[0].healerAction, 'escalate');
assert.equal(r1.clusters[0].memoryStatus, 'new-regression');
console.log('PASS: contrast-not-502');

// Eval 2: memory.jsonl tags cluster known-recurring with priorContext
const r2 = runRca(
  'memory-known-recurring',
  {
    suites: [
      {
        file: 'eventhub/ui/gen_accessibility.spec.ts',
        specs: [
          {
            file: 'eventhub/ui/gen_accessibility.spec.ts',
            title: 'AC-ACC-001: Color contrast meets WCAG AA',
            tests: [
              {
                title: 'AC-ACC-001: Color contrast meets WCAG AA',
                results: [{ status: 'failed', error: { message: 'Error: expect(received).toBeGreaterThanOrEqual(expected)' }, attachments: [] }]
              }
            ]
          }
        ]
      }
    ]
  },
  [{ acId: 'AC-ACC-001', priority: 'P2', specFile: 'gen_accessibility.spec.ts', status: 'needs-human' }],
  [
    {
      timestamp: '2026-12-01T00:00:00.000Z',
      stage: 'healer',
      status: 'needs-human',
      specFile: 'gen_accessibility.spec.ts',
      failureCategory: 'product-defect',
      decision: 'escalate',
      rationale: 'WCAG defect — do not weaken',
      notes: 'Requires CSS contrast fix'
    }
  ]
);
assert.equal(r2.clusters[0].memoryStatus, 'known-recurring', 'Should tag cluster known-recurring from memory.jsonl');
assert.equal(r2.clusters[0].priorContext.decision, 'escalate');
console.log('PASS: memory-known-recurring');

// Eval 3: final-phase per-AC filtering preserves failing AC-HOME-005 when sibling AC-HOME-001 is done
const r3 = runRca(
  'final-per-ac-filtering',
  {
    suites: [
      {
        file: 'eventhub/ui/gen_home-page-events-listing.spec.ts',
        specs: [
          {
            file: 'eventhub/ui/gen_home-page-events-listing.spec.ts',
            title: 'AC-HOME-001: Events render',
            tests: [{ title: 'AC-HOME-001: Events render', results: [{ status: 'passed' }] }]
          },
          {
            file: 'eventhub/ui/gen_home-page-events-listing.spec.ts',
            title: 'AC-HOME-005: Pagination works correctly',
            tests: [
              {
                title: 'AC-HOME-005: Pagination works correctly',
                results: [{ status: 'failed', error: { message: 'Error: expect(locator).toBeVisible() failed' }, attachments: [] }]
              }
            ]
          }
        ]
      }
    ]
  },
  [
    { acId: 'AC-HOME-001', priority: 'P2', specFile: 'gen_home-page-events-listing.spec.ts', status: 'done' },
    { acId: 'AC-HOME-005', priority: 'P2', specFile: 'gen_home-page-events-listing.spec.ts', status: 'needs-human' }
  ],
  [],
  'final'
);
assert.equal(r3.summary.totalFailedTests, 1, 'Failing AC-HOME-005 must remain in final RCA when sibling AC-HOME-001 is done');
assert.deepEqual(r3.clusters[0].affectedACs, ['AC-HOME-005']);
console.log('PASS: final-per-ac-filtering');

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('ALL RCA-CLUSTERING EVALS PASSED (3/3)');
