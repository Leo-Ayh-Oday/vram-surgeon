import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = process.cwd();
const outDir = resolve('docs/07_v2_evidence/joint-release/artifacts');
async function walk(directory) {
  const rows = [];
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rows.push(...await walk(path));
    else if (entry.isFile()) rows.push(path);
  }
  return rows.sort();
}
const targets = {
  'frontend-product-sha256.txt': ['src', 'tests', 'scripts', 'public', 'python-probe'],
  'backend-product-sha256.txt': ['backend/src', 'backend/test', 'backend/scripts'],
};
const report = {};
for (const [filename, directories] of Object.entries(targets)) {
  const files = [...new Set((await Promise.all(directories.map(walk))).flat())];
  const rows = await Promise.all(files.map(async (path) => `${createHash('sha256').update(await readFile(resolve(root, path))).digest('hex')}  ${path}`));
  await writeFile(resolve(outDir, filename), `${rows.join('\n')}\n`);
  report[filename] = rows.length;
}
await writeFile(resolve(outDir, 'release-component-sha256.txt'), await Promise.all(['scripts/rehearse-90s.mjs', 'backend/dist/server.js'].map(async (path) => `${createHash('sha256').update(await readFile(resolve(root, path))).digest('hex')}  ${path}`)).then((rows) => `${rows.join('\n')}\n`));
console.log(JSON.stringify(report, null, 2));
