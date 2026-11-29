import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
const checks = [];
const add = (id, ok, detail) => checks.push({ id, ok, detail });
const processOwnership = read('backend/src/orchestration/processOwnership.ts');
const processRunner = read('backend/src/orchestration/runner/processRunner.ts');
const stateMachine = read('backend/src/orchestration/stateMachine.ts');
const sse = read('backend/src/http/sse.ts');
const eventStore = read('backend/src/orchestration/eventStore.ts');
const app = read('backend/src/app.ts');
const frontendSources = ['src/App.tsx','src/pages/HomePage.tsx','src/pages/SandboxPage.tsx','src/pages/DiagnosePage.tsx','src/pages/ExportPage.tsx','src/pages/BenchmarkPage.tsx','src/lib/workbench.tsx'];
const frontendText = frontendSources.map(read).join('\n');
const distJs = ['dist/assets/index-CgZrroB-.js','dist/assets/core-engine-Cw2MVdF7.js','dist/assets/VramChamber3D-C2NgfIma.js'].map(read).join('\n');

add('STATE_MACHINE_FROZEN', /draft: \['validating'\]/.test(stateMachine) && /succeeded: \[\]/.test(stateMachine), 'draft→validating→queued→running→terminal; failed/cancelled→queued only');
add('SPAWN_ARGV_SHELL_FALSE', /spawnImplementation\(request\.executable, \[\.\.\.request\.args\]/.test(processRunner) && /shell: false/.test(processRunner), 'training runner uses argv and shell:false');
add('POSIX_DETACHED_GROUP', /detached: platform !== 'win32'/.test(processRunner), 'POSIX detached process group');
add('WINDOWS_TASKILL_ARGV', /taskkill', \['\/PID', String\(pid\), '\/T', '\/F'\], \{ shell: false/.test(read('backend/src/adapters/probe.ts')), 'Windows taskkill argv shell:false');
add('WINDOWS_PID_REUSE_GUARD_PRESENT', !/windows-pid:\$\{pid\}/.test(processOwnership) || /creationTime|creation time|GetProcessTimes|wmic|powershell/i.test(processOwnership), 'Windows identity is PID-only; no creation-time or environment ownership check before taskkill');
add('LINUX_IDENTITY_ENV_GUARD', /VRAM_SURGEON_INSTANCE_ID/.test(processOwnership) && /VRAM_SURGEON_ATTEMPT_ID/.test(processOwnership) && /VRAM_SURGEON_START_TOKEN/.test(processOwnership), 'Linux recovery verifies instance/attempt/start-token environment');
add('SSE_DRAIN_DISCONNECT_RACE', /disconnectWaiters/.test(sse) && /reply\.raw\.off\('drain', finish\)/.test(sse), 'drain and disconnect share cancellable waiters');
add('SSE_LIMITS', /sseMaxConnections/.test(app) && /sseQueueMaxBytes/.test(app), 'global connection and queue byte limits configured');
add('EVENT_PERSIST_BEFORE_PUBLISH', eventStore.indexOf('this.saveState(next)') < eventStore.indexOf('for (const item of queue) this.bus.publish'), 'meta committed before live publish');
add('EVENT_STREAM_REPLAY', /createReadStream/.test(eventStore) && /readReplayPage/.test(eventStore), 'segmented streaming replay');
add('FRONTEND_NO_BACKEND_CALL', !/(EventSource|WebSocket|4178|\/v1\/|VRAM_SURGEON_TOKEN)/.test(frontendText), 'current frontend source has no backend API/SSE/WebSocket call');
add('DIST_NO_BACKEND_CALL', !/(EventSource|WebSocket|4178|\/v1\/|VRAM_SURGEON_TOKEN)/.test(distJs), 'built frontend assets contain no backend endpoint markers');
add('CORE_IMPORT_BOUNDARY', read('backend/src/adapters/core.ts').includes("../../../src/core/index.js"), 'backend core import isolated in adapters/core.ts');

const report = { checkedAt: new Date().toISOString(), checks, summary: { total: checks.length, passed: checks.filter(x=>x.ok).length, failed: checks.filter(x=>!x.ok).map(x=>x.id) } };
writeFileSync(path.join(root, 'docs/07_v2_evidence/public-backend-audit/security/static-review.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary, null, 2));
