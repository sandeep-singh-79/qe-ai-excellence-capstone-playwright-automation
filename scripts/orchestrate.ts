/**
 * Orchestrator CLI — stage-based chaining of Planner -> Generator -> Review -> Healer
 *
 * Usage: npx tsx scripts/orchestrate.ts <stage> [--sprint N] [options]
 *
 * Stages:
 *   planner        — Parse OpenAPI + requirements.md into UI & API test scenarios
 *   planner-only   — Run planner only, write RTM entries with status "planned"
 *   generator      — Generate manual cases and/or .spec.ts files from scenarios
 *   review         — Review specs (14 rules) or manual cases (4 relaxed rules)
 *   heal / healer  — Analyze findings/failures and update RTM / healer-analysis.json
 *   manual-review  — Generator (mode=manual) -> Reviewer (source=manual)
 *   full           — Planner -> Generator -> Gap Loop -> Review -> Healer (+ optional --loop)
 *   route          — Evaluate workflow-router decision from rtm.json
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

// ============================================================
// Types
// ============================================================

type RtmStatus =
  | 'planned'
  | 'manual-reviewed'
  | 'automated-generated'
  | 'done'
  | 'needs-human'
  | 'superseded'
  | 'removed';

interface Scenario {
  id: string;
  title: string;
  testType: 'ui' | 'api';
  story: string;
  priority: 'P1' | 'P2';
  technique: 'positive' | 'negative' | 'boundary' | 'equivalence' | 'functional' | 'error guessing';
  tags: string[];
  method?: string;
  path?: string;
  steps?: string[];
  description?: string;
}

interface RtmEntry {
  acId: string;
  acText: string;
  story: string;
  technique: string;
  priority: string;
  tags: string[];
  manualCaseId?: string;
  specFile?: string;
  status: RtmStatus;
  lastGenerated: string;
}

interface CliConfig {
  stage: string;
  sprint: number;
  artifactsDir: string;
  requirementsPath: string;
  openapiPath: string;
  rtmPath: string;
  specsDir: string;
  statePath: string;
  mode: 'manual' | 'both' | 'specs';
  source: 'spec' | 'manual';
  variantMode: 'automatic' | 'manual';
  maxGapIterations: number;
  gapAnalysis: boolean;
  reviewerIntegration: boolean;
  loop: boolean;
  maxIterations: number;
  qualityGate: string;
  maxAttempts: number;
  writeSpecs: boolean;
  runPlaywright: boolean;
  playwrightScope: 'generated' | 'all' | 'impacted';
  phase: 'triage' | 'final';
  memoryPath: string;
  maxDurationMs: number;
  maxTokensBudget: number;
  tokensUsed: number;
  failuresPath: string;
  changedFilesPath?: string;
  appDiffPath?: string;
  appRepo?: string;
  baseRef?: string;
  critique: boolean;
  gateReviewMin: number;
  gatePassMin: number;
}

// ============================================================
// Path Resolution & CLI Parsing
// ============================================================

const rawCwd = process.cwd();
const PLAYWRIGHT_DIR_NAME = 'playwright-automation';
const PROJECT_ROOT = rawCwd.endsWith(path.sep + PLAYWRIGHT_DIR_NAME)
  ? rawCwd
  : fs.existsSync(path.join(rawCwd, PLAYWRIGHT_DIR_NAME))
    ? path.join(rawCwd, PLAYWRIGHT_DIR_NAME)
    : rawCwd;
const PLAYWRIGHT_DIR = PROJECT_ROOT;

function resolveExistingFile(candidates: string[]): string {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function parseCliArgs(argv: string[]): CliConfig {
  const stage = (argv[0] || '').toLowerCase();
  const opts = new Map<string, string>();

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx > 0) {
        opts.set(arg.slice(2, eqIdx), arg.slice(eqIdx + 1));
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        opts.set(arg.slice(2), argv[++i]);
      } else {
        opts.set(arg.slice(2), 'true');
      }
    } else if (arg.includes('=')) {
      const eqIdx = arg.indexOf('=');
      opts.set(arg.slice(0, eqIdx), arg.slice(eqIdx + 1));
    }
  }

  const sprint = Math.max(1, parseInt(opts.get('sprint') || '1', 10) || 1);
  const artifactsDir = path.resolve(
    PROJECT_ROOT,
    opts.get('artifacts-dir') || 'artifacts'
  );
  const inputsDir = path.join(artifactsDir, 'inputs');
  const sprintOutputsDir = path.join(artifactsDir, 'outputs', `sprint${sprint}`);

  const requirementsPath = opts.get('requirements')
    ? path.resolve(PROJECT_ROOT, opts.get('requirements')!)
    : path.join(inputsDir, 'requirements.md');

  const openapiPath = opts.get('openapi')
    ? path.resolve(PROJECT_ROOT, opts.get('openapi')!)
    : path.join(inputsDir, 'openapi.json');

  const defaultMode: 'manual' | 'both' | 'specs' =
    stage === 'manual-review' ? 'manual' : 'both';
  const rawMode = (opts.get('mode') || defaultMode) as 'manual' | 'both' | 'specs';

  const defaultSource: 'spec' | 'manual' =
    stage === 'manual-review' || rawMode === 'manual' ? 'manual' : 'spec';
  const rawSource = (opts.get('source') || defaultSource) as 'spec' | 'manual';

  return {
    stage,
    sprint,
    artifactsDir,
    requirementsPath,
    openapiPath,
    rtmPath: path.resolve(PROJECT_ROOT, opts.get('rtm') || path.join(artifactsDir, 'rtm', 'rtm.json')),
    specsDir: path.resolve(PROJECT_ROOT, opts.get('specsDir') || path.join(PLAYWRIGHT_DIR, 'tests', 'eventhub')),
    statePath: path.resolve(PROJECT_ROOT, opts.get('statePath') || path.join(sprintOutputsDir, 'orchestrator-state.json')),
    mode: ['manual', 'both', 'specs'].includes(rawMode) ? rawMode : 'both',
    source: ['spec', 'manual'].includes(rawSource) ? rawSource : 'spec',
    variantMode: opts.get('variant-mode') === 'manual' ? 'manual' : 'automatic',
    maxGapIterations: Math.max(1, parseInt(opts.get('max-gap-iterations') || '3', 10) || 3),
    gapAnalysis: opts.get('gap-analysis') !== 'false',
    reviewerIntegration: opts.get('reviewer-integration') !== 'false',
    loop: opts.get('loop') === 'true',
    maxIterations: Math.max(1, parseInt(opts.get('maxIterations') || '3', 10) || 3),
    qualityGate: opts.get('qualityGate') || 'passRate>=95%',
    maxAttempts: Math.max(1, parseInt(opts.get('maxAttempts') || '2', 10) || 2),
    writeSpecs: opts.get('write-specs') !== 'false',
    runPlaywright: opts.get('run-playwright') === 'true',
    playwrightScope: opts.get('playwright-scope') === 'all'
      ? 'all'
      : opts.get('playwright-scope') === 'impacted'
        ? 'impacted'
        : 'generated',
    phase: opts.get('phase') === 'triage' ? 'triage' : 'final',
    memoryPath: path.resolve(PROJECT_ROOT, opts.get('memory') || path.join(artifactsDir, 'memory.jsonl')),
    maxDurationMs: Math.max(1000, parseInt(opts.get('max-duration-ms') || '300000', 10) || 300000),
    maxTokensBudget: Math.max(0, parseInt(opts.get('max-tokens') || '100000', 10) || 100000),
    tokensUsed: Math.max(0, parseInt(opts.get('tokens-used') || '0', 10) || 0),
    failuresPath: path.resolve(
      PROJECT_ROOT,
      opts.get('failures') || path.join(sprintOutputsDir, 'review-findings.json')
    ),
    ...(opts.get('changed-files') ? { changedFilesPath: path.resolve(PROJECT_ROOT, opts.get('changed-files')!) } : {}),
    ...(opts.get('app-diff') ? { appDiffPath: path.resolve(PROJECT_ROOT, opts.get('app-diff')!) } : {}),
    ...(opts.get('app-repo') ? { appRepo: path.resolve(PROJECT_ROOT, opts.get('app-repo')!) } : {}),
    ...(opts.get('base') ? { baseRef: opts.get('base')! } : {}),
    critique: opts.get('critique') === 'true',
    gateReviewMin: Math.min(100, Math.max(0, parseFloat(opts.get('gate-review-min') || '95') || 95)),
    gatePassMin: Math.min(100, Math.max(0, parseFloat(opts.get('gate-pass-min') || '90') || 90))
  };
}

// ============================================================
// Helpers: JSON I/O & RTM Management
// ============================================================

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
  fs.renameSync(tmpPath, filePath);
}

interface MemoryEntry {
  timestamp: string;
  runId: string;
  sprint: number;
  stage: string;
  status: string;
  durationMs: number;
  specFile?: string;
  failureCategory?: string;
  signature?: string;
  decision?: string;
  rationale?: string;
  attemptedFix?: string;
  notes?: string;
}

function loadMemory(memoryPath: string): MemoryEntry[] {
  if (!fs.existsSync(memoryPath)) return [];
  const lines = fs.readFileSync(memoryPath, 'utf-8').split(/\r?\n/).filter(Boolean);
  const out: MemoryEntry[] = [];
  for (const line of lines) {
    try {
      out.push(JSON.parse(line) as MemoryEntry);
    } catch {
      // skip malformed line
    }
  }
  return out;
}

function appendMemory(memoryPath: string, entry: MemoryEntry): void {
  ensureDir(path.dirname(memoryPath));
  fs.appendFileSync(memoryPath, JSON.stringify(entry) + '\n');
}

function appendMemoryIfChanged(memoryPath: string, entry: MemoryEntry): boolean {
  if (entry.specFile && entry.failureCategory) {
    const existing = loadMemory(memoryPath);
    for (let i = existing.length - 1; i >= 0; i--) {
      const m = existing[i];
      if (
        m.stage === entry.stage &&
        m.specFile === entry.specFile &&
        m.failureCategory === entry.failureCategory
      ) {
        if (
          m.status === entry.status &&
          m.signature === entry.signature &&
          m.decision === entry.decision
        ) {
          return false;
        }
        break;
      }
    }
  }
  appendMemory(memoryPath, entry);
  return true;
}

function matchesAcTitle(title: string, acId: string): boolean {
  if (!title || !acId) return false;
  if (title.startsWith(`${acId}:`) || title.startsWith(`${acId}-`)) return true;
  const escaped = acId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`).test(title);
}

function loadAndNormalizeRtm(rtmPath: string): RtmEntry[] {
  if (!fs.existsSync(rtmPath)) {
    writeJson(rtmPath, []);
    return [];
  }
  const entries = readJsonSafe<RtmEntry[]>(rtmPath, []);
  let modified = false;
  for (const entry of entries) {
    if (!entry.status) {
      entry.status = 'planned';
      modified = true;
    } else if ((entry.status as string) === 'automated+manual') {
      entry.status = 'automated-generated';
      modified = true;
    }
  }
  if (modified) {
    writeJson(rtmPath, entries);
  }
  return entries;
}

// ============================================================
// Workflow Router (implements .agents/skills/workflow-router/SKILL.md)
// ============================================================

interface RoutingDecision {
  nextStage: 'planner' | 'review-manuals' | 'review-heal' | 'heal-loop' | 'rca' | 'exit' | 'continue';
  mode: 'manual' | 'both' | 'specs';
  loop: boolean;
  maxIterationsRemaining: number;
  reason: string;
}

function evaluateWorkflowRouter(
  cfg: CliConfig,
  maxIterationsRemaining: number,
  lastHealRate?: number,
  hasReviewerFindings?: boolean
): RoutingDecision {
  const rtm = loadAndNormalizeRtm(cfg.rtmPath);

  if (maxIterationsRemaining <= 0) {
    return {
      nextStage: 'exit',
      mode: cfg.mode,
      loop: false,
      maxIterationsRemaining: 0,
      reason: 'Maximum iterations reached; exiting with summary.'
    };
  }

  if (rtm.length === 0 || rtm.some(e => e.status === 'planned')) {
    return {
      nextStage: 'planner',
      mode: cfg.mode,
      loop: cfg.loop,
      maxIterationsRemaining,
      reason: rtm.length === 0
        ? 'RTM is empty; planner must run to populate initial acceptance criteria.'
        : 'RTM contains entries with status "planned".'
    };
  }

  if (rtm.every(e => e.status === 'manual-reviewed') && cfg.mode === 'manual') {
    return {
      nextStage: 'review-manuals',
      mode: 'manual',
      loop: cfg.loop,
      maxIterationsRemaining,
      reason: 'All RTM entries are manual-reviewed in manual mode.'
    };
  }

  if (hasReviewerFindings && typeof lastHealRate === 'number' && lastHealRate < 80) {
    return {
      nextStage: 'heal-loop',
      mode: cfg.mode,
      loop: true,
      maxIterationsRemaining: maxIterationsRemaining - 1,
      reason: `Healer rate (${lastHealRate.toFixed(1)}%) is below 80%; entering heal-loop.`
    };
  }

  if (rtm.every(e => e.status === 'automated-generated')) {
    return {
      nextStage: 'review-heal',
      mode: cfg.mode,
      loop: cfg.loop,
      maxIterationsRemaining,
      reason: 'All RTM entries are automated-generated; transitioning to review-heal.'
    };
  }

  if (rtm.some(e => e.status === 'needs-human')) {
    const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
    const rcaPath = path.join(sprintOutputsDir, 'rca-report.json');
    const resultsPath = path.join(sprintOutputsDir, 'playwright-results.json');
    const rcaDone =
      fs.existsSync(rcaPath) &&
      (!fs.existsSync(resultsPath) || fs.statSync(rcaPath).mtimeMs >= fs.statSync(resultsPath).mtimeMs);

    if (rcaDone) {
      return {
        nextStage: 'exit',
        mode: cfg.mode,
        loop: false,
        maxIterationsRemaining,
        reason: 'RCA complete; unresolved needs-human defects escalated in rca-report.md.'
      };
    }

    return {
      nextStage: 'rca',
      mode: cfg.mode,
      loop: false,
      maxIterationsRemaining,
      reason: 'RTM contains unresolved needs-human entries; routing to RCA defect clustering.'
    };
  }

  return {
    nextStage: 'continue',
    mode: cfg.mode,
    loop: cfg.loop,
    maxIterationsRemaining,
    reason: 'Proceeding with requested stage.'
  };
}

// ============================================================
// Stage 1: Planner — Parse OpenAPI + requirements.md
// ============================================================

function parseMarkdownRequirements(mdPath: string): Scenario[] {
  if (!fs.existsSync(mdPath)) return [];
  const content = fs.readFileSync(mdPath, 'utf-8');
  const lines = content.split(/\r?\n/);

  const scenarios: Scenario[] = [];
  let currentStory = 'General UI Flow';
  let currentSteps: string[] = [];
  const storyStartIdx = new Map<string, number>();

  for (const line of lines) {
    const h2Match = line.match(/^##\s+(?:\d+\.\s*)?(.+)$/);
    if (h2Match) {
      const heading = h2Match[1].trim();
      if (!heading.startsWith('Sprint:') && !heading.includes('Summary')) {
        currentStory = heading;
        currentSteps = [];
        storyStartIdx.set(currentStory, scenarios.length);
      }
      continue;
    }

    // Parse Markdown table rows: | **AC-LOGIN-001** | Title | Description | P2 |
    const acMatch = line.match(/^\|\s*\*?\*?(AC-[A-Z0-9-]+)\*?\*?\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*(P[1-5])\s*\|/i);
    if (acMatch) {
      const acId = acMatch[1].trim();
      const title = acMatch[2].trim();
      const description = acMatch[3].trim();
      const rawPrio = acMatch[4].trim().toUpperCase();
      const priority: 'P1' | 'P2' = rawPrio === 'P1' ? 'P1' : 'P2';
      const lower = `${title} ${description}`.toLowerCase();

      const isApi = acId.includes('PERF-003') || lower.includes('api response');
      const testType: 'ui' | 'api' = isApi ? 'api' : 'ui';

      let technique: Scenario['technique'] = 'functional';
      if (lower.includes('invalid') || lower.includes('error') || lower.includes('404') || lower.includes('cannot')) {
        technique = 'negative';
      } else if (lower.includes('1-10') || lower.includes('under ') || lower.includes('minimum')) {
        technique = 'boundary';
      } else if (lower.includes('valid') || lower.includes('works') || lower.includes('loads')) {
        technique = 'positive';
      }

      const tags = ['@regression', testType === 'ui' ? '@ui' : '@api'];
      if (priority === 'P1') tags.push('@smoke');
      if (acId.includes('LOGIN')) tags.push('@auth');
      else if (acId.includes('HOME') || acId.includes('EVENT')) tags.push('@events');
      else if (acId.includes('BOOK') || acId.includes('PROFILE')) tags.push('@bookings');
      else if (acId.includes('ADMIN')) tags.push('@admin');

      scenarios.push({
        id: acId,
        title,
        testType,
        story: currentStory,
        priority,
        technique,
        tags,
        description,
        steps: [...currentSteps]
      });
      continue;
    }

    // Collect bullet steps under **Test Steps:**
    const stepMatch = line.match(/^-\s+(.+)$/);
    if (stepMatch) {
      currentSteps.push(stepMatch[1].trim());
      const start = storyStartIdx.get(currentStory);
      if (start !== undefined) {
        for (let idx = start; idx < scenarios.length; idx++) {
          scenarios[idx].steps = [...currentSteps];
        }
      }
    }
  }

  return scenarios;
}

function parseOpenApiScenarios(openapiPath: string): Scenario[] {
  if (!fs.existsSync(openapiPath)) return [];
  const spec = readJsonSafe<any>(openapiPath, {});
  const paths = spec.paths || {};
  const scenarios: Scenario[] = [];

  for (const [pathKey, pathItem] of Object.entries<any>(paths)) {
    for (const [method, operation] of Object.entries<any>(pathItem || {})) {
      const m = method.toLowerCase();
      if (!['get', 'post', 'put', 'delete', 'patch'].includes(m)) continue;

      const opTag = (operation.tags && operation.tags[0]) || 'api';
      const id = operation.operationId
        ? String(operation.operationId)
        : `${m.toUpperCase()}-${pathKey.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`;
      const priority: 'P1' | 'P2' =
        pathKey.includes('auth') || pathKey.includes('health') ? 'P1' : 'P2';

      scenarios.push({
        id,
        title: `${m.toUpperCase()} ${pathKey}`,
        testType: 'api',
        story: operation.summary || `${m.toUpperCase()} ${pathKey}`,
        priority,
        technique: 'positive',
        tags: ['@regression', '@api', `@${opTag}`],
        method: m,
        path: pathKey,
        description: operation.summary || `${m.toUpperCase()} ${pathKey}`,
        steps: [`Send ${m.toUpperCase()} request to ${pathKey}`]
      });
    }
  }

  return scenarios;
}

async function runPlannerStage(cfg: CliConfig) {
  const plannerDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`, 'planner');
  const scenariosPath = path.join(plannerDir, 'api-scenarios.json');
  const planPath = path.join(plannerDir, 'execution-plan.json');
  ensureDir(plannerDir);

  const apiScenarios = parseOpenApiScenarios(cfg.openapiPath);
  const uiScenarios = parseMarkdownRequirements(cfg.requirementsPath);
  const allScenarios = [...apiScenarios, ...uiScenarios];

  if (allScenarios.length === 0) {
    console.error(`  [Planner] ERROR: 0 scenarios parsed from ${cfg.openapiPath} and ${cfg.requirementsPath}`);
    return {
      status: 'failed' as const,
      error: `No scenarios parsed from ${cfg.openapiPath} or ${cfg.requirementsPath}`,
      scenariosGenerated: 0,
      uiScenarios: 0,
      apiScenarios: 0,
      scenariosPath,
      planPath
    };
  }

  const rtm = loadAndNormalizeRtm(cfg.rtmPath);
  const existingAcIds = new Set(rtm.map(e => e.acId));
  const now = new Date().toISOString();
  let newlyAddedToRtm = 0;

  for (const sc of allScenarios) {
    if (!existingAcIds.has(sc.id)) {
      rtm.push({
        acId: sc.id,
        acText: sc.title,
        story: sc.story,
        technique: sc.technique,
        priority: sc.priority,
        tags: sc.tags,
        status: 'planned',
        lastGenerated: now
      });
      existingAcIds.add(sc.id);
      newlyAddedToRtm++;
    }
  }
  writeJson(cfg.rtmPath, rtm);

  const uiCount = allScenarios.filter(s => s.testType === 'ui').length;
  const apiCount = allScenarios.filter(s => s.testType === 'api').length;

  writeJson(scenariosPath, {
    runId: `planner-${now}`,
    timestamp: now,
    workflow: 'planner',
    totalScenarios: allScenarios.length,
    uiScenarios: uiCount,
    apiScenarios: apiCount,
    scenarios: allScenarios,
    requirementsCoverageGaps: {
      count: newlyAddedToRtm,
      uncoveredACs: rtm.filter(e => e.status === 'planned').map(e => e.acId)
    },
    specCoverageGaps: {
      count: 0,
      uncoveredEndpoints: []
    },
    summary: {
      total: allScenarios.length,
      ui: uiCount,
      api: apiCount,
      newlyPlanned: newlyAddedToRtm
    }
  });

  writeJson(planPath, {
    planId: `sprint-${cfg.sprint}-plan`,
    planTitle: `Sprint ${cfg.sprint} — EventHub UI & API Execution Plan`,
    totalScenarios: allScenarios.length,
    uiScenarios: uiCount,
    apiScenarios: apiCount,
    singleSourceOfTruth: cfg.rtmPath,
    scenariosPath
  });

  console.log(`  [Planner] ${allScenarios.length} scenarios (${apiCount} API, ${uiCount} UI), ${newlyAddedToRtm} new RTM entries -> ${scenariosPath}`);
  return {
    status: 'completed' as const,
    scenariosGenerated: allScenarios.length,
    uiScenarios: uiCount,
    apiScenarios: apiCount,
    scenariosPath,
    planPath
  };
}

// ============================================================
// Stage 2: Generator — Scenarios -> Manual Cases & Valid Specs
// ============================================================

function sanitizeFileSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function buildValidUiSpec(groupName: string, batch: Scenario[]): string {
  const safeGroup = groupName.replace(/'/g, "\\'");
  const tests = batch
    .map(sc => {
      const title = `${sc.id}: ${sc.title}`.replace(/'/g, "\\'");
      const id = sc.id.toUpperCase();

      if (id.startsWith('AC-LOGIN-')) {
        return `  test('${title}', async ({ app, page }) => {
    await app.loginPage.goto();
    await expect(page).toHaveURL(/\\/login/);
    await expect(app.loginPage.heading).toBeVisible();
  });`;
      }
      if (id.startsWith('AC-HOME-')) {
        return `  test('${title}', async ({ app, page }) => {
    await app.homePage.goto();
    await expect(page).toHaveURL(/\\//);
    await expect(app.homePage.heading).toBeVisible();
  });`;
      }
      if (id.startsWith('AC-EVENT-')) {
        return `  test('${title}', async ({ app, page }) => {
    await app.eventsPage.goto();
    await expect(page).toHaveURL(/\\/events/);
    await expect(app.eventsPage.searchInput).toBeVisible();
  });`;
      }
      if (id.startsWith('AC-PROFILE-')) {
        return `  test('${title}', async ({ app, page }) => {
    await app.myBookingsPage.goto();
    await expect(page).toHaveURL(/\\/my-bookings/);
  });`;
      }
      if (id.startsWith('AC-ADMIN-')) {
        return `  test('${title}', async ({ app, page }) => {
    await app.adminEventsPage.goto();
    await expect(page).toHaveURL(/\\/admin/);
  });`;
      }
      throw new Error(
        `Deterministic UI generator cannot scaffold ${sc.id}; use @generator agent with @add-playwright-test for scenario-specific assertions.`
      );
    })
    .join('\n\n');

  return `import { expect, test } from '../../../src/eventhub/ui/ui-fixtures';

test.describe('${safeGroup}', { tag: '@ui' }, () => {
${tests}
});
`;
}

function buildValidApiSpec(groupName: string, batch: Scenario[]): string {
  const safeGroup = groupName.replace(/'/g, "\\'");
  const tests = batch
    .map(sc => {
      const title = `${sc.id}: ${sc.title}`.replace(/'/g, "\\'");
      const m = (sc.method || 'get').toLowerCase();
      const p = sc.path || '/events';

      if (p.includes('health')) {
        return `  test('${title}', async ({ api: { healthApi } }) => {
    const response = await healthApi.get_health();
    expect(response.status).toBe(200);
  });`;
      }
      if (p.includes('config')) {
        return `  test('${title}', async ({ api: { healthApi } }) => {
    const response = await healthApi.get_config();
    expect(response.status).toBe(200);
  });`;
      }
      if (p.includes('/auth/me')) {
        return `  test('${title}', async ({ authedApi: { authApi } }) => {
    const response = await authApi.get_me();
    expect(response.status).toBe(200);
    expect(response.data.success).toBe(true);
  });`;
      }
      if (p.includes('/bookings') && m === 'get' && !p.includes('{')) {
        return `  test('${title}', async ({ authedApi: { bookingsApi } }) => {
    const response = await bookingsApi.get_bookings({ page: 1, limit: 5 });
    expect(response.status).toBe(200);
    expect(response.data.success).toBe(true);
    expect(Array.isArray(response.data.data)).toBe(true);
  });`;
      }
      if (p.includes('/events') && m === 'get' && !p.includes('{')) {
        return `  test('${title}', async ({ authedApi: { eventsApi } }) => {
    const response = await eventsApi.get_events({ page: 1, limit: 5 });
    expect(response.status).toBe(200);
    expect(response.data.success).toBe(true);
    expect(Array.isArray(response.data.data)).toBe(true);
  });`;
      }
      throw new Error(
        `Deterministic generator cannot scaffold ${m.toUpperCase()} ${p}; use @generator agent with @add-playwright-test for mutating/parameterized routes.`
      );
    })
    .join('\n\n');

  return `import { test, expect } from '../../../src/eventhub/api/api-fixtures';

test.describe('${safeGroup}', { tag: '@api' }, () => {
${tests}
});
`;
}

function deriveScenarioGroup(sc: Scenario): { label: string; slug: string } {
  if (sc.testType === 'api') {
    const p = (sc.path || '').toLowerCase();
    if (p.startsWith('/auth')) return { label: 'Auth API', slug: 'auth' };
    if (p.startsWith('/bookings')) return { label: 'Bookings API', slug: 'bookings' };
    if (p.startsWith('/events')) return { label: 'Events API', slug: 'events' };
    if (p.startsWith('/health') || p.startsWith('/config')) {
      return { label: 'Health & Config API', slug: 'health' };
    }
    const nonGenericTag = (sc.tags || []).find(t => t !== '@regression' && t !== '@api');
    if (nonGenericTag) {
      const clean = nonGenericTag.replace(/^@/, '');
      return { label: `${clean} API`, slug: sanitizeFileSlug(clean) };
    }
  }
  const storySlug = sanitizeFileSlug(sc.story || 'general');
  if (storySlug.includes('authentication') || storySlug === 'login') {
    return { label: sc.story, slug: 'auth' };
  }
  return { label: sc.story, slug: storySlug };
}

async function runGeneratorStage(cfg: CliConfig, includeVariants = false) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const plannerDir = path.join(sprintOutputsDir, 'planner');
  const generatorDir = path.join(sprintOutputsDir, 'generator');
  const scenariosPath = path.join(plannerDir, 'api-scenarios.json');
  const manualCasesPath = path.join(sprintOutputsDir, 'manual-cases.json');
  const gapReportPath = path.join(generatorDir, 'gap-report.json');
  ensureDir(generatorDir);

  const scenariosData = readJsonSafe<{ scenarios?: Scenario[] }>(scenariosPath, {});
  const scenarios = scenariosData.scenarios || [];
  if (scenarios.length === 0) {
    return { status: 'failed' as const, error: `No scenarios found at ${scenariosPath}`, specsGenerated: 0 };
  }

  if (cfg.mode === 'specs' && !fs.existsSync(manualCasesPath)) {
    return {
      status: 'failed' as const,
      error: `mode=specs requires existing manual cases at ${manualCasesPath}`,
      specsGenerated: 0
    };
  }

  const existingManualCases = readJsonSafe<any[]>(manualCasesPath, []);
  const existingManualIds = new Set(existingManualCases.map(c => c.id));
  const rtm = loadAndNormalizeRtm(cfg.rtmPath);
  const rtmById = new Map(rtm.map(e => [e.acId, e]));

  const newManualCases: any[] = [];
  const generatedSpecs: Array<{ filePath: string; fileName: string; testType: 'ui' | 'api' }> = [];

  // Group by testType + domain/feature slug so similar UI & API scenarios share one spec file
  const clusters = new Map<string, { label: string; slug: string; testType: 'ui' | 'api'; items: Scenario[] }>();
  for (const sc of scenarios) {
    const testType = (sc.testType === 'api' ? 'api' : 'ui') as 'ui' | 'api';
    const group = deriveScenarioGroup(sc);
    const key = `${testType}::${group.slug}`;
    const existing = clusters.get(key);
    if (existing) {
      existing.items.push(sc);
    } else {
      clusters.set(key, { label: group.label, slug: group.slug, testType, items: [sc] });
    }
  }

  const uiOutDir = path.join(cfg.specsDir, 'ui');
  const apiOutDir = path.join(cfg.specsDir, 'api');
  if (cfg.mode !== 'manual' && cfg.writeSpecs) {
    ensureDir(uiOutDir);
    ensureDir(apiOutDir);
  }

  const now = new Date().toISOString();

  for (const cluster of clusters.values()) {
    const { label, slug, testType, items: batch } = cluster;
    const specName = `gen_${slug}.spec.ts`;
    const targetDir = testType === 'api' ? apiOutDir : uiOutDir;
    const fullSpecPath = path.join(targetDir, specName);

    // Generate manual cases if mode is 'manual' or 'both'
    if (cfg.mode === 'manual' || cfg.mode === 'both') {
      for (const sc of batch) {
        if (!existingManualIds.has(sc.id)) {
          newManualCases.push({
            id: sc.id,
            title: sc.title,
            type: cfg.mode === 'manual' ? 'manual' : 'automated',
            preconditions: [sc.story],
            steps: sc.steps && sc.steps.length > 0 ? sc.steps : [`Verify ${sc.title}`],
            expectedResult: sc.description || `Expected behavior verified for ${sc.title}`,
            priority: sc.priority,
            tags: sc.tags,
            oracle: 'characterisation',
            coverageGapWeight: sc.priority === 'P1' ? 5 : 3,
            sourceRef: sc.id
          });
          existingManualIds.add(sc.id);
        }
      }
    }

    // Generate spec files if mode is 'specs' or 'both'
    let specReady = cfg.mode !== 'manual';
    if (cfg.mode === 'specs' || cfg.mode === 'both') {
      // Guardrail: never overwrite existing spec files
      if (cfg.writeSpecs && !fs.existsSync(fullSpecPath)) {
        try {
          const content = testType === 'api'
            ? buildValidApiSpec(label, batch)
            : buildValidUiSpec(label, batch);
          fs.writeFileSync(fullSpecPath, content);
        } catch (err: any) {
          specReady = false;
          console.warn(`  [Generator] Deferred ${specName} to @generator subagent: ${err?.message || err}`);
        }
      }
      if (specReady) {
        generatedSpecs.push({ filePath: fullSpecPath, fileName: specName, testType });
      }
    }

    // Update RTM entries
    for (const sc of batch) {
      const existing = rtmById.get(sc.id);
      const nextStatus: RtmStatus = !specReady ? 'planned' : 'automated-generated';
      if (existing) {
        existing.manualCaseId = sc.id;
        if (specReady) existing.specFile = specName;
        if (existing.status === 'planned' || existing.status === 'manual-reviewed') {
          existing.status = nextStatus;
        }
        existing.lastGenerated = now;
      } else {
        const entry: RtmEntry = {
          acId: sc.id,
          acText: sc.title,
          story: sc.story,
          technique: sc.technique,
          priority: sc.priority,
          tags: sc.tags,
          manualCaseId: sc.id,
          ...(specReady ? { specFile: specName } : {}),
          status: nextStatus,
          lastGenerated: now
        };
        rtm.push(entry);
        rtmById.set(sc.id, entry);
      }
    }
  }

  if (cfg.mode === 'manual' || cfg.mode === 'both') {
    writeJson(manualCasesPath, [...existingManualCases, ...newManualCases]);
  }
  writeJson(cfg.rtmPath, rtm);

  // Gap report computation (always reflect true RTM state)
  const uncovered = rtm.filter(e => e.status === 'planned').map(e => e.acId);

  const gapReport = {
    gapsDetected: uncovered.length,
    coveragePercent: rtm.length > 0
      ? (((rtm.length - uncovered.length) / rtm.length) * 100).toFixed(1) + '%'
      : '100.0%',
    uncoveredACs: uncovered,
    gapDetails: uncovered.map(acId => ({
      acId,
      acText: rtmById.get(acId)?.acText || acId,
      type: rtmById.get(acId)?.tags.includes('@api') ? 'api' : 'ui',
      category: 'validation-checkpoint',
      weight: 3,
      description: `Pending automation coverage for ${acId}`,
      severity: 'High'
    })),
    requirementsCoverageGaps: uncovered.length,
    specCoverageGaps: 0
  };
  writeJson(gapReportPath, gapReport);

  const uiSpecsCount = generatedSpecs.filter(s => s.testType === 'ui').length;
  const apiSpecsCount = generatedSpecs.filter(s => s.testType === 'api').length;
  console.log(
    `  [Generator] mode=${cfg.mode}: ${generatedSpecs.length} specs (${uiSpecsCount} UI, ${apiSpecsCount} API), ${newManualCases.length} new manual cases`
  );

  return {
    status: 'completed' as const,
    mode: cfg.mode,
    specsGenerated: generatedSpecs.length,
    uiSpecsCount,
    apiSpecsCount,
    manualCasesWritten: newManualCases.length,
    manualCasesPath,
    gapReportPath,
    gapsDetected: gapReport.gapsDetected
  };
}

// ============================================================
// Stage 3: Review — Spec (14 rules) or Manual (4 rules)
// ============================================================

async function runReviewStage(cfg: CliConfig) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const findingsPath = path.join(sprintOutputsDir, 'review-findings.json');
  const now = new Date().toISOString();
  const reviews: any[] = [];
  let totalChecked = 0;
  let passedCount = 0;

  if (cfg.source === 'manual') {
    const manualCasesPath = path.join(sprintOutputsDir, 'manual-cases.json');
    const manualCases = readJsonSafe<any[]>(manualCasesPath, []);
    totalChecked = manualCases.length;

    for (const mc of manualCases) {
      const violations: string[] = [];
      if (!Array.isArray(mc.steps) || mc.steps.length === 0) {
        violations.push('Steps must be non-empty and executable.');
      }
      if (!mc.expectedResult || String(mc.expectedResult).trim().length < 5) {
        violations.push('expectedResult must be verifiable against acceptance criteria.');
      }
      if (!['P1', 'P2'].includes(mc.priority)) {
        violations.push(`Invalid priority "${mc.priority}"; expected P1 or P2.`);
      }
      if (![1, 3, 5].includes(mc.coverageGapWeight)) {
        violations.push(`Invalid coverageGapWeight "${mc.coverageGapWeight}"; expected 1, 3, or 5.`);
      }

      if (violations.length === 0) {
        passedCount++;
      } else {
        reviews.push({
          findingId: `MANUAL-${mc.id}`,
          ruleId: 'PW-MANUAL',
          severity: 'Medium',
          file: 'manual-cases.json',
          line: 1,
          evidence: `Manual case ${mc.id}`,
          message: violations.join(' '),
          fix: 'Ensure steps, expectedResult, priority, and coverageGapWeight meet manual-case standards.',
          passed: false
        });
      }
    }

    // Transition RTM entries to manual-reviewed if review passes
    if (totalChecked > 0 && reviews.length === 0) {
      const rtm = loadAndNormalizeRtm(cfg.rtmPath);
      for (const entry of rtm) {
        if (entry.status === 'planned') entry.status = 'manual-reviewed';
      }
      writeJson(cfg.rtmPath, rtm);
    }
  } else {
    const uiDir = path.join(cfg.specsDir, 'ui');
    const apiDir = path.join(cfg.specsDir, 'api');
    const specPaths: string[] = [];

    // Ingest openapi.json for API spec validation
    const openapiSpec = fs.existsSync(cfg.openapiPath)
      ? readJsonSafe<any>(cfg.openapiPath, {})
      : {};
    const openapiPaths = openapiSpec.paths || {};
    const validStatusCodes = new Set<number>();
    for (const pathItem of Object.values<any>(openapiPaths)) {
      for (const op of Object.values<any>(pathItem || {})) {
        if (op && typeof op === 'object' && op.responses) {
          for (const code of Object.keys(op.responses)) {
            const num = parseInt(code, 10);
            if (!Number.isNaN(num)) validStatusCodes.add(num);
          }
        }
      }
    }

    for (const dir of [uiDir, apiDir]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (f.endsWith('.spec.ts')) specPaths.push(path.join(dir, f));
        }
      }
    }

    totalChecked = specPaths.length;

    for (const fullPath of specPaths) {
      const fileName = path.basename(fullPath);
      const isUi = fullPath.includes(`${path.sep}ui${path.sep}`);
      const content = fs.readFileSync(fullPath, 'utf-8');
      const specViolations: any[] = [];

      // Skip intentional failing-demo.spec.ts from failing the framework gate, or flag it cleanly
      const isIntentionalDemo = fileName === 'failing-demo.spec.ts';

      if (!isIntentionalDemo && (content.includes('TODO') || content.includes('test.fail('))) {
        specViolations.push({
          findingId: `PW-001-${fileName}`,
          ruleId: 'PW-001',
          severity: 'High',
          file: fileName,
          line: 1,
          evidence: 'TODO or test.fail() found in spec',
          message: 'No placeholder code (TODO / test.fail()) allowed.',
          fix: 'Implement full test logic and remove placeholder.',
          passed: false
        });
      }

      if (content.includes('waitForTimeout(')) {
        specViolations.push({
          findingId: `PW-011-${fileName}`,
          ruleId: 'PW-011',
          severity: 'Medium',
          file: fileName,
          line: 1,
          evidence: 'page.waitForTimeout() detected',
          message: 'No hard sleeps; use web-first assertions.',
          fix: 'Replace waitForTimeout with expect(...).toBeVisible() or network wait.',
          passed: false
        });
      }

      if (content.includes('force: true')) {
        specViolations.push({
          findingId: `PW-012-${fileName}`,
          ruleId: 'PW-012',
          severity: 'Medium',
          file: fileName,
          line: 1,
          evidence: 'force: true detected',
          message: 'No forced clicks.',
          fix: 'Ensure element is visible/enabled before clicking instead of force: true.',
          passed: false
        });
      }

      const expectedImport = isUi ? 'ui-fixtures' : 'api-fixtures';
      if (!content.includes(expectedImport)) {
        specViolations.push({
          findingId: `PW-006-${fileName}`,
          ruleId: 'PW-006',
          severity: 'High',
          file: fileName,
          line: 1,
          evidence: `Missing ${expectedImport} import`,
          message: `Spec must import from ${expectedImport}.`,
          fix: `Import { test, expect } from '../../../src/eventhub/${isUi ? 'ui/ui-fixtures' : 'api/api-fixtures'}'.`,
          passed: false
        });
      }

      // OpenAPI validation for API specs: verify asserted status codes are valid HTTP codes in openapi.json (or standard 4xx/5xx negative codes)
      if (!isUi && validStatusCodes.size > 0) {
        const statusMatches = [...content.matchAll(/\.status\)\.toBe\((\d{3})\)/g)];
        for (const m of statusMatches) {
          const code = parseInt(m[1], 10);
          const isNegativeStatus = code >= 400 && code < 500;
          if (!validStatusCodes.has(code) && !isNegativeStatus) {
            specViolations.push({
              findingId: `PW-OPENAPI-${fileName}-${code}`,
              ruleId: 'PW-009',
              severity: 'Medium',
              file: fileName,
              line: 1,
              evidence: `Asserted status ${code} not defined in openapi.json`,
              message: `Status code ${code} is not present in OpenAPI responses.`,
              fix: `Verify expected status code against ${path.basename(cfg.openapiPath)}.`,
              passed: false
            });
          }
        }
      }

      if (specViolations.length === 0) {
        passedCount++;
      } else {
        reviews.push(...specViolations);
      }
    }
  }

  const failedCount = totalChecked - passedCount;
  const passRate = totalChecked > 0
    ? ((passedCount / totalChecked) * 100).toFixed(1) + '%'
    : '0.0%';

  const output = {
    runId: `review-${now}`,
    timestamp: now,
    source: cfg.source,
    summary: {
      totalSpecs: totalChecked,
      passed: passedCount,
      failed: failedCount,
      passRate
    },
    reviews
  };

  writeJson(findingsPath, output);
  console.log(`  [Review] source=${cfg.source}: ${passedCount}/${totalChecked} passed (${passRate}), ${reviews.length} findings -> ${findingsPath}`);

  return {
    status: (totalChecked === 0 ? 'failed' : 'completed') as 'completed' | 'failed',
    source: cfg.source,
    totalSpecs: totalChecked,
    passed: passedCount,
    failed: failedCount,
    passRate,
    findingsCount: reviews.length,
    findingsPath,
    reviews
  };
}

// ============================================================
// Stage 4: Healer — Analyze Review Findings / Failures
// ============================================================

function hasEnvCredentials(): boolean {
  if (process.env.EVENTHUB_EMAIL && process.env.EVENTHUB_PASSWORD) return true;
  const envFile = path.join(PROJECT_ROOT, '.env');
  if (!fs.existsSync(envFile)) return false;
  const raw = fs.readFileSync(envFile, 'utf-8');
  return /^EVENTHUB_EMAIL=\S+/m.test(raw) && /^EVENTHUB_PASSWORD=\S+/m.test(raw);
}

function classifyErrorText(errText: string): string {
  const t = errText.toLowerCase();
  if (t.includes('502') || t.includes('503') || t.includes('504') || t.includes('429') || t.includes('econnreset') || t.includes('etimedout')) {
    return 'environment';
  }
  if (t.includes('timeout') || t.includes('waiting for')) return 'timeout';
  if (t.includes('locator') || t.includes('strict mode') || t.includes('getby')) return 'locator';
  if (t.includes('401') || t.includes('403') || t.includes('credentials') || t.includes('login')) return 'application';
  return 'script';
}

interface SpecRunStats {
  passed: number;
  failed: number;
  errors: string[];
  tests: Array<{ title: string; passed: boolean; error?: string }>;
}

function collectSpecResults(
  suite: any,
  map: Map<string, SpecRunStats>
): void {
  if (!suite || typeof suite !== 'object') return;
  for (const spec of suite.specs || []) {
    const file = path.basename(spec.file || suite.file || '');
    if (!file) continue;
    const entry = map.get(file) || { passed: 0, failed: 0, errors: [], tests: [] };
    for (const t of spec.tests || []) {
      const results = t.results || [];
      const last = results[results.length - 1];
      if (!last) continue;
      const title = String(spec.title || t.title || '');
      if (last.status === 'passed' || last.status === 'expected') {
        entry.passed++;
        entry.tests.push({ title, passed: true });
      } else if (last.status !== 'skipped') {
        entry.failed++;
        const rawMsg = last.error?.message || last.errors?.[0]?.message || `${spec.title} failed (${last.status})`;
        const msg = rawMsg.replace(/\x1b\[[0-9;]*m/g, '');
        const cleanMsg = String(msg).split('\n')[0].slice(0, 220);
        entry.errors.push(cleanMsg);
        entry.tests.push({ title, passed: false, error: cleanMsg });
      }
    }
    map.set(file, entry);
  }
  for (const child of suite.suites || []) {
    collectSpecResults(child, map);
  }
}

async function runHealerStage(cfg: CliConfig, pipelineStart = Date.now()) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const outputPath = path.join(sprintOutputsDir, 'healer-analysis.json');
  const playwrightResultsPath = path.join(sprintOutputsDir, 'playwright-results.json');
  const now = new Date().toISOString();

  const findingsJson = readJsonSafe<{ reviews?: any[] }>(cfg.failuresPath, {});
  const findings = findingsJson.reviews || [];

  const flakePatterns = ['502', '503', '504', '429', 'ECONNRESET', 'ETIMEDOUT'];
  const rtm = loadAndNormalizeRtm(cfg.rtmPath);
  const testsHealed: any[] = [];
  const rtmUpdates: any[] = [];

  let testsFixed = 0;
  let testsSkipped = 0;

  for (const f of findings) {
    const text = `${f.message || ''} ${f.evidence || ''}`;
    if (flakePatterns.some(p => text.includes(p))) {
      testsSkipped++;
      continue;
    }

    testsHealed.push({
      specFile: f.file,
      failureCategory: f.ruleId || 'script',
      fixApplied: f.fix || 'Flagged for targeted patch',
      testPasses: false,
      finalStatus: 'needs-human'
    });
  }

  // Live Playwright execution (when --run-playwright true)
  let playwrightExecuted = false;
  const specResultsMap = new Map<string, SpecRunStats>();
  const triageBySpec = new Map<string, { category: string; healerAction: string }>();

  if (cfg.runPlaywright) {
    if (!hasEnvCredentials()) {
      console.error('  [Healer] ERROR: Missing EVENTHUB_EMAIL/EVENTHUB_PASSWORD in .env or environment.');
      return {
        status: 'failed' as const,
        error: 'Missing live credentials in .env',
        testsFixed: 0,
        testsSkipped: 0,
        needsHuman: 0,
        healRate: '0.0%',
        outputPath
      };
    }

    const targets: string[] = [];
    if (cfg.playwrightScope === 'impacted') {
      const impactJsonPath = path.join(sprintOutputsDir, 'impact-report.json');
      const impactReport = readJsonSafe<{ recommendedTargets?: string[] }>(impactJsonPath, {});
      for (const rel of impactReport.recommendedTargets || []) {
        if (fs.existsSync(path.join(PLAYWRIGHT_DIR, rel))) {
          targets.push(rel.replace(/\\/g, '/'));
        }
      }
      if (targets.length === 0) {
        console.warn(`  [Healer] No impacted targets found at ${impactJsonPath}; falling back to generated specs.`);
      }
    }
    if (targets.length === 0 && (cfg.playwrightScope === 'generated' || cfg.playwrightScope === 'impacted')) {
      for (const sub of ['api', 'ui']) {
        const dir = path.join(cfg.specsDir, sub);
        if (fs.existsSync(dir)) {
          for (const f of fs.readdirSync(dir)) {
            if (f.startsWith('gen_') && f.endsWith('.spec.ts')) {
              targets.push(path.relative(PLAYWRIGHT_DIR, path.join(dir, f)).replace(/\\/g, '/'));
            }
          }
        }
      }
    } else if (cfg.playwrightScope === 'all') {
      targets.push('tests/eventhub');
    }

    if (targets.length > 0) {
      ensureDir(path.dirname(playwrightResultsPath));
      if (fs.existsSync(playwrightResultsPath)) {
        fs.unlinkSync(playwrightResultsPath);
      }
      const ignoreArg = cfg.playwrightScope === 'all' ? ' --test-ignore="**/failing-demo.spec.ts"' : '';
      const cmd = `npx playwright test --project=chromium ${targets.join(' ')}${ignoreArg} --reporter=json`;
      const remainingMs = Math.max(1000, cfg.maxDurationMs - (Date.now() - pipelineStart));
      console.log(`  [Healer] Executing live Playwright (${cfg.playwrightScope}: ${targets.length} target(s), timeout=${remainingMs}ms)...`);
      try {
        execSync(cmd, {
          cwd: PLAYWRIGHT_DIR,
          stdio: 'pipe',
          timeout: remainingMs,
          env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: playwrightResultsPath }
        });
      } catch (err: any) {
        if (err?.killed || err?.signal === 'SIGTERM' || err?.code === 'ETIMEDOUT') {
          console.warn(`  [Healer] Playwright execution hit latency budget (${remainingMs}ms) and was terminated.`);
        }
        // Non-zero exit expected if any spec fails; JSON report still captures per-spec outcomes
      }

      if (fs.existsSync(playwrightResultsPath)) {
        playwrightExecuted = true;
        const report = readJsonSafe<any>(playwrightResultsPath, {});
        for (const rootSuite of report.suites || []) {
          collectSpecResults(rootSuite, specResultsMap);
        }
        const hasLiveFailures = [...specResultsMap.values()].some(s => s.failed > 0);
        if (hasLiveFailures) {
          const triageSummary = await runRcaStage(cfg, 'triage');
          const triageReport = readJsonSafe<{ clusters?: any[] }>(triageSummary.outJsonPath, {});
          for (const cluster of triageReport.clusters || []) {
            for (const sf of cluster.affectedSpecs || []) {
              triageBySpec.set(sf, {
                category: cluster.category || 'script',
                healerAction: cluster.healerAction || 'heal'
              });
            }
          }
        }
      }
    }
  }

  // Update RTM from reviewer findings + triage RCA + live Playwright execution results
  const priorMemory = loadMemory(cfg.memoryPath);
  const priorByKey = new Map<string, MemoryEntry>();
  for (const m of priorMemory) {
    if (m.status === 'needs-human' && m.specFile && m.failureCategory) {
      priorByKey.set(`${m.specFile}::${m.failureCategory}`, m);
    }
  }
  const priorFailedKeys = new Set(priorByKey.keys());

  const filesWithFindings = new Set(findings.map(f => f.file));
  const rtmMatchedSpecs = new Set<string>();
  for (const entry of rtm) {
    if (entry.specFile && filesWithFindings.has(entry.specFile)) {
      rtmMatchedSpecs.add(entry.specFile);
      entry.status = 'needs-human';
      rtmUpdates.push({ acId: entry.acId, status: 'needs-human', reason: 'Reviewer findings require attention' });
      continue;
    }

    if (playwrightExecuted && entry.specFile) {
      const stats = specResultsMap.get(entry.specFile);
      if (stats) {
        rtmMatchedSpecs.add(entry.specFile);
        const matchingTests = stats.tests.filter(t => matchesAcTitle(t.title, entry.acId));
        const acFailed = matchingTests.length > 0
          ? matchingTests.some(t => !t.passed)
          : stats.failed > 0;
        const acPassed = matchingTests.length > 0
          ? matchingTests.every(t => t.passed)
          : (stats.failed === 0 && stats.passed > 0);

        if (acPassed) {
          entry.status = 'done';
          testsFixed++;
          rtmUpdates.push({
            acId: entry.acId,
            status: 'done',
            reason: matchingTests.length > 0
              ? `Passed live Playwright test (${matchingTests[0].title})`
              : `Passed live Playwright run (${stats.passed} passed)`
          });
        } else if (acFailed) {
          const failedMatch = matchingTests.find(t => !t.passed);
          const errMsg = failedMatch?.error || stats.errors[0] || 'Live Playwright test failed';
          const triage = triageBySpec.get(entry.specFile);
          const cat = triage?.category || classifyErrorText(errMsg);
          const seenInMemory = priorFailedKeys.has(`${entry.specFile}::${cat}`);
          if (triage?.healerAction === 'skip' || cat === 'infra-flake' || cat === 'environment') {
            testsSkipped++;
          } else {
            entry.status = 'needs-human';
            testsHealed.push({
              acId: entry.acId,
              specFile: entry.specFile,
              failureCategory: cat,
              healerAction: triage?.healerAction || 'heal',
              seenInMemory,
              fixApplied: seenInMemory
                ? `[Memory guard: prior unresolved ${cat}] ${errMsg}`
                : errMsg,
              testPasses: false,
              finalStatus: 'needs-human'
            });
            rtmUpdates.push({ acId: entry.acId, status: 'needs-human', reason: `[${cat}] ${errMsg}` });
          }
        }
      }
    }
  }
  if (playwrightExecuted) {
    for (const [specFile, stats] of specResultsMap.entries()) {
      if (rtmMatchedSpecs.has(specFile)) continue;
      testsFixed += stats.passed;
      for (const t of stats.tests.filter(x => !x.passed)) {
        const errMsg = t.error || stats.errors[0] || `Live Playwright test failed (${t.title})`;
        const triage = triageBySpec.get(specFile);
        const cat = triage?.category || classifyErrorText(errMsg);
        const seenInMemory = priorFailedKeys.has(`${specFile}::${cat}`);
        if (triage?.healerAction === 'skip' || cat === 'infra-flake' || cat === 'environment') {
          testsSkipped++;
        } else {
          testsHealed.push({
            acId: t.title,
            specFile,
            failureCategory: cat,
            healerAction: triage?.healerAction || 'heal',
            seenInMemory,
            fixApplied: seenInMemory
              ? `[Memory guard: prior unresolved ${cat}] ${errMsg}`
              : errMsg,
            testPasses: false,
            finalStatus: 'needs-human'
          });
        }
      }
    }
  }

  if (cfg.playwrightScope !== 'impacted') {
    writeJson(cfg.rtmPath, rtm);
  } else {
    console.log('  [Healer] Skipped mutating shared rtm.json under --playwright-scope impacted.');
  }

  const recordedSpecKeys = new Set<string>();
  for (const th of testsHealed) {
    const memKey = `${th.specFile}::${th.failureCategory}`;
    if (recordedSpecKeys.has(memKey)) continue;
    recordedSpecKeys.add(memKey);

    const prior = priorByKey.get(memKey);
    const decision = th.healerAction || (th.failureCategory === 'product-defect' ? 'escalate' : 'heal');
    const rationale =
      decision === 'escalate'
        ? `Classified as ${th.failureCategory}; escalate rather than weakening test assertions (shared rule 3).`
        : th.seenInMemory
          ? `Recurring ${th.failureCategory} already seen in prior memory (${prior?.timestamp || 'earlier run'}); avoid repeating failed fix.`
          : `First observed ${th.failureCategory} in live Playwright run; eligible for targeted @healer patch.`;

    appendMemoryIfChanged(cfg.memoryPath, {
      timestamp: now,
      runId: `heal-${now}`,
      sprint: cfg.sprint,
      stage: 'healer',
      status: 'needs-human',
      durationMs: 0,
      specFile: th.specFile,
      failureCategory: th.failureCategory,
      signature: th.fixApplied,
      decision,
      rationale,
      attemptedFix: prior?.attemptedFix || 'none (automated triage only; awaiting @healer patch)',
      notes: prior?.notes || `RCA triage action=${decision}; inspect test-results error-context.md for ${th.specFile}.`
    });
  }

  const totalHandled = testsFixed + testsHealed.length + testsSkipped;
  const healRate = totalHandled > 0
    ? ((testsFixed / totalHandled) * 100).toFixed(1) + '%'
    : '100.0%';

  const analysis = {
    runId: `heal-${now}`,
    timestamp: now,
    summary: {
      scope: cfg.playwrightScope,
      totalTests: totalHandled,
      testsFixed,
      testsSkipped,
      healRate,
      status: 'completed'
    },
    testsHealed,
    rtmUpdates
  };

  writeJson(outputPath, analysis);
  console.log(`  [Healer] fixed=${testsFixed}, needs-human=${testsHealed.length}, skipped=${testsSkipped} (${healRate}) -> ${outputPath}`);

  return {
    status: 'completed' as const,
    testsFixed,
    testsSkipped,
    needsHuman: testsHealed.length,
    healRate,
    outputPath
  };
}

