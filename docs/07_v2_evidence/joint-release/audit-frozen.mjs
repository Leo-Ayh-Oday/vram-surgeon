import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = process.cwd();
const outDir = resolve('docs/07_v2_evidence/joint-release/artifacts');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function manifest(path) {
  return (await readFile(resolve(root, path), 'utf8')).trim().split('\n').filter(Boolean).map((line) => {
    const [sha, file] = line.trim().split(/\s+/);
    return { path: file, expected: sha };
  });
}

async function checkManifest(name, path) {
  const checks = await Promise.all((await manifest(path)).map(async ({ path: file, expected }) => ({
    path: file, expected, actual: hash(await readFile(resolve(root, file))),
  })));
  return { name, count: checks.length, mismatches: checks.filter((row) => row.expected !== row.actual), checks };
}

async function walk(directory) {
  const rows = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rows.push(...await walk(path));
    else if (/\.(?:ts|tsx|js|mjs)$/.test(entry.name)) rows.push(path);
  }
  return rows;
}

const core13 = await checkManifest('core13', 'docs/07_v2_evidence/b-controller-core13.sha256');
const backend16 = await checkManifest('backend16', 'docs/07_v2_evidence/backend-d2-r2-audit/frozen-sha256.txt');
const frontendSources = await checkManifest('frontendSources', 'docs/07_v2_evidence/frontend-c-r1/artifacts/source-sha256.txt');
const backendSources = await checkManifest('backendSources', 'docs/07_v2_evidence/backend-d2-r2-audit/source-sha256.txt');
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const backendPkg = JSON.parse(await readFile(resolve(root, 'backend/package.json'), 'utf8'));
const whitelist = JSON.parse(await readFile(resolve(root, 'docs/07_v2_evidence/c-package-whitelist.json'), 'utf8'));
const tsconfig = JSON.parse(await readFile(resolve(root, 'tsconfig.json'), 'utf8'));
const backendTsconfig = JSON.parse(await readFile(resolve(root, 'backend/tsconfig.json'), 'utf8'));
const sourceFiles = [...await walk(resolve(root, 'src')), ...await walk(resolve(root, 'tests')), ...await walk(resolve(root, 'backend/src')), ...await walk(resolve(root, 'backend/test')), ...await walk(resolve(root, 'backend/scripts'))];
const suppressionFindings = [];
const dangerousFindings = [];
const springLines = [];
for (const path of sourceFiles) {
  const text = await readFile(path, 'utf8');
  text.split('\n').forEach((line, index) => {
    const location = `${path.slice(root.length + 1)}:${index + 1}`;
    if (/:\s*any\b|<any>|as\s+any\b|@ts-ignore|@ts-expect-error/.test(line)) suppressionFindings.push({ location, text: line.trim() });
    if (/shell\s*:\s*true|(?<![.\w])exec\s*\(|(?<![.\w])eval\s*\(/.test(line)) dangerousFindings.push({ location, text: line.trim() });
    if (/stiffness:|damping:|mass:/.test(line)) springLines.push({ location, text: line.trim() });
  });
}
const invalidSpringLines = springLines.filter(({ text }) => {
  const properties = [...text.matchAll(/(stiffness|damping|mass):\s*([\d.]+)/g)];
  return properties.some(([, key, value]) => !({ stiffness: ['420', '380'], damping: ['32', '30'], mass: ['0.9'] })[key].includes(value));
});
const frontendBackendReferences = [];
for (const path of await walk(resolve(root, 'src'))) {
  if (/backend\//.test(await readFile(path, 'utf8'))) frontendBackendReferences.push(path.slice(root.length + 1));
}
const coreImporters = [];
for (const path of await walk(resolve(root, 'backend/src'))) {
  const text = await readFile(path, 'utf8');
  if (/from\s+['"][^'"]*src\/core|import\s*\(['"][^'"]*src\/core/.test(text)) coreImporters.push(path.slice(root.length + 1));
}
const diff = spawnSync('git', ['diff', '--', 'src/core', 'docs/01_ARCH_CONTRACT.md', 'vitest.config.ts'], { cwd: root, encoding: 'utf8' });
const strictKeys = ['strict', 'noImplicitAny', 'noUnusedLocals', 'noUnusedParameters'];
const report = {
  measuredAtUtc: new Date().toISOString(),
  frozen: { core13, backend16, frontendSources, backendSources },
  coreDiff: { exitCode: diff.status, bytes: Buffer.byteLength(diff.stdout ?? ''), output: diff.stdout ?? '' },
  package: {
    rootDependencies: Object.keys(pkg.dependencies).sort(),
    rootDevDependencies: Object.keys(pkg.devDependencies).sort(),
    backendDependencies: Object.keys(backendPkg.dependencies).sort(),
    backendDevDependencies: Object.keys(backendPkg.devDependencies).sort(),
    rootWhitelistMatch: JSON.stringify(Object.keys(pkg.dependencies).sort()) === JSON.stringify([...whitelist.dependencies].sort()) && JSON.stringify(Object.keys(pkg.devDependencies).sort()) === JSON.stringify([...whitelist.devDependencies].sort()),
    backendWhitelistMatch: JSON.stringify(Object.keys(backendPkg.dependencies).sort()) === JSON.stringify(['@fastify/cors', '@fastify/swagger', 'fastify', 'yaml', 'zod'].sort()) && JSON.stringify(Object.keys(backendPkg.devDependencies).sort()) === JSON.stringify(['@apidevtools/swagger-parser', '@types/node', 'tsup', 'tsx', 'typescript', 'vitest'].sort()),
  },
  strictTypes: { root: Object.fromEntries(strictKeys.map((key) => [key, tsconfig.compilerOptions[key]])), backend: Object.fromEntries(strictKeys.map((key) => [key, backendTsconfig.compilerOptions[key] ?? (key === 'noImplicitAny' ? backendTsconfig.compilerOptions.strict : undefined)])) },
  suppressionFindings,
  dangerousFindings,
  springLines,
  invalidSpringLines,
  frontendBackendReferences,
  coreImporters,
};
const checks = {
  core13Frozen: core13.count === 13 && core13.mismatches.length === 0,
  backend16Frozen: backend16.count === 16 && backend16.mismatches.length === 0,
  frontendSourcesMatch: frontendSources.count > 0 && frontendSources.mismatches.length === 0,
  backendSourcesMatch: backendSources.count > 0 && backendSources.mismatches.length === 0,
  coreDiffZero: diff.status === 0 && Buffer.byteLength(diff.stdout ?? '') === 0,
  packageWhitelist: report.package.rootWhitelistMatch && report.package.backendWhitelistMatch,
  strictTypes: [...Object.values(report.strictTypes.root), ...Object.values(report.strictTypes.backend)].every(Boolean),
  noTypeSuppressions: suppressionFindings.length === 0,
  noDangerousPrimitives: dangerousFindings.length === 0,
  twoSpringsOnly: invalidSpringLines.length === 0 && springLines.length > 0,
  frontendNoBackendImports: frontendBackendReferences.length === 0,
  backendCoreAdapterOnly: coreImporters.length === 1 && coreImporters[0] === 'backend/src/adapters/core.ts',
};
report.checks = checks;
report.status = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(resolve(outDir, 'frozen-static-audit.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ status: report.status, checks, core13: core13.count, backend16: backend16.count, coreDiffBytes: report.coreDiff.bytes, suppressionFindings, invalidSpringLines, frontendBackendReferences, coreImporters }, null, 2));
if (report.status !== 'PASS') process.exitCode = 1;
