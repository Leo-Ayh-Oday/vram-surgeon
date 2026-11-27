import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outDir = resolve('docs/07_v2_evidence/frontend-c-audit/artifacts/home-animation');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const report = { measuredAtUtc: new Date().toISOString(), observations: [] };

try {
  await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '切换到暗色主题' }).click();
  await page.getByRole('button', { name: '32K', exact: true }).click();
  await expect(page.getByText('超出', { exact: false }).first()).toBeVisible();
  const overflowImmediate = await page.getByTestId('home-vram-value').innerText();
  await page.waitForTimeout(1800);
  const overflowSettled = await page.getByTestId('home-vram-value').innerText();
  report.observations.push({ state: '32K-before', badge: 'overflow', immediate: overflowImmediate, settled: overflowSettled });

  await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
  await expect(page.getByText('安全运行', { exact: true })).toBeVisible();
  const healedImmediate = await page.getByTestId('home-vram-value').innerText();
  await page.screenshot({ path: resolve(outDir, 'home-healed-dark-transition.png') });
  await page.waitForTimeout(1800);
  const healedSettled = await page.getByTestId('home-vram-value').innerText();
  await page.screenshot({ path: resolve(outDir, 'home-healed-dark-settled.png') });
  report.observations.push({ state: '32K-after', badge: 'safe', immediate: healedImmediate, settled: healedSettled });
  report.transientContradiction = Number.parseFloat(healedImmediate) > 16 && Number.parseFloat(healedSettled) <= 16;
  report.status = report.transientContradiction ? 'OBSERVED' : 'NOT_OBSERVED';
} finally {
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
}
