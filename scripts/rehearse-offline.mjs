import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
const outDir = resolve(process.argv[3] ?? 'docs/07_v2_evidence/c-rehearsal');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const blockedRequests = [];
const browserErrors = [];
const steps = [];
let failure = null;

await page.route('**/*', async (route) => {
  const url = route.request().url();
  if (/^https?:/.test(url)) {
    const hostname = new URL(url).hostname;
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
      blockedRequests.push(url);
      await route.abort();
      return;
    }
  }
  await route.continue();
});
page.on('pageerror', (error) => browserErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') {
    browserErrors.push(message.text());
  }
});

async function step(name, action) {
  const startedAt = performance.now();
  await action();
  const entry = { name, status: 'PASS', durationMs: Math.round(performance.now() - startedAt) };
  steps.push(entry);
  console.log(`PASS ${name} ${entry.durationMs}ms`);
}

async function screenshot(name) {
  await page.screenshot({ path: resolve(outDir, name), fullPage: true });
}

async function ensureTheme(theme) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current !== theme) {
    await page.getByRole('button', { name: current === 'light' ? '切换到暗色主题' : '切换到亮色主题' }).click();
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
}

try {
  await step('home 32K overflow and local heal preview', async () => {
    await page.goto(`${baseUrl}/#/`);
    await page.getByRole('button', { name: '32K', exact: true }).click();
    await expect(page.getByTestId('home-vram-value')).toHaveText(expected32kBefore);
    await expect(page.getByText('超出', { exact: false }).first()).toBeVisible();
    await screenshot('home-32k-light.png');
    await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
    await expect(page.getByTestId('home-vram-value')).toHaveText(expected32kAfter);
    await expect(page.getByText('安全运行', { exact: true })).toBeVisible();
    await screenshot('home-healed-light.png');
    await page.getByRole('button', { name: '切换到暗色主题' }).click();
    await screenshot('home-healed-dark.png');
  });

  await step('sandbox 3D exploded view and formula drawer', async () => {
    await page.goto(`${baseUrl}/?viewpoint=iso#/sandbox?scenario=32k`);
    await ensureTheme('dark');
    await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
    await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
    await page.getByRole('button', { name: '拆解视图', exact: true }).click();
    await page.waitForTimeout(350);
    await screenshot('sandbox-32k-exploded-dark.png');
    await page.locator('[data-chamber-layer="activations"]').click();
    await expect(page.getByRole('dialog', { name: '公式与优化明细' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await step('slider, heal pause, single step, and restore', async () => {
    await page.getByRole('slider', { name: '序列长度', exact: true }).evaluate((element) => {
      const input = element;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '16384');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.getByTestId('heal-button').click();
    await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'playing');
    await page.getByTestId('pause-heal-button').click();
    await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'paused');
    const before = Number(await page.getByTestId('vram-readout').getAttribute('data-heal-step'));
    await page.getByTestId('step-heal-button').click();
    await expect.poll(async () => Number(await page.getByTestId('vram-readout').getAttribute('data-heal-step'))).toBe(before + 1);
    await page.getByTestId('stop-heal-button').click();
    await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  });

  await step('fragmentation diagnosis and repair handoff', async () => {
    await page.goto(`${baseUrl}/#/diagnose?scenario=frag`);
    await ensureTheme('dark');
    await page.getByRole('button', { name: '填入示例报错' }).click();
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByTestId('fragmentation-map')).toBeVisible();
    await expect(page.getByText('当前探针未提供最大连续空闲指标')).toBeVisible();
    await screenshot('diagnose-fragmentation-dark.png');
    await page.getByRole('link', { name: '应用修复方案并前往沙盘' }).click();
    await expect(page).toHaveURL(/#\/sandbox\?scenario=frag$/);
    await page.getByTestId('heal-button').click();
    await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'complete');
  });

  let exportedYaml = '';
  await step('four export artifacts and owned YAML round trip', async () => {
    await page.getByRole('link', { name: '导出脚本', exact: true }).click();
    const formats = page.getByRole('group', { name: '导出格式' }).getByRole('button');
    await expect(formats).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      await formats.nth(index).click();
      await expect(page.locator('pre code')).not.toBeEmpty();
      if (index === 0) {
        exportedYaml = await page.locator('pre code').innerText();
      }
    }
    await screenshot('export-four-artifacts-dark.png');
    const configBytes = await readFile(resolve('tests/fixtures/config.json'));
    await page.getByRole('button', { name: '导入本机', exact: true }).click();
    const modal = page.getByRole('dialog', { name: '导入本机配置' });
    await modal.locator('input[type="file"]').setInputFiles([
      { name: 'llamafactory_sft.yaml', mimeType: 'text/yaml', buffer: Buffer.from(exportedYaml) },
      { name: 'config.json', mimeType: 'application/json', buffer: configBytes },
    ]);
    await expect(modal.locator('[data-candidate-kind]')).toHaveCount(2);
    await modal.locator('[data-candidate-kind="training-yaml"]').click();
    await expect(modal.getByRole('status')).toContainText('未编码字段保持当前值');
    await modal.locator('[data-candidate-kind="model-config"]').click();
    await expect(page).toHaveURL(/#\/sandbox/);
    await expect(page.getByTestId('vram-readout')).toContainText('config');
    await page.keyboard.press('Escape');
  });

  await step('MOCK telemetry pairing and configuration invalidation', async () => {
    await page.goto(`${baseUrl}/#/sandbox?scenario=8g`);
    await page.goto(`${baseUrl}/#/benchmark`);
    await ensureTheme('dark');
    const pairing = page.locator('[data-pairing-status]');
    await expect(pairing).toHaveAttribute('data-pairing-status', 'unconfirmed');
    await page.getByRole('button', { name: '这份遥测来自当前沙盘配置', exact: true }).click();
    await expect(pairing).toHaveAttribute('data-pairing-status', 'paired');
    await expect(page.getByText('MOCK · 待真机校准')).toBeVisible();
    await page.getByRole('link', { name: '显存沙盘', exact: true }).click();
    await page.getByRole('slider', { name: '序列长度', exact: true }).evaluate((element) => {
      const input = element;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '4096');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.getByRole('link', { name: '真机校准', exact: true }).click();
    await expect(pairing).toHaveAttribute('data-pairing-status', 'unconfirmed');
    await expect(page.getByTestId('theoretical-peak')).toHaveText('— GB');
    await screenshot('benchmark-binding-invalidated-dark.png');
  });
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  steps.push({ name: 'failure', status: 'FAIL', error: failure });
  console.error(failure);
}

const report = {
  measuredAtUtc: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform, browser: browser.version(), viewport: '1280x800' },
  baseUrl,
  homeCoreValues: { before32k: expected32kBefore, after32k: expected32kAfter },
  offline: true,
  blockedRequests,
  browserErrors,
  steps,
  status: failure || blockedRequests.length > 0 || browserErrors.length > 0 ? 'FAIL' : 'PASS',
};
await mkdir(outDir, { recursive: true });
await writeFile(resolve(outDir, 'rehearsal.json'), `${JSON.stringify(report, null, 2)}\n`);
await browser.close();
if (report.status !== 'PASS') {
  process.exitCode = 1;
}
