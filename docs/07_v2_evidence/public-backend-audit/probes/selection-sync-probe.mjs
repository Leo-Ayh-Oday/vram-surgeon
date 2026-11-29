import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const browser = await chromium.launch({ headless: true, args: ['--enable-webgl','--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
await page.goto('https://vram-surgeon-mwp9ka0l9bk.qoder.zone/#/', { waitUntil: 'networkidle' });
const read = () => page.evaluate(() => ({
  view3d: [...document.querySelectorAll('button')].find(b=>b.textContent?.trim()==='3D 解剖')?.getAttribute('aria-pressed'),
  view2d: [...document.querySelectorAll('button')].find(b=>b.textContent?.trim()==='2D 标尺')?.getAttribute('aria-pressed'),
  formula: document.querySelector('[role="status"]')?.textContent?.replace(/\s+/g,' ').trim() ?? null,
  selectedLayers: [...document.querySelectorAll('[data-chamber-layer][aria-pressed="true"]')].map(e=>e.getAttribute('data-chamber-layer')),
  selectedSegments: [...document.querySelectorAll('[data-segment][aria-pressed="true"]')].map(e=>e.getAttribute('data-segment')),
  canvases: document.querySelectorAll('canvas[data-chamber-canvas="true"]').length,
  memoryBars: document.querySelectorAll('[data-transform-only]').length,
}));
await page.getByRole('button', { name:'3D 解剖', exact:true }).click(); await page.waitForTimeout(400);
const initial = await read();
await page.locator('[data-chamber-layer="weights"]').click(); await page.waitForTimeout(200);
const selected3d = await read();
await page.getByRole('button', { name:'2D 标尺', exact:true }).click(); await page.waitForTimeout(200);
const switched2d = await read();
await page.getByRole('button', { name:'3D 解剖', exact:true }).click(); await page.waitForTimeout(400);
const switched3d = await read();
const result = { initial, selected3d, switched2d, switched3d, finding: switched2d.formula !== null && switched2d.selectedLayers.length===0 && switched2d.selectedSegments.length===0 && switched3d.formula !== null && switched3d.selectedLayers.length===0 };
writeFileSync('docs/07_v2_evidence/public-backend-audit/frontend/selection-sync-probe.json', JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
await browser.close();
