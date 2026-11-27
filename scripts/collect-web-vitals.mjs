import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outPath = resolve(process.argv[3] ?? 'docs/07_v2_evidence/c-web-vitals.json');
const distDir = resolve('dist');

function isLocal(url) {
  const hostname = new URL(url).hostname;
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

async function eagerJavaScript() {
  const html = await readFile(resolve(distDir, 'index.html'), 'utf8');
  const paths = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)) {
    paths.add(match[1]);
  }
  const files = await Promise.all(
    [...paths].map(async (path) => {
      const source = await readFile(resolve(distDir, path.slice(1)));
      return { path, sourceBytes: source.length, gzipBytes: gzipSync(source).length };
    }),
  );
  return {
    files,
    totalGzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
  };
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const blockedRequests = [];
const browserErrors = [];
page.on('pageerror', (error) => browserErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') {
    browserErrors.push(message.text());
  }
});
await page.route('**/*', async (route) => {
  const request = route.request();
  if (/^https?:/.test(request.url()) && !isLocal(request.url())) {
    blockedRequests.push(request.url());
    await route.abort();
    return;
  }
  await route.continue();
});
await page.addInitScript(() => {
  window.__cVitals = { lcp: 0, cls: 0, clsMax: 0, inp: 0, interactions: 0 };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__cVitals.lcp = Math.max(window.__cVitals.lcp, entry.startTime);
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  let sessionValue = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!entry.hadRecentInput) {
        sessionValue += entry.value;
        window.__cVitals.cls += entry.value;
        window.__cVitals.clsMax = Math.max(window.__cVitals.clsMax, sessionValue);
      }
    }
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((list) => {
    const durations = list
      .getEntries()
      .filter((entry) => entry.interactionId > 0)
      .map((entry) => entry.duration);
    if (durations.length > 0) {
      window.__cVitals.inp = Math.max(window.__cVitals.inp, ...durations);
      window.__cVitals.interactions += durations.length;
    }
  }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
});

await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: '8K', exact: true }).click();
await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
await page.getByRole('button', { name: '2D 标尺', exact: true }).click();
await page.waitForTimeout(1800);
const vitals = await page.evaluate(() => window.__cVitals);
const eager = await eagerJavaScript();
const resources = await page.evaluate(() =>
  performance.getEntriesByType('resource').map((entry) => ({
    name: entry.name,
    initiatorType: entry.initiatorType,
    transferSize: entry.transferSize,
    encodedBodySize: entry.encodedBodySize,
  })),
);
const report = {
  measuredAtUtc: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: process.platform,
    browser: browser.version(),
    viewport: '1280x800',
    cpuCount: (await import('node:os')).cpus().length,
    labData: true,
  },
  url: `${baseUrl}/#/`,
  metrics: {
    inpMs: vitals.inp,
    lcpMs: vitals.lcp,
    cls: vitals.clsMax,
    interactionEntries: vitals.interactions,
  },
  eagerJavaScript: eager,
  lazyThreeRequested: resources.some((entry) => entry.name.includes('three-vendor')),
  blockedRequests,
  browserErrors,
  thresholds: {
    inpMs: 200,
    lcpMs: 1500,
    cls: 0.02,
    eagerJavaScriptGzipBytes: 307200,
  },
};
await mkdir(resolve(outPath, '..'), { recursive: true });
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
await browser.close();

if (
  report.metrics.inpMs >= report.thresholds.inpMs ||
  report.metrics.lcpMs >= report.thresholds.lcpMs ||
  report.metrics.cls >= report.thresholds.cls ||
  eager.totalGzipBytes > report.thresholds.eagerJavaScriptGzipBytes ||
  blockedRequests.length > 0 ||
  browserErrors.length > 0
) {
  process.exitCode = 1;
}
