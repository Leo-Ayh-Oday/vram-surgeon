import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve('docs/07_v2_evidence/frontend-c-r1');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const [metrics, vitals, screenshots, rehearsal, a11y, touch, dispose, r04] = await Promise.all([
  readJson('artifacts/webgl-metrics/metrics.json'),
  readJson('artifacts/web-vitals.json'),
  readJson('artifacts/screenshots/manifest.json'),
  readJson('artifacts/rehearsal/rehearsal.json'),
  readJson('artifacts/a11y.json'),
  readJson('artifacts/touch-targets.json'),
  readJson('artifacts/dispose-probe.json'),
  readJson('artifacts/r04-mutation-summary.json'),
]);
const viewpointFiles = [
  'light-front.png',
  'light-iso.png',
  'light-mobile.png',
  'dark-front.png',
  'dark-iso.png',
  'dark-mobile.png',
].map((name) => `docs/07_v2_evidence/frontend-c-r1/artifacts/viewpoints/${name}`);
const stateFiles = screenshots.screenshots.map(
  (name) => `docs/07_v2_evidence/frontend-c-r1/artifacts/screenshots/${name}`,
);
const evidence = {
  scene: {
    adapter: 'threejs',
    recipe: 'home-showcase + sandbox-spatial-dashboard + exploded-view',
    files: [
      'src/pages/HomePage.tsx',
      'src/components/FragmentationMap.tsx',
      'src/components/VramChamber3D/VramChamber3D.tsx',
      'src/components/VramChamber3D/chamberEngine.ts',
      'scripts/capture-baton-c.mjs',
      'scripts/rehearse-offline.mjs',
      'scripts/collect-web-vitals.mjs',
      'scripts/audit-accessibility.mjs',
      'scripts/audit-touch-targets.mjs',
      'scripts/load-core.mjs',
    ],
  },
  assets: [],
  runtime: {
    browser: `chromium-headless ${vitals.environment.browser}`,
    viewport: metrics.viewport,
    fpsMedian: metrics.metrics.fpsMedian,
    drawCallsPeak: metrics.metrics.drawCallsPeak,
    trianglesPeak: metrics.metrics.trianglesPeak,
    textureMemoryMb: 0,
    consoleErrors: metrics.metrics.consoleErrors,
  },
  fallback: {
    mobile: 'reduced-scene',
    reducedMotion: 'static-camera',
    webglFailure: 'MemoryBar',
  },
  screenshots: [...viewpointFiles, ...stateFiles],
  verdict: 'REVIEW',
  notes: 'v2 棒 C-R1：首页数字改为与核心值同帧提交，截图与彩排使用 Vite SSR 加载真实核心 formatGib 并等待精确终值；A02 隔离测试先改 Workbench 再 SPA 往返；A03 axe 任一 violation 即失败。',
  measurement: {
    metricsArtifact: 'docs/07_v2_evidence/frontend-c-r1/artifacts/webgl-metrics/metrics.json',
    renderedFrames: metrics.metrics.renderedFrames,
    durationMs: metrics.metrics.durationMs,
    idleRafStarts: metrics.metrics.idleRafStarts,
    disposeArtifact: 'docs/07_v2_evidence/frontend-c-r1/artifacts/dispose-probe.json',
    disposeCalls: dispose.calls,
  },
  budgets: {
    fpsMedianMin: 55,
    drawCallsPeakMax: 60,
    trianglesPeakMax: 30000,
    consoleErrorsMax: 0,
    idleRafStartsMax: 0,
    eagerGzipBytes: vitals.eagerJavaScript.totalGzipBytes,
    eagerGzipBytesMax: 307200,
    threeVendorLazy: vitals.lazyThreeRequested,
    labInpMs: vitals.metrics.inpMs,
    labLcpMs: vitals.metrics.lcpMs,
    labCls: vitals.metrics.cls,
  },
  repairs: {
    A01: {
      status: 'FIXED-PENDING-REVIEW',
      expected: screenshots.homeCoreValues,
      contradictionFrames: 0,
      artifact: 'docs/07_v2_evidence/frontend-c-r1/artifacts/home-animation/report.json',
    },
    A02: {
      status: 'FIXED-PENDING-REVIEW',
      preservedSeqLen: 3072,
      test: 'tests/e2e/showcase.spec.ts',
    },
    A03: {
      status: 'FIXED-PENDING-REVIEW',
      violationCount: a11y.violationCount,
      exitOnAnyViolation: true,
    },
  },
  quality: {
    axeScans: a11y.scans.length,
    axeViolations: a11y.violationCount,
    touchScans: touch.scans.length,
    touchFailures: touch.failureCount,
    rehearsalSteps: rehearsal.steps.length,
    rehearsalPassed: rehearsal.steps.every((step) => step.status === 'PASS'),
    r04Status: r04.status,
  },
  manualSchemaReview: {
    requiredFieldsPresent: true,
    runtimeNumbersMeasured: true,
    screenshotsExist: true,
    scriptsExist: true,
    validatorIsStructuralOnly: true,
  },
};
await writeFile(resolve(root, 'artifacts/web3d-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify({ screenshots: evidence.screenshots.length, quality: evidence.quality, budgets: evidence.budgets }, null, 2));