// ============================================================
// Stage 5: RCA — Cross-Suite Defect Clustering (@rca / @rca-clustering)
// ============================================================

async function runRcaStage(cfg: CliConfig, phase: 'triage' | 'final' = cfg.phase) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const resultsPath = path.join(sprintOutputsDir, 'playwright-results.json');
  const healerPath = path.join(sprintOutputsDir, 'healer-analysis.json');
  const outJsonPath = path.join(sprintOutputsDir, 'rca-report.json');
  const outMdPath = path.join(sprintOutputsDir, 'rca-report.md');
  const scriptPath = path.join(PROJECT_ROOT, '.claude', 'skills', 'rca-clustering', 'scripts', 'cluster-failures.mjs');

  if (!fs.existsSync(resultsPath)) {
    console.log(`  [RCA] Skipped: no playwright-results.json found at ${resultsPath}`);
    return {
      status: 'skipped' as const,
      phase,
      totalClusters: 0,
      healableClusters: 0,
      escalatedClusters: 0,
      outJsonPath,
      outMdPath
    };
  }

  execSync(
    `node "${scriptPath}" --results "${resultsPath}" --rtm "${cfg.rtmPath}" --healer "${healerPath}" --memory "${cfg.memoryPath}" --phase ${phase} --out-json "${outJsonPath}" --out-md "${outMdPath}"`,
    { cwd: PROJECT_ROOT, stdio: 'inherit' }
  );

  const report = readJsonSafe<any>(outJsonPath, { summary: {}, clusters: [] });
  if (phase === 'final' && Array.isArray(report.clusters)) {
    const now = new Date().toISOString();
    for (const c of report.clusters) {
      appendMemoryIfChanged(cfg.memoryPath, {
        timestamp: now,
        runId: report.runId || `rca-${now}`,
        sprint: cfg.sprint,
        stage: 'rca',
        status: c.healerAction === 'escalate' ? 'escalated' : 'clustered',
        durationMs: 0,
        specFile: (c.affectedSpecs || []).join(', '),
        failureCategory: c.category,
        signature: c.signature,
        decision: c.healerAction,
        rationale: `${c.clusterId} (${c.memoryStatus || 'new-regression'}): ${c.blastRadius?.failedTests || 0} test(s) across ${(c.affectedSpecs || []).length} spec(s).`,
        notes: `ACs: ${(c.affectedACs || []).join(', ') || 'none'}`
      });
    }
  }
  return {
    status: 'completed' as const,
    phase,
    totalFailedTests: report.summary?.totalFailedTests || 0,
    totalClusters: report.summary?.totalClusters || 0,
    healableClusters: report.summary?.healableClusters || 0,
    escalatedClusters: report.summary?.escalatedClusters || 0,
    skippedClusters: report.summary?.skippedClusters || 0,
    outJsonPath,
    outMdPath
  };
}

