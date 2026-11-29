import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  computeVramBreakdown,
  getGpuById,
  getModelById,
  parseOomTraceback,
  solveAutoHeal,
  type TrainingConfig,
} from '../../src/core';
import { SCENARIOS } from '../../src/lib/scenarios';
import { CATEGORY_LABELS, formatGib, modelDisplayName } from '../../src/lib/vram';

type ScenarioKey = '8g' | '32k' | 'frag';

function fixture(key: ScenarioKey) {
  const preset = SCENARIOS[key];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error(`场景预设缺失：${key}`);
  }
  const breakdown = computeVramBreakdown(gpu, model, preset.config);
  const plan = key === 'frag' ? null : solveAutoHeal(gpu, model, preset.config);
  return { gpu, model, config: preset.config, breakdown, plan };
}

async function openSandbox(page: Page, key: ScenarioKey) {
  await page.goto(`/#/sandbox?scenario=${key}`);
  await expect(page.getByRole('heading', { name: '显存沙盘', exact: true })).toBeVisible();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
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

async function expectScenarioState(page: Page, key: ScenarioKey) {
  const data = fixture(key);
  await expect(page).toHaveURL(new RegExp(`#/sandbox\\?scenario=${key}$`));
  await expect(page.getByRole('combobox', { name: '场景', exact: true })).toContainText(
    SCENARIOS[key].label,
  );
  await expect(page.getByRole('combobox', { name: '显卡', exact: true })).toContainText(
    `${data.gpu.name.replace('NVIDIA GeForce ', '')} · ${data.gpu.vramGb} GB`,
  );
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toContainText(
    modelDisplayName(data.model.modelId),
  );
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(data.breakdown.summary.totalReservedPeakGib),
  );
}

test('scenario deep links initialize once while click and keyboard changes stay synchronized', async ({
  page,
}) => {
  await openSandbox(page, '32k');
  await expectScenarioState(page, '32k');

  await page.getByRole('combobox', { name: '场景', exact: true }).click();
  await page.getByRole('option', { name: SCENARIOS['8g'].label, exact: true }).click();
  await expectScenarioState(page, '8g');

  const scenarioSelect = page.getByRole('combobox', { name: '场景', exact: true });
  await page.mouse.move(0, 0);
  await scenarioSelect.focus();
  await scenarioSelect.press('ArrowDown');
  await expect(page.getByRole('option', { name: SCENARIOS['32k'].label, exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );
  await scenarioSelect.press('Enter');
  await expectScenarioState(page, '32k');

  await scenarioSelect.click();
  await page.getByRole('option', { name: SCENARIOS['frag'].label, exact: true }).click();
  await expectScenarioState(page, 'frag');
  await expect(scenarioSelect).toBeFocused();
});

test('8G, 32K, and fragmentation golden values come from the core engine', async ({ page }) => {
  for (const key of ['8g', '32k', 'frag'] as const) {
    const data = fixture(key);
    await openSandbox(page, key);
    await expect(page.getByTestId('vram-value')).toHaveText(
      formatGib(data.breakdown.summary.totalReservedPeakGib),
    );
    await expect(page.getByText('1 GB ≡ 1 GiB = 1024³ Bytes，与 PyTorch 口径一致')).toBeVisible();
    if (key === '32k') {
      await expect(page.getByTestId('vram-readout')).toContainText('超出');
    }
  }
});

test('home comparison, fragmentation diagnosis, and OOM parsing preserve golden values', async ({ page }) => {
  const home = fixture('8g');
  await page.goto('/#/');
  await expect(page.getByTestId('home-vram-value')).toHaveText(
    formatGib(home.breakdown.summary.totalReservedPeakGib),
  );
  await page.getByRole('button', { name: '一键瘦身后', exact: true }).click();
  if (home.plan) {
    await expect(page.getByTestId('home-vram-value')).toHaveText(
      formatGib(home.plan.afterBreakdown.summary.totalReservedPeakGib),
    );
  }

  await page.goto('/#/diagnose?scenario=frag');
  await page.getByRole('button', { name: '填入示例报错' }).click();
  await page.getByRole('button', { name: '开始分析' }).click();
  await expect(page.getByText('假性 OOM：碎片把显存拆散了')).toBeVisible();
  await expect(page.getByText('2.32 GB', { exact: true })).toBeVisible();
});

test('sliders update directly with zero transition and recompute from the core', async ({ page }) => {
  const data = fixture('32k');
  await openSandbox(page, '32k');
  const slider = page.getByRole('slider', { name: '序列长度', exact: true });
  await expect(slider).toHaveCSS('transition-duration', '0s');
  await setRange(page, '序列长度', 16384);
  await expect(slider).toHaveValue('16384');
  const expected = computeVramBreakdown(data.gpu, data.model, { ...data.config, seqLen: 16384 });
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(expected.summary.totalReservedPeakGib),
  );
});

test('heal playback follows every SurgicalStep, ignores duplicate clicks, and rolls back', async ({ page }) => {
  const data = fixture('32k');
  if (!data.plan) {
    throw new Error('缺少手术计划');
  }
  await openSandbox(page, '32k');
  await page.getByTestId('heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'playing');
  await expect(page.getByTestId('heal-button')).toBeDisabled();
  await page.getByTestId('heal-button').evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', '0');
  await page.getByTestId('details-button').click();

  for (let index = 0; index < data.plan.steps.length; index += 1) {
    const row = page.locator(`[data-step-index="${index + 1}"]`);
    await expect(row).toHaveAttribute('data-step-state', 'completed');
    const next = page.locator(`[data-step-index="${index + 2}"]`);
    if (index + 1 < data.plan.steps.length) {
      await expect(next).toHaveAttribute('data-step-state', 'active');
      const later = page.locator(`[data-step-index="${index + 3}"]`);
      if (index + 2 < data.plan.steps.length) {
        await expect(later).toHaveAttribute('data-step-state', 'pending');
      }
    }
  }

  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'complete');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(data.plan.afterBreakdown.summary.totalReservedPeakGib),
  );
  await expect(page.locator('[data-step-state="completed"]')).toHaveCount(data.plan.steps.length);
  await page.getByRole('button', { name: '关闭明细抽屉' }).click();
  await page.getByTestId('heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(data.breakdown.summary.totalReservedPeakGib),
  );
});

