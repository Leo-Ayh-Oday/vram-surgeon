import { access, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import Ajv from '/home/fuqiang/projects/web3d-pro-max/node_modules/ajv/dist/ajv.bundle.js';

const root = process.cwd();
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const delivery = 'docs/07_v2_evidence/frontend-c-r1/artifacts';
const audit = 'docs/07_v2_evidence/frontend-c-r1-audit/artifacts';
const evidence = await readJson(`${delivery}/web3d-evidence.json`);
const schema = await readJson('/home/fuqiang/projects/web3d-pro-max/schemas/web3d-evidence.schema.json');
const manifest = await readJson(`${audit}/screenshots/manifest.json`);
const metrics = await readJson(`${audit}/webgl-metrics/metrics.json`);
const vitals = await readJson(`${audit}/web-vitals.json`);
const dispose = await readJson(`${audit}/dispose-probe.json`);
const rehearsal = await readJson(`${audit}/rehearsal/rehearsal.json`);
const a11y = await readJson(`${audit}/a11y.json`);
const touch = await readJson(`${audit}/touch-targets.json`);
const a01a02 = await readJson(`${audit}/a01-a02-probes.json`);
const a03 = await readJson(`${audit}/a03-injected-moderate-summary.json`);
const r04 = await readJson(`${audit}/r04-mutation-summary.json`);
const probes = await readJson(`${audit}/independent-browser-probes.json`);
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const schemaValid = validate(evidence);
const missingFiles = [];
for (const path of [...evidence.scene.files, ...evidence.screenshots]) {
  try { await access(resolve(root, path)); } catch { missingFiles.push(path); }
}
const repeatLog = await readFile(resolve(root, 'docs/07_v2_evidence/frontend-c-r1-audit/logs/15-r04-repeat3.log'), 'utf8');
const r04Frames = repeatLog.split('\n').filter((line) => line.includes('R04_FRAME_METRICS ')).map((line) => JSON.parse(line.split('R04_FRAME_METRICS ')[1]));
const maxLeft = Math.max(...r04Frames.map((frame) => frame.maxLeftError));
const maxWidth = Math.max(...r04Frames.map((frame) => frame.maxWidthError));
const report = {
  measuredAtUtc: new Date().toISOString(),
  schema: { valid: schemaValid, errors: validate.errors ?? [] },
  files: { checked: evidence.scene.files.length + evidence.screenshots.length, missingFiles },
  screenshots: {
    stateCount: manifest.screenshots.length,
    stateCoreValues: manifest.homeCoreValues,
    browserErrors: manifest.browserErrors,
    viewpointCount: evidence.screenshots.filter((path) => path.includes('/viewpoints/')).length,
  },
  a01: { status: a01a02.status, transitions: a01a02.transitions, contradictionFrames: a01a02.transitions.reduce((sum, item) => sum + item.contradictionFrames, 0) },
  a02: { status: a01a02.status, workbenchIsolation: a01a02.workbenchIsolation },
  a03: { status: a03.passed ? 'PASS' : 'FAIL', ...a03 },
  runtime: { delivery: evidence.runtime, independent: metrics.metrics, disposePassed: dispose.passed },
  budgets: { delivery: evidence.budgets, independent: vitals },
  rehearsal: { status: rehearsal.status, steps: rehearsal.steps.length, blockedRequests: rehearsal.blockedRequests.length, browserErrors: rehearsal.browserErrors.length, homeCoreValues: rehearsal.homeCoreValues },
  a11y: { scans: a11y.scans.length, violationCount: a11y.violationCount },
  touch: { scans: touch.scans.length, failureCount: touch.failureCount },
  r04: { status: r04.status, repeatFrames: r04Frames.length, maxLeftErrorPx: maxLeft, maxWidthErrorPx: maxWidth, tolerancePx: r04Frames[0]?.tolerancePx, mutationsKilled: r04.runs.filter((run) => run.name.includes('mutation')).every((run) => run.passed), restoredPassed: r04.runs.find((run) => run.name === '18-r04-restored')?.passed, workspaceSourceUnchanged: r04.workspaceSourceUnchanged },
  independentProbes: { status: probes.status, checks: probes.results.length },
};
report.checks = {
  schemaValid: schemaValid && missingFiles.length === 0,
  screenshotsComplete: manifest.screenshots.length === 18 && report.screenshots.viewpointCount === 6 && manifest.homeCoreValues.before32k === '197' && manifest.homeCoreValues.after32k === '11.66' && manifest.browserErrors.length === 0,
  a01Closed: report.a01.status === 'PASS' && report.a01.contradictionFrames === 0 && report.a01.transitions.every((item) => item.frames === 30),
  a02Closed: report.a02.status === 'PASS' && report.a02.workbenchIsolation.seqLen === '3072' && report.a02.workbenchIsolation.value === '13.89' && report.a02.workbenchIsolation.route === '#/sandbox',
  a03Closed: report.a03.status === 'PASS' && report.a03.exitCode === 1 && report.a03.violationCount === 20 && report.a03.criticalOrSeriousCount === 0,
  runtimePassed: metrics.passed && dispose.passed && metrics.metrics.fpsMedian >= 55 && metrics.metrics.drawCallsPeak <= 60 && metrics.metrics.trianglesPeak <= 30000 && metrics.metrics.consoleErrors === 0 && metrics.metrics.idleRafStarts === 0,
  budgetsPassed: vitals.metrics.inpMs < 200 && vitals.metrics.lcpMs < 1500 && vitals.metrics.cls < 0.02 && vitals.eagerJavaScript.totalGzipBytes <= 307200 && vitals.blockedRequests.length === 0 && vitals.browserErrors.length === 0,
  rehearsalPassed: rehearsal.status === 'PASS' && rehearsal.steps.length === 6 && rehearsal.blockedRequests.length === 0 && rehearsal.browserErrors.length === 0 && rehearsal.homeCoreValues.before32k === '197' && rehearsal.homeCoreValues.after32k === '11.66',
  a11yZero: a11y.scans.length === 20 && a11y.violationCount === 0,
  touchZero: touch.scans.length === 10 && touch.failureCount === 0,
  r04Passed: r04.status === 'PASS' && r04Frames.length === 6 && maxLeft <= 12 && maxWidth <= 12 && r04.workspaceSourceUnchanged,
  probesPassed: probes.status === 'PASS' && probes.results.length === 11,
};
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(resolve(root, `${audit}/evidence-consistency.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exitCode = 1;
