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
const backendGpu = core.GPU_PRESETS[0];
const backendModel = core.MODEL_PRESETS[0];
if (!backendGpu || !backendModel) throw new Error('Frozen backend analysis presets missing');
const backendAnalysis = {
  gpu: backendGpu,
  model: backendModel,
  config: {
    mode: 'qlora_4bit', batchSize: 1, seqLen: 1024, gradAccumSteps: 4,
    loraRank: 16, loraAlpha: 32, loraTargetModules: ['q_proj', 'k_proj', 'v_proj', 'o_proj'],
    optimizer: 'paged_adamw_8bit', gradCheckpointing: true, flashAttention2: true,
    fusedCrossEntropy: true, osEnv: 'linux_headless', expandableSegments: true, dynamicPadding: false,
  },
};
await close();

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const backendUrl = process.argv[3] ?? 'http://127.0.0.1:4178';
const backendToken = process.argv[4] ?? process.env.VRAM_SURGEON_TOKEN;
if (!backendToken) throw new Error('Pass VRAM_SURGEON_TOKEN or the fourth argument.');
const outDir = resolve(process.argv[5] ?? 'docs/07_v2_evidence/joint-release/artifacts/rehearsal-90s');
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const blockedRequests = [];
const backendRequests = [];
const browserErrors = [];
const steps = [];
const startedAt = performance.now();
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

async function step(name, targetSeconds, action) {
  const targetMs = targetSeconds * 1000;
  const waitMs = targetMs - (performance.now() - startedAt);
  if (waitMs > 0) await page.waitForTimeout(waitMs);
  const stepStartedAt = performance.now();
  await action();
  const entry = { name, status: 'PASS', startsAtMs: Math.round(stepStartedAt - startedAt), durationMs: Math.round(performance.now() - stepStartedAt) };
  steps.push(entry);
  console.log(`PASS ${name} at=${entry.startsAtMs}ms duration=${entry.durationMs}ms`);
}

async function backendRequest(path, options = {}, expected = 200) {
  const response = await fetch(`${backendUrl}${path}`, options);
  const body = await response.json();
  backendRequests.push({ path, status: response.status, ok: response.status === expected });
  if (response.status !== expected) throw new Error(`${path}: expected ${expected}, received ${response.status}`);
  return body;
}

const authHeaders = { authorization: `Bearer ${backendToken}`, 'content-type': 'application/json', origin: new URL(baseUrl).origin };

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
  await step('joint backend health OpenAPI token CORS analysis and offline semantics', 0, async () => {
    const health = await backendRequest('/health');
    if (health.data.coreVersion !== '1.1.3') throw new Error('Unexpected core version');
    const openapi = await backendRequest('/v1/openapi.json');
    if (openapi.openapi !== '3.1.0' || Object.keys(openapi.paths).length !== 18) throw new Error('OpenAPI 3.1 / 18 paths mismatch');
    await backendRequest('/v1/analyze', { method: 'POST', headers: { authorization: 'Bearer invalid-token', 'content-type': 'application/json' }, body: JSON.stringify(backendAnalysis) }, 401);
    await backendRequest('/v1/analyze', { method: 'POST', headers: { ...authHeaders, origin: 'https://untrusted.invalid' }, body: JSON.stringify(backendAnalysis) }, 403);
    const analysis = await backendRequest('/v1/analyze', { method: 'POST', headers: authHeaders, body: JSON.stringify(backendAnalysis) });
    if (!analysis.data.breakdown || !analysis.data.previewPlan) throw new Error('Core analysis response missing');
    await backendRequest('/v1/models/parse', { method: 'POST', headers: authHeaders, body: JSON.stringify({ mode: 'huggingface', repoId: 'Qwen/Qwen2.5-7B-Instruct', allowNetwork: true }) }, 403);
    await backendRequest('/v1/telemetry/probe', { method: 'POST', headers: authHeaders, body: JSON.stringify({ model: backendModel, config: backendAnalysis.config, expectedGpuId: backendGpu.id }) }, 503);
  });

  await step('home 32K overflow and local heal preview', 7, async () => {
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

  await step('sandbox 3D exploded view and formula drawer', 20, async () => {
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

  await step('slider, heal pause, single step, and restore', 32, async () => {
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

  await step('fragmentation diagnosis and repair handoff', 44, async () => {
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
  await step('four export artifacts and owned YAML round trip', 58, async () => {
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

  await step('MOCK telemetry pairing and configuration invalidation', 72, async () => {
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

  await step('joint final health and persistent offline boundary', 85, async () => {
    const health = await backendRequest('/health');
    if (health.data.mode !== 'local') throw new Error('Backend is not local-only');
    await expect.poll(() => backendRequests.every((entry) => entry.ok)).toBe(true);
  });
  const remainingMs = 90_000 - (performance.now() - startedAt);
  if (remainingMs > 0) await page.waitForTimeout(remainingMs);
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  steps.push({ name: 'failure', status: 'FAIL', error: failure });
  console.error(failure);
}

const report = {
  measuredAtUtc: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform, browser: browser.version(), viewport: '1280x800' },
  baseUrl,
  backendUrl,
  durationMs: Math.round(performance.now() - startedAt),
  targetDurationMs: 90_000,
  homeCoreValues: { before32k: expected32kBefore, after32k: expected32kAfter },
  offline: true,
  realGpuTraining: 'PENDING',
  blockedRequests,
  backendRequests,
  backendExternalRequests: backendRequests.filter((entry) => new URL(`${backendUrl}${entry.path}`).hostname !== '127.0.0.1' && new URL(`${backendUrl}${entry.path}`).hostname !== 'localhost'),
  browserErrors,
  steps,
  status: failure || blockedRequests.length > 0 || browserErrors.length > 0 || backendRequests.some((entry) => !entry.ok) ? 'FAIL' : 'PASS',
};
await mkdir(outDir, { recursive: true });
await writeFile(resolve(outDir, 'rehearsal.json'), `${JSON.stringify(report, null, 2)}\n`);
await browser.close();
if (report.status !== 'PASS') {
  process.exitCode = 1;
}
