import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import Ajv from '/home/fuqiang/projects/web3d-pro-max/node_modules/ajv/dist/ajv.bundle.js';

const root = process.cwd();
const outPath = resolve('docs/07_v2_evidence/frontend-c-audit/artifacts/evidence-consistency.json');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const evidence = await readJson('docs/07_v2_evidence/web3d-evidence.json');
const schema = await readJson('/home/fuqiang/projects/web3d-pro-max/schemas/web3d-evidence.schema.json');
const manifest = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/screenshots/manifest.json');
const metrics = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/webgl-metrics/metrics.json');
const vitals = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/web-vitals.json');
const dispose = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/dispose-probe.json');
const rehearsal = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/rehearsal/rehearsal.json');
const probes = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/independent-browser-probes.json');
const r04 = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/r04-mutation-summary.json');
const a11y = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/a11y.json');
const touch = await readJson('docs/07_v2_evidence/frontend-c-audit/artifacts/touch-targets.json');
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const schemaValid = validate(evidence);
const missingFiles = [];
for (const path of [...evidence.scene.files, ...evidence.screenshots]) {
  try { await access(resolve(root, path)); } catch { missingFiles.push(path); }
}
const repeatLog = await readFile(resolve(root, 'docs/07_v2_evidence/frontend-c-audit/logs/15-r04-repeat3.log'), 'utf8');
const r04Frames = repeatLog.split('\n').filter((line) => line.includes('R04_FRAME_METRICS ')).map((line) => JSON.parse(line.split('R04_FRAME_METRICS ')[1]));
const requiredScreenshotPatterns = [
  /home-32k-(light|dark)-1280x800\.png/,
  /home-healed-(light|dark)-1280x800\.png/,
  /sandbox-(8g|32k)-(light|dark)-1280x800\.png/,
  /sandbox-healed-(light|dark)-1280x800\.png/,
  /sandbox-exploded-(light|dark)-1280x800\.png/,
  /diagnose-fragmentation-(light|dark)-1280x800\.png/,
  /-(light|dark)-390x844\.png/,
];
const report = {
  measuredAtUtc: new Date().toISOString(),
  schema: {
    path: '/home/fuqiang/projects/web3d-pro-max/schemas/web3d-evidence.schema.json',
    draft: schema.$schema,
    valid: schemaValid,
    errors: validate.errors ?? [],
  },
  files: { checked: evidence.scene.files.length + evidence.screenshots.length, missingFiles },
  manifest: {
    screenshotCount: manifest.screenshots.length,
    allListedExist: manifest.screenshots.every((name) => evidence.screenshots.some((path) => path.endsWith(`/c-screenshots/${name}`))),
    requiredPatternsPresent: requiredScreenshotPatterns.every((pattern) => manifest.screenshots.some((name) => pattern.test(name))),
    browserErrors: manifest.browserErrors,
  },
  runtimeConsistency: {
    evidenceFps: evidence.runtime.fpsMedian,
    independentFps: metrics.metrics.fpsMedian,
    evidenceDrawCalls: evidence.runtime.drawCallsPeak,
    independentDrawCalls: metrics.metrics.drawCallsPeak,
    evidenceTriangles: evidence.runtime.trianglesPeak,
    independentTriangles: metrics.metrics.trianglesPeak,
    evidenceErrors: evidence.runtime.consoleErrors,
    independentErrors: metrics.metrics.consoleErrors,
    disposePassed: dispose.passed,
  },
  budgetConsistency: {
    evidenceEagerGzip: evidence.budgets.eagerGzipBytes,
    independentEagerGzip: vitals.eagerJavaScript.totalGzipBytes,
    evidenceInp: evidence.budgets.labInpMs,
    independentInp: vitals.metrics.inpMs,
    evidenceLcp: evidence.budgets.labLcpMs,
    independentLcp: vitals.metrics.lcpMs,
    evidenceCls: evidence.budgets.labCls,
    independentCls: vitals.metrics.cls,
  },
  rehearsal: { status: rehearsal.status, steps: rehearsal.steps.length, blockedRequests: rehearsal.blockedRequests.length, browserErrors: rehearsal.browserErrors.length },
  independentProbes: { status: probes.status, checks: probes.results.length },
  r04: {
    status: r04.status,
    repeatFrames: r04Frames.length,
    maxLeftErrorPx: Math.max(...r04Frames.map((frame) => frame.maxLeftError)),
    maxWidthErrorPx: Math.max(...r04Frames.map((frame) => frame.maxWidthError)),
    tolerancePx: r04Frames[0]?.tolerancePx,
    mutationsKilled: r04.runs.filter((run) => run.name.includes('mutation')).every((run) => run.passed && run.matchedFailure),
    restoredPassed: r04.runs.find((run) => run.name === '18-r04-restored')?.passed,
    workspaceSourceUnchanged: r04.workspaceSourceUnchanged,
  },
  accessibility: { scans: a11y.scans.length, violationCount: a11y.violationCount },
  touch: { scans: touch.scans.length, failureCount: touch.failureCount },
};
report.checks = {
  schemaValid: report.schema.valid,
  noMissingFiles: missingFiles.length === 0,
  manifestComplete: report.manifest.allListedExist && report.manifest.requiredPatternsPresent && manifest.screenshots.length === 18 && manifest.browserErrors.length === 0,
  runtimeMatches: evidence.runtime.fpsMedian === metrics.metrics.fpsMedian && evidence.runtime.drawCallsPeak === metrics.metrics.drawCallsPeak && evidence.runtime.trianglesPeak === metrics.metrics.trianglesPeak && evidence.runtime.consoleErrors === metrics.metrics.consoleErrors && dispose.passed,
  budgetsMatch: evidence.budgets.eagerGzipBytes === vitals.eagerJavaScript.totalGzipBytes && evidence.budgets.labInpMs < 200 && evidence.budgets.labLcpMs < 1500 && evidence.budgets.labCls < 0.02 && vitals.metrics.inpMs < 200 && vitals.metrics.lcpMs < 1500 && vitals.metrics.cls < 0.02 && vitals.eagerJavaScript.totalGzipBytes <= 307200,
  rehearsalPassed: rehearsal.status === 'PASS' && rehearsal.steps.length === 6 && rehearsal.blockedRequests.length === 0 && rehearsal.browserErrors.length === 0,
  probesPassed: probes.status === 'PASS' && probes.results.length >= 10,
  r04Passed: r04.status === 'PASS' && r04Frames.length === 6 && Math.max(...r04Frames.map((frame) => frame.maxLeftError)) <= 12 && Math.max(...r04Frames.map((frame) => frame.maxWidthError)) <= 12 && r04.workspaceSourceUnchanged,
  a11yZero: a11y.scans.length === 20 && a11y.violationCount === 0,
  touchZero: touch.scans.length === 10 && touch.failureCount === 0,
};
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exitCode = 1;
