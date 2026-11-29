import { expect, test, type Page } from '@playwright/test';
import {
  computeVramBreakdown,
  getGpuById,
  getModelById,
  parseOomTraceback,
  solveAutoHeal,
} from '../../src/core';
import { SCENARIOS } from '../../src/lib/scenarios';
import { formatGib } from '../../src/lib/vram';

const RANGES = {
  '2K': { scenario: '8g', seqLen: 2048 },
  '8K': { scenario: '8g', seqLen: 8192 },
  '32K': { scenario: '32k', seqLen: 32768 },
} as const;

function homeFixture(label: keyof typeof RANGES) {
  const preset = SCENARIOS[RANGES[label].scenario];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error(`首页预设缺失：${label}`);
  }
  const config = { ...preset.config, seqLen: RANGES[label].seqLen };
  return {
    before: computeVramBreakdown(gpu, model, config),
    plan: solveAutoHeal(gpu, model, config),
  };
}

async function expectTargetSize(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(43.99);
  expect(box!.height).toBeGreaterThanOrEqual(43.99);
}

async function setRange(page: Page, label: string, value: number) {
  await page.getByRole('slider', { name: label, exact: true }).evaluate((element, next) => {
    const input = element as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, String(next));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test('home previews preserve an existing non-preset Workbench configuration', async ({ page }) => {
  await page.goto('/#/sandbox');
  await setRange(page, '序列长度', 3072);
  const preset = SCENARIOS['8g'];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error('8G 预设缺失');
  }
  const expected = computeVramBreakdown(gpu, model, { ...preset.config, seqLen: 3072 });
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(expected.summary.totalReservedPeakGib),
  );

  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.getByRole('button', { name: '32K', exact: true }).click();
  await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
  await page.getByRole('button', { name: '优化前', exact: true }).click();
  await page.getByRole('link', { name: '显存沙盘', exact: true }).click();

  await expect(page).toHaveURL(/#\/sandbox$/);
  await expect(page.getByRole('slider', { name: '序列长度', exact: true })).toHaveValue('3072');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(expected.summary.totalReservedPeakGib),
  );
});

test('home badge and core value commit without contradictory transition frames', async ({ page }) => {
  await page.goto('/#/');
  const sampleTransition = async (buttonName: string) =>
    page.evaluate(async (name) => {
      const button = [...document.querySelectorAll('button')].find(
        (element) => element.textContent?.trim() === name,
      );
      if (!button) {
        throw new Error(`缺少首页按钮：${name}`);
      }
      button.click();
      const frames: Array<{ state: string; value: number; capacity: number }> = [];
      for (let index = 0; index < 12; index += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const card = document.querySelector<HTMLElement>('[data-home-range]');
        const badge = document.querySelector<HTMLElement>('[data-testid="home-vram-badge"]');
        const value = document.querySelector<HTMLElement>('[data-testid="home-vram-value"]');
        if (!card || !badge || !value) {
          throw new Error('缺少首页读数元素');
        }
        frames.push({
          state: badge.dataset.state ?? '',
          value: Number.parseFloat(value.textContent ?? '0'),
          capacity: Number(card.dataset.capacity),
        });
      }
      return frames;
    }, buttonName);

  const assertConsistent = (frames: Array<{ state: string; value: number; capacity: number }>) => {
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      if (frame.state === 'safe') {
        expect(frame.value).toBeLessThanOrEqual(frame.capacity + 1e-9);
      } else if (frame.state === 'oom') {
        expect(frame.value).toBeGreaterThan(frame.capacity + 1e-9);
      } else {
        throw new Error(`未知徽章状态：${frame.state}`);
      }
    }
  };

  const before32k = homeFixture('32K').before;
  const after32k = homeFixture('32K').plan.afterBreakdown;
  const before8k = homeFixture('8K').before;
  const after8k = homeFixture('8K').plan.afterBreakdown;

  assertConsistent(await sampleTransition('32K'));
  await expect(page.getByTestId('home-vram-value')).toHaveText(
    formatGib(before32k.summary.totalReservedPeakGib),
  );
  assertConsistent(await sampleTransition('一键瘦身后'));
  await expect(page.getByTestId('home-vram-value')).toHaveText(
    formatGib(after32k.summary.totalReservedPeakGib),
  );
  assertConsistent(await sampleTransition('8K'));
  await expect(page.getByTestId('home-vram-value')).toHaveText(
    formatGib(after8k.summary.totalReservedPeakGib),
  );
  assertConsistent(await sampleTransition('优化前'));
  await expect(page.getByTestId('home-vram-value')).toHaveText(
    formatGib(before8k.summary.totalReservedPeakGib),
  );
});

