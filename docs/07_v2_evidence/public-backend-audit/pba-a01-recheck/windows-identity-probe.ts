import { writeFileSync } from 'node:fs';
import {
  recoverVerifiedWindowsProcess,
  type AttemptProcessOwnership,
  type WindowsProcessState,
} from '../../../../backend/src/orchestration/processOwnership.js';

const base: AttemptProcessOwnership = {
  instanceId: '11111111-1111-4111-8111-111111111111',
  attemptId: '22222222-2222-4222-8222-222222222222',
  startToken: '33333333-3333-4333-8333-333333333333',
  platform: 'win32',
  process: { pid: 4321, processGroupId: null, processStartToken: 'windows-creation:133000000000000000' },
};
const results: Array<Record<string, unknown>> = [];
async function run(name: string, token: string, states: WindowsProcessState[], queryError = false) {
  let queries = 0;
  let terminations = 0;
  let error: string | undefined;
  try {
    await recoverVerifiedWindowsProcess(
      { ...base, process: { ...base.process, processStartToken: token } },
      1000,
      async () => {
        queries += 1;
        if (queryError) throw new Error('ACCESS_DENIED');
        return states.shift() ?? { exists: false };
      },
      async () => { terminations += 1; },
    );
  } catch (caught) {
    error = (caught as { code?: string }).code ?? (caught as Error).message;
  }
  results.push({ name, queries, terminations, error });
}
await run('same-pid-different-creation', base.process.processStartToken, [{ exists: true, creationTime: '999000000000000000' }]);
await run('legacy-pid-token', 'windows-pid:4321', [{ exists: true, creationTime: '133000000000000000' }]);
await run('query-access-denied', base.process.processStartToken, [], true);
await run('malformed-token', 'windows-creation:not-a-number', [{ exists: true, creationTime: '133000000000000000' }]);
await run('matching-creation-then-exit', base.process.processStartToken, [
  { exists: true, creationTime: '133000000000000000' },
  { exists: false },
]);
await run('matching-creation-then-pid-reused-after-kill', base.process.processStartToken, [
  { exists: true, creationTime: '133000000000000000' },
  { exists: true, creationTime: '999000000000000000' },
]);
const expected = [
  ['same-pid-different-creation', 1, 0, 'PROCESS_OWNERSHIP_UNVERIFIED'],
  ['legacy-pid-token', 0, 0, 'PROCESS_OWNERSHIP_UNVERIFIED'],
  ['query-access-denied', 1, 0, 'PROCESS_OWNERSHIP_UNVERIFIED'],
  ['malformed-token', 0, 0, 'PROCESS_OWNERSHIP_UNVERIFIED'],
  ['matching-creation-then-exit', 2, 1, undefined],
  ['matching-creation-then-pid-reused-after-kill', 2, 1, undefined],
] as const;
const checks = results.map((result, index) => ({
  ...result,
  pass: result.queries === expected[index][1] && result.terminations === expected[index][2] && result.error === expected[index][3],
}));
const report = { node: process.version, realWindows: 'PENDING', checks, pass: checks.every(check => check.pass) };
writeFileSync('../docs/07_v2_evidence/public-backend-audit/pba-a01-recheck/windows-identity-probe.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exitCode = 1;