test('changing a parameter during playback cancels stale work without resetting current config', async ({ page }) => {
  const data = fixture('32k');
  if (!data.plan) {
    throw new Error('缺少手术计划');
  }
  await openSandbox(page, '32k');
  await page.getByTestId('heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', '1');
  const current: TrainingConfig = { ...data.config, ...data.plan.steps[0].configPatch };
  await setRange(page, '序列长度', 16384);
  const interrupted = { ...current, seqLen: 16384 };
  const expected = computeVramBreakdown(data.gpu, data.model, interrupted);
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(expected.summary.totalReservedPeakGib),
  );
  await page.waitForTimeout(1600);
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(expected.summary.totalReservedPeakGib),
  );
});

test('leaving the route cancels playback and does not restart a stale timer', async ({ page }) => {
  const data = fixture('32k');
  if (!data.plan) {
    throw new Error('缺少手术计划');
  }
  await openSandbox(page, '32k');
  await page.getByTestId('heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', '1');
  const current = { ...data.config, ...data.plan.steps[0].configPatch };
  const expected = computeVramBreakdown(data.gpu, data.model, current);
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await expect(page).toHaveURL(/#\/$/);
  await page.waitForTimeout(1600);
  await page.getByRole('link', { name: '显存沙盘', exact: true }).click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(expected.summary.totalReservedPeakGib),
  );
});

test.describe('reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('jumps to healedConfig while retaining the complete bill and four artifacts', async ({ page }) => {
    const data = fixture('8g');
    if (!data.plan) {
      throw new Error('缺少手术计划');
    }
    await openSandbox(page, '8g');
    await page.getByTestId('heal-button').click();
    await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'complete');
    await expect(page.getByTestId('vram-value')).toHaveText(
      formatGib(data.plan.afterBreakdown.summary.totalReservedPeakGib),
    );
    await expect(page.locator('[data-timeline-state="completed"]')).toHaveCount(data.plan.steps.length);
    await page.getByTestId('details-button').click();
    await expect(page.locator('[data-step-state="completed"]')).toHaveCount(data.plan.steps.length);
    await page.getByRole('button', { name: '关闭明细抽屉' }).click();
    await page.getByRole('link', { name: '导出脚本', exact: true }).click();
    await expect(page.getByRole('group', { name: '导出格式' }).getByRole('button')).toHaveCount(4);
    await expect(page.locator('pre code')).toContainText('VRAM Surgeon');
    await expect(page.getByText('已按术后配置生成')).toBeVisible();
  });
});

test('owned YAML import lists multiple candidates and preserves unencoded fields', async ({ page }) => {
  await page.goto('/#/sandbox?scenario=8g');
  await page.getByRole('button', { name: '导入本机', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '导入本机配置' });
  await expect(modal.getByTestId('file-fallback')).toBeVisible();
  await modal.locator('input[type="file"]').setInputFiles([
    'tests/fixtures/train.yaml',
    'tests/fixtures/oom.log',
  ]);
  await expect(modal.locator('[data-candidate-kind]')).toHaveCount(2);
  await expect(page).toHaveURL(/#\/sandbox/);
  await modal.locator('[data-candidate-kind="training-yaml"]').click();
  await expect(modal.getByRole('status')).toContainText('未编码字段保持当前值');
  await expect(modal.getByRole('status')).toContainText('已知生成字段已忽略');

  await modal.locator('input[type="file"]').setInputFiles('tests/fixtures/third-party.yaml');
  await modal.locator('[data-candidate-kind="training-yaml"]').click();
  await expect(modal.getByRole('status')).toContainText('不支持第三方');
});

test('model config import routes locally to the sandbox', async ({ page }) => {
  await page.goto('/#/');
  await page.getByRole('button', { name: '导入本机', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '导入本机配置' });
  await modal.locator('input[type="file"]').setInputFiles('tests/fixtures/config.json');
  await modal.locator('[data-candidate-kind="model-config"]').click();
  await expect(page).toHaveURL(/#\/sandbox$/);
  await expect(page.getByTestId('vram-readout')).toContainText('config');
});

test('telemetry requires confirmation and invalidates after a sandbox change', async ({ page }) => {
  await page.goto('/#/benchmark');
  const comparison = page.locator('[data-pairing-status]');
  await expect(comparison).toHaveAttribute('data-pairing-status', 'unconfirmed');
  await expect(page.getByTestId('theoretical-peak')).toHaveText('— GB');
  await page.getByRole('button', { name: '这份遥测来自当前沙盘配置', exact: true }).click();
  await expect(comparison).toHaveAttribute('data-pairing-status', 'paired');
  await expect(page.getByTestId('total-deviation')).not.toHaveText('—');
  await expect(page.getByText('MOCK · 待真机校准')).toBeVisible();

  await page.getByRole('link', { name: '显存沙盘', exact: true }).click();
  await setRange(page, '序列长度', 4096);
  await page.getByRole('link', { name: '真机校准', exact: true }).click();
  await expect(comparison).toHaveAttribute('data-pairing-status', 'unconfirmed');
  await expect(page.getByTestId('theoretical-peak')).toHaveText('— GB');
  await expect(
    page.getByRole('button', { name: '这份遥测来自当前沙盘配置', exact: true }),
  ).toBeEnabled();

  await page.getByRole('link', { name: '显存沙盘', exact: true }).click();
  await setRange(page, '序列长度', 2048);
  await page.getByRole('link', { name: '真机校准', exact: true }).click();
  await expect(comparison).toHaveAttribute('data-pairing-status', 'unconfirmed');
  await expect(page.getByTestId('theoretical-peak')).toHaveText('— GB');
});

test('telemetry with a different GPU is rejected before confirmation', async ({ page }) => {
  await page.goto('/#/benchmark');
  await page.locator('input[type="file"]').setInputFiles('tests/fixtures/telemetry_wrong_gpu.json');
  await expect(page.locator('[data-pairing-status]')).toHaveAttribute('data-pairing-status', 'gpu-mismatch');
  await expect(page.getByRole('button', { name: '这份遥测来自当前沙盘配置', exact: true })).toBeDisabled();
});

test('oversized telemetry files are rejected before parsing', async ({ page }) => {
  await page.goto('/#/benchmark');
  await page.locator('input[type="file"]').evaluate((element) => {
    const input = element as HTMLInputElement;
    const file = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'telemetry_report.json', {
      type: 'application/json',
    });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByText('解析失败：遥测文件超过 2 MiB，拒绝读取。', { exact: true })).toBeVisible();
  await expect(page.locator('[data-pairing-status]')).toHaveAttribute('data-pairing-status', 'unconfirmed');
});

test('HuggingFace input rejects private paths without requests and fetches only a public repo ID', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/resolve/main/config.json', async (route) => {
    requests.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        hidden_size: 1024,
        intermediate_size: 4096,
        num_hidden_layers: 12,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        vocab_size: 32000,
        max_position_embeddings: 8192,
        hidden_act: 'silu',
      }),
    });
  });
  await openSandbox(page, '8g');
  await page.getByRole('button', { name: '从 HuggingFace 拉取模型配置' }).click();
  const dialog = page.getByRole('dialog', { name: '从 HuggingFace 拉取模型配置' });
  const input = dialog.getByRole('textbox', { name: '模型仓库 ID' });
  for (const value of [
    'https://huggingface.co/owner/private-model',
    '/home/user/private-model/config.json',
    'owner/private-model?download=true',
    'owner/private model',
    'owner/private/model',
  ]) {
    await input.fill(value);
    await dialog.getByRole('button', { name: '拉取模型配置', exact: true }).click();
    await expect(dialog.locator('[class*="hfError"]')).toBeVisible();
  }
  expect(requests).toEqual([]);

  await input.fill('owner/public-model');
  await dialog.getByRole('button', { name: '拉取模型配置', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toHaveText('public-model');
  expect(requests).toEqual(['https://huggingface.co/owner/public-model/resolve/main/config.json']);
});

