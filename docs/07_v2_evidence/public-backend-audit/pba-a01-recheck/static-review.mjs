import { readFileSync, writeFileSync } from 'node:fs';
const source = readFileSync('backend/src/orchestration/processOwnership.ts', 'utf8');
const runner = readFileSync('backend/src/orchestration/runner/processRunner.ts', 'utf8');
const checks = [
  { id: 'NO_LEGACY_PID_TOKEN', pass: !source.includes('windows-pid:') },
  { id: 'CREATION_TIME_TOKEN', pass: source.includes('windows-creation:${current.creationTime}') },
  { id: 'WINDOWS_API_QUERY', pass: source.includes('OpenProcess') && source.includes('GetProcessTimes') },
  { id: 'QUERY_ARGV_SHELL_FALSE', pass: source.includes("['-c', WINDOWS_IDENTITY_SCRIPT, String(pid)]") && source.includes('shell: false') },
  { id: 'TOKEN_VALIDATED_BEFORE_QUERY', pass: source.indexOf('const match = /^windows-creation:') < source.indexOf('current = await query(ownership.process.pid)') },
  { id: 'QUERY_FAILURE_FAILS_CLOSED', pass: source.includes('try { current = await query(ownership.process.pid); }') && source.includes('catch { throw unverified(); }') },
  { id: 'CREATION_MISMATCH_NO_TERMINATE', pass: source.includes('if (current.creationTime !== expectedCreation) throw unverified();') },
  { id: 'TERMINATE_AFTER_MATCH', pass: source.indexOf('if (current.creationTime !== expectedCreation) throw unverified();') < source.indexOf('await terminate(ownership.process.pid)') },
  { id: 'TASKKILL_ARGV_SHELL_FALSE', pass: source.includes("spawn('taskkill', ['/PID', String(pid), '/T', '/F']") && source.includes('shell: false') },
  { id: 'RUNNER_IDENTITY_FAILURE_NO_TREE_TERMINATE', pass: runner.includes('hooks.onSpawn?.(await captureProcessIdentity') && runner.includes('try { child.kill(\'SIGKILL\'); }') && !runner.slice(runner.indexOf('hooks.onSpawn?.'), runner.indexOf('const stdout = child.stdout')).includes('terminate(child.pid)') },
];
const report = { checkedAt: new Date().toISOString(), checks, pass: checks.every(check => check.pass) };
writeFileSync('docs/07_v2_evidence/public-backend-audit/pba-a01-recheck/static-review.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exitCode = 1;
