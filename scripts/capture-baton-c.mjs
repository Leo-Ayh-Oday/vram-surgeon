import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { loadCoreModules } from './load-core.mjs';

const { core, SCENARIOS, formatGib, close } = await loadCoreModules();
const preview32k = SCENARIOS['32k'];
const previewGpu = core.getGpuById(preview32k.gpuId);
const previewModel = core.getModelById(preview32k.modelId);
if (!previewGpu || !previewModel) {
  throw new Error('32K 首页预设缺失');
}
const previewConfig = { ...preview32k.config, seqLen: 32768 };
const previewBefore = core.computeVramBreakdown(previewGpu, previewModel, previewConfig);
const previewPlan = core.solveAutoHeal(previewGpu, previewModel, previewConfig);
const expected32kBefore = formatGib(previewBefore.summary.totalReservedPeakGib);
const expected32kAfter = formatGib(previewPlan.afterBreakdown.summary.totalReservedPeakGib);
await close();

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outDir = resolve(process.argv[3] ?? 'docs/07_v2_evidence/c-screenshots');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const screenshots = [];
const browserErrors = [];
page.on('pageerror', (error) => browserErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') {
    browserErrors.push(message.text());
  }
});

async function ensureTheme(theme) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current !== theme) {
    await page.getByRole('button', { name: current === 'light' ? '切换到暗色主题' : '切换到亮色主题' }).click();
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
}

async function capture(name) {
  const path = resolve(outDir, name);
  await page.screenshot({ path, fullPage: false });
  screenshots.push(name);
  console.log(`CAPTURE ${name}`);
}

async function open3D(route) {
  await page.goto(`${baseUrl}/${route}`);
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
}

for (const theme of ['light', 'dark']) {
  await page.goto(`${baseUrl}/#/`);
  await ensureTheme(theme);
  await page.getByRole('button', { name: '32K', exact: true }).click();
  await expect(page.getByTestId('home-vram-value')).toHaveText(expected32kBefore);
  await expect(page.getByText('超出', { exact: false }).first()).toBeVisible();
  await capture(`home-32k-${theme}-1280x800.png`);
  await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
  await expect(page.getByTestId('home-vram-value')).toHaveText(expected32kAfter);
  await expect(page.getByText('安全运行', { exact: true })).toBeVisible();
  await capture(`home-healed-${theme}-1280x800.png`);

  await open3D('/?viewpoint=front#/sandbox?scenario=8g');
  await ensureTheme(theme);
  await capture(`sandbox-8g-${theme}-1280x800.png`);

  await open3D('/?viewpoint=iso#/sandbox?scenario=32k');
  await ensureTheme(theme);
  await capture(`sandbox-32k-${theme}-1280x800.png`);
  await page.getByTestId('heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'complete');
  await expect(page.getByTestId('vram-value')).toHaveText(expected32kAfter);
  await capture(`sandbox-healed-${theme}-1280x800.png`);

  await open3D('/?viewpoint=iso#/sandbox?scenario=32k');
  await ensureTheme(theme);
  await page.getByRole('button', { name: '拆解视图', exact: true }).click();
  await page.waitForTimeout(350);
  await capture(`sandbox-exploded-${theme}-1280x800.png`);

  await page.goto(`${baseUrl}/#/diagnose?scenario=frag`);
  await ensureTheme(theme);
  await page.getByRole('button', { name: '填入示例报错' }).click();
  await page.getByRole('button', { name: '开始分析' }).click();
  await expect(page.getByTestId('fragmentation-map')).toBeVisible();
  await page.waitForTimeout(600);
  await capture(`diagnose-fragmentation-${theme}-1280x800.png`);
}

await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${baseUrl}/#/`);
await ensureTheme('light');
await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute('aria-pressed', 'true');
await page.getByRole('button', { name: '32K', exact: true }).click();
await expect(page.getByTestId('home-vram-value')).toHaveText(expected32kBefore);
await capture('home-32k-light-390x844.png');

await open3D('/?viewpoint=mobile#/sandbox?scenario=8g');
await ensureTheme('light');
await capture('sandbox-8g-light-390x844.png');
await open3D('/?viewpoint=mobile#/sandbox?scenario=32k');
await ensureTheme('light');
await capture('sandbox-32k-light-390x844.png');

await page.goto(`${baseUrl}/#/diagnose?scenario=frag`);
await ensureTheme('light');
await page.getByRole('button', { name: '填入示例报错' }).click();
await page.getByRole('button', { name: '开始分析' }).click();
await expect(page.getByTestId('fragmentation-map')).toBeVisible();
await page.waitForTimeout(600);
await capture('diagnose-fragmentation-light-390x844.png');

await mkdir(outDir, { recursive: true });
const files = (await readdir(outDir)).filter((name) => name.endsWith('.png')).sort();
const report = {
  measuredAtUtc: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform, browser: browser.version() },
  viewports: ['1280x800', '390x844'],
  themes: ['light', 'dark'],
  states: ['home-32k', 'home-healed', 'sandbox-8g', 'sandbox-32k', 'sandbox-healed', 'sandbox-exploded', 'diagnose-fragmentation'],
  homeCoreValues: { before32k: expected32kBefore, after32k: expected32kAfter },
  screenshots: files,
  browserErrors,
  status: browserErrors.length === 0 && files.length === screenshots.length ? 'PASS' : 'FAIL',
};
await writeFile(resolve(outDir, 'manifest.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
await browser.close();
if (report.status !== 'PASS') {
  process.exitCode = 1;
}
