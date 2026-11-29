import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const base = 'https://vram-surgeon-mwp9ka0l9bk.qoder.zone';
const out = path.resolve('docs/07_v2_evidence/public-backend-audit/frontend');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
const all = { startedAt: new Date().toISOString(), base, routes: [], matrix: [], rapid: [], routesReenter: [], webglUnavailable: null, sandbox: {}, dropdowns: {}, network: [], errors: [], warnings: [] };
const recordNetwork = (page, label) => {
  page.on('request', request => all.network.push({ label, method: request.method(), url: request.url(), resourceType: request.resourceType() }));
  page.on('requestfailed', request => all.errors.push({ label, kind: 'requestfailed', url: request.url(), error: request.failure()?.errorText }));
  page.on('console', message => {
    if (message.type() === 'error') all.errors.push({ label, kind: 'console', text: message.text(), location: message.location() });
    if (message.type() === 'warning') all.warnings.push({ label, kind: 'console', text: message.text() });
  });
  page.on('pageerror', error => all.errors.push({ label, kind: 'pageerror', text: error.message, stack: error.stack }));
  page.on('response', response => {
    if (response.status() >= 400) all.errors.push({ label, kind: 'http', status: response.status(), url: response.url() });
  });
};
async function context(viewport, reducedMotion = 'no-preference', video = false) {
  const c = await browser.newContext({ viewport, reducedMotion, colorScheme: 'light', recordVideo: video ? { dir: path.join(out, 'video') } : undefined });
  return c;
}
async function state(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const e = document.querySelector(selector);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const pressed = (name) => [...document.querySelectorAll('button')].find(e => e.textContent?.replace(/\s+/g, ' ').trim() === name)?.getAttribute('aria-pressed') ?? null;
    const canvas = document.querySelector('canvas[data-chamber-canvas="true"]');
    return {
      url: location.href,
      theme: document.documentElement.dataset.theme,
      pressed3d: pressed('3D 解剖'), pressed2d: pressed('2D 标尺'),
      value: document.querySelector('[data-testid="home-vram-value"]')?.textContent,
      badge: document.querySelector('[data-testid="home-vram-badge"]')?.getAttribute('data-state'),
      range: document.querySelector('[data-home-range]')?.getAttribute('data-home-range'),
      canvases: document.querySelectorAll('canvas[data-chamber-canvas="true"]').length,
      canvasesAll: document.querySelectorAll('canvas').length,
      memoryBars: document.querySelectorAll('[data-transform-only]').length,
      chamber: document.querySelectorAll('[data-testid="vram-chamber-3d"]').length,
      formula: document.querySelector('[role="status"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      debug: typeof window.__chamberDebug === 'function' ? window.__chamberDebug() : null,
      overflow: document.documentElement.scrollWidth - innerWidth,
      visual: box('[data-testid="home-visual"]'), valueBox: box('[data-testid="home-vram-value"]'),
      canvasBox: canvas ? box('canvas[data-chamber-canvas="true"]') : null,
      canvasBuffer: canvas ? { width: canvas.width, height: canvas.height } : null,
      labels: [...document.querySelectorAll('[data-chamber-layer]')].map(e => ({ key: e.getAttribute('data-chamber-layer'), text: e.textContent?.replace(/\s+/g, ' ').trim(), pressed: e.getAttribute('aria-pressed'), box: (() => { const r = e.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height }; })() })),
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
}
async function waitStable(page, ms = 450) { await page.waitForTimeout(ms); }
async function clickButton(page, name) {
  await page.getByRole('button', { name, exact: true }).click();
}
async function setTheme(page, theme) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current !== theme) await page.getByRole('button', { name: theme === 'dark' ? '切换到暗色主题' : '切换到亮色主题', exact: true }).click();
  await page.waitForTimeout(220);
}
async function shot(page, name) {
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: false });
}

