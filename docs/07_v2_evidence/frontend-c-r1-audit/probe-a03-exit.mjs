import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

const outPath = resolve('docs/07_v2_evidence/frontend-c-r1-audit/artifacts/a03-moderate-exit.json');
const logPath = resolve('docs/07_v2_evidence/frontend-c-r1-audit/logs/05-a03-moderate-exit.log');
const html = `<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><title>audit fixture</title></head><body>
<main><div style="opacity:1"><h1>审核夹具</h1><h3>跳级标题用于产生 moderate violation</h3>
<button id="theme" type="button">切换到暗色主题</button>
<button id="fill" type="button">填入示例报错</button>
<button id="analyze" type="button">开始分析</button>
<section id="result" aria-label="诊断结果" style="display:none;opacity:1"><div data-testid="fragmentation-map">碎片图</div></section>
</div></main>
<script>
const theme = document.getElementById('theme');
theme.addEventListener('click', () => { const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; document.documentElement.dataset.theme = next; theme.textContent = next === 'light' ? '切换到暗色主题' : '切换到亮色主题'; });
document.getElementById('fill').addEventListener('click', () => {});
document.getElementById('analyze').addEventListener('click', () => { document.getElementById('result').style.display = 'block'; });
</script></body></html>`;
const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(html);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;
const child = spawn('node', ['scripts/audit-accessibility.mjs', baseUrl, outPath], { cwd: process.cwd(), env: process.env });
let output = '';
child.stdout.on('data', (chunk) => { output += chunk; });
child.stderr.on('data', (chunk) => { output += chunk; });
const exitCode = await new Promise((resolve) => child.on('close', resolve));
await new Promise((resolve) => server.close(resolve));
const report = JSON.parse(await readFile(outPath, 'utf8'));
const impacts = [...new Set(report.scans.flatMap((scan) => scan.violations.map((violation) => violation.impact)))];
const result = {
  measuredAtUtc: new Date().toISOString(),
  fixture: 'local heading-order moderate violation',
  exitCode,
  violationCount: report.violationCount,
  criticalOrSeriousCount: report.criticalOrSeriousCount,
  impacts,
  passed: exitCode !== 0 && report.violationCount > 0 && report.criticalOrSeriousCount === 0 && impacts.every((impact) => impact === 'moderate' || impact === 'minor'),
};
await mkdir(resolve(outPath, '..'), { recursive: true });
await writeFile(logPath, output);
await writeFile(resolve(outPath, '..', 'a03-moderate-exit-summary.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