test('a delayed HuggingFace response cannot replace the model after route navigation', async ({ page }) => {
  let releaseResponse: () => void = () => undefined;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let markRequestSeen: () => void = () => undefined;
  const requestSeen = new Promise<void>((resolve) => {
    markRequestSeen = resolve;
  });
  await page.route('**/resolve/main/config.json', async (route) => {
    markRequestSeen();
    await responseGate;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        hidden_size: 1024,
        intermediate_size: 4096,
        num_hidden_layers: 12,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        vocab_size: 32000,
        max_position_embeddings: 8192,
        hidden_act: 'silu',
      }),
    });
  });
  await openSandbox(page, '8g');
  await page.getByRole('button', { name: '从 HuggingFace 拉取模型配置' }).click();
  const dialog = page.getByRole('dialog', { name: '从 HuggingFace 拉取模型配置' });
  await dialog.getByRole('textbox', { name: '模型仓库 ID' }).fill('owner/delayed-model');
  await dialog.getByRole('button', { name: '拉取模型配置', exact: true }).click();
  await requestSeen;
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: '也能稳训大模型' })).toBeVisible();
  releaseResponse();
  await page.waitForTimeout(300);
  await page.getByRole('link', { name: '显存沙盘', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toHaveText(
    'Qwen2.5-7B-Instruct',
  );
});

test('dialogs and representative product cards stay within the radius limits', async ({ page }) => {
  await page.goto('/#/');
  const productCard = page.locator('[class*="compareCard"]').first();
  await expect(productCard).toBeVisible();
  const productRadius = await productCard.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
  );
  expect(productRadius).toBeLessThanOrEqual(14);

  await page.getByRole('button', { name: '导入本机', exact: true }).click();
  const importDialog = page.getByRole('dialog', { name: '导入本机配置' });
  await expect(importDialog).toBeVisible();
  const importRadius = await importDialog.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
  );
  expect(importRadius).toBeLessThanOrEqual(16);
  await importDialog.getByRole('button', { name: '关闭导入弹窗' }).click();

  await openSandbox(page, '8g');
  await page.getByRole('button', { name: '从 HuggingFace 拉取模型配置' }).click();
  const hfDialog = page.getByRole('dialog', { name: '从 HuggingFace 拉取模型配置' });
  await expect(hfDialog).toBeVisible();
  const hfRadius = await hfDialog.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
  );
  expect(hfRadius).toBeLessThanOrEqual(16);
});