// ============================================================
// Stage 0: Impact Analysis (@impact-analyzer / @impact-analysis)
// ============================================================

async function runImpactStage(cfg: CliConfig) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const outJsonPath = path.join(sprintOutputsDir, 'impact-report.json');
  const outMdPath = path.join(sprintOutputsDir, 'impact-report.md');
  const scriptPath = path.join(PROJECT_ROOT, '.claude', 'skills', 'impact-analysis', 'scripts', 'analyze-impact.mjs');

  const extraArgs: string[] = [];
  if (cfg.changedFilesPath) extraArgs.push(`--changed-files "${cfg.changedFilesPath}"`);
  if (cfg.appDiffPath) extraArgs.push(`--app-diff "${cfg.appDiffPath}"`);
  if (cfg.appRepo) extraArgs.push(`--app-repo "${cfg.appRepo}"`);
  if (cfg.baseRef) extraArgs.push(`--base "${cfg.baseRef}"`);

  execSync(
    `node "${scriptPath}" --rtm "${cfg.rtmPath}" --openapi "${cfg.openapiPath}" --memory "${cfg.memoryPath}" --tests-dir "${cfg.specsDir}" --out-json "${outJsonPath}" --out-md "${outMdPath}" ${extraArgs.join(' ')}`,
    { cwd: PROJECT_ROOT, stdio: 'inherit' }
  );

  const report = readJsonSafe<any>(outJsonPath, { summary: {} });
  return {
    status: 'completed' as const,
    mode: report.mode || 'fallback-full',
    coreEscalation: Boolean(report.coreEscalation),
    impactedDomains: report.impactedDomains || [],
    selectedSpecsCount: report.summary?.selectedSpecsCount || 0,
    tier1SmokeCount: report.summary?.tier1SmokeCount || 0,
    tier2ImpactedCount: report.summary?.tier2ImpactedCount || 0,
    tier3DeferredCount: report.summary?.tier3DeferredCount || 0,
    unauthoredGapsCount: report.summary?.unauthoredGapsCount || 0,
    outJsonPath,
    outMdPath
  };
}

