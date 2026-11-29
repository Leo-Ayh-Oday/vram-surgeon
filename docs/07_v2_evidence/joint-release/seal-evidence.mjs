import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve('docs/07_v2_evidence/joint-release');
async function walk(directory) {
  const rows = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rows.push(...await walk(path));
    else rows.push(path);
  }
  return rows;
}
const files = (await walk(root)).filter((path) => !path.endsWith('evidence-sha256.txt')).sort();
const jsonFiles = files.filter((path) => path.endsWith('.json'));
for (const path of jsonFiles) JSON.parse(await readFile(path, 'utf8'));
const required = [
  'artifacts/rehearsal-90s/rehearsal.json', 'artifacts/web-vitals.json',
  'artifacts/webgl-metrics/metrics.json', 'artifacts/dispose-probe.json',
  'artifacts/a11y.json', 'artifacts/touch-targets.json',
  'artifacts/live-smoke/smoke-results.json', 'artifacts/d1-smoke/smoke-results.json',
  'artifacts/frozen-static-audit.json', 'artifacts/r04-mutation-summary.json',
];
for (const path of required) {
  const info = await stat(resolve(root, path));
  if (!info.isFile() || info.size === 0) throw new Error(`Missing or empty evidence: ${path}`);
}
const rehearsalDir = resolve(root, 'artifacts/rehearsal-90s');
const screenshots = (await readdir(rehearsalDir)).filter((path) => path.endsWith('.png'));
if (screenshots.length !== 7) throw new Error(`Expected 7 rehearsal screenshots, found ${screenshots.length}`);
for (const path of screenshots) if ((await stat(join(rehearsalDir, path))).size < 1000) throw new Error(`Empty screenshot: ${path}`);
const rows = await Promise.all(files.map(async (path) => `${createHash('sha256').update(await readFile(path)).digest('hex')}  ${path.slice(process.cwd().length + 1)}`));
await writeFile(resolve(root, 'evidence-sha256.txt'), `${rows.join('\n')}\n`);
console.log(JSON.stringify({ status: 'PASS', evidenceFiles: files.length, validJsonFiles: jsonFiles.length, rehearsalScreenshots: screenshots.length }, null, 2));
