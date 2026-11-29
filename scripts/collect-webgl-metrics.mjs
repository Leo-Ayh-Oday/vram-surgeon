#!/usr/bin/env node

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';

function parseArgs(argv) {
  const args = { target: null, out: null, waitMs: 6000, timeoutMs: 20000, size: '1280x800' };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--out') args.out = argv[++index];
    else if (flag === '--wait-ms') args.waitMs = Number(argv[++index]);
    else if (flag === '--timeout-ms') args.timeoutMs = Number(argv[++index]);
    else if (flag === '--size') args.size = argv[++index];
    else if (flag.startsWith('-')) throw new Error(`unknown flag: ${flag}`);
    else args.target = flag;
  }
  if (!args.target || !args.out) {
    throw new Error('usage: node scripts/collect-webgl-metrics.mjs <url> --out <dir> [--wait-ms 6000] [--timeout-ms 20000] [--size 1280x800]');
  }
  const [width, height] = args.size.split('x').map(Number);
  if (!width || !height) throw new Error(`invalid size: ${args.size}`);
  return { ...args, width, height };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = new URL(args.target);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('target must be an http(s) URL');
  }
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: args.width, height: args.height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  try {
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.__collectMetrics === 'function', null, {
      timeout: args.waitMs + 8000,
    });
    const chamber = page.getByTestId('vram-chamber-3d');
    if (await chamber.count()) await chamber.scrollIntoViewIfNeeded();
    let timer;
    const metrics = await Promise.race([
      page.evaluate(() => window.__collectMetrics?.()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('metrics script timed out')), args.timeoutMs);
      }),
    ]);
    clearTimeout(timer);
    if (!metrics) throw new Error('metrics hook returned no data');
    const thresholds = {
      fpsMedianMin: 55,
      drawCallsPeakMax: 60,
      trianglesPeakMax: 30000,
      consoleErrorsMax: 0,
      idleRafStartsMax: 0,
    };
    const passed =
      metrics.fpsMedian >= thresholds.fpsMedianMin &&
      metrics.drawCallsPeak <= thresholds.drawCallsPeakMax &&
      metrics.trianglesPeak <= thresholds.trianglesPeakMax &&
      metrics.consoleErrors === 0 &&
      metrics.idleRafStarts === 0 &&
      errors.length === 0;
    const report = {
      url: url.href,
      measuredAt: new Date().toISOString(),
      browser: 'chromium-headless',
      viewport: args.size,
      metrics,
      thresholds,
      passed,
      consoleErrors: errors.length,
      consoleErrorSamples: errors.slice(0, 5),
    };
    const outPath = resolve(args.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!passed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`collect-webgl-metrics FAILED: ${error.message}`);
  process.exitCode = 2;
});
