import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

const outPath = resolve('docs/07_v2_evidence/frontend-c-r1-audit/artifacts/a03-injected-moderate.json');
const logPath = resolve('docs/07_v2_evidence/frontend-c-r1-audit/logs/06-a03-injected-moderate.log');
const loader = resolve('docs/07_v2_evidence/frontend-c-r1-audit/axe-moderate-loader.mjs');
const child = spawn('node', ['scripts/audit-accessibility.mjs', 'http://127.0.0.1:4174', outPath], {
  cwd: process.cwd(),
  env: { ...process.env, NODE_OPTIONS: `--experimental-loader=${loader}` },
});
let output = '';
child.stdout.on('data', (chunk) => { output += chunk; });
child.stderr.on('data', (chunk) => { output += chunk; });
const exitCode = await new Promise((resolve) => child.on('close', resolve));
const report = JSON.parse(await readFile(outPath, 'utf8'));
const result = {
  measuredAtUtc: new Date().toISOString(),
  method: 'Inject a moderate AxeBuilder result while executing the actual audit-accessibility.mjs; real browser navigation remains real.',
  exitCode,
  scans: report.scans.length,
  violationCount: report.violationCount,
  criticalOrSeriousCount: report.criticalOrSeriousCount,
  impacts: [...new Set(report.scans.flatMap((scan) => scan.violations.map((violation) => violation.impact)))],
  passed: exitCode === 1 && report.violationCount === 20 && report.criticalOrSeriousCount === 0,
};
await mkdir(resolve(outPath, '..'), { recursive: true });
await writeFile(logPath, output);
await writeFile(resolve(outPath, '..', 'a03-injected-moderate-summary.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
