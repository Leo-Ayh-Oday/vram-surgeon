#!/usr/bin/env node

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const VIEWPOINTS = {
  front: { width: 1280, height: 800 },
  iso: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};

function parseArgs(argv) {
  const args = { target: null, out: null, theme: 'light', viewports: ['front', 'iso', 'mobile'] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--out') args.out = argv[++index];
    else if (flag === '--theme') args.theme = argv[++index];
    else if (flag === '--viewports' || flag === '--viewpoints') args.viewports = argv[++index].split(',').map((value) => value.trim());
    else if (flag.startsWith('-')) throw new Error(`unknown flag: ${flag}`);
    else args.target = flag;
  }
  if (!args.target || !args.out) {
    throw new Error('usage: node scripts/capture-viewpoints.mjs <url> --out <dir> [--theme light|dark|both] [--viewports front,iso,mobile]');
  }
  if (!['light', 'dark', 'both'].includes(args.theme)) throw new Error(`invalid theme: ${args.theme}`);
  for (const viewpoint of args.viewports) {
    if (!VIEWPOINTS[viewpoint]) throw new Error(`invalid viewpoint: ${viewpoint}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const target = new URL(args.target);
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('target must be an http(s) URL');
  }
  const themes = args.theme === 'both' ? ['light', 'dark'] : [args.theme];
  const outDir = resolve(args.out);
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const captures = [];
  try {
    for (const theme of themes) {
      for (const viewpoint of args.viewports) {
        const viewport = VIEWPOINTS[viewpoint];
        await page.setViewportSize(viewport);
        const url = new URL(target.href);
        url.searchParams.set('viewpoint', viewpoint);
        await page.goto(url.href, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-chamber-canvas="true"]').waitFor({ state: 'visible', timeout: 20000 });
        await page.waitForFunction(() => typeof window.__collectMetrics === 'function');
        if (theme === 'dark') {
          await page.getByRole('button', { name: '切换到暗色主题' }).click();
          await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
        } else {
          await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
        }
        await page.waitForTimeout(500);
        const chamber = page.getByTestId('vram-chamber-3d');
        let file;
        if (viewpoint === 'mobile') {
          await chamber.scrollIntoViewIfNeeded();
          file = `${theme}-${viewpoint}.png`;
          await chamber.screenshot({ path: resolve(outDir, file) });
        } else {
          file = `${theme}-${viewpoint}.png`;
          await page.screenshot({ path: resolve(outDir, file) });
        }
        captures.push({
          theme,
          viewpoint,
          viewport,
          file,
          weightsTransform: await page.locator('[data-chamber-layer="weights"]').getAttribute('style'),
          materialColors: await page.evaluate(() => window.__chamberDebug?.().materialColors),
          scrollWidth: await page.evaluate(() => document.documentElement.scrollWidth),
        });
      }
    }
    for (const theme of themes) {
      const front = captures.find((capture) => capture.theme === theme && capture.viewpoint === 'front');
      const iso = captures.find((capture) => capture.theme === theme && capture.viewpoint === 'iso');
      if (front && iso && front.weightsTransform === iso.weightsTransform) {
        throw new Error(`${theme}: front and iso camera transforms are identical`);
      }
    }
    if (errors.length) throw new Error(`browser errors: ${errors.join(' | ')}`);
    const report = { url: target.href, capturedAt: new Date().toISOString(), captures, consoleErrors: 0 };
    writeFileSync(resolve(outDir, 'captures.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`capture-viewpoints FAILED: ${error.message}`);
  process.exitCode = 2;
});
