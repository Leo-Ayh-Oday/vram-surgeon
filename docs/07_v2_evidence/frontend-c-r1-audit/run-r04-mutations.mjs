import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const outDir = resolve('docs/07_v2_evidence/frontend-c-r1-audit');
const sourcePath = join(root, 'src/components/MemoryBar.tsx');
const original = await readFile(sourcePath);
const originalHash = createHash('sha256').update(original).digest('hex');
const tempRoot = await mkdtemp(join(tmpdir(), 'vram-c-audit-r04-'));
const copyEntries = ['src', 'tests', 'public', 'scripts', 'index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vitest.config.ts', 'vite.config.ts', 'playwright.config.ts'];
const summary = {
  startedAtUtc: new Date().toISOString(),
  sourcePath: 'src/components/MemoryBar.tsx',
  originalSha256: originalHash,
  tempRoot,
  runs: [],
  status: 'FAIL',
};

function hash(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function run(name, args, expected) {
  const started = process.hrtime.bigint();
  const child = spawnSync('npx', ['playwright', 'test', ...args, '--workers=1', '--reporter=line'], {
    cwd: tempRoot,
    env: { ...process.env, CI: '1' },
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    timeout: 180_000,
  });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  await writeFile(resolve(outDir, 'logs', `${name}.log`), output);
  const exitCode = child.status ?? -1;
  const passed = expected === 'pass' ? exitCode === 0 : exitCode !== 0 && output.includes(expected);
  summary.runs.push({
    name,
    expected,
    exitCode,
    passed,
    durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
    matchedFailure: expected === 'pass' ? null : output.includes(expected),
  });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name} exit=${exitCode} expected=${expected}`);
  if (!passed) throw new Error(`${name} did not meet expected result; see logs/${name}.log`);
}

try {
  for (const entry of copyEntries) {
    await cp(join(root, entry), join(tempRoot, entry), { recursive: true });
  }
  await symlink(join(root, 'node_modules'), join(tempRoot, 'node_modules'), 'dir');
  const tempSource = join(tempRoot, 'src/components/MemoryBar.tsx');
  const grep = 'real playback parameter patch preserves measured left and width velocity across cancellation';

  await run('15-r04-repeat3', ['tests/e2e/app.spec.ts', '--grep', grep, '--repeat-each=3'], 'pass');

  const xOriginal = 'animateValue(motionValues.x, 0, xVelocity);';
  const xMutated = 'animateValue(motionValues.x, 0, 0);';
  if (!original.toString().includes(xOriginal)) throw new Error('x velocity mutation anchor missing');
  await writeFile(tempSource, original.toString().replace(xOriginal, xMutated));
  summary.xMutation = { original: xOriginal, mutated: xMutated, sha256: hash(await readFile(tempSource)) };
  await run('16-r04-mutation-x', ['tests/e2e/app.spec.ts', '--grep', grep, '--project=chromium'], 'predicted left continuity');
  await writeFile(tempSource, original);
  if (hash(await readFile(tempSource)) !== originalHash) throw new Error('x mutation restoration hash mismatch');

  const scaleOriginal = 'animateValue(motionValues.scaleX, 1, scaleVelocity);';
  const scaleMutated = 'animateValue(motionValues.scaleX, 1, 0);';
  if (!original.toString().includes(scaleOriginal)) throw new Error('scaleX velocity mutation anchor missing');
  await writeFile(tempSource, original.toString().replace(scaleOriginal, scaleMutated));
  summary.scaleMutation = { original: scaleOriginal, mutated: scaleMutated, sha256: hash(await readFile(tempSource)) };
  await run('17-r04-mutation-scale', ['tests/e2e/app.spec.ts', '--grep', grep, '--project=chromium'], 'predicted width continuity');
  await writeFile(tempSource, original);
  const restoredHash = hash(await readFile(tempSource));
  summary.restoredSha256 = restoredHash;
  if (restoredHash !== originalHash) throw new Error('scaleX mutation restoration hash mismatch');

  await run('18-r04-restored', ['tests/e2e/app.spec.ts', '--grep', grep], 'pass');
  summary.status = 'PASS';
} catch (error) {
  summary.error = error instanceof Error ? error.message : String(error);
  console.error(summary.error);
  process.exitCode = 1;
} finally {
  summary.workspaceSourceSha256After = hash(await readFile(sourcePath));
  summary.workspaceSourceUnchanged = summary.workspaceSourceSha256After === originalHash;
  summary.finishedAtUtc = new Date().toISOString();
  await writeFile(resolve(outDir, 'artifacts/r04-mutation-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await rm(tempRoot, { recursive: true, force: true });
  if (!summary.workspaceSourceUnchanged) process.exitCode = 1;
}