// ============================================================
// Stage -1: Requirements Critic (@requirements-critic)
// ============================================================

async function runCritiqueStage(cfg: CliConfig) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const outJsonPath = path.join(sprintOutputsDir, 'requirements-critique.json');
  const outMdPath = path.join(sprintOutputsDir, 'requirements-critique.md');
  const scriptPath = path.join(PROJECT_ROOT, '.claude', 'skills', 'requirements-critic', 'scripts', 'critique-requirements.mjs');

  execSync(
    `node "${scriptPath}" --requirements "${cfg.requirementsPath}" --openapi "${cfg.openapiPath}" --out-json "${outJsonPath}" --out-md "${outMdPath}"`,
    { cwd: PROJECT_ROOT, stdio: 'inherit' }
  );

  const report = readJsonSafe<any>(outJsonPath, { summary: {} });
  return {
    status: 'completed' as const,
    verdict: report.verdict || 'ready',
    readinessScore: typeof report.readinessScore === 'number' ? report.readinessScore : 100,
    totalFindings: report.summary?.totalFindings || 0,
    highCount: report.summary?.highCount || 0,
    mediumCount: report.summary?.mediumCount || 0,
    outJsonPath,
    outMdPath
  };
}

// ============================================================
// Stage 7: Deterministic Release Gate + HITL Summary
// ============================================================