test('real playback parameter patch preserves measured left and width velocity across cancellation', async ({ page }) => {
  type SegmentFrame = {
    time: number;
    segment: string;
    left: number;
    width: number;
    height: number;
    transform: string;
    cssWidth: number;
    cssHeight: number;
    cssLeft: string;
    cssTop: string;
    transitionProperty: string;
    transitionDuration: string;
    cssAnimationCount: number;
  };
  type BarFrame = {
    time: number;
    healStatus: string;
    healStep: string;
    seqLen: number;
    patchRequestedAt: number | null;
    patchTriggered: boolean;
    segments: SegmentFrame[];
  };

  type SamplingWindow = Window & { __r04Sampling?: Promise<BarFrame[]> };

  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  const data = fixture('32k');
  const interruptedPlan = solveAutoHeal(data.gpu, data.model, data.config);
  expect(interruptedPlan.steps.length).toBeGreaterThan(1);
  expect(interruptedPlan.steps[0].configPatch.flashAttention2).toBe(true);

  await openSandbox(page, '32k');
  await page.addStyleTag({ content: '[data-memory-track-clip] { width: 3200px; max-width: none; }' });
  await page.evaluate(() => {
    (window as SamplingWindow).__r04Sampling = new Promise<BarFrame[]>((resolve) => {
    const frames: BarFrame[] = [];
    const startedAt = performance.now();
    const readout = document.querySelector<HTMLElement>('[data-testid="vram-readout"]');
    let interruptedAt: number | null = null;
    let patchRequestedAt: number | null = null;
    let patchTriggered = false;
    let motionFrames = 0;
    let lastMotionWidth = -1;
    let finished = false;
    const capture = () => {
      if (finished) {
        return;
      }
      const time = performance.now();
      const slider = document.querySelector<HTMLInputElement>('input[aria-label="序列长度"]');
      const healStatus = readout?.dataset.healStatus ?? '';
      const healStep = readout?.dataset.healStep ?? '';
      const seqLen = Number(slider?.value ?? 0);
      const segments = Array.from(
        document.querySelectorAll<HTMLElement>('[data-transform-only] [data-segment]'),
        (element) => {
          const rect = element.getBoundingClientRect();
          const computed = getComputedStyle(element);
          return {
            time,
            segment: element.dataset.segment ?? '',
            left: rect.left,
            width: rect.width,
            height: rect.height,
            transform: computed.transform,
            cssWidth: Number.parseFloat(computed.width),
            cssHeight: Number.parseFloat(computed.height),
            cssLeft: computed.left,
            cssTop: computed.top,
            transitionProperty: computed.transitionProperty,
            transitionDuration: computed.transitionDuration,
            cssAnimationCount: element.getAnimations().length,
          };
        },
      );
      frames.push({ time, healStatus, healStep, seqLen, patchRequestedAt, patchTriggered, segments });
      if (!patchTriggered && healStatus === 'playing' && healStep === '1') {
        if (patchRequestedAt === null) {
          patchRequestedAt = time;
        }
        const motionWidth = segments.find((segment) => segment.segment === 'weights')?.width ?? 0;
        if (Math.abs(motionWidth - lastMotionWidth) > 0.01) {
          motionFrames += 1;
          lastMotionWidth = motionWidth;
        }
        if (motionFrames >= 5 && slider) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          setter?.call(slider, '31744');
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          patchTriggered = true;
        }
      }
      if (seqLen === 31744 && healStatus === 'idle' && interruptedAt === null) {
        interruptedAt = time;
      }
      if (
        (interruptedAt !== null && time - interruptedAt >= 2100) ||
        time - startedAt >= 7000
      ) {
        finished = true;
        observer.disconnect();
        resolve(frames);
      }
    };
    const observer = new MutationObserver(capture);
    if (readout) {
      observer.observe(readout, {
        attributes: true,
        attributeFilter: ['data-heal-status', 'data-heal-step'],
      });
    }
    for (const element of document.querySelectorAll<HTMLElement>('[data-transform-only] [data-segment]')) {
      observer.observe(element, { attributes: true, attributeFilter: ['style'] });
    }
    const tick = () => {
      capture();
      if (!finished) {
        requestAnimationFrame(tick);
      }
    };
    capture();
    requestAnimationFrame(tick);
    });
  });

  await page.getByTestId('heal-button').click({ force: true });
  await page.clock.runFor(5000);
  const frames = await page.evaluate(() => (window as SamplingWindow).__r04Sampling);
  if (!frames) {
    throw new Error('R04 帧采样器未启动。');
  }

  const cancelIndex = frames.findIndex(
    (frame) => frame.seqLen === 31744 && frame.healStatus === 'idle',
  );
  expect(cancelIndex).toBeGreaterThan(0);
  const cancelTime = frames[cancelIndex].time;
  const cancelledGeometry = frames[cancelIndex].segments;
  const continuityIndex = frames.findIndex(
    (frame, index) =>
      index > cancelIndex &&
      frame.time > cancelTime &&
      frame.segments.some((segment) => {
        const cancelled = cancelledGeometry.find((item) => item.segment === segment.segment)!;
        return segment.left !== cancelled.left || segment.width !== cancelled.width;
      }),
  );
  expect(continuityIndex).toBeGreaterThan(cancelIndex);
  const before = frames.slice(0, cancelIndex);
  const interrupted = frames[continuityIndex];
  const after = frames.slice(continuityIndex);
  expect(before[0].healStatus).toBe('idle');
  expect(before.some((frame) => frame.healStatus === 'playing' && frame.healStep === '1')).toBe(true);
  expect(before.filter((frame) => frame.healStatus === 'playing' && frame.healStep === '1').length).toBeGreaterThan(3);
  expect(frames.at(-1)!.time - cancelTime).toBeGreaterThanOrEqual(2000);
  expect(after.every((frame) => frame.healStatus === 'idle' && frame.seqLen === 31744)).toBe(true);

  const allSegments = frames.flatMap((frame) => frame.segments);
  expect(allSegments).toHaveLength(frames.length * 5);
  expect(allSegments.every((frame) => frame.transitionDuration === '0s')).toBe(true);
  expect(allSegments.every((frame) => frame.cssAnimationCount === 0)).toBe(true);
  expect(frames.some((frame) => frame.segments.some((segment) => segment.transform !== 'none'))).toBe(true);

  const tolerancePx = 12;
  const toleranceRationale =
    '12px covers subpixel sampling and at most one 16.7ms frame of bounded spring acceleration; unlike a track-relative limit it detects a reset to zero velocity.';
  const estimateVelocity = (samples: SegmentFrame[], field: 'left' | 'width'): number => {
    const meanTime = samples.reduce((sum, sample) => sum + sample.time, 0) / samples.length;
    const meanValue = samples.reduce((sum, sample) => sum + sample[field], 0) / samples.length;
    let covariance = 0;
    let variance = 0;
    for (const sample of samples) {
      covariance += (sample.time - meanTime) * (sample[field] - meanValue);
      variance += (sample.time - meanTime) ** 2;
    }
    return covariance / variance;
  };

  const continuity = [];
  for (const segment of ['weights', 'gradopt', 'activations', 'logits', 'sysfrag']) {
    const segmentFrames = frames.map((frame) => frame.segments.find((item) => item.segment === segment)!);
    expect(segmentFrames).toHaveLength(frames.length);
    expect(new Set(segmentFrames.map((frame) => frame.cssHeight.toFixed(3))).size, segment).toBe(1);
    expect(new Set(segmentFrames.map((frame) => frame.cssLeft)).size, segment).toBe(1);
    expect(new Set(segmentFrames.map((frame) => frame.cssTop)).size, segment).toBe(1);
    expect(new Set(segmentFrames.map((frame) => frame.cssWidth.toFixed(3))).size, segment).toBeLessThanOrEqual(3);

    const previous = segmentFrames.slice(0, cancelIndex);
    const velocitySamples = previous
      .filter((frame, index) => {
        if (index === 0) {
          return true;
        }
        const prior = previous[index - 1];
        return frame.left !== prior.left || frame.width !== prior.width;
      })
      .slice(-2);
    const last = previous.at(-1)!;
    const actual = segmentFrames[continuityIndex];
    const leftVelocity = estimateVelocity(velocitySamples, 'left');
    const widthVelocity = estimateVelocity(velocitySamples, 'width');
    const predictedLeft = last.left + leftVelocity * (interrupted.time - last.time);
    const predictedWidth = last.width + widthVelocity * (interrupted.time - last.time);
    const leftError = Math.abs(actual.left - predictedLeft);
    const widthError = Math.abs(actual.width - predictedWidth);
    continuity.push({
      segment,
      leftVelocity,
      widthVelocity,
      predictedLeft,
      actualLeft: actual.left,
      leftError,
      predictedWidth,
      actualWidth: actual.width,
      widthError,
    });
  }

  const summary = {
    cancelIndex,
    continuityIndex,
    interruptTime: interrupted.time,
    postInterruptMs: frames.at(-1)!.time - cancelTime,
    tolerancePx,
    toleranceRationale,
    maxLeftError: Math.max(...continuity.map((item) => item.leftError)),
    maxWidthError: Math.max(...continuity.map((item) => item.widthError)),
    continuity,
  };
  console.log(`R04_FRAME_METRICS ${JSON.stringify(summary)}`);
  await test.info().attach('memory-bar-frame-evidence.json', {
    body: JSON.stringify({ summary, frames }, null, 2),
    contentType: 'application/json',
  });
  expect(continuity.some((item) => Math.abs(item.leftVelocity) > 10)).toBe(true);
  expect(continuity.some((item) => Math.abs(item.widthVelocity) > 1)).toBe(true);
  const leftFailures = continuity.filter((item) => item.leftError > tolerancePx);
  const widthFailures = continuity.filter((item) => item.widthError > tolerancePx);
  expect(leftFailures, 'predicted left continuity').toEqual([]);
  expect(widthFailures, 'predicted width continuity').toEqual([]);
});

