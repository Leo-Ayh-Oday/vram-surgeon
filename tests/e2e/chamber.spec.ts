import { expect, test, type Page } from '@playwright/test';

const LAYER_LABELS = {
  sysfrag: '系统与碎片',
  weights: '模型权重',
  gradopt: '梯度与优化器',
  activations: '激活值',
  logits: '输出层词表峰值',
} as const;

type LayerKey = keyof typeof LAYER_LABELS;

type ChamberDebug = {
  materialColors: Record<LayerKey, string>;
  resources: { geometries: number; textures: number };
  floorGridGeometryRegistered: boolean;
  disposed: boolean;
  sampling: boolean;
  offscreen: boolean;
};

type ChamberWindow = Window & {
  __chamberDebug?: () => ChamberDebug;
  __collectMetrics?: (timeoutMs?: number) => Promise<{
    fpsMedian: number;
    drawCallsPeak: number;
    trianglesPeak: number;
    consoleErrors: number;
    idleRafStarts: number;
    reducedMotion: boolean;
  }>;
};

async function readChamberDebug(page: Page): Promise<ChamberDebug | null> {
  return page.evaluate(() => (window as ChamberWindow).__chamberDebug?.() ?? null);
}

async function webgl2Available(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    if (!context) {
      return false;
    }
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  });
}

async function openChamber(page: Page, viewpoint: 'front' | 'iso' | 'mobile' = 'iso') {
  await page.goto(`/?viewpoint=${viewpoint}#/sandbox?scenario=32k`);
  const available = await webgl2Available(page);
  if (available) {
    await expect(page.getByTestId('vram-chamber-3d')).toBeVisible();
    await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => typeof window.__collectMetrics))
      .toBe('function');
  } else {
    await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-transform-only]')).toBeVisible();
    await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__collectMetrics)).toBeUndefined();
  }
  return available;
}

