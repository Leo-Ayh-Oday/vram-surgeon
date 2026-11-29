import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174';
const outPath = resolve(process.argv[3] ?? 'docs/07_v2_evidence/c-a11y.json');
const routes = [
  '#/',
  '#/sandbox?scenario=8g',
  '#/diagnose?scenario=frag',
  '#/export',
  '#/benchmark',
];
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const scans = [];

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  await page.setViewportSize(viewport);
  for (const theme of ['light', 'dark']) {
    for (const route of routes) {
      await page.goto(`${baseUrl}/${route}`);
      await page.locator('main h1').waitFor();
      const currentTheme = await page.evaluate(() => document.documentElement.dataset.theme);
      if (currentTheme !== theme) {
        await page.getByRole('button', { name: currentTheme === 'light' ? '切换到暗色主题' : '切换到亮色主题' }).click();
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      await expect(page.locator('main > div')).toHaveCSS('opacity', '1');
      await page.waitForTimeout(350);
      if (route.startsWith('#/diagnose')) {
        await page.getByRole('button', { name: '填入示例报错' }).click();
        await page.getByRole('button', { name: '开始分析' }).click();
        await page.getByTestId('fragmentation-map').waitFor();
        await expect(page.locator('[aria-label="诊断结果"]')).toHaveCSS('opacity', '1');
      }
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      scans.push({
        route,
        theme,
        viewport: `${viewport.width}x${viewport.height}`,
        violations: results.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          help: violation.help,
          nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
        })),
      });
    }
  }
}

const report = {
  measuredAtUtc: new Date().toISOString(),
  environment: { browser: browser.version(), node: process.version, platform: process.platform, labData: true },
  standard: 'WCAG 2.2 A/AA via axe tags wcag2a/wcag2aa/wcag21a/wcag21aa',
  scans,
  violationCount: scans.reduce((sum, scan) => sum + scan.violations.length, 0),
  criticalOrSeriousCount: scans.reduce(
    (sum, scan) =>
      sum + scan.violations.filter((violation) => violation.impact === 'critical' || violation.impact === 'serious').length,
    0,
  ),
};
await mkdir(resolve(outPath, '..'), { recursive: true });
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ scans: scans.length, violationCount: report.violationCount, criticalOrSeriousCount: report.criticalOrSeriousCount, outPath }, null, 2));
await browser.close();
if (report.violationCount > 0 || report.criticalOrSeriousCount > 0) {
  process.exitCode = 1;
}
