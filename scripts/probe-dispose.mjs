#!/usr/bin/env node

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';

function parseArgs(argv) {
  const args = { target: null, out: null };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--out') args.out = argv[++index];
    else if (argv[index].startsWith('-')) throw new Error(`unknown flag: ${argv[index]}`);
    else args.target = argv[index];
  }
  if (!args.target || !args.out) {
    throw new Error('usage: node scripts/probe-dispose.mjs <url> --out <file.json>');
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const target = new URL(args.target);
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('target must be an http(s) URL');
  }
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  try {
    await page.goto(target.href, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-chamber-canvas="true"]').waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForFunction(() => typeof window.__chamberInstallDisposeProbe === 'function');
    await page.evaluate(() => window.__chamberInstallDisposeProbe?.());
    await page.evaluate(() => {
      window.location.hash = '#/';
    });
    await page.waitForFunction(
      () =>
        typeof window.__collectMetrics === 'undefined' &&
        typeof window.__chamberDebug === 'undefined' &&
        document.querySelectorAll('[data-chamber-canvas]').length === 0,
    );
    const calls = await page.evaluate(() => window.__chamberDisposeCalls ?? null);
    const passed =
      calls !== null &&
      calls.floorGridGeometry > 0 &&
      calls.geometry > 0 &&
      calls.material > 0 &&
      calls.controls > 0 &&
      calls.renderer > 0 &&
      calls.ownedTextureCount === 0 &&
      errors.length === 0;
    const report = { url: target.href, measuredAt: new Date().toISOString(), calls, errors, passed };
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
  console.error(`probe-dispose FAILED: ${error.message}`);
  process.exitCode = 2;
});
