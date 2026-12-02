#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DOMAIN_MAP = path.resolve(__dirname, '..', 'references', 'domain-map.json');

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

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function readMemorySafe(memoryPath) {
  try {
    if (!memoryPath || !fs.existsSync(memoryPath)) return [];
    const lines = fs.readFileSync(memoryPath, 'utf-8').split(/\r?\n/).filter(Boolean);
    const out = [];
    for (const line of lines) {
      try {
        out.push(JSON.parse(line));
      } catch {
        // skip malformed
      }
    }
    return out;
  } catch {
    return [];
  }
}

function collectSpecFiles(testsDir) {
  const found = [];
  if (!testsDir || !fs.existsSync(testsDir)) return found;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
        found.push(full);
      }
    }
  };
  walk(testsDir);
  return found.sort();
}

function extractSpecTags(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const matches = content.match(/@[a-zA-Z0-9_-]+/g) || [];
    return [...new Set(matches)];
  } catch {
    return [];
  }
}

function matchesKeyword(text, kw) {
  const clean = String(kw || '').trim().toLowerCase();
  if (!clean) return false;
  if (clean.startsWith('/')) {
    return text.toLowerCase().includes(clean);
  }
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text);
}

function extractAppChanges({ changedFilesPath, appDiffPath, appRepo, baseRef }) {
  const changedFiles = new Set();
  const diffHints = [];
  const modifiedRoutes = [];

  if (changedFilesPath && fs.existsSync(changedFilesPath)) {
    const lines = fs.readFileSync(changedFilesPath, 'utf-8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (const l of lines) {
      if (!l.startsWith('#')) changedFiles.add(l.replace(/\\/g, '/'));
    }
  }

  if (appDiffPath && fs.existsSync(appDiffPath)) {
    const raw = fs.readFileSync(appDiffPath, 'utf-8');
    let currentExistingRoute = null;
    for (const line of raw.split(/\r?\n/)) {
      const m1 = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      if (m1) {
        changedFiles.add(m1[2].trim().replace(/\\/g, '/'));
        currentExistingRoute = null;
      }
      const m2 = line.match(/^\+\+\+ b\/(.+)$/);
      if (m2 && m2[1] !== '/dev/null') changedFiles.add(m2[1].trim().replace(/\\/g, '/'));

      const ctxRoute = line.match(/^@@[^@]*@@.*\b(?:router|app)\.(get|post|put|delete|patch)\s*\(\s*['"](\/[^'"]+)['"]/i);
      if (ctxRoute) {
        currentExistingRoute = `${ctxRoute[1].toUpperCase()} ${ctxRoute[2]}`;
        modifiedRoutes.push(currentExistingRoute);
      }

      const addedRoute = line.match(/^\+.*\b(?:router|app)\.(get|post|put|delete|patch)\s*\(\s*['"](\/[^'"]+)['"]/i);
      if (addedRoute) {
        diffHints.push(addedRoute[2]);
      } else if (/^\+/.test(line) && !/^\+\+\+/.test(line) && currentExistingRoute) {
        modifiedRoutes.push(currentExistingRoute);
      }
    }
  }

  if (appRepo && fs.existsSync(appRepo)) {
    const base = baseRef || 'HEAD~1';
    try {
      const out = execSync(`git diff --name-only ${base}...HEAD`, {
        cwd: appRepo,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe']
      });
      for (const l of out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
        changedFiles.add(l.replace(/\\/g, '/'));
      }
    } catch {
      // Fallback to uncommitted/working tree changes if base ref is absent
      try {
        const out = execSync('git status --porcelain', {
          cwd: appRepo,
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe']
        });
        for (const l of out.split(/\r?\n/).filter(Boolean)) {
          const p = l.slice(3).trim().replace(/\\/g, '/');
          if (p) changedFiles.add(p);
        }
      } catch {
        // Ignore if not a git repo
      }
    }
  }

  return {
    changedFiles: [...changedFiles],
    diffHints: [...new Set(diffHints)],
    modifiedRoutes: [...new Set(modifiedRoutes)]
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const domainMapPath = opts['domain-map'] || DEFAULT_DOMAIN_MAP;
  const rtmPath = opts.rtm || 'artifacts/rtm/rtm.json';
  const openapiPath = opts.openapi || 'artifacts/inputs/openapi.json';
  const memoryPath = opts.memory || 'artifacts/memory.jsonl';
  const testsDir = opts['tests-dir'] || 'tests/eventhub';
  const suiteFilter = ['all', 'generated', 'authored'].includes(opts['suite-filter']) ? opts['suite-filter'] : 'all';
  const outJsonPath = opts['out-json'] || 'impact-report.json';
  const outMdPath = opts['out-md'] || 'impact-report.md';

  const domainMap = readJsonSafe(domainMapPath, { smokeFloor: {}, corePatterns: [], domains: {} });
  const rtm = readJsonSafe(rtmPath, []);
  const openapi = readJsonSafe(openapiPath, { paths: {} });
  const memory = readMemorySafe(memoryPath);

  const { changedFiles, diffHints, modifiedRoutes } = extractAppChanges({
    changedFilesPath: opts['changed-files'],
    appDiffPath: opts['app-diff'],
    appRepo: opts['app-repo'],
    baseRef: opts.base
  });

  // Discover all existing specs on disk (excluding intentional failing-demo)
  const diskSpecs = collectSpecFiles(testsDir)
    .map(abs => ({
      abs,
      rel: path.relative(process.cwd(), abs).replace(/\\/g, '/'),
      base: path.basename(abs),
      tags: extractSpecTags(abs)
    }))
    .filter(s => s.base !== 'failing-demo.spec.ts');

  const specByRel = new Map(diskSpecs.map(s => [s.rel, s]));
  const specsByBase = new Map();
  for (const s of diskSpecs) {
    const list = specsByBase.get(s.base) || [];
    list.push(s);
    specsByBase.set(s.base, list);
  }

  // Memory risk lookup (prior unresolved failures increase priority/risk score)
  const memoryRiskBySpec = new Map();
  for (const m of memory) {
    if (m.specFile && (m.status === 'needs-human' || m.decision === 'heal' || m.decision === 'escalate')) {
      memoryRiskBySpec.set(m.specFile, (memoryRiskBySpec.get(m.specFile) || 0) + 1);
    }
  }

  // Core escalation check
  const coreMatches = [];
  for (const f of changedFiles) {
    const low = f.toLowerCase();
    for (const pat of domainMap.corePatterns || []) {
      if (low.includes(pat.toLowerCase())) {
        coreMatches.push({ file: f, pattern: pat });
        break;
      }
    }
  }
  const coreEscalation = coreMatches.length > 0;

  // Domain impact mapping (word/segment boundary matching)
  const impactedDomains = new Set();
  const domainHits = {};
  const corpus = [...changedFiles, ...diffHints, ...modifiedRoutes];
  for (const [domain, cfg] of Object.entries(domainMap.domains || {})) {
    const matched = [];
    for (const item of corpus) {
      if ((cfg.keywords || []).some(kw => matchesKeyword(item, kw))) {
        matched.push(item);
      }
    }
    if (matched.length > 0) {
      impactedDomains.add(domain);
      domainHits[domain] = [...new Set(matched)];
    }
  }

  const fallbackFull = changedFiles.length === 0 && diffHints.length === 0 && modifiedRoutes.length === 0;
  const mode = fallbackFull
    ? 'fallback-full'
    : coreEscalation
      ? 'core-escalated'
      : 'targeted';

  // Tier 1: Mandatory Smoke Floor (never skipped)
  const tier1Set = new Set();
  const smokeTags = new Set(domainMap.smokeFloor?.tags || ['@smoke', '@api_health', '@auth', '@api_auth']);
  for (const s of diskSpecs) {
    if (s.tags.some(t => smokeTags.has(t))) {
      tier1Set.add(s.rel);
    }
  }
  for (const rel of domainMap.smokeFloor?.alwaysIncludeSpecs || []) {
    if (specByRel.has(rel)) tier1Set.add(rel);
  }
  if (domainMap.smokeFloor?.includeRtmP1 !== false) {
    for (const r of rtm) {
      if (r.priority === 'P1' && r.specFile) {
        for (const s of specsByBase.get(r.specFile) || []) {
          tier1Set.add(s.rel);
        }
      }
    }
  }

  // Tier 2: Impacted Regression Specs
  const tier2Map = new Map(); // rel -> { rel, base, score, reasons[] }
  const addTier2 = (rel, score, reason) => {
    if (tier1Set.has(rel)) return;
    if (!specByRel.has(rel)) return;
    const isGen = path.basename(rel).startsWith('gen_');
    if (suiteFilter === 'generated' && !isGen) return;
    if (suiteFilter === 'authored' && isGen) return;
    const prev = tier2Map.get(rel) || { rel, base: path.basename(rel), score: 0, reasons: [] };
    prev.score += score;
    if (!prev.reasons.includes(reason)) prev.reasons.push(reason);
    tier2Map.set(rel, prev);
  };

  if (fallbackFull) {
    for (const s of diskSpecs) {
      addTier2(s.rel, 10, 'fallback-full (no diff supplied)');
    }
  } else {
    for (const domain of impactedDomains) {
      const cfg = domainMap.domains[domain] || {};
      for (const rel of cfg.specs || []) {
        addTier2(rel, 50, `domain:${domain}`);
      }
      for (const s of diskSpecs) {
        if ((cfg.tags || []).some(t => s.tags.includes(t))) {
          addTier2(s.rel, 40, `tag:${domain}`);
        }
      }
    }

    if (coreEscalation) {
      for (const r of rtm) {
        if (r.priority === 'P1' && r.specFile) {
          for (const s of specsByBase.get(r.specFile) || []) {
            addTier2(s.rel, 45, 'core-escalation:P1');
          }
        }
      }
      // Include core functional UI & API regression suites on shared/core escalation
      for (const coreDomain of ['auth', 'bookings', 'events', 'admin', 'health']) {
        for (const rel of domainMap.domains?.[coreDomain]?.specs || []) {
          addTier2(rel, 35, `core-escalation:${coreDomain}`);
        }
      }
      for (const s of diskSpecs) {
        if (s.tags.includes('@regression')) {
          addTier2(s.rel, 25, 'core-escalation:regression');
        }
      }
    }
  }

  // Boost score from RTM priority & execution memory
  for (const [rel, item] of tier2Map.entries()) {
    const rtmMatches = rtm.filter(r => r.specFile === item.base);
    if (rtmMatches.some(r => r.priority === 'P1')) {
      item.score += 20;
      item.reasons.push('rtm:P1');
    }
    const memHits = memoryRiskBySpec.get(item.base) || 0;
    if (memHits > 0) {
      item.score += Math.min(30, memHits * 10);
      item.reasons.push(`memory:recurring(${memHits})`);
    }
  }

  const tier1Specs = [...tier1Set].sort().map(rel => ({
    specPath: rel,
    specFile: path.basename(rel),
    tier: 'tier1-smoke',
    riskScore: 100,
    reasons: ['mandatory-smoke-floor']
  }));

  const tier2Specs = [...tier2Map.values()]
    .sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel))
    .map(item => ({
      specPath: item.rel,
      specFile: item.base,
      tier: 'tier2-impacted',
      riskScore: item.score,
      reasons: item.reasons
    }));

  const selectedSet = new Set([...tier1Specs.map(s => s.specPath), ...tier2Specs.map(s => s.specPath)]);
  const tier3Skipped = diskSpecs
    .filter(s => !selectedSet.has(s.rel))
    .map(s => ({ specPath: s.rel, specFile: s.base, tier: 'tier3-deferred' }));

  // Unauthored / New Test Gaps
  const unauthoredGaps = [];
  for (const r of rtm) {
    if (r.status === 'planned' || !r.specFile) {
      unauthoredGaps.push({
        source: 'rtm',
        acId: r.acId,
        story: r.story,
        priority: r.priority || 'P2',
        reason: `RTM entry status=${r.status} without specFile`
      });
    }
  }

  // Check if diff hints introduce API routes not present in OpenAPI / RTM
  const knownPaths = new Set(Object.keys(openapi.paths || {}));
  for (const hint of diffHints) {
    if (!knownPaths.has(hint) && !rtm.some(r => String(r.acText || '').includes(hint))) {
      unauthoredGaps.push({
        source: 'app-diff',
        acId: `NEW-${hint.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
        story: hint,
        priority: 'P1',
        reason: `Route ${hint} detected in app diff but absent from openapi.json/rtm.json`
      });
    }
  }

  // Flag modified existing routes for negative/boundary test review
  for (const mod of modifiedRoutes) {
    unauthoredGaps.push({
      source: 'app-diff-modified',
      acId: `MOD-${mod.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
      story: mod,
      priority: 'P1',
      reason: `Existing route ${mod} behavior modified in diff; review for new boundary/negative cases`
    });
  }

  const selectedSpecs = [...tier1Specs, ...tier2Specs];
  const recommendedTargets = selectedSpecs.map(s => s.specPath);

  const report = {
    runId: `impact-${new Date().toISOString()}`,
    timestamp: new Date().toISOString(),
    mode,
    inputs: {
      changedFilesCount: changedFiles.length,
      changedFiles,
      diffHints
    },
    coreEscalation,
    coreMatches,
    impactedDomains: [...impactedDomains],
    domainHits,
    summary: {
      totalAvailableSpecs: diskSpecs.length,
      selectedSpecsCount: selectedSpecs.length,
      tier1SmokeCount: tier1Specs.length,
      tier2ImpactedCount: tier2Specs.length,
      tier3DeferredCount: tier3Skipped.length,
      unauthoredGapsCount: unauthoredGaps.length,
      routeToPlannerGenerator: unauthoredGaps.length > 0
    },
    tier1SmokeSpecs: tier1Specs,
    tier2ImpactedSpecs: tier2Specs,
    tier3DeferredSpecs: tier3Skipped,
    unauthoredGaps,
    recommendedTargets,
    playwrightCommand: recommendedTargets.length > 0
      ? `npx playwright test --project=chromium ${recommendedTargets.join(' ')}`
      : ''
  };

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.writeFileSync(outJsonPath, JSON.stringify(report, null, 2));

  const md = [
    '# Impact Analysis & Risk-Based Test Selection Report',
    `**Generated:** ${report.timestamp} | **Mode:** \`${mode}\` | **Core Escalation:** \`${coreEscalation}\``,
    `**Changed Files:** ${changedFiles.length} | **Impacted Domains:** ${report.impactedDomains.join(', ') || 'none'}`,
    `**Selected:** ${report.summary.selectedSpecsCount} / ${report.summary.totalAvailableSpecs} specs (Tier 1 Smoke: ${report.summary.tier1SmokeCount}, Tier 2 Impacted: ${report.summary.tier2ImpactedCount}, Deferred: ${report.summary.tier3DeferredCount})`,
    '',
    '## Tier 1 — Mandatory Smoke Floor',
    ...tier1Specs.map(s => `- \`${s.specPath}\` (score=${s.riskScore}, ${s.reasons.join(', ')})`),
    '',
    '## Tier 2 — Impacted Regression (Risk-Ranked)',
    ...(tier2Specs.length > 0
      ? tier2Specs.map(s => `- \`${s.specPath}\` (score=${s.riskScore}, ${s.reasons.join(', ')})`)
      : ['- *(None)*']),
    '',
    '## Unauthored / New Test Gaps',
    ...(unauthoredGaps.length > 0
      ? unauthoredGaps.map(g => `- **${g.acId}** [${g.priority}] (${g.source}): ${g.reason}`)
      : ['- *(None — 0 unauthored gaps)*']),
    ''
  ];

  fs.mkdirSync(path.dirname(outMdPath), { recursive: true });
  fs.writeFileSync(outMdPath, md.join('\n'));

  console.log(
    `  [Impact] mode=${mode}, domains=[${report.impactedDomains.join(', ')}], selected=${report.summary.selectedSpecsCount}/${report.summary.totalAvailableSpecs} (smoke=${report.summary.tier1SmokeCount}, impacted=${report.summary.tier2ImpactedCount}, gaps=${report.summary.unauthoredGapsCount}) -> ${outJsonPath}`
  );
}

main();