test('surgical timeline previews core steps and supports pause, single-step, resume, and restore', async ({ page }) => {
  const data = fixture('32k');
  if (!data.plan) {
    throw new Error('缺少手术计划');
  }
  await openSandbox(page, '32k');
  await expect(page.locator('[data-timeline-state="pending"]')).toHaveCount(data.plan.steps.length);
  for (const step of data.plan.steps) {
    await expect(page.locator(`[data-timeline-index="${step.stepIndex}"]`)).toContainText(
      formatGib(step.savedGib),
    );
  }

  await page.getByTestId('heal-button').click();
  await page.getByTestId('pause-heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'paused');
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', '0');
  await expect(page.getByRole('switch', { name: 'Flash 注意力', exact: true })).toHaveAttribute(
    'data-surgical-target',
    'true',
  );
  await page.waitForTimeout(900);
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', '0');
  await page.getByTestId('step-heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', '1');
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'paused');
  await page.getByTestId('resume-heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'playing');
  await page.getByTestId('stop-heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-status', 'idle');
  await expect(page.getByTestId('vram-value')).toHaveText(
    formatGib(data.breakdown.summary.totalReservedPeakGib),
  );
});

test('sandbox cockpit keeps every primary control within 1280 by 800 and tooltips escape clipping', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSandbox(page, '32k');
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
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(800);
  }
  await page.screenshot({ path: 'docs/07_v2_evidence/sandbox-1280x800.png' });

  const weights = page.locator('[data-transform-only] [data-segment="weights"]');
  await weights.hover();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  const tooltipBox = await tooltip.boundingBox();
  const clipBox = await page.locator('[data-memory-track-clip="true"]').boundingBox();
  expect(tooltipBox!.y + tooltipBox!.height).toBeLessThanOrEqual(clipBox!.y);
});

test('all sandbox dropdowns share accessible animated menu behavior', async ({ page }) => {
  await openSandbox(page, '32k');
  await page.getByRole('button', { name: '更多高级设置', exact: true }).click();

  for (const label of ['场景', '显卡', '模型', '优化器']) {
    const trigger = page.getByRole('combobox', { name: label, exact: true });
    await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
    const box = await trigger.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await trigger.click();
    const listbox = page.getByRole('listbox', { name: label, exact: true });
    await expect(listbox).toBeVisible();
    await expect(listbox).toHaveCSS('opacity', '1');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await listbox.getByRole('option').count()).toBeGreaterThan(1);
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(listbox).toHaveCount(0);
  }

  const gpu = page.getByRole('combobox', { name: '显卡', exact: true });
  const before = await gpu.innerText();
  await gpu.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(gpu).not.toHaveText(before);

  const model = page.getByRole('combobox', { name: '模型', exact: true });
  await model.click();
  await page.getByRole('heading', { name: '显存沙盘', exact: true }).click();
  await expect(model).toHaveAttribute('aria-expanded', 'false');
});

