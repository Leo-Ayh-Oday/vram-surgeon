import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { firefox } from '@playwright/test';

const outPath = resolve('docs/07_v2_evidence/frontend-c-r1-audit/artifacts/firefox-webgl.json');
const browser = await firefox.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
await page.goto('http://127.0.0.1:4174/#/', { waitUntil: 'networkidle' });
const webgl = await page.evaluate(() => {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2');
  if (!context) return { available: false };
  const extension = context.getExtension('WEBGL_debug_renderer_info');
  return {
    available: true,
    renderer: extension ? context.getParameter(extension.UNMASKED_RENDERER_WEBGL) : context.getParameter(context.RENDERER),
  };
});
const fallback2D = await page.getByRole('button', { name: '2D 标尺', exact: true }).getAttribute('aria-pressed');
const report = {
  measuredAtUtc: new Date().toISOString(),
  browser: browser.version(),
  webgl,
  home2DPressed: fallback2D,
  errors,
  status: webgl.available ? 'AVAILABLE' : 'PENDING',
  note: webgl.available ? 'Firefox WebGL2 available; metrics still require a dedicated run.' : 'Firefox real WebGL remains environment-PENDING; only 2D fallback was exercised.',
};
await mkdir(resolve(outPath, '..'), { recursive: true });
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
await browser.close();
