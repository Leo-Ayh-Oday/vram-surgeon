import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { loadCoreModules } from '../../../scripts/load-core.mjs';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outDir = resolve('docs/07_v2_evidence/frontend-c-r1/artifacts/home-animation');
const { core, SCENARIOS, formatGib, close } = await loadCoreModules();
const preset = SCENARIOS['32k'];
const gpu = core.getGpuById(preset.gpuId);
const model = core.getModelById(preset.modelId);
if (!gpu || !model) {
  throw new Error('32K 首页预设缺失');
}
const config = { ...preset.config, seqLen: 32768 };
const before = core.computeVramBreakdown(gpu, model, config);
const plan = core.solveAutoHeal(gpu, model, config);
const expected = {
  before: formatGib(before.summary.totalReservedPeakGib),
  after: formatGib(plan.afterBreakdown.summary.totalReservedPeakGib),
};
await close();

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const report = { measuredAtUtc: new Date().toISOString(), expected, observations: [] };

async function sampleTransition(buttonName, expectedValue, screenshotName) {
  const frames = await page.evaluate(async (name) => {
    const button = [...document.querySelectorAll('button')].find(
      (element) => element.textContent?.trim() === name,
    );
    if (!button) {
      throw new Error(`缺少首页按钮：${name}`);
    }
    button.click();
    const samples = [];
    for (let index = 0; index < 12; index += 1) {
      await new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame()));
      const card = document.querySelector('[data-home-range]');
      const badge = document.querySelector('[data-testid="home-vram-badge"]');
      const value = document.querySelector('[data-testid="home-vram-value"]');
      if (!card || !badge || !value) {
        throw new Error('缺少首页读数元素');
      }
      samples.push({
        state: badge.getAttribute('data-state'),
        value: Number.parseFloat(value.textContent ?? '0'),
        capacity: Number(card.getAttribute('data-capacity')),
      });
    }
    return samples;
  }, buttonName);
  for (const frame of frames) {
    if (frame.state === 'safe') {
      expect(frame.value).toBeLessThanOrEqual(frame.capacity + 1e-9);
    } else {
      expect(frame.value).toBeGreaterThan(frame.capacity + 1e-9);
    }
  }
  await expect(page.getByTestId('home-vram-value')).toHaveText(expectedValue);
  await page.screenshot({ path: resolve(outDir, screenshotName) });
  report.observations.push({ buttonName, expectedValue, frames, contradictionFrames: 0 });
}

try {
  await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '切换到暗色主题' }).click();
  await sampleTransition('32K', expected.before, 'home-32k-dark-settled.png');
  await sampleTransition('一键瘦身后', expected.after, 'home-healed-dark-settled.png');
  report.status = 'PASS';
} finally {
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
}