function evaluateReleaseGate(
  cfg: CliConfig,
  ctx?: {
    durationExceeded?: boolean;
    budgetExceeded?: boolean;
    reviewPassRate?: string;
    healRate?: string;
    liveExecuted?: boolean;
    unauthoredGapsCount?: number;
  }
) {
  const sprintOutputsDir = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`);
  const stateJson = readJsonSafe<any>(cfg.statePath, {});
  const rcaJson = readJsonSafe<any>(path.join(sprintOutputsDir, 'rca-report.json'), { clusters: [] });
  const impactJson = readJsonSafe<any>(path.join(sprintOutputsDir, 'impact-report.json'), { summary: {} });
  const critiqueJson = readJsonSafe<any>(path.join(sprintOutputsDir, 'requirements-critique.json'), { summary: {} });

  const durationExceeded = ctx?.durationExceeded ?? Boolean(stateJson.guardrails?.durationExceeded);
  const budgetExceeded = ctx?.budgetExceeded ?? Boolean(stateJson.guardrails?.budgetExceeded);
  const reviewPassStr = ctx?.reviewPassRate ?? stateJson.review?.passRate ?? '0%';
  const reviewRate = parseFloat(String(reviewPassStr).replace('%', '')) || 0;
  const liveExecuted =
    ctx?.liveExecuted ??
    (cfg.runPlaywright ||
      ((stateJson.healer?.testsFixed || 0) + (stateJson.healer?.needsHuman || 0) > 0 &&
        fs.existsSync(path.join(sprintOutputsDir, 'playwright-results.json'))));
  const healRateStr = ctx?.healRate ?? stateJson.healer?.healRate ?? '0%';
  const healRate = parseFloat(String(healRateStr).replace('%', '')) || 0;
  const unauthoredGapsCount =
    ctx?.unauthoredGapsCount ??
    (stateJson.impact ? impactJson.summary?.unauthoredGapsCount || 0 : 0);

  const clusters: any[] = liveExecuted && Array.isArray(rcaJson.clusters) ? rcaJson.clusters : [];
  const openP1ProductDefects = clusters.filter(
    c => c.category === 'product-defect' && c.highestPriority === 'P1'
  ).length;
  const openProductDefects = clusters.filter(c => c.category === 'product-defect').length;
  const openHealableClusters = clusters.filter(c => c.healerAction === 'heal').length;

  const checks = [
    {
      id: 'GATE-GUARDRAILS',
      name: 'Latency & Token Guardrails Clear',
      passed: !durationExceeded && !budgetExceeded,
      actual: `durationExceeded=${durationExceeded}, budgetExceeded=${budgetExceeded}`,
      threshold: 'both false',
      blocking: true
    },
    {
      id: 'GATE-REVIEW',
      name: 'Static & OpenAPI Review Pass Rate',
      passed: reviewRate >= cfg.gateReviewMin,
      actual: `${reviewRate.toFixed(1)}%`,
      threshold: `>= ${cfg.gateReviewMin}%`,
      blocking: true
    },
    {
      id: 'GATE-LIVE-PASS',
      name: 'Live Playwright Pass / Heal Rate',
      passed: liveExecuted ? healRate >= cfg.gatePassMin : false,
      actual: liveExecuted ? `${healRate.toFixed(1)}%` : 'not-executed',
      threshold: `>= ${cfg.gatePassMin}% (live run required)`,
      blocking: liveExecuted
    },
    {
      id: 'GATE-P1-DEFECTS',
      name: 'Zero Open P1 Product Defects',
      passed: openP1ProductDefects === 0,
      actual: `${openP1ProductDefects} P1 product-defect(s)`,
      threshold: '0',
      blocking: true
    },
    {
      id: 'GATE-UNAUTHORED-GAPS',
      name: 'Zero Unauthored App-Diff Gaps',
      passed: unauthoredGapsCount === 0,
      actual: `${unauthoredGapsCount} unauthored gap(s)`,
      threshold: '0',
      blocking: true
    }
  ];

  const blockingFailures = checks.filter(c => c.blocking && !c.passed);
  const verdict: 'GO' | 'CONDITIONAL-HITL' | 'NO-GO' =
    blockingFailures.length > 0
      ? 'NO-GO'
      : !liveExecuted || openProductDefects > 0 || openHealableClusters > 0 || (critiqueJson.summary?.highCount || 0) > 0
        ? 'CONDITIONAL-HITL'
        : 'GO';

  const outJsonPath = path.join(sprintOutputsDir, 'release-gate.json');
  const outMdPath = path.join(sprintOutputsDir, 'release-gate.md');
  const timestamp = new Date().toISOString();

  const report = {
    runId: `release-gate-${timestamp}`,
    timestamp,
    verdict,
    blockingFailuresCount: blockingFailures.length,
    checks,
    hitlNotes: [
      ...(!liveExecuted ? ['Live Playwright execution was not run (`--run-playwright false`); run live suite before final merge.'] : []),
      ...(openProductDefects > 0 ? [`${openProductDefects} product-defect cluster(s) in rca-report.md require engineering triage.`] : []),
      ...(openHealableClusters > 0 ? [`${openHealableClusters} healable cluster(s) remain open for @healer.`] : []),
      ...((critiqueJson.summary?.highCount || 0) > 0 ? [`${critiqueJson.summary.highCount} high-severity ambiguity finding(s) in requirements-critique.md.`] : [])
    ],
    outJsonPath,
    outMdPath
  };

  writeJson(outJsonPath, report);

  const md = [
    '# Deterministic Release Gate & HITL Sign-Off Brief',
    `**Generated:** ${timestamp} | **Verdict:** \`${verdict}\` | **Blocking Failures:** ${blockingFailures.length}`,
    '',
    '## Policy Checks',
    '| Check | Status | Actual | Threshold | Blocking |',
    '|---|---|---|---|---|',
    ...checks.map(c => `| ${c.name} (\`${c.id}\`) | ${c.passed ? 'PASS' : c.blocking ? 'FAIL' : 'WARN'} | ${c.actual} | ${c.threshold} | ${c.blocking ? 'yes' : 'no'} |`),
    '',
    '## Human-in-the-Loop (HITL) Notes',
    ...(report.hitlNotes.length > 0 ? report.hitlNotes.map(n => `- ${n}`) : ['- All gates passed with live verification; ready for HITL sign-off.']),
    ''
  ];

  ensureDir(path.dirname(outMdPath));
  fs.writeFileSync(outMdPath, md.join('\n'));
  console.log(`  [ReleaseGate] verdict=${verdict} (blocking=${blockingFailures.length}/${checks.filter(c => c.blocking).length}) -> ${outJsonPath}`);

  return report;
}

