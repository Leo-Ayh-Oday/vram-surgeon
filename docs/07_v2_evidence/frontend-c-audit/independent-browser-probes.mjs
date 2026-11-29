import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outPath = resolve(process.argv[3] ?? 'docs/07_v2_evidence/frontend-c-audit/artifacts/independent-browser-probes.json');
const browser = await chromium.launch({ headless: true });
const results = [];
const externalRequests = [];
const browserErrors = [];

function record(name, result, details) {
  const passed = typeof result === 'object' ? result.passed : result;
  const actualDetails = typeof result === 'object' ? result.details : details;
  results.push({ name, status: passed ? 'PASS' : 'FAIL', details: actualDetails });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(actualDetails)}`);
}

function watch(page, label) {
  page.on('pageerror', (error) => browserErrors.push(`${label}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(`${label}: ${message.text()}`);
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      externalRequests.push(request.url());
    }
  });
}

async function setRange(page, value) {
  await page.getByRole('slider', { name: '序列长度', exact: true }).evaluate((element, next) => {
    const input = element;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, String(next));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await desktop.newPage();
  watch(page, 'desktop');
  await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  const desktopResources = await page.evaluate(() => performance.getEntriesByType('resource').map((entry) => entry.name));
  record('desktop home dynamically requests separate showcase and three chunks', {
    passed: desktopResources.some((url) => url.includes('VramChamber3D')) && desktopResources.some((url) => url.includes('three-vendor')),
    details: desktopResources.filter((url) => url.includes('VramChamber3D') || url.includes('three-vendor')),
  });

  await page.evaluate(() => { window.location.hash = '#/sandbox'; });
  await expect(page.getByTestId('vram-readout')).toBeVisible();
  await setRange(page, 3072);
  const beforeValue = await page.getByTestId('vram-value').innerText();
  const beforeSeq = await page.getByRole('slider', { name: '序列长度', exact: true }).inputValue();
  await page.evaluate(() => { window.location.hash = '#/'; });
  await page.getByRole('button', { name: '32K', exact: true }).click();
  await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
  await page.evaluate(() => { window.location.hash = '#/sandbox'; });
  await expect(page.getByTestId('vram-readout')).toBeVisible();
  const afterSeq = await page.getByRole('slider', { name: '序列长度', exact: true }).inputValue();
  const afterValue = await page.getByTestId('vram-value').innerText();
  record('home range and before/after do not mutate existing Workbench state', {
    passed: beforeSeq === '3072' && afterSeq === beforeSeq && afterValue === beforeValue,
    details: { beforeSeq, afterSeq, beforeValue, afterValue },
  });
  await desktop.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mobilePage = await mobile.newPage();
  watch(mobilePage, 'mobile');
  const mobileChunkRequests = [];
  mobilePage.on('request', (request) => {
    if (request.url().includes('VramChamber3D') || request.url().includes('three-vendor')) mobileChunkRequests.push(request.url());
  });
  await mobilePage.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await expect(mobilePage.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(mobilePage.locator('[data-transform-only]')).toBeVisible();
  record('mobile home defaults to 2D and does not request 3D chunks', {
    passed: mobileChunkRequests.length === 0,
    details: { mobileChunkRequests },
  });
  await mobile.close();

  const reduced = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const reducedPage = await reduced.newPage();
  watch(reducedPage, 'reduced');
  const reducedChunkRequests = [];
  reducedPage.on('request', (request) => {
    if (request.url().includes('VramChamber3D') || request.url().includes('three-vendor')) reducedChunkRequests.push(request.url());
  });
  await reducedPage.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await expect(reducedPage.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute('aria-pressed', 'true');
  record('reduced-motion desktop defaults to 2D and does not request 3D chunks', {
    passed: reducedChunkRequests.length === 0,
    details: { reducedChunkRequests },
  });
  await reduced.close();

  const fallback = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fallback.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2') return null;
      return original.call(this, type, ...args);
    };
  });
  const fallbackPage = await fallback.newPage();
  watch(fallbackPage, 'fallback');
  await fallbackPage.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await expect(fallbackPage.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(fallbackPage.locator('[data-transform-only]')).toBeVisible();
  record('WebGL2 unavailable falls back to MemoryBar without white screen', {
    passed: await fallbackPage.locator('[data-chamber-canvas="true"]').count() === 0,
    details: { fallbackVisible: await fallbackPage.locator('[data-transform-only]').isVisible() },
  });
  await fallback.close();

  const cycles = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await cycles.addInitScript(() => {
    window.__auditDisposals = 0;
    window.addEventListener('vram-chamber-disposed', () => { window.__auditDisposals += 1; });
    window.__auditRaf = { requested: 0, fired: 0 };
    const original = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => {
      window.__auditRaf.requested += 1;
      return original((time) => {
        window.__auditRaf.fired += 1;
        callback(time);
      });
    };
  });
  const cyclePage = await cycles.newPage();
  watch(cyclePage, 'cycles');
  await cyclePage.goto(`${baseUrl}/?viewpoint=iso#/sandbox?scenario=32k`, { waitUntil: 'networkidle' });
  await cyclePage.locator('[data-chamber-canvas="true"]').waitFor({ state: 'visible' });
  const cycleErrors = [];
  cyclePage.on('pageerror', (error) => cycleErrors.push(error.message));
  for (let index = 0; index < 5; index += 1) {
    await cyclePage.evaluate(() => { window.location.hash = '#/'; });
    await expect(cyclePage.locator('[data-chamber-canvas="true"]')).toBeVisible();
    await expect(cyclePage.getByTestId('vram-chamber-3d')).toHaveAttribute('data-chamber-mode', 'showcase');
    await expect.poll(() => cyclePage.evaluate(() => typeof window.__collectMetrics)).toBe('function');
    await cyclePage.evaluate(() => { window.location.hash = '#/sandbox?scenario=32k'; });
    await expect(cyclePage.locator('[data-chamber-canvas="true"]')).toBeVisible();
    await expect(cyclePage.getByTestId('vram-chamber-3d')).toHaveAttribute('data-chamber-mode', 'sandbox');
    await expect.poll(() => cyclePage.evaluate(() => typeof window.__collectMetrics)).toBe('function');
  }
  await cyclePage.evaluate(() => { window.location.hash = '#/benchmark'; });
  await expect(cyclePage.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  await expect.poll(() => cyclePage.evaluate(() => window.__collectMetrics)).toBeUndefined();
  const disposalCount = await cyclePage.evaluate(() => window.__auditDisposals);
  record('five home/sandbox cycles dispose engines and remove global hooks', {
    passed: disposalCount >= 10 && cycleErrors.length === 0,
    details: { disposalCount, cycleErrors },
  });

  await cyclePage.evaluate(() => { window.location.hash = '#/sandbox?scenario=32k'; });
  await expect(cyclePage.locator('[data-chamber-canvas="true"]')).toBeVisible();
  await expect.poll(() => cyclePage.evaluate(() => typeof window.__collectMetrics)).toBe('function');
  await cyclePage.waitForTimeout(1500);
  await cyclePage.evaluate(() => { window.__auditRaf = { requested: 0, fired: 0 }; });
  await cyclePage.waitForTimeout(1000);
  const idleRaf = await cyclePage.evaluate(() => window.__auditRaf);
  record('actual RAF stops after static chamber settles', {
    passed: idleRaf.requested === 0 && idleRaf.fired === 0,
    details: idleRaf,
  });

  const metrics = await cyclePage.evaluate(() => window.__collectMetrics?.());
  await cyclePage.waitForTimeout(600);
  await cyclePage.evaluate(() => { window.__auditRaf = { requested: 0, fired: 0 }; });
  await cyclePage.waitForTimeout(1000);
  const postMetricsRaf = await cyclePage.evaluate(() => window.__auditRaf);
  record('actual RAF stops after metrics sampling and auto-rotation end', {
    passed: postMetricsRaf.requested === 0 && postMetricsRaf.fired === 0 && metrics?.idleRafStarts === 0,
    details: { postMetricsRaf, metrics },
  });
  await cycles.close();

  const fragmentation = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const fragPage = await fragmentation.newPage();
  watch(fragPage, 'fragmentation');
  await fragPage.goto(`${baseUrl}/#/diagnose`, { waitUntil: 'networkidle' });
  await fragPage.getByRole('textbox', { name: 'OOM 报错内容' }).fill('torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 5.00 GiB. GPU 0 has a total capacity of 16.00 GiB of which 0 bytes is free. Of the allocated memory 10.00 GiB is allocated by PyTorch, and 2.00 GiB is reserved by PyTorch but unallocated.');
  await fragPage.getByRole('button', { name: '开始分析' }).click();
  await expect(fragPage.getByTestId('fragmentation-map')).toBeVisible();
  const fragData = await fragPage.evaluate(() => {
    const svg = document.querySelector('[data-testid="fragmentation-map"] svg');
    const request = document.querySelector('[data-testid="fragmentation-request"]');
    const track = document.querySelector('[data-testid="fragmentation-request-track"]');
    const divider = svg?.querySelector(':scope > line');
    const requestRect = request?.getBoundingClientRect();
    const trackRect = track?.getBoundingClientRect();
    return {
      capacity: Number(svg?.getAttribute('data-capacity')),
      allocated: Number(svg?.getAttribute('data-allocated')),
      gap: Number(svg?.getAttribute('data-gap')),
      tried: Number(svg?.getAttribute('data-tried')),
      requestRatio: Number(svg?.getAttribute('data-request-ratio')),
      renderedRequestRatio: requestRect && trackRect ? requestRect.width / trackRect.width : null,
      allocatedRatio: divider ? (divider.x1.baseVal.value - 20) / 680 : null,
      canvasCount: document.querySelectorAll('canvas').length,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  record('fragmentation SVG uses custom core ratios, has no WebGL, and fits mobile', {
    passed: fragData.capacity === 16 && fragData.allocated === 10 && fragData.gap === 2 && fragData.tried === 5 && Math.abs(fragData.requestRatio - 5 / 16) < 1e-12 && Math.abs(fragData.renderedRequestRatio - 5 / 16) < 0.001 && Math.abs(fragData.allocatedRatio - 10 / 16) < 0.001 && fragData.canvasCount === 0 && !fragData.overflow,
    details: fragData,
  });
  await fragPage.getByRole('link', { name: '应用修复方案并前往沙盘' }).click();
  await expect(fragPage).toHaveURL(/#\/sandbox\?scenario=frag$/);
  await fragPage.getByTestId('heal-button').click();
  await expect(fragPage.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'complete');
  const advancedToggle = fragPage.getByRole('button', { name: '更多高级设置', exact: true });
  if ((await advancedToggle.getAttribute('aria-expanded')) !== 'true') await advancedToggle.click();
  const expandableAfterHeal = await fragPage.getByRole('switch', { name: '显存防碎片', exact: true }).isChecked();
  await fragPage.getByTestId('heal-button').click();
  const expandableAfterRestore = await fragPage.getByRole('switch', { name: '显存防碎片', exact: true }).isChecked();
  record('diagnosis handoff retains repair context and healed config can restore', {
    passed: expandableAfterHeal && !expandableAfterRestore,
    details: { expandableAfterHeal, expandableAfterRestore },
  });
  await fragmentation.close();

  const offline = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const offlinePage = await offline.newPage();
  offlinePage.on('pageerror', (error) => browserErrors.push(`offline-negative: ${error.message}`));
  const blocked = [];
  await offlinePage.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      blocked.push(route.request().url());
      await route.abort();
      return;
    }
    await route.continue();
  });
  await offlinePage.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  const fetchOutcome = await offlinePage.evaluate(async () => {
    try {
      await fetch('https://offline-audit.invalid/probe');
      return 'unexpected-success';
    } catch {
      return 'blocked';
    }
  });
  record('offline blocker aborts a deliberately injected non-localhost request', {
    passed: fetchOutcome === 'blocked' && blocked.length === 1,
    details: { fetchOutcome, blocked },
  });
  await offline.close();
} catch (error) {
  record('probe harness completed', false, { error: error instanceof Error ? error.stack : String(error) });
} finally {
  const report = {
    measuredAtUtc: new Date().toISOString(),
    baseUrl,
    browser: browser.version(),
    results,
    externalRequests,
    browserErrors,
    status: results.every((result) => result.status === 'PASS') && browserErrors.length === 0 ? 'PASS' : 'FAIL',
  };
  await mkdir(resolve(outPath, '..'), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
  await browser.close();
  if (report.status !== 'PASS') process.exitCode = 1;
}
