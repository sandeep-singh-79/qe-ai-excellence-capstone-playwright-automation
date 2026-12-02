#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      opts[key] = val;
    }
  }
  return opts;
}

function stripAnsi(str) {
  return String(str || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function normalizeSignature(errMsg) {
  const clean = stripAnsi(errMsg);
  const lines = clean.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const first = lines[0] || '';
  let detail = '';
  if (/timeout.*exceeded/i.test(first)) {
    const cause = lines.slice(1).find(l =>
      /(waiting for|expect\(|locator\(|getBy|Error:|at\s+tests\/)/i.test(l)
    );
    if (cause) detail = ' :: ' + cause;
  }
  return (first + detail)
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z\b/g, '<TIMESTAMP>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, '<UUID>')
    .replace(/\b\d+ms\b/g, '<MS>')
    .replace(/:\d+:\d+/g, ':<LINE>:<COL>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function classifyFailure(errMsg, specCount) {
  const text = String(errMsg || '').toLowerCase();
  if (/\b(502|503|504|429|econnreset|etimedout)\b/.test(text)) {
    return { category: 'infra-flake', healerAction: 'skip' };
  }
  if (
    text.includes('tobegreaterthanorequal') ||
    text.includes('wcag') ||
    /\b500\b/.test(text)
  ) {
    return { category: 'product-defect', healerAction: 'escalate' };
  }
  if (/\b(401|403)\b|credentials|missing data|seed/.test(text)) {
    return { category: 'test-data-gap', healerAction: 'escalate' };
  }
  if (specCount >= 2 && /(locator|strict mode|getby|timeout|waiting for)/.test(text)) {
    return { category: 'shared-locator-regression', healerAction: 'heal' };
  }
  return { category: 'test-script-bug', healerAction: 'heal' };
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function collectFailures(suite, out) {
  if (!suite || typeof suite !== 'object') return;
  for (const spec of suite.specs || []) {
    const specFile = path.basename(spec.file || suite.file || '');
    for (const t of spec.tests || []) {
      const results = t.results || [];
      const last = results[results.length - 1];
      if (!last || last.status === 'passed' || last.status === 'expected' || last.status === 'skipped') continue;

      const rawMsg = [
        last.error?.message,
        last.error?.stack,
        ...(last.errors || []).map(e => e.message)
      ].filter(Boolean).join('\n') || `${spec.title} (${last.status})`;
      const message = stripAnsi(rawMsg).split(/\r?\n/).slice(0, 4).join(' | ').trim();
      const attachments = last.attachments || [];
      const findAtt = (name) => {
        const p = attachments.find(a => a.name === name)?.path;
        if (!p) return null;
        return path.isAbsolute(p) ? path.relative(process.cwd(), p).replace(/\\/g, '/') : p.replace(/\\/g, '/');
      };

      out.push({
        specFile,
        testTitle: spec.title || 'Unnamed test',
        status: last.status,
        durationMs: last.duration || 0,
        message,
        signature: normalizeSignature(rawMsg),
        tracePath: findAtt('trace'),
        screenshotPath: findAtt('screenshot'),
        errorContextPath: findAtt('error-context')
      });
    }
  }
  for (const child of suite.suites || []) {
    collectFailures(child, out);
  }
}

function matchesAcTitle(title, acId) {
  if (!title || !acId) return false;
  if (title.startsWith(`${acId}:`) || title.startsWith(`${acId}-`)) return true;
  const escaped = acId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`).test(title);
}

function readMemorySafe(memoryPath) {
  try {
    if (!memoryPath || !fs.existsSync(memoryPath)) return [];
    const lines = fs.readFileSync(memoryPath, 'utf-8').split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line));
      } catch {
        // skip malformed line
      }
    }
    return entries;
  } catch {
    return [];
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resultsPath = opts.results;
  const rtmPath = opts.rtm;
  const healerPath = opts.healer;
  const memoryPath = opts.memory;
  const phase = opts.phase === 'triage' ? 'triage' : 'final';
  const outJsonPath = opts['out-json'] || 'rca-report.json';
  const outMdPath = opts['out-md'] || 'rca-report.md';

  if (!resultsPath) {
    console.error('Usage: cluster-failures.mjs --results <playwright-results.json> [--rtm <rtm.json>] [--healer <healer-analysis.json>] [--memory <memory.jsonl>] [--phase triage|final] [--out-json <path>] [--out-md <path>]');
    process.exit(1);
  }

  const results = readJsonSafe(resultsPath, { suites: [] });
  const rtm = readJsonSafe(rtmPath, []);
  const healer = readJsonSafe(healerPath, { rtmUpdates: [] });
  const memory = readMemorySafe(memoryPath);

  const memoryBySpecCat = new Map();
  const memoryBySig = new Map();
  for (const m of memory) {
    if (m.specFile && m.failureCategory) {
      memoryBySpecCat.set(`${m.specFile}::${m.failureCategory}`, m);
    }
    if (m.signature) {
      memoryBySig.set(normalizeSignature(m.signature), m);
    }
  }

  const rawFailures = [];
  for (const rootSuite of results.suites || []) {
    collectFailures(rootSuite, rawFailures);
  }

  // In final phase, exclude failures whose matching AC (or entire spec) is marked done
  const rtmBySpec = new Map();
  for (const entry of rtm) {
    if (!entry.specFile) continue;
    const list = rtmBySpec.get(entry.specFile) || [];
    list.push(entry);
    rtmBySpec.set(entry.specFile, list);
  }

  const healerStatusByAc = new Map();
  for (const u of healer.rtmUpdates || []) {
    if (u.acId && u.status) healerStatusByAc.set(u.acId, u.status);
  }
  const healerFailedSpecs = new Set((healer.testsHealed || []).map(t => t.specFile).filter(Boolean));
  const useLiveHealerScope = phase === 'final' && healer.summary?.scope === 'impacted';

  const activeFailures = phase !== 'final'
    ? rawFailures
    : rawFailures.filter(f => {
        if (useLiveHealerScope) {
          if (healerFailedSpecs.has(f.specFile)) return true;
          for (const [acId, st] of healerStatusByAc.entries()) {
            if (matchesAcTitle(f.testTitle, acId)) return st !== 'done';
          }
          return true;
        }
        const specEntries = rtmBySpec.get(f.specFile) || [];
        if (specEntries.length === 0) return true;
        const matched = specEntries.filter(e => matchesAcTitle(f.testTitle, e.acId));
        if (matched.length > 0) {
          return matched.some(e => e.status !== 'done');
        }
        return specEntries.some(e => e.status !== 'done');
      });

  // Group by normalized signature
  const groups = new Map();
  for (const f of activeFailures) {
    const key = f.signature || 'unknown-error';
    const list = groups.get(key) || [];
    list.push(f);
    groups.set(key, list);
  }
  for (const entry of rtm) {
    if (!entry.specFile) continue;
    const list = rtmBySpec.get(entry.specFile) || [];
    list.push(entry);
    rtmBySpec.set(entry.specFile, list);
  }

  let clusterIdx = 1;
  const clusters = [];
  for (const [signature, items] of groups.entries()) {
    const affectedSpecs = [...new Set(items.map(i => i.specFile))];
    const affectedACs = [];
    let highestPriority = 'P2';
    for (const item of items) {
      const specEntries = rtmBySpec.get(item.specFile) || [];
      const matched = specEntries.filter(r => matchesAcTitle(item.testTitle, r.acId));
      const chosen = matched.length > 0 ? matched : specEntries;
      for (const r of chosen) {
        affectedACs.push(r.acId);
        if (r.priority === 'P1') highestPriority = 'P1';
      }
    }

    const { category, healerAction } = classifyFailure(
      items.map(i => i.message).join(' '),
      affectedSpecs.length
    );

    let priorMatch = null;
    for (const sf of affectedSpecs) {
      const hit = memoryBySpecCat.get(`${sf}::${category}`);
      if (hit) {
        priorMatch = hit;
        break;
      }
    }
    if (!priorMatch) {
      priorMatch = memoryBySig.get(normalizeSignature(signature)) || null;
    }

    clusters.push({
      clusterId: `RCA-${String(clusterIdx++).padStart(3, '0')}`,
      category,
      healerAction,
      highestPriority,
      memoryStatus: priorMatch ? 'known-recurring' : 'new-regression',
      ...(priorMatch
        ? {
            priorContext: {
              timestamp: priorMatch.timestamp,
              decision: priorMatch.decision || priorMatch.status,
              rationale: priorMatch.rationale || '',
              attemptedFix: priorMatch.attemptedFix || '',
              notes: priorMatch.notes || ''
            }
          }
        : {}),
      signature,
      blastRadius: {
        failedTests: items.length,
        affectedSpecsCount: affectedSpecs.length,
        affectedACsCount: [...new Set(affectedACs)].length
      },
      affectedSpecs,
      affectedACs: [...new Set(affectedACs)],
      evidence: items.map(i => ({
        specFile: i.specFile,
        testTitle: i.testTitle,
        status: i.status,
        message: i.message,
        tracePath: i.tracePath,
        screenshotPath: i.screenshotPath,
        errorContextPath: i.errorContextPath
      }))
    });
  }

  // Sort by blast radius (affectedSpecsCount desc, failedTests desc, P1 first)
  clusters.sort((a, b) => {
    if (b.blastRadius.affectedSpecsCount !== a.blastRadius.affectedSpecsCount) {
      return b.blastRadius.affectedSpecsCount - a.blastRadius.affectedSpecsCount;
    }
    if (b.blastRadius.failedTests !== a.blastRadius.failedTests) {
      return b.blastRadius.failedTests - a.blastRadius.failedTests;
    }
    return a.highestPriority.localeCompare(b.highestPriority);
  });

  const report = {
    runId: `rca-${new Date().toISOString()}`,
    timestamp: new Date().toISOString(),
    phase,
    summary: {
      totalFailedTests: activeFailures.length,
      totalClusters: clusters.length,
      healableClusters: clusters.filter(c => c.healerAction === 'heal').length,
      escalatedClusters: clusters.filter(c => c.healerAction === 'escalate').length,
      skippedClusters: clusters.filter(c => c.healerAction === 'skip').length
    },
    clusters
  };

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.writeFileSync(outJsonPath, JSON.stringify(report, null, 2));

  const mdLines = [
    `# RCA Defect Clustering Report (${phase.toUpperCase()})`,
    `**Generated:** ${report.timestamp}`,
    `**Failed Tests:** ${report.summary.totalFailedTests} | **Clusters:** ${report.summary.totalClusters} (heal: ${report.summary.healableClusters}, escalate: ${report.summary.escalatedClusters}, skip: ${report.summary.skippedClusters})`,
    ''
  ];

  for (const c of clusters) {
    mdLines.push(`## ${c.clusterId}: ${c.category} [${c.highestPriority}] (${c.memoryStatus}) -> \`${c.healerAction}\``);
    mdLines.push(`- **Signature:** \`${c.signature}\``);
    mdLines.push(`- **Blast Radius:** ${c.blastRadius.failedTests} test(s), ${c.blastRadius.affectedSpecsCount} spec(s), ${c.blastRadius.affectedACsCount} AC(s)`);
    mdLines.push(`- **Specs:** ${c.affectedSpecs.join(', ')}`);
    if (c.affectedACs.length > 0) mdLines.push(`- **ACs:** ${c.affectedACs.join(', ')}`);
    if (c.priorContext) {
      mdLines.push(`- **Prior Memory (${c.priorContext.timestamp}):** decision=\`${c.priorContext.decision}\`${c.priorContext.rationale ? ` — ${c.priorContext.rationale}` : ''}`);
      if (c.priorContext.notes) mdLines.push(`- **Prior Notes:** ${c.priorContext.notes}`);
    }
    for (const ev of c.evidence) {
      mdLines.push(`  - **${ev.testTitle}** (\`${ev.specFile}\`): ${ev.message}`);
      if (ev.tracePath) mdLines.push(`    - Trace: \`npx playwright show-trace "${ev.tracePath}"\``);
      if (ev.errorContextPath) mdLines.push(`    - DOM Snapshot: \`${ev.errorContextPath}\``);
      if (ev.screenshotPath) mdLines.push(`    - Screenshot: \`${ev.screenshotPath}\``);
    }
    mdLines.push('');
  }

  fs.mkdirSync(path.dirname(outMdPath), { recursive: true });
  fs.writeFileSync(outMdPath, mdLines.join('\n'));
  console.log(`  [RCA] phase=${phase}: ${report.summary.totalFailedTests} failure(s) -> ${report.summary.totalClusters} cluster(s) (heal=${report.summary.healableClusters}, escalate=${report.summary.escalatedClusters}, skip=${report.summary.skippedClusters}) -> ${outJsonPath}`);
}

main();