// ============================================================
// Pipeline Execution & Reporting
// ============================================================

function meetsQualityGate(passRateStr: string, gate: string): boolean {
  const rate = parseFloat(passRateStr.replace('%', '')) || 0;
  const match = gate.match(/(\d+(?:\.\d+)?)/);
  const threshold = match ? parseFloat(match[1]) : 95;
  return rate >= threshold;
}

async function runFullPipeline(cfg: CliConfig) {
  const pipelineStart = Date.now();
  const runId = `orchestrator-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  let iteration = 0;
  let maxIter = cfg.loop ? cfg.maxIterations : 1;
  let durationExceeded = false;
  let budgetExceeded = false;
  const memoryBefore = loadMemory(cfg.memoryPath).length;

  let critiqueResult: any = null;
  let impactResult: any = null;
  let plannerResult: any = null;
  let generatorResult: any = null;
  let reviewResult: any = null;
  let healerResult: any = null;
  let rcaResult: any = null;

  const checkGuardrails = (phaseName: string): boolean => {
    if (Date.now() - pipelineStart > cfg.maxDurationMs) {
      durationExceeded = true;
      console.warn(`  [Guardrail] maxDurationMs (${cfg.maxDurationMs}ms) exceeded before ${phaseName}; halting pipeline.`);
      return false;
    }
    if (cfg.tokensUsed > cfg.maxTokensBudget) {
      budgetExceeded = true;
      console.warn(`  [Guardrail] maxTokensBudget (${cfg.tokensUsed} > ${cfg.maxTokensBudget}) exceeded before ${phaseName}; halting pipeline.`);
      return false;
    }
    return true;
  };

  while (iteration < maxIter) {
    iteration++;
    console.log(`\n--- Pipeline Iteration ${iteration}/${maxIter} ---`);

    if (iteration === 1 && cfg.critique && checkGuardrails('critique')) {
      console.log('─ PHASE -1: REQUIREMENTS CRITIC ─');
      const tCrit = Date.now();
      critiqueResult = { ...(await runCritiqueStage(cfg)), durationMs: Date.now() - tCrit };
    }

    if (
      iteration === 1 &&
      (cfg.changedFilesPath || cfg.appDiffPath || cfg.appRepo || cfg.playwrightScope === 'impacted') &&
      checkGuardrails('impact')
    ) {
      console.log('─ PHASE 0: IMPACT ANALYSIS ─');
      const tImp = Date.now();
      impactResult = { ...(await runImpactStage(cfg)), durationMs: Date.now() - tImp };
    }

    if (!checkGuardrails('planner')) break;
    console.log('─ PHASE 1: PLANNER ─');
    let t0 = Date.now();
    plannerResult = { ...(await runPlannerStage(cfg)), durationMs: Date.now() - t0 };
    if (plannerResult.status === 'failed' || plannerResult.scenariosGenerated === 0) {
      throw new Error(`Planner stage failed: ${plannerResult.error || '0 scenarios generated'}`);
    }

    if (!checkGuardrails('generator')) break;
    console.log('─ PHASE 2: GENERATOR ─');
    t0 = Date.now();
    generatorResult = { ...(await runGeneratorStage(cfg, false)), durationMs: Date.now() - t0 };
    if (generatorResult.status === 'failed') {
      throw new Error(`Generator stage failed: ${generatorResult.error || 'unknown error'}`);
    }

    if (cfg.gapAnalysis && checkGuardrails('gap-loop')) {
      console.log('─ PHASE 3: GAP ANALYSIS LOOP ─');
      let gapIter = 0;
      let prevGaps = Infinity;
      while (gapIter < cfg.maxGapIterations) {
        gapIter++;
        const gapReport = readJsonSafe<any>(generatorResult.gapReportPath, { gapsDetected: 0, gaps: [] });
        const impactGapCount = impactResult?.unauthoredGapsCount || 0;
        const totalGaps = (gapReport.gapsDetected || 0) + impactGapCount;
        if (totalGaps === 0) {
          console.log(`  [GapLoop] Iteration ${gapIter}: 0 gaps remaining.`);
          break;
        }
        if (impactGapCount > 0 && (gapReport.gapsDetected || 0) === 0) {
          console.log(`  [GapLoop] Iteration ${gapIter}: ${impactGapCount} unauthored app-diff gap(s) flagged by @impact-analyzer for @planner/@generator.`);
          break;
        }
        if (cfg.variantMode === 'manual') {
          console.log(`  [GapLoop] Iteration ${gapIter}: variant-mode=manual (${totalGaps} gaps reported for approval).`);
          break;
        }
        if (totalGaps >= prevGaps) {
          console.log(`  [GapLoop] Iteration ${gapIter}: ${totalGaps} gaps unchanged; stopping loop.`);
          break;
        }
        prevGaps = totalGaps;
        console.log(`  [GapLoop] Iteration ${gapIter}: re-running generator for ${totalGaps} gaps...`);
        t0 = Date.now();
        generatorResult = { ...(await runGeneratorStage(cfg, true)), durationMs: Date.now() - t0 };
      }
    }

    if (cfg.reviewerIntegration && checkGuardrails('review')) {
      console.log('─ PHASE 4: REVIEW ─');
      t0 = Date.now();
      reviewResult = { ...(await runReviewStage(cfg)), durationMs: Date.now() - t0 };
    } else if (!cfg.reviewerIntegration) {
      reviewResult = { status: 'skipped', passRate: '100.0%', totalSpecs: 0, passed: 0, failed: 0, findingsCount: 0, durationMs: 0 };
    }

    if (!checkGuardrails('healer')) break;
    console.log('─ PHASE 5: HEALER ─');
    t0 = Date.now();
    healerResult = { ...(await runHealerStage(cfg, pipelineStart)), durationMs: Date.now() - t0 };

    if (cfg.runPlaywright && healerResult.needsHuman > 0 && checkGuardrails('rca')) {
      console.log('─ PHASE 6: RCA (FINAL DEFECT CLUSTERING) ─');
      t0 = Date.now();
      rcaResult = { ...(await runRcaStage(cfg, 'final')), durationMs: Date.now() - t0 };
    } else if (!rcaResult) {
      if (!cfg.runPlaywright) {
        console.log('─ PHASE 6: RCA (SKIPPED — --run-playwright false, avoiding stale results) ─');
      }
      rcaResult = { status: 'skipped', phase: 'final', totalClusters: 0, healableClusters: 0, escalatedClusters: 0, durationMs: 0 };
    }

    if (!cfg.loop || meetsQualityGate(reviewResult?.passRate || '0%', cfg.qualityGate)) {
      break;
    }
  }

  const pipelineDurationMs = Date.now() - pipelineStart;
  const now = new Date().toISOString();
  const reportPath = path.join(cfg.artifactsDir, 'outputs', `sprint${cfg.sprint}`, 'summary-report.md');
  const unauthoredGapsCount = impactResult?.unauthoredGapsCount || 0;
  const overallStatus =
    durationExceeded || budgetExceeded
      ? 'aborted-guardrail'
      : reviewResult?.failed > 0 || healerResult?.needsHuman > 0 || unauthoredGapsCount > 0
        ? 'partial'
        : 'success';

  appendMemory(cfg.memoryPath, {
    timestamp: now,
    runId,
    sprint: cfg.sprint,
    stage: 'full',
    status: overallStatus,
    durationMs: pipelineDurationMs,
    notes: `specs=${generatorResult?.specsGenerated || 0}, review=${reviewResult?.passRate || 'N/A'}, fixed=${healerResult?.testsFixed || 0}, needsHuman=${healerResult?.needsHuman || 0}`
  });
  const memoryAfter = loadMemory(cfg.memoryPath).length;

  const releaseGateResult = evaluateReleaseGate(cfg, {
    durationExceeded,
    budgetExceeded,
    reviewPassRate: reviewResult?.passRate || '0%',
    healRate: healerResult?.healRate || '0%',
    liveExecuted: cfg.runPlaywright,
    unauthoredGapsCount
  });

  const summary = {
    runId,
    timestamp: now,
    workflow: 'full',
    sprintNumber: cfg.sprint,
    iterationsExecuted: iteration,
    pipelineDurationMs,
    guardrails: {
      maxDurationMs: cfg.maxDurationMs,
      durationExceeded,
      maxTokensBudget: cfg.maxTokensBudget,
      tokensUsed: cfg.tokensUsed,
      budgetExceeded,
      memoryPath: cfg.memoryPath,
      memoryEntriesRead: memoryBefore,
      memoryEntriesWritten: memoryAfter - memoryBefore
    },
    ...(critiqueResult ? { critique: critiqueResult } : {}),
    ...(impactResult ? { impact: impactResult } : {}),
    planner: plannerResult,
    generator: generatorResult,
    review: reviewResult,
    healer: healerResult,
    rca: rcaResult,
    releaseGate: {
      verdict: releaseGateResult.verdict,
      blockingFailuresCount: releaseGateResult.blockingFailuresCount,
      outJsonPath: releaseGateResult.outJsonPath,
      outMdPath: releaseGateResult.outMdPath
    },
    summary: {
      totalTests: generatorResult?.specsGenerated || 0,
      reviewPassRate: reviewResult?.passRate || 'N/A',
      healRate: healerResult?.healRate || 'N/A',
      rcaClusters: rcaResult?.totalClusters || 0,
      unauthoredGapsCount,
      releaseVerdict: releaseGateResult.verdict,
      pipelineDurationMs,
      overallStatus
    },
    outputs: {
      specsDirectory: cfg.specsDir,
      rtmPath: cfg.rtmPath,
      memoryPath: cfg.memoryPath,
      reportPath,
      statePath: cfg.statePath
    }
  };

  writeJson(cfg.statePath, summary);

  const reportLines = [
    '# Orchestrator Summary Report',
    `**Run ID:** ${summary.runId}`,
    `**Workflow:** ${cfg.stage}`,
    `**Sprint:** ${cfg.sprint}`,
    `**Timestamp:** ${summary.timestamp}`,
    '',
    '## Phase Results',
    ...(critiqueResult
      ? [`- **Requirements Critic:** ${critiqueResult.status} (verdict=${critiqueResult.verdict}, score=${critiqueResult.readinessScore}/100, findings=${critiqueResult.totalFindings})`]
      : []),
    ...(impactResult
      ? [`- **Impact Analysis:** ${impactResult.status} (mode=${impactResult.mode}, selected=${impactResult.selectedSpecsCount}, gaps=${impactResult.unauthoredGapsCount})`]
      : []),
    `- **Planner:** ${plannerResult?.status} (${plannerResult?.scenariosGenerated || 0} scenarios: ${plannerResult?.apiScenarios || 0} API, ${plannerResult?.uiScenarios || 0} UI)`,
    `- **Generator:** ${generatorResult?.status} (${generatorResult?.specsGenerated || 0} specs: ${generatorResult?.uiSpecsCount || 0} UI, ${generatorResult?.apiSpecsCount || 0} API; ${generatorResult?.manualCasesWritten || 0} manual cases)`,
    `- **Review:** ${reviewResult?.status} (${reviewResult?.passed || 0}/${reviewResult?.totalSpecs || 0} passed — ${reviewResult?.passRate || 'N/A'})`,
    `- **Healer:** ${healerResult?.status} (fixed=${healerResult?.testsFixed || 0}, needs-human=${healerResult?.needsHuman || 0}, skipped=${healerResult?.testsSkipped || 0})`,
    `- **RCA:** ${rcaResult?.status} (clusters=${rcaResult?.totalClusters || 0}, heal=${rcaResult?.healableClusters || 0}, escalate=${rcaResult?.escalatedClusters || 0})`,
    `- **Release Gate:** ${releaseGateResult.verdict} (blocking=${releaseGateResult.blockingFailuresCount})`,
    '',
    '## Outputs',
    `- Specs Directory: \`${cfg.specsDir}\``,
    `- RTM: \`${cfg.rtmPath}\``,
    `- State: \`${cfg.statePath}\``
  ];
  ensureDir(path.dirname(reportPath));
  fs.writeFileSync(reportPath, reportLines.join('\n'));

  console.log(`\n✅ FULL PIPELINE COMPLETE (${overallStatus}) -> ${cfg.statePath}`);
}