test('every combined surgical patch targets all affected controls and describes every action', async ({ page }) => {
  const data = fixture('32k');
  await openSandbox(page, '32k');
  await page.getByRole('button', { name: '更多高级设置', exact: true }).click();
  await page.getByRole('switch', { name: '显存防碎片', exact: true }).click();
  await setRange(page, '单次批次大小', 2);
  const plan = solveAutoHeal(data.gpu, data.model, {
    ...data.config,
    batchSize: 2,
    expandableSegments: false,
  });
  expect(plan.steps.length).toBeGreaterThan(1);
  const controls: Partial<Record<keyof TrainingConfig, Locator>> = {
    batchSize: page.getByRole('slider', { name: '单次批次大小', exact: true }),
    seqLen: page.getByRole('slider', { name: '序列长度', exact: true }),
    loraRank: page.getByRole('slider', { name: 'LoRA 秩', exact: true }),
    gradAccumSteps: page.getByRole('slider', { name: '梯度累积', exact: true }),
    mode: page.getByRole('switch', { name: '4-bit 量化（QLoRA）', exact: true }),
    gradCheckpointing: page.getByRole('switch', { name: '梯度检查点', exact: true }),
    flashAttention2: page.getByRole('switch', { name: 'Flash 注意力', exact: true }),
    fusedCrossEntropy: page.getByRole('switch', { name: '融合交叉熵', exact: true }),
    expandableSegments: page.getByRole('switch', { name: '显存防碎片', exact: true }),
    optimizer: page.getByRole('combobox', { name: '优化器', exact: true }),
  };
  const expectedLabel = (key: keyof TrainingConfig, value: TrainingConfig[keyof TrainingConfig] | undefined) => {
    switch (key) {
      case 'batchSize':
        return '降低单次批次';
      case 'seqLen':
        return '缩减序列长度';
      case 'loraRank':
        return '降低 LoRA 秩';
      case 'gradAccumSteps':
        return '增加梯度累积';
      case 'mode':
        return value === 'qlora_4bit' ? '4-bit 量化' : value === 'qlora_8bit' ? '8-bit 量化' : '微调模式';
      case 'gradCheckpointing':
        return '梯度检查点';
      case 'flashAttention2':
        return 'FlashAttention-2';
      case 'fusedCrossEntropy':
        return '融合交叉熵';
      case 'expandableSegments':
        return '可扩展显存段';
      case 'optimizer':
        return value === 'paged_adamw_8bit' ? '分页优化器' : '优化器';
      default:
        return String(key);
    }
  };

  await page.getByTestId('heal-button').click();
  await page.getByTestId('pause-heal-button').click();
  const failures: string[] = [];
  const metrics: Array<Record<string, unknown>> = [];
  for (const [position, step] of plan.steps.entries()) {
    await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', String(position));
    const timelineText = await page.locator(`[data-timeline-index="${step.stepIndex}"]`).innerText();
    const fields: Array<Record<string, unknown>> = [];
    for (const key of Object.keys(step.configPatch) as Array<keyof TrainingConfig>) {
      const control = controls[key];
      if (!control) {
        throw new Error(`测试缺少控件映射：${key}`);
      }
      const targeted = await control.getAttribute('data-surgical-target');
      const describedBy = await control.getAttribute('aria-describedby');
      const targetRoot = control.locator('xpath=ancestor::*[contains(@class,"surgicalTarget")][1]');
      const targetRootCount = await targetRoot.count();
      const noteVisible = targetRootCount > 0 && (await targetRoot.innerText()).includes('当前手术步骤');
      const animationDuration =
        targetRootCount > 0
          ? await targetRoot.evaluate((element) => getComputedStyle(element).animationDuration)
          : '';
      const label = expectedLabel(key, step.configPatch[key]);
      const described = timelineText.includes(label);
      fields.push({ key, targeted, describedBy, noteVisible, animationDuration, label, described });
      if (
        targeted !== 'true' ||
        describedBy !== 'surgical-target-note' ||
        !noteVisible ||
        animationDuration !== '0.6s' ||
        !described
      ) {
        failures.push(`${step.stepIndex}:${key}`);
      }
    }
    metrics.push({ stepIndex: step.stepIndex, actionName: step.actionName, patch: step.configPatch, fields });
    if (position < plan.steps.length - 1) {
      await page.getByTestId('step-heal-button').click();
    }
  }
  console.log(`R03_SURGICAL_TARGET_METRICS ${JSON.stringify(metrics)}`);
  expect(failures, 'combined patch targets, accessible text, 600ms pulse, and complete action copy').toEqual([]);
});