// Five-route black-box desktop/mobile checks.
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  const c = await context(viewport);
  const p = await c.newPage();
  recordNetwork(p, `routes-${viewport.width}`);
  for (const route of ['/', '/#/sandbox', '/#/diagnose', '/#/export', '/#/benchmark']) {
    await p.goto(base + route, { waitUntil: 'networkidle' });
    await waitStable(p, 300);
    const data = await p.evaluate(() => ({
      title: document.title, h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim(),
      main: !!document.querySelector('main'), navCurrent: document.querySelector('nav a[aria-current="page"]')?.textContent?.trim(),
      overflow: document.documentElement.scrollWidth - innerWidth, scrollWidth: document.documentElement.scrollWidth, innerWidth,
      login: /登录|sign in|log in/i.test(document.body.innerText), bodyText: document.body.innerText.slice(0, 1200),
    }));
    all.routes.push({ viewport, route, ...data, screenshot: `route-${viewport.width}-${route.replace(/[^a-z0-9]+/gi, '-')}.png` });
    await shot(p, `route-${viewport.width}-${route.replace(/[^a-z0-9]+/gi, '-')}`);
  }
  await c.close();
}

// Home matrix: 2 viewports x 2 themes x 2 motion x 3 ranges x before/after, both views.
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const c = await context(viewport, reducedMotion);
    const p = await c.newPage();
    const label = `matrix-${viewport.width}-${reducedMotion}`;
    recordNetwork(p, label);
    await p.goto(base + '/#/', { waitUntil: 'networkidle' });
    for (const theme of ['light', 'dark']) {
      await setTheme(p, theme);
      for (const range of ['2K', '8K', '32K']) {
        await clickButton(p, range);
        for (const mode of ['优化前', '一键瘦身后']) {
          await clickButton(p, mode);
          for (const view of ['2d', '3d']) {
            await clickButton(p, view === '3d' ? '3D 解剖' : '2D 标尺');
            await waitStable(p, reducedMotion === 'reduce' ? 120 : 500);
            const s = await state(p);
            const entry = { viewport, reducedMotion, theme, range, mode, view, ...s };
            entry.pass = s.pressed3d === String(view === '3d') && s.pressed2d === String(view === '2d') && s.overflow <= 1 && (view === '3d' ? (s.canvases === 1 || (s.pressed3d === 'false' && s.memoryBars === 1)) : (s.canvases === 0 && s.memoryBars === 1));
            all.matrix.push(entry);
            if (viewport.width === 1280 && reducedMotion === 'no-preference' && range === '32K' && mode === '一键瘦身后') await shot(p, `home-${theme}-${view}-32k-after`);
            if (viewport.width === 390 && reducedMotion === 'reduce' && theme === 'dark' && range === '32K' && mode === '优化前' && view === '2d') await shot(p, 'home-mobile-reduced-dark-32k-before-2d');
          }
        }
      }
    }
    await c.close();
  }
}

// Rapid switching with video and per-frame lifecycle sampling.
{
  const c = await context({ width: 1280, height: 800 }, 'no-preference', true);
  const p = await c.newPage();
  recordNetwork(p, 'rapid');
  await p.goto(base + '/#/', { waitUntil: 'networkidle' });
  await clickButton(p, '32K');
  await clickButton(p, '3D 解剖');
  await waitStable(p, 700);
  const samples = [];
  for (let cycle = 0; cycle < 20; cycle += 1) {
    for (const name of ['2D 标尺', '3D 解剖']) {
      await clickButton(p, name);
      for (const delay of [0, 16, 80, 300]) {
        if (delay) await p.waitForTimeout(delay);
        samples.push({ cycle, action: name, delay, ...(await state(p)) });
      }
    }
  }
  const final = await state(p);
  const video = p.video();
  await c.close();
  all.rapid = { cycles: 20, samples, final, video: video ? path.basename(await video.path()) : null };
}

