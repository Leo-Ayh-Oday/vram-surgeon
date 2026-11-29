import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outPath = process.argv[3] ?? 'docs/07_v2_evidence/pba-frontend-r1/probes/regression.json';
const browser = await chromium.launch({
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

const readHome = () => page.evaluate(() => ({
  view3d: [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === '3D 解剖')?.getAttribute('aria-pressed'),
  view2d: [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === '2D 标尺')?.getAttribute('aria-pressed'),
  formula: document.querySelector('[role="status"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
  selectedLayers: [...document.querySelectorAll('[data-chamber-layer][aria-pressed="true"]')].map((element) => element.getAttribute('data-chamber-layer')),
  selectedSegments: [...document.querySelectorAll('[data-segment][aria-pressed="true"]')].map((element) => element.getAttribute('data-segment')),
  canvases: document.querySelectorAll('canvas[data-chamber-canvas="true"]').length,
  memoryBars: document.querySelectorAll('[data-transform-only]').length,
  theme: document.documentElement.dataset.theme,
  overflow: document.documentElement.scrollWidth > window.innerWidth,
}));

const readSandbox = () => page.evaluate(() => ({
  url: location.href,
  scenario: document.querySelector('[role="combobox"][aria-label="场景"]')?.textContent?.trim(),
  gpu: document.querySelector('[role="combobox"][aria-label="显卡"]')?.textContent?.trim(),
  model: document.querySelector('[role="combobox"][aria-label="模型"]')?.textContent?.trim(),
  vram: document.querySelector('[data-testid="vram-value"]')?.textContent?.trim(),
}));

const result = { baseUrl, measuredAtUtc: new Date().toISOString(), selection: {}, scenario: {} };
try {
  await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  await expect(page.getByTestId('vram-chamber-3d')).toBeVisible();
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(1);
  result.selection.initial = await readHome();
  await page.locator('[data-chamber-layer="weights"]').click();
  result.selection.selected3d = await readHome();
  await page.getByRole('button', { name: '2D 标尺', exact: true }).click();
  result.selection.switched2d = await readHome();
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  await expect(page.locator('[data-chamber-layer="weights"]')).toHaveAttribute('aria-pressed', 'true');
  result.selection.switched3d = await readHome();

  for (let index = 0; index < 20; index += 1) {
    await page.getByRole('button', { name: '2D 标尺', exact: true }).click();
    await expect(page.locator('[data-segment="weights"]')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
    await expect(page.locator('[data-chamber-layer="weights"]')).toHaveAttribute('aria-pressed', 'true');
  }
  result.selection.after20RoundTrips = await readHome();
  await page.getByRole('button', { name: '切换到暗色主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  result.selection.darkTheme = await readHome();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute('aria-pressed', 'true');
  result.selection.mobile = await readHome();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  await expect(page.locator('[data-chamber-layer="weights"]')).toHaveAttribute('aria-pressed', 'true');
  result.selection.reducedMotion = await readHome();

  assert.deepEqual(result.selection.switched2d.selectedSegments, ['weights']);
  assert.deepEqual(result.selection.switched3d.selectedLayers, ['weights']);
  assert.equal(result.selection.after20RoundTrips.canvases, 1);
  assert.deepEqual(result.selection.darkTheme.selectedLayers, ['weights']);
  assert.deepEqual(result.selection.mobile.selectedSegments, ['weights']);
  assert.deepEqual(result.selection.reducedMotion.selectedLayers, ['weights']);
  assert.equal(Object.values(result.selection).some((state) => state.overflow), false);

  await page.goto(`${baseUrl}/#/sandbox?scenario=32k`, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('vram-value')).toHaveText('197');
  result.scenario.deepLinkBefore = await readSandbox();
  await page.getByRole('combobox', { name: '场景', exact: true }).click();
  await page.getByRole('option', { name: '8G 爆显存抢救', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '场景', exact: true })).toContainText('8G 爆显存抢救');
  await expect(page.getByTestId('vram-value')).toHaveText('11.03');
  result.scenario.deepLinkAfterClick8g = await readSandbox();
  await page.getByRole('combobox', { name: '场景', exact: true }).click();
  await page.getByRole('option', { name: '碎片假性 OOM', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '场景', exact: true })).toContainText('碎片假性 OOM');
  await expect(page.getByTestId('vram-value')).toHaveText('11.03');
  result.scenario.deepLinkAfterClickFrag = await readSandbox();
  await page.goto(`${baseUrl}/#/sandbox`, { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByTestId('vram-value')).toHaveText('11.03');
  result.scenario.plainBefore = await readSandbox();
  await page.getByRole('combobox', { name: '场景', exact: true }).click();
  await page.getByRole('option', { name: '32K 长文本崩溃', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '场景', exact: true })).toContainText('32K 长文本崩溃');
  await expect(page.getByTestId('vram-value')).toHaveText('197');
  result.scenario.plainAfterClick32k = await readSandbox();
  await page.goto(`${baseUrl}/#/sandbox?scenario=32k`, { waitUntil: 'networkidle' });
  const trigger = page.getByRole('combobox', { name: '场景', exact: true });
  await page.mouse.move(0, 0);
  await trigger.focus();
  await trigger.press('ArrowDown');
  await expect(page.getByRole('option', { name: '碎片假性 OOM', exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );
  await trigger.press('Enter');
  await expect(trigger).toContainText('碎片假性 OOM');
  await expect(page.getByTestId('vram-value')).toHaveText('11.03');
  result.scenario.deepLinkAfterKeyboard = await readSandbox();

  assert.match(result.scenario.deepLinkAfterClick8g.url, /scenario=8g$/);
  assert.match(result.scenario.deepLinkAfterClickFrag.url, /scenario=frag$/);
  assert.match(result.scenario.plainAfterClick32k.url, /scenario=32k$/);
  assert.match(result.scenario.deepLinkAfterKeyboard.url, /scenario=frag$/);
  assert.equal(result.scenario.deepLinkAfterClick8g.vram, '11.03');
  assert.equal(result.scenario.deepLinkAfterClickFrag.vram, '11.03');
  assert.equal(result.scenario.plainAfterClick32k.vram, '197');
  assert.deepEqual(pageErrors, []);
  result.passed = true;
  result.status = 'FIXED-PENDING-REVIEW';
} finally {
  result.pageErrors = pageErrors;
  writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
}