test('advanced surgical patches auto-expand collapsed controls on entry and later steps', async ({ page }) => {
  const data = fixture('32k');
  await openSandbox(page, '32k');
  const advancedButton = page.getByRole('button', { name: '更多高级设置', exact: true });
  await advancedButton.click();
  await page.getByRole('switch', { name: '显存防碎片', exact: true }).click();
  await setRange(page, '单次批次大小', 2);
  await advancedButton.click();
  await expect(advancedButton).toHaveAttribute('aria-expanded', 'false');
  const plan = solveAutoHeal(data.gpu, data.model, {
    ...data.config,
    batchSize: 2,
    expandableSegments: false,
  });
  expect(plan.steps.some((step) => 'expandableSegments' in step.configPatch)).toBe(true);
  expect(plan.steps.some((step) => 'optimizer' in step.configPatch)).toBe(true);
  expect(plan.steps.some((step) => 'gradAccumSteps' in step.configPatch)).toBe(true);

  await page.getByTestId('heal-button').click();
  await page.getByTestId('pause-heal-button').click();
  const checks = [
    { field: 'expandableSegments', control: page.getByRole('switch', { name: '显存防碎片', exact: true }) },
    { field: 'optimizer', control: page.getByRole('combobox', { name: '优化器', exact: true }) },
    { field: 'gradAccumSteps', control: page.getByRole('slider', { name: '梯度累积', exact: true }) },
  ] as const;
  const metrics: Array<Record<string, unknown>> = [];
  let currentPosition = 0;
  for (const check of checks) {
    const position = plan.steps.findIndex((step) => check.field in step.configPatch);
    expect(position).toBeGreaterThanOrEqual(currentPosition);
    while (currentPosition < position) {
      if ((await advancedButton.getAttribute('aria-expanded')) === 'true') {
        await advancedButton.click();
        await expect(advancedButton).toHaveAttribute('aria-expanded', 'false');
      }
      await page.getByTestId('step-heal-button').click();
      currentPosition += 1;
      await expect(page.getByTestId('vram-readout')).toHaveAttribute(
        'data-heal-step',
        String(currentPosition),
      );
    }
    await expect(advancedButton).toHaveAttribute('aria-expanded', 'true');
    await expect(check.control).toBeVisible();
    await expect(check.control).toHaveAttribute('data-surgical-target', 'true');
    await expect(check.control).toHaveAttribute('aria-describedby', 'surgical-target-note');
    const root = check.control.locator('xpath=ancestor::*[@data-surgical-target-root="true"][1]');
    await expect(root).toContainText('当前手术步骤');
    metrics.push({
      field: check.field,
      stepIndex: plan.steps[position].stepIndex,
      expanded: await advancedButton.getAttribute('aria-expanded'),
      mounted: await check.control.count(),
      targeted: await check.control.getAttribute('data-surgical-target'),
      animationDuration: await root.evaluate((element) => getComputedStyle(element).animationDuration),
    });
  }
  console.log(`R03_AUTO_EXPAND_METRICS ${JSON.stringify(metrics)}`);
});

test('consecutive S6 steps restart the seqLen pulse with a real animation', async ({ page }) => {
  const data = fixture('32k');
  await openSandbox(page, '32k');
  await page.getByRole('button', { name: '更多高级设置', exact: true }).click();
  const plan = solveAutoHeal(data.gpu, data.model, data.config);
  const firstPosition = plan.steps.findIndex((step) => 'seqLen' in step.configPatch);
  expect(firstPosition).toBeGreaterThanOrEqual(0);
  expect(firstPosition + 1).toBeLessThan(plan.steps.length);
  expect(plan.steps[firstPosition + 1].actionName).toBe(plan.steps[firstPosition].actionName);
  expect(plan.steps[firstPosition + 1].configPatch).toHaveProperty('seqLen');

  await page.getByTestId('heal-button').click();
  await page.getByTestId('pause-heal-button').click();
  let currentPosition = 0;
  while (currentPosition < firstPosition) {
    await page.getByTestId('step-heal-button').click();
    currentPosition += 1;
    await expect(page.getByTestId('vram-readout')).toHaveAttribute(
      'data-heal-step',
      String(currentPosition),
    );
  }
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', String(firstPosition));
  const control = page.getByRole('slider', { name: '序列长度', exact: true });
  const root = control.locator('xpath=ancestor::*[contains(@class,"surgicalTarget")][1]');
  await expect(control).toHaveAttribute('data-surgical-target', 'true');
  const readAnimations = () =>
    root.evaluate((element) =>
      element.getAnimations().map((animation) => ({
        startTime: animation.startTime,
        currentTime: animation.currentTime,
        duration: animation.effect?.getTiming().duration,
        playState: animation.playState,
      })),
    );
  const first = await readAnimations();
  const firstStartTime = first.find((animation) => animation.startTime !== null)?.startTime;
  expect(typeof firstStartTime).toBe('number');
  expect(first.some((animation) => animation.playState === 'running' && animation.duration === 600)).toBe(true);
  await page.waitForTimeout(700);
  const settled = await readAnimations();
  expect(settled).toEqual([]);
  const stepRequestedAt = await page.evaluate(() => performance.now());
  await page.getByTestId('step-heal-button').click();
  await expect(page.getByTestId('vram-readout')).toHaveAttribute('data-heal-step', String(firstPosition + 1));
  const transitionAt = stepRequestedAt;
  const replayed = await readAnimations();
  const replayedStartTime = replayed.find((animation) => animation.startTime !== null)?.startTime;
  expect(typeof replayedStartTime).toBe('number');
  if (
    typeof firstStartTime !== 'number' ||
    typeof replayedStartTime !== 'number' ||
    typeof transitionAt !== 'number'
  ) {
    throw new Error('脉冲动画缺少数字 startTime 或步骤时间戳');
  }
  expect(replayedStartTime).toBeGreaterThan(firstStartTime);
  expect(replayedStartTime).toBeGreaterThanOrEqual(transitionAt - 2);
  expect(
    replayed.some(
      (animation) =>
        animation.playState === 'running' &&
        animation.duration === 600 &&
        typeof animation.currentTime === 'number',
    ),
  ).toBe(true);
  console.log(
    `R03_PULSE_REPLAY_METRICS ${JSON.stringify({ first, settled, replayed, transitionAt })}`,
  );
});

