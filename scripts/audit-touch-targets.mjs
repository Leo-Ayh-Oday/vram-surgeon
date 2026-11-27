import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outPath = resolve(process.argv[3] ?? 'docs/07_v2_evidence/c-touch-targets.json');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const scans = [];
const routes = [
  { route: '#/', heading: '也能稳训大模型' },
  { route: '#/sandbox?scenario=8g', heading: '显存沙盘' },
  { route: '#/diagnose?scenario=frag', heading: '报错急救' },
  { route: '#/export', heading: '导出脚本' },
  { route: '#/benchmark', heading: '真机校准' },
];

async function audit(viewport, route) {
  const failures = await page.locator('button,a,select,input').evaluateAll((elements) =>
    elements
      .filter((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0 &&
          !element.hasAttribute('data-segment') &&
          (rect.width < 43.99 || rect.height < 43.99)
        );
      })
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName,
          label: (element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 80),
          width: rect.width,
          height: rect.height,
        };
      }),
  );
  scans.push({ viewport, route, failures });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  await page.setViewportSize(viewport);
  for (const { route, heading } of routes) {
    await page.goto(`${baseUrl}/${route}`);
    await expect(page.locator('main h1')).toContainText(heading);
    await expect(page.locator('main > div')).toHaveCSS('opacity', '1');
    if (route.startsWith('#/diagnose')) {
      await page.getByRole('button', { name: '填入示例报错' }).click();
      await page.getByRole('button', { name: '开始分析' }).click();
      await page.getByTestId('fragmentation-map').waitFor();
    }
    if (route.startsWith('#/sandbox') && viewport.width === 1280) {
      await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
      await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
    }
    await audit(`${viewport.width}x${viewport.height}`, route);
  }
}

const report = {
  measuredAtUtc: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform, browser: browser.version() },
  criterion: 'visible interactive targets >=44x44 CSS px; 0.01px raster-rounding tolerance; proportional data segments excluded',
  scans,
  failureCount: scans.reduce((sum, scan) => sum + scan.failures.length, 0),
};
report.status = report.failureCount === 0 ? 'PASS' : 'FAIL';
await mkdir(resolve(outPath, '..'), { recursive: true });
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ scans: scans.length, failureCount: report.failureCount, status: report.status, outPath }, null, 2));
await browser.close();
if (report.status !== 'PASS') {
  process.exitCode = 1;
}