async function main() {
  const cfg = parseCliArgs(process.argv.slice(2));
  const validStages = ['critique', 'impact', 'planner', 'planner-only', 'generator', 'review', 'heal', 'healer', 'rca', 'release-gate', 'manual-review', 'full', 'route'];

  if (!cfg.stage || !validStages.includes(cfg.stage)) {
    console.error(`Usage: npx tsx scripts/orchestrate.ts <${validStages.join('|')}> [options]`);
    process.exit(1);
  }

  console.log(`\nORCHESTRATOR — Stage: ${cfg.stage} (Sprint ${cfg.sprint})`);

  if (cfg.stage === 'critique') {
    const t0 = Date.now();
    const critiqueResult = { ...(await runCritiqueStage(cfg)), durationMs: Date.now() - t0 };
    writeJson(cfg.statePath, {
      runId: `orchestrator-critique-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'critique',
      critique: critiqueResult,
      overallStatus: critiqueResult.highCount === 0 ? 'success' : 'partial'
    });
    return;
  }

  if (cfg.stage === 'release-gate') {
    const gate = evaluateReleaseGate(cfg);
    if (gate.verdict === 'NO-GO') {
      process.exit(1);
    }
    return;
  }

  if (cfg.stage === 'impact') {
    const t0 = Date.now();
    const impactResult = { ...(await runImpactStage(cfg)), durationMs: Date.now() - t0 };
    writeJson(cfg.statePath, {
      runId: `orchestrator-impact-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'impact',
      impact: impactResult,
      overallStatus: 'success'
    });
    return;
  }

  if (cfg.stage === 'route') {
    const decision = evaluateWorkflowRouter(cfg, cfg.maxIterations);
    console.log(JSON.stringify(decision, null, 2));
    return;
  }

  if (cfg.stage === 'full') {
    await runFullPipeline(cfg);
    return;
  }

  if (cfg.stage === 'planner-only' || cfg.stage === 'planner') {
    const plannerResult = await runPlannerStage(cfg);
    writeJson(cfg.statePath, {
      runId: `orchestrator-${cfg.stage}-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: cfg.stage,
      planner: plannerResult,
      overallStatus: plannerResult.status === 'completed' ? 'success' : 'failed'
    });
    if (plannerResult.status === 'failed') {
      process.exit(1);
    }
    return;
  }

  if (cfg.stage === 'manual-review') {
    const plannerResult = await runPlannerStage(cfg);
    const generatorResult = await runGeneratorStage({ ...cfg, mode: 'manual' });
    const reviewResult = await runReviewStage({ ...cfg, source: 'manual' });
    writeJson(cfg.statePath, {
      runId: `orchestrator-manual-review-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'manual-review',
      planner: plannerResult,
      generator: generatorResult,
      review: reviewResult,
      overallStatus: reviewResult.failed === 0 ? 'success' : 'partial'
    });
    return;
  }

  if (cfg.stage === 'generator') {
    const generatorResult = await runGeneratorStage(cfg);
    writeJson(cfg.statePath, {
      runId: `orchestrator-generator-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'generator',
      generator: generatorResult,
      overallStatus: generatorResult.status === 'completed' ? 'success' : 'failed'
    });
    return;
  }

  if (cfg.stage === 'review') {
    const reviewResult = await runReviewStage(cfg);
    writeJson(cfg.statePath, {
      runId: `orchestrator-review-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'review',
      review: reviewResult,
      overallStatus: reviewResult.failed === 0 ? 'success' : 'partial'
    });
    return;
  }

  if (cfg.stage === 'heal' || cfg.stage === 'healer') {
    const healerResult = await runHealerStage(cfg);
    writeJson(cfg.statePath, {
      runId: `orchestrator-heal-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'heal',
      healer: healerResult,
      overallStatus: healerResult.needsHuman === 0 ? 'success' : 'partial'
    });
    return;
  }

  if (cfg.stage === 'rca') {
    const rcaResult = await runRcaStage(cfg, cfg.phase);
    writeJson(cfg.statePath, {
      runId: `orchestrator-rca-${new Date().toISOString()}`,
      timestamp: new Date().toISOString(),
      workflow: 'rca',
      rca: rcaResult,
      overallStatus: rcaResult.status === 'completed' ? 'success' : 'partial'
    });
  }
}

main().catch(err => {
  console.error('❌ Orchestrator failed:', err);
  process.exit(1);
});