test('five memory segments keep tooltips centered or clamped without horizontal overflow', async ({ page }) => {
  const segmentKeys = ['weights', 'gradopt', 'activations', 'logits', 'sysfrag'];
  const failures: string[] = [];
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await openSandbox(page, '8g');
    const metrics: Array<Record<string, number | string | boolean>> = [];
    for (const key of segmentKeys) {
      const segment = page.locator(`[data-transform-only] [data-segment="${key}"]`);
      await segment.hover();
      const tooltip = page.getByRole('tooltip');
      await expect(tooltip).toBeVisible();
      const tooltipBox = await tooltip.boundingBox();
      const segmentBox = await segment.boundingBox();
      const trackBox = await page.locator('[data-memory-track-clip="true"]').boundingBox();
      const dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        content: document.documentElement.scrollWidth,
      }));
      if (!tooltipBox || !segmentBox || !trackBox) {
        throw new Error(`缺少 tooltip 几何：${key}`);
      }
      const center = tooltipBox.x + tooltipBox.width / 2;
      const segmentCenter = segmentBox.x + segmentBox.width / 2;
      const leftClamp = trackBox.x + tooltipBox.width / 2;
      const rightClamp = trackBox.x + trackBox.width - tooltipBox.width / 2;
      const centeredOrClamped =
        [segmentCenter, leftClamp, rightClamp].some((expected) => Math.abs(center - expected) <= 1);
      const withinTrack =
        tooltipBox.x >= trackBox.x - 1 &&
        tooltipBox.x + tooltipBox.width <= trackBox.x + trackBox.width + 1;
      const withinViewport =
        tooltipBox.x >= -1 && tooltipBox.x + tooltipBox.width <= dimensions.viewport + 1;
      const noOverflow = dimensions.content <= dimensions.viewport + 1;
      metrics.push({
        viewport: viewport.width,
        segment: key,
        tooltipLeft: tooltipBox.x,
        tooltipRight: tooltipBox.x + tooltipBox.width,
        segmentCenter,
        centeredOrClamped,
        withinTrack,
        withinViewport,
        noOverflow,
        scrollWidth: dimensions.content,
      });
      if (!centeredOrClamped || !withinTrack || !withinViewport || !noOverflow) {
        failures.push(`${viewport.width}:${key}`);
      }
    }
    console.log(`R02_TOOLTIP_METRICS ${JSON.stringify(metrics)}`);
  }
  expect(failures, 'tooltip center, track bounds, viewport bounds, and page overflow').toEqual([]);
});

test('five-segment tooltips wrap and stay within a 100px memory track', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSandbox(page, '8g');
  await page.addStyleTag({ content: '[data-memory-track-clip="true"] { width: 100px !important; }' });
  const track = page.locator('[data-memory-track-clip="true"]');
  const trackBox = await track.boundingBox();
  expect(trackBox?.width).toBe(100);
  const metrics: Array<Record<string, unknown>> = [];
  for (const key of ['weights', 'gradopt', 'activations', 'logits', 'sysfrag'] as const) {
    await page.locator(`[data-transform-only] [data-segment="${key}"]`).hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(CATEGORY_LABELS[key]);
    await expect(tooltip).toContainText('GB');
    const geometry = await tooltip.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        left: box.left,
        right: box.right,
        width: box.width,
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
        whiteSpace: style.whiteSpace,
        overflowX: style.overflowX,
        overflowY: style.overflowY,
      };
    });
    const currentTrackBox = await track.boundingBox();
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      content: document.documentElement.scrollWidth,
    }));
    if (!currentTrackBox) {
      throw new Error('缺少 100px 轨道几何');
    }
    const withinTrack =
      geometry.left >= currentTrackBox.x - 1 &&
      geometry.right <= currentTrackBox.x + currentTrackBox.width + 1;
    const withinViewport = geometry.left >= -1 && geometry.right <= dimensions.viewport + 1;
    const noOverflow = dimensions.content <= dimensions.viewport + 1;
    metrics.push({
      segment: key,
      ...geometry,
      trackLeft: currentTrackBox.x,
      trackRight: currentTrackBox.x + currentTrackBox.width,
      withinTrack,
      withinViewport,
      noOverflow,
    });
    console.log(`R02_NARROW_TOOLTIP_SAMPLE ${JSON.stringify(metrics.at(-1))}`);
    expect(geometry.width, `${key}: border-box tooltip width`).toBeLessThanOrEqual(100);
    expect(geometry.scrollWidth, `${key}: no hidden horizontal text`).toBeLessThanOrEqual(
      geometry.clientWidth,
    );
    expect(geometry.scrollHeight, `${key}: no hidden vertical text`).toBeLessThanOrEqual(
      geometry.clientHeight,
    );
    expect(geometry.overflowX).not.toBe('hidden');
    expect(geometry.overflowY).not.toBe('hidden');
    expect(withinTrack, `${key}: tooltip stays inside track`).toBe(true);
    expect(withinViewport, `${key}: tooltip stays inside viewport`).toBe(true);
    expect(noOverflow, `${key}: page has no horizontal overflow`).toBe(true);
  }
  console.log(`R02_NARROW_TOOLTIP_METRICS ${JSON.stringify(metrics)}`);
});

test('mobile layouts do not overflow horizontally', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['#/', '#/sandbox?scenario=32k', '#/diagnose?scenario=frag', '#/export', '#/benchmark']) {
    await page.goto(`/${route}`);
    await expect(page.locator('main')).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  }
});

test('default journeys make no external network requests', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      external.push(request.url());
    }
  });
  for (const route of ['#/', '#/sandbox?scenario=8g', '#/diagnose?scenario=frag', '#/export', '#/benchmark']) {
    await page.goto(`/${route}`);
    await expect(page.locator('main')).toBeVisible();
  }
  expect(external).toEqual([]);
});

test('primary pages pass automated WCAG A/AA checks', async ({ page }) => {
  const routes = [
    ['#/', '也能稳训大模型'],
    ['#/sandbox?scenario=8g', '显存沙盘'],
    ['#/diagnose?scenario=frag', '报错急救'],
    ['#/export', '导出脚本'],
    ['#/benchmark', '真机校准'],
  ] as const;
  for (const [route, heading] of routes) {
    await page.goto(`/${route}`);
    await expect(page.locator('main h1')).toContainText(heading);
    await expect(page.locator('main > div')).toHaveCSS('opacity', '1');
    await expect(page.locator('main > div')).toHaveCSS('transform', 'none');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations, `${route}: ${JSON.stringify(results.violations)}`).toEqual([]);
  }
});

test('diagnosis parser remains the single source for imported OOM logs', () => {
  const parsed = parseOomTraceback(
    'torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.32 GiB. GPU 0 has a total capacity of 8.00 GiB of which 0 bytes is free. Of the allocated memory 5.12 GiB is allocated by PyTorch, and 1.18 GiB is reserved by PyTorch but unallocated.',
  );
  expect(parsed.parsed).toBe(true);
  expect(parsed.triedToAllocateGib).toBe(2.32);
});
