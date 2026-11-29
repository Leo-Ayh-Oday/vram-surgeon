import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = process.cwd();
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expectedCore = Object.fromEntries((await readFile(resolve(root, 'docs/07_v2_evidence/b-controller-core13.sha256'), 'utf8')).trim().split('\n').map((line) => {
  const [sha, path] = line.trim().split(/\s+/);
  return [path, sha];
}));
const coreChecks = await Promise.all(Object.entries(expectedCore).map(async ([path, expected]) => ({ path, expected, actual: hash(await readFile(resolve(root, path))) })));
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const whitelist = JSON.parse(await readFile(resolve(root, 'docs/07_v2_evidence/c-package-whitelist.json'), 'utf8'));
const tsconfig = JSON.parse(await readFile(resolve(root, 'tsconfig.json'), 'utf8'));
const backendBaseline = Object.fromEntries((await readFile(resolve(root, 'docs/07_v2_evidence/backend-d1-audit/frozen-sha256.txt'), 'utf8')).trim().split('\n').map((line) => {
  const [sha, path] = line.trim().split(/\s+/);
  return [path, sha];
}));
const deliveryHashes = await Promise.all((await readFile(resolve(root, 'docs/07_v2_evidence/frontend-c-r1/artifacts/source-sha256.txt'), 'utf8')).trim().split('\n').map(async (line) => {
  const [sha, path] = line.trim().split(/\s+/);
  return { path, expected: sha, actual: hash(await readFile(resolve(root, path))) };
}));

async function walk(directory) {
  const rows = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rows.push(...await walk(path));
    else rows.push(path);
  }
  return rows;
}

const sourceFiles = (await walk(resolve(root, 'src'))).concat(await walk(resolve(root, 'tests')));
const suppressionFindings = [];
const springLines = [];
for (const path of sourceFiles) {
  const text = await readFile(path, 'utf8');
  text.split('\n').forEach((line, index) => {
    if (/:\s*any\b|<any>|as\s+any\b|@ts-ignore|@ts-expect-error/.test(line)) suppressionFindings.push({ path: path.slice(root.length + 1), line: index + 1, text: line.trim() });
    if (/stiffness:|damping:|mass:/.test(line)) springLines.push({ path: path.slice(root.length + 1), line: index + 1, text: line.trim() });
  });
}
const backendTree = JSON.parse(await readFile(resolve(root, 'docs/07_v2_evidence/frontend-c-r1-audit/artifacts/backend-tree-sha256.json'), 'utf8'));
const backendProductFiles = backendTree.files.filter((row) => row.path !== 'backend/package-lock.json');
const backendReferences = [];
for (const path of await walk(resolve(root, 'src'))) {
  const text = await readFile(path, 'utf8');
  if (/backend\//.test(text)) backendReferences.push(path.slice(root.length + 1));
}
const invalidSpringLines = springLines.filter((row) => {
  const properties = [...row.text.matchAll(/(stiffness|damping|mass):\s*([\d.]+)/g)];
  return properties.some(([, key, value]) => {
    const allowed = { stiffness: ['420', '380'], damping: ['32', '30'], mass: ['0.9'] };
    return !allowed[key].includes(value);
  });
});
const report = {
  measuredAtUtc: new Date().toISOString(),
  core13: {
    expectedCount: Object.keys(expectedCore).length,
    mismatches: coreChecks.filter((row) => row.expected !== row.actual),
    checks: coreChecks,
  },
  deliverySourceHashes: { count: deliveryHashes.length, mismatches: deliveryHashes.filter((row) => row.expected !== row.actual) },
  package: {
    dependencies: Object.keys(pkg.dependencies).sort(),
    devDependencies: Object.keys(pkg.devDependencies).sort(),
    dependenciesMatchWhitelist: JSON.stringify(Object.keys(pkg.dependencies).sort()) === JSON.stringify([...whitelist.dependencies].sort()),
    devDependenciesMatchWhitelist: JSON.stringify(Object.keys(pkg.devDependencies).sort()) === JSON.stringify([...whitelist.devDependencies].sort()),
    packageJsonMatchesBackendAuditBaseline: hash(await readFile(resolve(root, 'package.json'))) === backendBaseline['package.json'],
    packageLockMatchesBackendAuditBaseline: hash(await readFile(resolve(root, 'package-lock.json'))) === backendBaseline['package-lock.json'],
  },
  strictTypes: {
    strict: tsconfig.compilerOptions.strict,
    noImplicitAny: tsconfig.compilerOptions.noImplicitAny,
    noUnusedLocals: tsconfig.compilerOptions.noUnusedLocals,
    noUnusedParameters: tsconfig.compilerOptions.noUnusedParameters,
    suppressionFindings,
  },
  springs: springLines,
  invalidSpringLines,
  backend: {
    trackedAuditFiles: backendTree.fileCount,
    latestProductMtimeUtc: backendProductFiles.map((row) => row.mtimeUtc).sort().at(-1),
    packageLockMtimeUtc: backendTree.files.find((row) => row.path === 'backend/package-lock.json')?.mtimeUtc,
    frontendSourceReferences: backendReferences,
    note: 'Backend D1-R1 changed the backend tree concurrently. C-R1 source manifest contains no backend files and frontend source has no backend references; this audit snapshots backend before/after its own runs.',
  },
};
report.checks = {
  core13Frozen: report.core13.expectedCount === 13 && report.core13.mismatches.length === 0,
  deliverySourcesMatchManifest: report.deliverySourceHashes.count === 7 && report.deliverySourceHashes.mismatches.length === 0,
  packageWhitelist: report.package.dependenciesMatchWhitelist && report.package.devDependenciesMatchWhitelist,
  rootPackageBaseline: report.package.packageJsonMatchesBackendAuditBaseline && report.package.packageLockMatchesBackendAuditBaseline,
  strictTypes: report.strictTypes.strict && report.strictTypes.noImplicitAny && report.strictTypes.noUnusedLocals && report.strictTypes.noUnusedParameters && suppressionFindings.length === 0,
  twoSpringsOnly: invalidSpringLines.length === 0 && springLines.length > 0,
  backendIsolated: backendReferences.length === 0,
};
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
const outPath = resolve(root, 'docs/07_v2_evidence/frontend-c-r1-audit/artifacts/static-audit.json');
const { writeFile } = await import('node:fs/promises');
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ status: report.status, checks: report.checks, coreMismatches: report.core13.mismatches.length, suppressionFindings, backend: report.backend }, null, 2));
if (report.status !== 'PASS') process.exitCode = 1;
