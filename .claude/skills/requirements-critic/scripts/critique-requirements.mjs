#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_RULES = path.resolve(__dirname, '..', 'references', 'critic-rules.json');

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

function parseMarkdownStories(reqPath) {
  if (!reqPath || !fs.existsSync(reqPath)) return [];
  const lines = fs.readFileSync(reqPath, 'utf-8').split(/\r?\n/);
  const stories = [];
  let current = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const hMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (hMatch) {
      const title = hMatch[1].trim();
      if (!title.startsWith('Sprint:') && !title.toLowerCase().includes('summary')) {
        current = { story: title, line: i + 1, acs: [] };
        stories.push(current);
      }
      continue;
    }
    if (!current) continue;

    const acMatch = line.match(/^[-*]\s+\*\*([A-Za-z0-9_-]+)\*\*[:\s]+(.+)$/) || line.match(/^[-*]\s+(.+)$/);
    if (acMatch) {
      if (acMatch[2]) {
        current.acs.push({ id: acMatch[1].trim(), text: acMatch[2].trim(), line: i + 1 });
      } else {
        const text = acMatch[1].trim();
        if (text.length >= 10 && !text.startsWith('**') && !/^(total|note|priority|status):/i.test(text) && !current.story.toLowerCase().includes('overview')) {
          current.acs.push({ id: `AC-L${i + 1}`, text, line: i + 1 });
        }
      }
    }
  }
  return stories.filter(s => s.acs.length > 0);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const reqPath = opts.requirements || 'artifacts/inputs/requirements.md';
  const openapiPath = opts.openapi || 'artifacts/inputs/openapi.json';
  const rulesPath = opts.rules || DEFAULT_RULES;
  const outJsonPath = opts['out-json'] || 'requirements-critique.json';
  const outMdPath = opts['out-md'] || 'requirements-critique.md';

  const rules = readJsonSafe(rulesPath, {
    vagueTerms: ['fast', 'correctly', 'properly', 'gracefully', 'user-friendly'],
    measurableOracleRegex: '(\\b\\d+\\s*(?:ms|s|px|%)\\b|\\b[1-5]\\d{2}\\b)',
    negativeKeywords: ['invalid', 'error', 'fail', 'empty', 'missing', '400', '401', '403', '404'],
    exemptNegativeStories: ['performance', 'accessibility', 'responsive', 'error handling'],
    penalties: { high: 15, medium: 8, low: 3 }
  });

  const stories = parseMarkdownStories(reqPath);
  const openapi = readJsonSafe(openapiPath, { paths: {} });
  const oracleRe = new RegExp(rules.measurableOracleRegex, 'i');
  const findings = [];

  if (stories.length === 0 && Object.keys(openapi.paths || {}).length === 0) {
    findings.push({
      id: 'CRIT-INPUT-EMPTY',
      severity: 'high',
      category: 'missing-input',
      target: reqPath,
      message: 'No stories/ACs or OpenAPI operations could be parsed.',
      suggestion: 'Provide valid acceptance criteria in requirements.md or operations in openapi.json.'
    });
  }

  // 1. Ambiguous / untestable phrasing without concrete measurable oracle
  for (const st of stories) {
    for (const ac of st.acs) {
      const hasOracle = oracleRe.test(ac.text);
      if (hasOracle) continue;
      for (const term of rules.vagueTerms || []) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(ac.text)) {
          findings.push({
            id: `CRIT-AMB-${ac.id}`,
            severity: 'high',
            category: 'ambiguous-ac',
            target: `${st.story} (${ac.id}, line ${ac.line})`,
            evidence: ac.text,
            message: `Uses unmeasurable term "${term}" without a numeric threshold, HTTP status, or concrete UI oracle.`,
            suggestion: `Replace "${term}" with a verifiable condition (e.g., latency < 2000ms, HTTP status code, or explicit DOM text/selector).`
          });
          break;
        }
      }
    }

    // 2. Missing negative / error coverage per functional story
    const lowStory = st.story.toLowerCase();
    const isExempt = (rules.exemptNegativeStories || []).some(ex => lowStory.includes(ex.toLowerCase()));
    if (!isExempt) {
      const hasNegative = st.acs.some(ac =>
        (rules.negativeKeywords || []).some(kw => ac.text.toLowerCase().includes(kw.toLowerCase()))
      );
      if (!hasNegative) {
        findings.push({
          id: `CRIT-NEG-${st.story.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)}`,
          severity: 'medium',
          category: 'missing-negative-ac',
          target: `${st.story} (line ${st.line})`,
          evidence: `${st.acs.length} AC(s), all positive/happy-path`,
          message: `Story "${st.story}" has no negative, boundary, or unauthorized/error acceptance criteria.`,
          suggestion: `Add at least one negative AC (e.g., invalid input, missing field, or unauthorized access).`
        });
      }
    }
  }

  // 3. OpenAPI error-response completeness check
  let apiOpsCount = 0;
  for (const [p, pathItem] of Object.entries(openapi.paths || {})) {
    for (const [method, op] of Object.entries(pathItem || {})) {
      const m = method.toLowerCase();
      if (!['get', 'post', 'put', 'delete', 'patch'].includes(m)) continue;
      apiOpsCount++;
      const responses = Object.keys(op?.responses || {});
      const isMutatingOrParam = ['post', 'put', 'delete', 'patch'].includes(m) || p.includes('{');
      const has4xx = responses.some(code => /^4\d\d$/.test(code));
      if (isMutatingOrParam && !has4xx) {
        findings.push({
          id: `CRIT-API-ERR-${m.toUpperCase()}-${p.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
          severity: 'medium',
          category: 'openapi-missing-error-response',
          target: `${m.toUpperCase()} ${p}`,
          evidence: `Defined responses: [${responses.join(', ') || 'none'}]`,
          message: `Mutating/parameterized endpoint ${m.toUpperCase()} ${p} defines no 4xx client/auth error responses.`,
          suggestion: 'Document expected 400/401/403/404 response schemas in openapi.json.'
        });
      }
    }
  }

  const highCount = findings.filter(f => f.severity === 'high').length;
  const mediumCount = findings.filter(f => f.severity === 'medium').length;
  const lowCount = findings.filter(f => f.severity === 'low').length;
  const penalty =
    highCount * (rules.penalties?.high ?? 15) +
    mediumCount * (rules.penalties?.medium ?? 8) +
    lowCount * (rules.penalties?.low ?? 3);
  const readinessScore = Math.max(0, 100 - penalty);
  const verdict = highCount > 0 ? 'needs-clarification' : mediumCount > 0 ? 'ready-with-warnings' : 'ready';

  const report = {
    runId: `critique-${new Date().toISOString()}`,
    timestamp: new Date().toISOString(),
    verdict,
    readinessScore,
    summary: {
      storiesAnalyzed: stories.length,
      totalAcs: stories.reduce((n, s) => n + s.acs.length, 0),
      apiOperationsAnalyzed: apiOpsCount,
      totalFindings: findings.length,
      highCount,
      mediumCount,
      lowCount
    },
    findings
  };

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.writeFileSync(outJsonPath, JSON.stringify(report, null, 2));

  const md = [
    '# Shift-Left Requirements Critique Report',
    `**Generated:** ${report.timestamp} | **Verdict:** \`${verdict}\` | **Readiness Score:** \`${readinessScore}/100\``,
    `**Analyzed:** ${report.summary.storiesAnalyzed} stories (${report.summary.totalAcs} ACs), ${apiOpsCount} OpenAPI ops | **Findings:** ${findings.length} (high=${highCount}, medium=${mediumCount}, low=${lowCount})`,
    '',
    '## Findings',
    ...(findings.length > 0
      ? findings.map(f => `- **[${f.severity.toUpperCase()}] ${f.id}** (\`${f.target}\`): ${f.message}\n  - *Suggestion:* ${f.suggestion}`)
      : ['- *(None — requirements and OpenAPI contract are clear and testable.)*']),
    ''
  ];

  fs.mkdirSync(path.dirname(outMdPath), { recursive: true });
  fs.writeFileSync(outMdPath, md.join('\n'));
  console.log(`  [Critic] verdict=${verdict}, score=${readinessScore}/100, findings=${findings.length} (high=${highCount}, medium=${mediumCount}) -> ${outJsonPath}`);
}

main();