// Route leave/return and selected-layer state synchronization.
{
  const c = await context({ width: 1280, height: 800 });
  const p = await c.newPage();
  recordNetwork(p, 'reenter');
  await p.goto(base + '/#/', { waitUntil: 'networkidle' });
  await clickButton(p, '3D 解剖'); await waitStable(p, 600);
  const before = await state(p);
  await p.locator('[data-chamber-layer="weights"]').click();
  const selected3d = await state(p);
  await clickButton(p, '2D 标尺'); await waitStable(p, 300);
  const selected2d = await state(p);
  await clickButton(p, '3D 解剖'); await waitStable(p, 600);
  const selected3dAgain = await state(p);
  await p.getByRole('link', { name: '显存沙盘', exact: true }).click(); await waitStable(p, 600);
  const sandbox = await p.evaluate(() => ({ canvases: document.querySelectorAll('canvas[data-chamber-canvas="true"]').length, debug: typeof window.__chamberDebug, chamber: document.querySelectorAll('[data-testid="vram-chamber-3d"]').length }));
  await p.getByRole('link', { name: '首页', exact: true }).click(); await waitStable(p, 700);
  const returned = await state(p);
  all.routesReenter = { before, selected3d, selected2d, selected3dAgain, sandbox, returned };
  await c.close();
}

// WebGL2 unavailable must fall back to MemoryBar and switch state to 2D.
{
  const c = await context({ width: 1280, height: 800 });
  await c.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
      return original.call(this, type, ...args);
    };
  });
  const p = await c.newPage();
  recordNetwork(p, 'webgl-unavailable');
  await p.goto(base + '/#/', { waitUntil: 'networkidle' });
  await clickButton(p, '3D 解剖'); await waitStable(p, 500);
  all.webglUnavailable = await state(p);
  await shot(p, 'webgl-unavailable-fallback');
  await c.close();
}

// Sandbox heal pause/step/restore plus switching during playback.
{
  const c = await context({ width: 1280, height: 800 });
  const p = await c.newPage();
  recordNetwork(p, 'sandbox-heal');
  await p.goto(base + '/#/sandbox?scenario=32k', { waitUntil: 'networkidle' });
  const read = () => p.evaluate(() => {
    const r = document.querySelector('[data-testid="vram-readout"]');
    return { status: r?.getAttribute('data-heal-status'), step: r?.getAttribute('data-heal-step'), value: document.querySelector('[data-testid="vram-value"]')?.textContent, canvases: document.querySelectorAll('canvas[data-chamber-canvas="true"]').length, overflow: document.documentElement.scrollWidth-innerWidth };
  });
  await p.getByTestId('heal-button').click(); await p.waitForTimeout(350);
  const playing = await read();
  await clickButton(p, '3D 解剖'); await p.waitForTimeout(250); const playing3d = await read();
  await clickButton(p, '2D 标尺'); await p.waitForTimeout(250); const playing2d = await read();
  await p.getByTestId('pause-heal-button').click(); const paused = await read();
  await p.waitForTimeout(1100); const pausedLater = await read();
  await p.getByTestId('step-heal-button').click(); const stepped = await read();
  await p.getByTestId('resume-heal-button').click(); await p.waitForTimeout(300); const resumed = await read();
  await p.getByTestId('stop-heal-button').click(); const restored = await read();
  await clickButton(p, '3D 解剖'); await waitStable(p, 500);
  await clickButton(p, '拆解视图'); await waitStable(p, 500); const exploded = await state(p);
  all.sandbox = { playing, playing3d, playing2d, paused, pausedLater, stepped, resumed, restored, exploded };
  await shot(p, 'sandbox-heal-controls');
  await c.close();
}