test('3D is lazy, keeps MemoryBar as Suspense fallback, and defaults to 2D', async ({ page }) => {
  const chamberRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('VramChamber3D') || request.url().includes('three')) {
      chamberRequests.push(request.url());
    }
  });
  await page.goto('/#/sandbox?scenario=32k');
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-transform-only]')).toBeVisible();
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  expect(chamberRequests).toEqual([]);
  const available = await webgl2Available(page);

  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/*VramChamber3D*', async (route) => {
    await gate;
    await route.continue();
  });
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  await expect(page.locator('[data-transform-only]')).toBeVisible();
  await expect(page.getByTestId('vram-readout')).toBeVisible();
  release();
  if (available) {
    await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
    expect(chamberRequests.length).toBeGreaterThan(0);
  } else {
    await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-transform-only]')).toBeVisible();
    expect(chamberRequests).toEqual([]);
  }
});

test('five chamber layers are keyboard operable and share the formula drawer', async ({ page }) => {
  const available = await openChamber(page);
  for (const key of Object.keys(LAYER_LABELS) as LayerKey[]) {
    const layer = available
      ? page.locator(`[data-chamber-layer="${key}"]`)
      : page.locator('button').filter({ hasText: LAYER_LABELS[key] }).first();
    await layer.focus();
    await expect(layer).toBeFocused();
    await layer.press('Enter');
    if (available) {
      await expect(layer).toHaveAttribute('aria-pressed', 'true');
    }
    const dialog = page.getByRole('dialog', { name: '公式与优化明细' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(LAYER_LABELS[key]);
    await expect(dialog.locator('p').last()).not.toBeEmpty();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    if (available) {
      await expect(layer).toHaveAttribute('aria-pressed', 'false');
    }
  }
  if (available) {
    await page.getByRole('button', { name: '拆解视图', exact: true }).click();
    await expect(page.getByRole('button', { name: '拆解视图', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: '重置视角', exact: true }).click();
    await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
  }
});

test('front, iso and mobile viewpoints change the real camera and preserve hash routing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const available = await openChamber(page, 'front');
  if (available) {
    const frontTransform = await page.locator('[data-chamber-layer="weights"]').getAttribute('style');
    await openChamber(page, 'iso');
    const isoTransform = await page.locator('[data-chamber-layer="weights"]').getAttribute('style');
    expect(isoTransform).not.toBe(frontTransform);
  } else {
    await openChamber(page, 'iso');
  }
  expect(page.url()).toContain('#/sandbox?scenario=32k');

  await page.setViewportSize({ width: 390, height: 844 });
  await openChamber(page, 'mobile');
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  if (available) {
    await expect(page.locator('[data-chamber-layer]')).toHaveCount(5);
  }
});

test('theme changes keep the chamber usable and context loss falls back to MemoryBar', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const available = await openChamber(page);
  const surface = available ? page.getByTestId('vram-chamber-3d') : page.getByTestId('vram-readout');
  const lightBackground = await surface.evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.getByRole('button', { name: '切换到暗色主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect
    .poll(() => surface.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe(lightBackground);
  if (!available) {
    await expect(page.locator('[data-transform-only]')).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }
  await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();

  await page.locator('[data-chamber-canvas="true"]').dispatchEvent('webglcontextlost', {
    cancelable: true,
  });
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-transform-only]')).toBeVisible();
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__collectMetrics)).toBeUndefined();
  expect(errors).toEqual([]);
});

test('reduced motion defaults to 2D and manual 3D stays static', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/sandbox?scenario=32k');
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  if (!(await webgl2Available(page))) {
    await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-transform-only]')).toBeVisible();
    expect(await page.evaluate(() => window.__collectMetrics)).toBeUndefined();
    return;
  }
  await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
  const metrics = await page.evaluate(() => window.__collectMetrics?.());
  expect(metrics).toMatchObject({
    reducedMotion: true,
    consoleErrors: 0,
    idleRafStarts: 0,
  });
  expect(metrics?.drawCallsPeak).toBeLessThanOrEqual(60);
  expect(metrics?.trianglesPeak).toBeLessThanOrEqual(30_000);
});

test('WebGL initialization failure preserves the 2D chamber and formula access', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: function (this: HTMLCanvasElement, contextId: string, options?: unknown) {
        if (contextId === 'webgl' || contextId === 'webgl2' || contextId === 'experimental-webgl') {
          return null;
        }
        return Reflect.apply(original, this, [contextId, options]);
      },
    });
  });
  await page.goto('/#/sandbox?scenario=32k');
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-transform-only]')).toBeVisible();
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__collectMetrics)).toBeUndefined();
  await page.locator('[data-transform-only] [data-segment="weights"]').click();
  await expect(page.getByRole('dialog', { name: '公式与优化明细' })).toBeVisible();
});

test('3D cockpit keeps primary controls and heal CTA within 1280 by 800', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?viewpoint=iso#/sandbox?scenario=32k');
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  if (await webgl2Available(page)) {
    await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
  } else {
    await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  const controls = [
    page.getByRole('slider', { name: '单次批次大小', exact: true }),
    page.getByRole('slider', { name: '序列长度', exact: true }),
    page.getByRole('slider', { name: 'LoRA 秩', exact: true }),
    page.getByRole('switch', { name: '4-bit 量化（QLoRA）', exact: true }),
    page.getByRole('switch', { name: '梯度检查点', exact: true }),
    page.getByRole('switch', { name: 'Flash 注意力', exact: true }),
    page.getByRole('switch', { name: '融合交叉熵', exact: true }),
    page.getByTestId('vram-readout'),
    page.getByTestId('heal-button'),
  ];
  const metrics: Array<Record<string, unknown>> = [];
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    metrics.push({
      name: await control.getAttribute('aria-label') ?? (await control.textContent()),
      top: box!.y,
      bottom: box!.y + box!.height,
    });
    expect(box!.y + box!.height).toBeLessThanOrEqual(800);
  }
  console.log(`B_R2_3D_COCKPIT_METRICS ${JSON.stringify(metrics)}`);
});

test('semantic layer materials match theme tokens and touch targets are at least 44px', async ({ page }) => {
  const available = await openChamber(page);
  const tokenColors = () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('2D token probe unavailable');
      }
      const read = (name: string) => {
        const token = style.getPropertyValue(name).trim();
        if (!token) {
          return '';
        }
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = token;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        return `#${[pixel[0], pixel[1], pixel[2]]
          .map((value) => value.toString(16).padStart(2, '0'))
          .join('')}`;
      };
      return {
        weights: read('--viz-weights'),
        gradopt: read('--viz-gradopt'),
        activations: read('--viz-activations'),
        logits: read('--viz-logits'),
        sysfrag: read('--text-tertiary'),
      };
    });
  const lightTokens = await tokenColors();
  expect(Object.values(lightTokens).every((color) => color !== '')).toBe(true);
  if (available) {
    const lightDebug = await readChamberDebug(page);
    expect(lightDebug?.materialColors).toEqual(lightTokens);
    for (const key of Object.keys(LAYER_LABELS) as LayerKey[]) {
      const box = await page.locator(`[data-chamber-layer="${key}"]`).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole('button', { name: '切换到暗色主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect
      .poll(async () => (await readChamberDebug(page))?.materialColors)
      .toEqual(await tokenColors());
  } else {
    await expect(page.locator('[data-transform-only]')).toBeVisible();
  }
  const toolbarButtons = page.getByRole('group', { name: '显存视图' }).getByRole('button');
  for (let index = 0; index < (await toolbarButtons.count()); index += 1) {
    const box = await toolbarButtons.nth(index).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
});

test('dispose emits real geometry material controls and renderer release evidence', async ({ page }) => {
  await openChamber(page);
  const available = await webgl2Available(page);
  await page.evaluate(() => {
    const target = window as Window & { __chamberDisposals?: unknown[] };
    target.__chamberDisposals = [];
    window.addEventListener('vram-chamber-disposed', (event) => {
      target.__chamberDisposals?.push((event as CustomEvent<unknown>).detail);
    });
  });
  if (available) {
    const debug = await readChamberDebug(page);
    expect(debug?.resources.geometries).toBeGreaterThan(0);
    expect(debug?.floorGridGeometryRegistered).toBe(true);
    await page.evaluate(() => window.__chamberInstallDisposeProbe?.());
  }
  await page.evaluate(() => {
    window.location.hash = '#/';
  });
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  const disposals = await page.evaluate(
    () => (window as Window & { __chamberDisposals?: unknown[] }).__chamberDisposals ?? [],
  );
  if (available) {
    expect(await page.evaluate(() => window.__chamberDisposeCalls)).toEqual({
      floorGridGeometry: 1,
      geometry: 1,
      material: 1,
      controls: 1,
      renderer: 1,
      ownedTextureCount: 0,
    });
    expect(disposals.length).toBeGreaterThan(0);
    expect(disposals.at(-1)).toMatchObject({
      floorGridGeometryDisposed: true,
      controlsDisposed: true,
      rendererDisposed: true,
      geometryCount: expect.any(Number),
      materialCount: expect.any(Number),
    });
  } else {
    expect(disposals).toEqual([]);
  }
});

test('metrics reject offscreen and timeout paths and clean up on unmount', async ({ page }) => {
  await openChamber(page);
  if (!(await webgl2Available(page))) {
    expect(await page.evaluate(() => (window as ChamberWindow).__collectMetrics)).toBeUndefined();
    return;
  }
  await page.setViewportSize({ width: 1280, height: 300 });
  await expect.poll(async () => (await readChamberDebug(page))?.offscreen).toBe(true);
  const offscreen = await page.evaluate(async () => {
    const hook = (window as ChamberWindow).__collectMetrics;
    if (!hook) {
      return 'missing';
    }
    try {
      await hook();
      return 'resolved';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
  expect(offscreen).toContain('offscreen');

  await page.getByTestId('vram-chamber-3d').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await readChamberDebug(page))?.offscreen).toBe(false);
  const timeout = await page.evaluate(async () => {
    const original = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 0;
    try {
      await (window as ChamberWindow).__collectMetrics?.(80);
      return 'resolved';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      window.requestAnimationFrame = original;
    }
  });
  expect(timeout).toContain('timed out');

  const unmount = page.evaluate(async () => {
    try {
      await (window as ChamberWindow).__collectMetrics?.();
      return 'resolved';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
  await page.evaluate(() => {
    window.location.hash = '#/';
  });
  expect(await unmount).toMatch(/offscreen|disposed/);
  expect(await page.evaluate(() => (window as ChamberWindow).__collectMetrics)).toBeUndefined();
});

test('five sandbox/home cycles dispose the renderer, canvas and metrics hook', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  await page.goto('/?viewpoint=iso#/');
  const available = await webgl2Available(page);
  for (let cycle = 0; cycle < 5; cycle += 1) {
    await page.evaluate(() => {
      window.location.hash = '#/sandbox?scenario=32k';
    });
    if (available) {
      await expect(page.locator('[data-chamber-canvas="true"]')).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => typeof window.__collectMetrics))
        .toBe('function');
    } else {
      await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.locator('[data-transform-only]')).toBeVisible();
    }
    await page.evaluate(() => {
      window.location.hash = '#/';
    });
    await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => window.__collectMetrics))
      .toBeUndefined();
  }
  expect(errors).toEqual([]);
});
