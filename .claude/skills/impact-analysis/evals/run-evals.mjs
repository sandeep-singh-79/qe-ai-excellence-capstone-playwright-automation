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
const ANALYZE = path.join(ROOT, '.claude', 'skills', 'impact-analysis', 'scripts', 'analyze-impact.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'impact-evals-'));

function runCase(name, args) {
  const outJson = path.join(tmpDir, `${name}.json`);
  const outMd = path.join(tmpDir, `${name}.md`);
  execSync(`node "${ANALYZE}" ${args} --out-json "${outJson}" --out-md "${outMd}"`, {
    cwd: ROOT,
    stdio: 'pipe'
  });
  return JSON.parse(fs.readFileSync(outJson, 'utf-8'));
}

// Eval 1: Direct domain booking change
const changed1 = path.join(tmpDir, 'changed1.txt');
fs.writeFileSync(changed1, 'src/routes/bookings.ts\nsrc/components/BookingCheckoutModal.tsx\n');
const r1 = runCase('direct-domain-booking-change', `--changed-files "${changed1}"`);
assert.equal(r1.mode, 'targeted', 'Eval 1 mode should be targeted');
assert.equal(r1.coreEscalation, false, 'Eval 1 coreEscalation should be false');
assert.ok(r1.impactedDomains.includes('bookings'), 'Eval 1 should detect bookings domain');
assert.ok(r1.tier1SmokeSpecs.some(s => s.specFile === 'api-health.spec.ts'), 'Eval 1 keeps Tier 1 smoke floor');
assert.ok(r1.tier2ImpactedSpecs.some(s => s.specFile === 'gen_bookings.spec.ts'), 'Eval 1 selects gen_bookings.spec.ts');
assert.ok(r1.tier3DeferredSpecs.length > 0, 'Eval 1 defers unrelated P2 specs');
console.log('PASS: direct-domain-booking-change');

// Eval 2: Core/shared escalation
const changed2 = path.join(tmpDir, 'changed2.txt');
fs.writeFileSync(changed2, 'src/middleware/auth.ts\nsrc/components/Navbar.tsx\n');
const r2 = runCase('core-shared-auth-escalation', `--changed-files "${changed2}"`);
assert.equal(r2.mode, 'core-escalated', 'Eval 2 mode should be core-escalated');
assert.equal(r2.coreEscalation, true, 'Eval 2 coreEscalation should be true');
assert.ok(r2.coreMatches.length >= 2, 'Eval 2 should match both core files');
assert.ok(r2.recommendedTargets.length >= r1.recommendedTargets.length, 'Eval 2 widens scope vs single domain');
console.log('PASS: core-shared-auth-escalation');

// Eval 3: New unauthored endpoint gap in unified diff
const diff3 = path.join(tmpDir, 'diff3.patch');
fs.writeFileSync(
  diff3,
  [
    'diff --git a/src/routes/bookings.ts b/src/routes/bookings.ts',
    '--- a/src/routes/bookings.ts',
    '+++ b/src/routes/bookings.ts',
    '@@ -10,0 +11,3 @@',
    "+router.post('/bookings/waitlist', requireAuth, createWaitlistHandler);"
  ].join('\n')
);
const r3 = runCase('new-unauthored-endpoint-gap', `--app-diff "${diff3}"`);
assert.ok(r3.impactedDomains.includes('bookings'), 'Eval 3 detects bookings domain');
assert.ok(r3.unauthoredGaps.some(g => g.story === '/bookings/waitlist' && g.source === 'app-diff'), 'Eval 3 flags /bookings/waitlist gap');
assert.equal(r3.summary.routeToPlannerGenerator, true, 'Eval 3 sets routeToPlannerGenerator=true');
console.log('PASS: new-unauthored-endpoint-gap');

// Eval 4 (guardrail): Empty diff falls back to full suite safely
const r4 = runCase('fallback-full', '');
assert.equal(r4.mode, 'fallback-full', 'Empty diff must trigger fallback-full');
assert.equal(r4.summary.selectedSpecsCount, r4.summary.totalAvailableSpecs, 'Fallback-full selects all available specs');
console.log('PASS: fallback-full guardrail');

// Eval 5: Memory recurrence boosts risk ranking in Tier 2
const rtm5 = path.join(tmpDir, 'rtm5.json');
fs.writeFileSync(
  rtm5,
  JSON.stringify([
    { acId: 'AC-BOOK-001', priority: 'P2', specFile: 'gen_booking-flow.spec.ts', status: 'done' },
    { acId: 'AC-PROFILE-001', priority: 'P2', specFile: 'gen_user-profile-my-bookings.spec.ts', status: 'done' }
  ])
);
const mem5 = path.join(tmpDir, 'memory5.jsonl');
fs.writeFileSync(
  mem5,
  JSON.stringify({
    timestamp: '2026-12-01T00:00:00.000Z',
    runId: 'heal-eval5',
    sprint: 1,
    stage: 'healer',
    status: 'needs-human',
    durationMs: 0,
    specFile: 'gen_booking-flow.spec.ts',
    failureCategory: 'test-script-bug',
    decision: 'heal'
  }) + '\n'
);
const r5 = runCase('memory-risk-ranking', `--changed-files "${changed1}" --rtm "${rtm5}" --memory "${mem5}"`);
const idxBoosted = r5.tier2ImpactedSpecs.findIndex(s => s.specFile === 'gen_booking-flow.spec.ts');
const idxOther = r5.tier2ImpactedSpecs.findIndex(s => s.specFile === 'gen_user-profile-my-bookings.spec.ts');
assert.ok(idxBoosted >= 0 && idxOther >= 0 && idxBoosted < idxOther, 'Eval 5 memory-flagged spec should rank above untouched booking spec');
assert.ok(r5.tier2ImpactedSpecs[idxBoosted].reasons.some(r => r.startsWith('memory:recurring')), 'Eval 5 records memory:recurring reason');
console.log('PASS: memory-risk-ranking');

// Eval 6: @smoke tag backward-compat & planned RTM gap detection
const tests6 = path.join(tmpDir, 'tests6');
fs.mkdirSync(path.join(tests6, 'ui'), { recursive: true });
fs.writeFileSync(
  path.join(tests6, 'ui', 'custom-smoke.spec.ts'),
  "import { test } from '@playwright/test';\ntest.describe('Custom', { tag: ['@smoke'] }, () => {});\n"
);
const rtm6 = path.join(tmpDir, 'rtm6.json');
fs.writeFileSync(
  rtm6,
  JSON.stringify([
    { acId: 'AC-WAITLIST-001', acText: 'Join waitlist', story: 'Bookings', priority: 'P2', status: 'planned' }
  ])
);
const r6 = runCase('smoke-tag-and-planned-rtm', `--changed-files "${changed1}" --tests-dir "${tests6}" --rtm "${rtm6}"`);
assert.ok(r6.tier1SmokeSpecs.some(s => s.specFile === 'custom-smoke.spec.ts'), 'Eval 6 includes @smoke-tagged spec in Tier 1');
assert.ok(r6.unauthoredGaps.some(g => g.acId === 'AC-WAITLIST-001' && g.source === 'rtm'), 'Eval 6 detects planned RTM gap');
assert.equal(r6.summary.routeToPlannerGenerator, true, 'Eval 6 sets routeToPlannerGenerator=true');
console.log('PASS: smoke-tag-and-planned-rtm');

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('ALL IMPACT-ANALYSIS EVALS PASSED (6/6)');