test('home 3D showcase is lazy, keeps a 2D fallback, and cleans up on route exit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const chamberRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('VramChamber3D') || request.url().includes('three-vendor')) {
      chamberRequests.push(request.url());
    }
  });
  await page.goto('/#/');
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-transform-only]')).toBeVisible();
  expect(chamberRequests).toEqual([]);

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
  release();
  await expect.poll(() => chamberRequests.length).toBeGreaterThan(0);
  const webgl = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('webgl2');
    if (!context) {
      return false;
    }
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  });
  if (webgl) {
    await expect(page.getByTestId('vram-chamber-3d')).toHaveAttribute('data-chamber-mode', 'showcase');
    await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, '__chamberDebug'))).toBe(
      'function',
    );
  } else {
    await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }

  await page.goto('/#/sandbox?scenario=8g');
  await expect(page.getByTestId('vram-readout')).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, '__chamberDebug'))).toBeUndefined();
});

test('home selection stays synchronized across views, rapid switches, themes, and motion contexts', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const contexts = [
    { width: 1280, reducedMotion: 'no-preference', dark: false, resizeMobile: true },
    { width: 1280, reducedMotion: 'no-preference', dark: true, resizeMobile: false },
    { width: 390, reducedMotion: 'no-preference', dark: false, resizeMobile: false },
    { width: 1280, reducedMotion: 'reduce', dark: false, resizeMobile: false },
  ] as const;

  for (const [index, context] of contexts.entries()) {
    await page.setViewportSize({ width: context.width, height: 844 });
    await page.emulateMedia({ reducedMotion: context.reducedMotion });
    await page.goto(`/?pba-case=${index}#/`);
    if (context.dark) {
      await page.getByRole('button', { name: '切换到暗色主题' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    const webgl = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const available = Boolean(canvas.getContext('webgl2'));
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      return available;
    });
    const initially2D = context.width === 390 || context.reducedMotion === 'reduce';
    if (initially2D) {
      await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }

    await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
    if (webgl) {
      await expect(page.getByTestId('vram-chamber-3d')).toBeVisible();
      await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(1);
      await page.locator('[data-chamber-layer="weights"]').click();
      await expect(page.locator('[data-chamber-layer="weights"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    } else {
      await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.locator('[data-segment="weights"]').click();
      await expect(page.locator('[data-segment="weights"]')).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(page.getByRole('status')).toContainText('模型权重');

    await page.getByRole('button', { name: '2D 标尺', exact: true }).click();
    await expect(page.locator('[data-segment="weights"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status')).toContainText('模型权重');

    if (webgl) {
      await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
      await expect(page.locator('[data-chamber-layer="weights"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByRole('status')).toContainText('模型权重');
      await page.evaluate(async () => {
        const clickView = (name: string) => {
          const button = [...document.querySelectorAll('button')].find(
            (element) => element.textContent?.trim() === name,
          );
          if (!button) {
            throw new Error(`缺少首页视图按钮：${name}`);
          }
          button.click();
        };
        for (let index = 0; index < 8; index += 1) {
          clickView('2D 标尺');
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          clickView('3D 解剖');
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      });
      await expect(page.getByTestId('vram-chamber-3d')).toBeVisible();
      await expect(page.locator('[data-chamber-layer="weights"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(await page.locator('[data-chamber-canvas="true"]').count()).toBe(1);
    }

    if (!context.dark) {
      await page.getByRole('button', { name: '切换到暗色主题' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByRole('status')).toContainText('模型权重');
    }
    if (context.resizeMobile) {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.locator('[data-segment="weights"]')).toHaveAttribute('aria-pressed', 'true');
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.getByRole('button', { name: '8K', exact: true }).click();
    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(page.locator('[data-segment][aria-pressed="true"]')).toHaveCount(0);
    await expect(page.locator('[data-chamber-layer][aria-pressed="true"]')).toHaveCount(0);
  }
  expect(pageErrors).toEqual([]);
});

test('mobile and reduced-motion home previews default to 2D without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/');
  await expect(page.getByRole('button', { name: '2D 标尺', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-chamber-canvas="true"]')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});

test('fragmentation map uses parsed core ratios and preserves the repair journey', async ({ page }) => {
  await page.goto('/#/diagnose?scenario=frag');
  await page.getByRole('button', { name: '填入示例报错' }).click();
  await page.getByRole('button', { name: '开始分析' }).click();
  const map = page.getByTestId('fragmentation-map');
  await expect(map).toBeVisible();
  await expect(page.getByText('当前探针未提供最大连续空闲指标')).toBeVisible();
  await expect(page.getByText(/连续空闲\s+\d/)).toHaveCount(0);
  await expect(page.getByText('1.70 GB', { exact: false })).toHaveCount(0);

  const rawLog = await page.getByRole('textbox', { name: 'OOM 报错内容' }).inputValue();
  const diagnosis = parseOomTraceback(rawLog);
  expect(diagnosis.parsed).toBe(true);
  const svg = map.locator('svg');
  await expect(svg).toHaveAttribute('data-allocated', String(diagnosis.allocatedGib));
  await expect(svg).toHaveAttribute('data-gap', String(diagnosis.unallocatedGapGib));
  await expect(svg).toHaveAttribute('data-tried', String(diagnosis.triedToAllocateGib));
  const expectedRatio = diagnosis.triedToAllocateGib / diagnosis.totalCapacityGib;
  expect(Number(await svg.getAttribute('data-request-ratio'))).toBeCloseTo(expectedRatio, 12);
  const requestBox = await page.getByTestId('fragmentation-request').boundingBox();
  const trackBox = await page.getByTestId('fragmentation-request-track').boundingBox();
  expect(requestBox).not.toBeNull();
  expect(trackBox).not.toBeNull();
  expect(requestBox!.width / trackBox!.width).toBeCloseTo(expectedRatio, 2);

  await page.getByRole('link', { name: '应用修复方案并前往沙盘' }).click();
  await expect(page).toHaveURL(/#\/sandbox\?scenario=frag$/);
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(homeFixture('2K').before.summary.totalReservedPeakGib),
  );
});

test('new controls and primary cockpit targets meet the 44 by 44 touch gate', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/');
  const homeControls = page.locator('[data-home-range] button:not([data-segment])');
  for (let index = 0; index < (await homeControls.count()); index += 1) {
    await expectTargetSize(homeControls.nth(index));
  }

  await page.goto('/#/diagnose?scenario=frag');
  await page.getByRole('button', { name: '填入示例报错' }).click();
  await page.getByRole('button', { name: '开始分析' }).click();
  await expectTargetSize(page.getByRole('button', { name: '开始分析' }));
  await expectTargetSize(page.getByRole('link', { name: '应用修复方案并前往沙盘' }));

  await page.goto('/#/sandbox?scenario=8g');
  await expectTargetSize(page.getByTestId('heal-button'));
  for (const name of ['单次批次大小', '序列长度', 'LoRA 秩']) {
    await expectTargetSize(page.getByRole('slider', { name, exact: true }));
  }
  for (const name of ['4-bit 量化（QLoRA）', '梯度检查点', 'Flash 注意力', '融合交叉熵']) {
    await expectTargetSize(page.getByRole('switch', { name, exact: true }));
  }
  await page.getByRole('button', { name: '3D 解剖', exact: true }).click();
  const canvas = page.locator('[data-chamber-canvas="true"]');
  const toolbar2D = page.getByRole('button', { name: '2D 标尺', exact: true });
  await expect
    .poll(async () => (await canvas.count()) > 0 || (await toolbar2D.getAttribute('aria-pressed')) === 'true')
    .toBe(true);
  const toolbarNames = (await canvas.count()) > 0
    ? ['3D 解剖', '2D 标尺', '拆解视图', '重置视角']
    : ['2D 标尺'];
  for (const name of toolbarNames) {
    await expectTargetSize(page.getByRole('button', { name, exact: true }));
  }
});
