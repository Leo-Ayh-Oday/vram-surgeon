import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { loadCoreModules } from '../../../scripts/load-core.mjs';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outPath = resolve('docs/07_v2_evidence/frontend-c-r1-audit/artifacts/a01-a02-probes.json');
const { core, SCENARIOS, formatGib, close } = await loadCoreModules();
const fixture = (key, seqLen) => {
  const preset = SCENARIOS[key];
  const gpu = core.getGpuById(preset.gpuId);
  const model = core.getModelById(preset.modelId);
  if (!gpu || !model) throw new Error(`missing preset ${key}`);
  const config = { ...preset.config, seqLen };
  return { before: core.computeVramBreakdown(gpu, model, config), plan: core.solveAutoHeal(gpu, model, config) };
};
const before32k = fixture('32k', 32768).before;
const after32k = fixture('32k', 32768).plan.afterBreakdown;
const before8k = fixture('8g', 8192).before;
const after8k = fixture('8g', 8192).plan.afterBreakdown;
const custom8g = fixture('8g', 3072).before;
await close();

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
const report = { measuredAtUtc: new Date().toISOString(), transitions: [], status: 'FAIL' };

async function sampleTransition(name) {
  return page.evaluate(async (buttonName) => {
    const button = [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === buttonName);
    if (!button) throw new Error(`missing button ${buttonName}`);
    button.click();
    const frames = [];
    for (let index = 0; index < 30; index += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const card = document.querySelector('[data-home-range]');
      const badge = document.querySelector('[data-testid="home-vram-badge"]');
      const value = document.querySelector('[data-testid="home-vram-value"]');
      if (!card || !badge || !value) throw new Error('missing home readout');
      frames.push({ state: badge.getAttribute('data-state'), value: Number.parseFloat(value.textContent ?? '0'), capacity: Number(card.getAttribute('data-capacity')) });
    }
    return frames;
  }, name);
}

try {
  await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  const cases = [
    { name: '32K', expected: before32k, label: '32K-before' },
    { name: '一键瘦身后', expected: after32k, label: '32K-after' },
    { name: '8K', expected: after8k, label: '8K-after' },
    { name: '优化前', expected: before8k, label: '8K-before' },
  ];
  for (const item of cases) {
    const frames = await sampleTransition(item.name);
    const contradictions = frames.filter((frame) => frame.state === 'safe' ? frame.value > frame.capacity + 1e-9 : frame.state === 'oom' ? frame.value <= frame.capacity + 1e-9 : true);
    const expectedText = formatGib(item.expected.summary.totalReservedPeakGib);
    await expect(page.getByTestId('home-vram-value')).toHaveText(expectedText);
    report.transitions.push({ label: item.label, frames: frames.length, states: [...new Set(frames.map((frame) => frame.state))], values: [...new Set(frames.map((frame) => frame.value))], expected: expectedText, contradictionFrames: contradictions.length });
    if (contradictions.length > 0) throw new Error(`${item.label} has contradictory frames`);
  }

  await page.goto(`${baseUrl}/#/sandbox`, { waitUntil: 'networkidle' });
  await page.getByRole('slider', { name: '序列长度', exact: true }).evaluate((element) => {
    const input = element;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, '3072');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const expectedCustom = formatGib(custom8g.summary.totalReservedPeakGib);
  await expect(page.getByTestId('vram-value')).toHaveText(expectedCustom);
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.getByRole('button', { name: '32K', exact: true }).click();
  await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
  await page.getByRole('button', { name: '优化前', exact: true }).click();
  await page.getByRole('link', { name: '显存沙盘', exact: true }).click();
  await expect(page).toHaveURL(/#\/sandbox$/);
  await expect(page.getByRole('slider', { name: '序列长度', exact: true })).toHaveValue('3072');
  await expect(page.getByTestId('vram-value')).toHaveText(expectedCustom);
  report.workbenchIsolation = { seqLen: '3072', value: expectedCustom, route: '#/sandbox', passed: true };
  report.errors = errors;
  report.status = errors.length === 0 ? 'PASS' : 'FAIL';
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  report.errors = errors;
} finally {
  await mkdir(resolve(outPath, '..'), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  if (report.status !== 'PASS') process.exitCode = 1;
}