// Unified dropdown behavior and option/source inventory.
{
  const c = await context({ width: 1280, height: 800 });
  const p = await c.newPage();
  recordNetwork(p, 'dropdowns');
  await p.goto(base + '/#/sandbox?scenario=32k', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: '更多高级设置', exact: true }).click();
  const items = [];
  for (const label of ['场景', '显卡', '模型', '优化器']) {
    const trigger = p.getByRole('combobox', { name: label, exact: true });
    const initial = (await trigger.innerText()).trim();
    await trigger.click(); await p.waitForTimeout(250);
    const listbox = p.getByRole('listbox', { name: label, exact: true });
    const options = await listbox.getByRole('option').allInnerTexts();
    const selected = await listbox.getByRole('option', { selected: true }).allInnerTexts();
    const expandedOpen = await trigger.getAttribute('aria-expanded');
    await p.keyboard.press('Escape'); await p.waitForTimeout(250);
    const expandedClosed = await trigger.getAttribute('aria-expanded');
    await trigger.focus(); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(250);
    const afterKeyboard = (await trigger.innerText()).trim();
    await trigger.click(); await p.waitForTimeout(200);
    await p.getByRole('heading', { name: '显存沙盘', exact: true }).click(); await p.waitForTimeout(250);
    const expandedOutside = await trigger.getAttribute('aria-expanded');
    items.push({ label, initial, options, selected, expandedOpen, expandedClosed, afterKeyboard, expandedOutside });
  }
  all.dropdowns = items;
  await c.close();
}

// Diagnose, export, benchmark journey.
{
  const c = await context({ width: 1280, height: 800 });
  const p = await c.newPage();
  recordNetwork(p, 'journeys');
  await p.goto(base + '/#/diagnose?scenario=frag', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: '填入示例报错' }).click();
  await p.getByRole('button', { name: '开始分析', exact: true }).click(); await waitStable(p, 400);
  const diagnose = await p.evaluate(() => ({ heading: document.querySelector('h1')?.textContent, text: document.body.innerText.slice(0,1800), map: !!document.querySelector('[data-testid="fragmentation-map"]'), repairLink: !!document.querySelector('a[href="#/sandbox?scenario=frag"]') }));
  await shot(p, 'diagnose-fragmentation');
  await p.getByRole('link', { name: '导出脚本', exact: true }).click(); await waitStable(p, 500);
  const formats = await p.getByRole('group', { name: '导出格式' }).getByRole('button').allInnerTexts();
  const code = (await p.locator('pre code').first().innerText()).slice(0, 1200);
  await shot(p, 'export-formats');
  await p.getByRole('link', { name: '真机校准', exact: true }).click(); await waitStable(p, 400);
  const benchmarkBefore = await p.locator('[data-pairing-status]').getAttribute('data-pairing-status');
  await p.getByRole('button', { name: '这份遥测来自当前沙盘配置', exact: true }).click();
  const benchmarkAfter = await p.locator('[data-pairing-status]').getAttribute('data-pairing-status');
  const benchmarkText = (await p.locator('main').innerText()).slice(0,1800);
  await shot(p, 'benchmark-mock-paired');
  all.sandbox.journeys = { diagnose, formats, code, benchmarkBefore, benchmarkAfter, benchmarkText };
  await c.close();
}

all.finishedAt = new Date().toISOString();
all.summary = {
  routes: all.routes.length,
  matrixStates: all.matrix.length,
  matrixFailures: all.matrix.filter(x => !x.pass).length,
  rapidSamples: all.rapid.samples.length,
  errorCount: all.errors.length,
  warningCount: all.warnings.length,
  externalRequests: all.network.filter(x => new URL(x.url).origin !== base).map(x => x.url),
  backendRequests: all.network.filter(x => /4178|\/v1\/|EventSource|events/.test(x.url)).map(x => x.url),
};
writeFileSync(path.join(out, 'results.json'), JSON.stringify(all, null, 2));
writeFileSync(path.join(out, 'summary.json'), JSON.stringify(all.summary, null, 2));
console.log(JSON.stringify(all.summary, null, 2));
await browser.close();
