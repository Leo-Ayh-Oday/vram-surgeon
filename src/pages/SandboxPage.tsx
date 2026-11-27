import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  CloudDownload,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  StepForward,
  X,
} from 'lucide-react';
import {
  GPU_PRESETS,
  MODEL_PRESETS,
  fetchModelSpec,
  type ConfigPatch,
  type FinetuneMode,
  type OptimizerKind,
} from '../core';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { MemoryBar } from '../components/MemoryBar';
import { UnitNote } from '../components/UnitNote';
import { useWorkbench } from '../lib/workbench';
import { HEAL_STEP_INTERVAL_MS } from '../lib/healPlayback';
import { deriveDiagnosticAdvice, describeSurgicalStep } from '../lib/diagnosticAdvice';
import { validatePublicHfRepoId } from '../lib/huggingFaceRepo';
import { isScenarioKey, SCENARIOS, type ScenarioKey } from '../lib/scenarios';
import {
  CATEGORY_LABELS,
  breakdownToSegments,
  formulaFor,
  formatGib,
  modelDisplayName,
  type CategoryKey,
} from '../lib/vram';
import styles from './SandboxPage.module.css';

type SandboxPageProps = {
  scenario: string | null;
};

type DrawerState = { kind: 'formula'; key: CategoryKey } | { kind: 'steps' } | null;

const EASE_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const EASE_IN: [number, number, number, number] = [0.7, 0, 0.84, 0];

const MODE_LABELS: Record<FinetuneMode, string> = {
  full: '全参微调',
  lora: 'LoRA 16-bit',
  qlora_4bit: 'QLoRA 4-bit',
  qlora_8bit: 'QLoRA 8-bit',
};

const OPTIMIZER_LABELS: Record<OptimizerKind, string> = {
  adamw_32bit: 'AdamW 32-bit',
  adamw_8bit: 'AdamW 8-bit',
  paged_adamw_8bit: '分页 AdamW 8-bit',
  sgd: 'SGD',
};

const DOT_CLASS: Record<CategoryKey, string> = {
  weights: styles.dotWeights,
  gradopt: styles.dotGradopt,
  activations: styles.dotActivations,
  logits: styles.dotLogits,
  sysfrag: styles.dotSysfrag,
};

const VramChamber3D = lazy(() => import('../components/VramChamber3D/VramChamber3D'));

type ChamberViewpoint = 'front' | 'iso' | 'mobile';

function requestedViewpoint(): ChamberViewpoint | null {
  const value = new URLSearchParams(window.location.search).get('viewpoint');
  return value === 'front' || value === 'iso' || value === 'mobile' ? value : null;
}

let chamberWebGLSupport: boolean | null = null;

function supportsChamberWebGL(): boolean {
  if (chamberWebGLSupport !== null) {
    return chamberWebGLSupport;
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    chamberWebGLSupport = Boolean(context);
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    chamberWebGLSupport = false;
  }
  return chamberWebGLSupport;
}

type RangeFieldProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  targeted?: boolean;
  onChange: (value: number) => void;
};

function RangeField({ label, value, min, max, step, unit, targeted = false, onChange }: RangeFieldProps) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div
      className={`${styles.field} ${targeted ? styles.surgicalTarget : ''}`}
      data-surgical-target-root={targeted ? 'true' : undefined}
    >
      <div className={styles.fieldHead}>
        <span className={styles.fieldLabel}>{label}</span>
        {targeted ? <span className={styles.targetNote}>当前手术步骤</span> : null}
        <span className={`${styles.fieldValue} mono-num`}>
          {value}
          {unit ? <span className={styles.unit}>{unit}</span> : null}
        </span>
      </div>
      <div className={styles.rangeWrap}>
        <span className={styles.rangeTrack} aria-hidden="true">
          <span className={styles.rangeFill} style={{ width: `${pct}%` }} />
        </span>
        <span className={styles.rangeThumb} style={{ left: `${pct}%` }} aria-hidden="true" />
        <input
          className={styles.rangeInput}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label={label}
          aria-describedby={targeted ? 'surgical-target-note' : undefined}
          data-surgical-target={targeted ? 'true' : undefined}
        />
      </div>
    </div>
  );
}

type ToggleRowProps = {
  label: string;
  checked: boolean;
  targeted?: boolean;
  onChange: () => void;
};

function ToggleRow({ label, checked, targeted = false, onChange }: ToggleRowProps) {
  return (
    <div
      className={`${styles.toggleRow} ${targeted ? styles.surgicalTarget : ''}`}
      data-surgical-target-root={targeted ? 'true' : undefined}
    >
      <span className={styles.toggleLabel}>
        {label}
        {targeted ? <span className={styles.targetNote}>当前手术步骤</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={targeted ? 'surgical-target-note' : undefined}
        data-surgical-target={targeted ? 'true' : undefined}
        className={`${styles.toggle} ${checked ? styles.toggleOn : ''}`}
        onClick={onChange}
      >
        <span className={styles.knob} aria-hidden="true" />
      </button>
    </div>
  );
}

export function SandboxPage({ scenario }: SandboxPageProps) {
  const workbench = useWorkbench();
  const {
    gpu,
    model,
    config,
    breakdown,
    plan,
    previewPlan,
    scenario: activeScenario,
    loadScenario,
    setGpu,
    setModel,
    setCustomModel,
    patchConfig,
    heal,
    restore,
    healStatus,
    healStepIndex,
    advanceHeal,
    pauseHeal,
    resumeHeal,
    stepHeal,
    completeHeal,
    cancelHeal,
  } = workbench;
  const reduceMotion = useReducedMotion();
  const viewpoint = requestedViewpoint();
  const [chamberMode, setChamberMode] = useState<'2d' | '3d'>(
    viewpoint && supportsChamberWebGL() ? '3d' : '2d',
  );
  const [chamberExploded, setChamberExploded] = useState(false);
  const [chamberResetSignal, setChamberResetSignal] = useState(0);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [animateBars, setAnimateBars] = useState(true);
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [hfOpen, setHfOpen] = useState(false);
  const [repoId, setRepoId] = useState('Qwen/Qwen2.5-7B-Instruct');
  const [hfStatus, setHfStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [hfError, setHfError] = useState('');
  const hfRequestGenerationRef = useRef(0);
  const hfMountedRef = useRef(false);
  const playbackRef = useRef({ status: healStatus, cancelHeal });

  const closeHfDialog = useCallback(() => {
    hfRequestGenerationRef.current += 1;
    setHfOpen(false);
    setHfStatus('idle');
    setHfError('');
  }, []);

  const routeScenario = isScenarioKey(scenario) ? scenario : null;

  useEffect(() => {
    if (routeScenario && routeScenario !== activeScenario) {
      loadScenario(routeScenario);
    }
  }, [routeScenario, activeScenario, loadScenario]);

  useEffect(() => {
    if (viewpoint && supportsChamberWebGL()) {
      setChamberMode('3d');
    }
  }, [viewpoint]);

  useEffect(() => {
    hfMountedRef.current = true;
    return () => {
      hfMountedRef.current = false;
      hfRequestGenerationRef.current += 1;
    };
  }, []);

  useEffect(() => {
    playbackRef.current = { status: healStatus, cancelHeal };
  }, [healStatus, cancelHeal]);

  useEffect(() => {
    const stopOnLeave = () => {
      if (playbackRef.current.status === 'playing' || playbackRef.current.status === 'paused') {
        playbackRef.current.cancelHeal();
      }
    };
    const onHashChange = () => {
      if (!window.location.hash.startsWith('#/sandbox')) {
        hfRequestGenerationRef.current += 1;
        stopOnLeave();
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      stopOnLeave();
    };
  }, [cancelHeal]);

  useEffect(() => {
    if (healStatus !== 'playing' || !plan) {
      return;
    }
    const timer = window.setTimeout(advanceHeal, HEAL_STEP_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [healStatus, healStepIndex, plan, advanceHeal]);

  useEffect(() => {
    if (!drawer && !hfOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawer(null);
        if (hfOpen) {
          closeHfDialog();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer, hfOpen, closeHfDialog]);

  const patch = (next: ConfigPatch) => {
    if (healStatus !== 'playing') {
      setAnimateBars(false);
    }
    patchConfig(next);
  };

  const handleHeal = () => {
    if (healStatus === 'playing' || healStatus === 'complete') {
      return;
    }
    setAnimateBars(true);
    heal();
    if (reduceMotion) {
      completeHeal();
    }
  };

  const handleRestore = () => {
    setAnimateBars(true);
    restore();
  };

  const segments = breakdownToSegments(breakdown);
  const summary = breakdown.summary;
  const total = summary.totalReservedPeakGib;
  const capacity = summary.gpuCapacityGib;
  const overflow = total - capacity;
  const isOom = summary.isOom;
  const bottleneck = summary.bottleneckType === 'MEMORY_BOUND' ? '显存瓶颈' : '算力瓶颈';
  const healed = plan !== null && healStatus === 'complete';
  const isPlaying = healStatus === 'playing';
  const isPaused = healStatus === 'paused';
  const isActive = isPlaying || isPaused;
  const timelinePlan = plan ?? previewPlan;
  const activeStep =
    isActive && plan ? plan.steps[Math.min(healStepIndex, plan.steps.length - 1)] : undefined;
  const optimizerTargeted = activeStep?.configPatch.optimizer !== undefined;
  const advancedTargetActive =
    activeStep?.configPatch.gradAccumSteps !== undefined ||
    optimizerTargeted ||
    activeStep?.configPatch.expandableSegments !== undefined;
  const diagnosticAdvice = deriveDiagnosticAdvice(breakdown, config, previewPlan);
  const top = segments.reduce((max, item) => (item.value > max.value ? item : max), segments[0]);
  const formula = drawer?.kind === 'formula' ? formulaFor(breakdown, drawer.key) : null;
  const customModelActive = !MODEL_PRESETS.some((preset) => preset.modelId === model.modelId);
  const modelOptions = customModelActive ? [model, ...MODEL_PRESETS] : MODEL_PRESETS;
  const scenarioLabel = SCENARIOS[activeScenario].label;

  useEffect(() => {
    if (advancedTargetActive) {
      setAdvancedOpen(true);
    }
  }, [advancedTargetActive, activeStep?.stepIndex]);

  useLayoutEffect(() => {
    if (!activeStep) {
      return;
    }
    const roots = document.querySelectorAll<HTMLElement>('[data-surgical-target-root="true"]');
    for (const root of roots) {
      for (const animation of root.getAnimations()) {
        animation.cancel();
      }
      // Reflow restarts the CSS pulse when React keeps the same class across consecutive steps.
      root.classList.remove(styles.surgicalTarget);
      void root.offsetWidth;
      root.classList.add(styles.surgicalTarget);
    }
  }, [activeStep?.stepIndex, advancedOpen]);

  const handleModelChange = (id: string) => {
    const preset = MODEL_PRESETS.find((item) => item.modelId === id);
    if (preset) {
      setModel(id);
      return;
    }
    if (id === model.modelId && customModelActive) {
      setCustomModel(model);
    }
  };

  const runFetch = async () => {
    if (hfStatus === 'loading') {
      return;
    }
    let validatedRepoId: string;
    try {
      validatedRepoId = validatePublicHfRepoId(repoId);
    } catch (error) {
      setHfStatus('error');
      setHfError(error instanceof Error ? error.message : '请输入公开的 owner/repository。');
      return;
    }

    const generation = ++hfRequestGenerationRef.current;
    setHfStatus('loading');
    setHfError('');
    try {
      const spec = await fetchModelSpec(validatedRepoId);
      if (!hfMountedRef.current || generation !== hfRequestGenerationRef.current) {
        return;
      }
      setCustomModel(spec);
      closeHfDialog();
    } catch (error) {
      if (!hfMountedRef.current || generation !== hfRequestGenerationRef.current) {
        return;
      }
      setHfStatus('error');
      setHfError(error instanceof Error ? error.message : '拉取失败，请检查仓库 ID 或网络');
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <div>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>显存沙盘</h1>
            <span className={styles.scenarioChip}>{scenarioLabel}</span>
          </div>
          <p className={styles.desc}>拖动参数，实时看清每一 GB 花在哪。</p>
        </div>
        <span className={styles.engineChip}>
          <span className={styles.engineDot} aria-hidden="true" />
          核心引擎实时计算
        </span>
        <div className={styles.headerControls}>
          <label className={styles.compactField}>
            <span className={styles.fieldLabel}>场景</span>
            <span className={styles.selectWrap}>
              <select
                className={styles.select}
                aria-label="场景"
                value={activeScenario}
                onChange={(event) => loadScenario(event.target.value as ScenarioKey)}
              >
                {(Object.keys(SCENARIOS) as ScenarioKey[]).map((key) => (
                  <option key={key} value={key}>
                    {SCENARIOS[key].label}
                  </option>
                ))}
              </select>
              <ChevronDown className={styles.chevron} size={14} aria-hidden="true" />
            </span>
          </label>
          <label className={styles.compactField}>
            <span className={styles.fieldLabel}>显卡</span>
            <span className={styles.selectWrap}>
              <select
                className={styles.select}
                aria-label="显卡"
                value={gpu.id}
                onChange={(event) => setGpu(event.target.value)}
              >
                {GPU_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name.replace('NVIDIA GeForce ', '')} · {preset.vramGb} GB
                  </option>
                ))}
              </select>
              <ChevronDown className={styles.chevron} size={14} aria-hidden="true" />
            </span>
          </label>
          <label className={`${styles.compactField} ${styles.modelField}`}>
            <span className={styles.fieldLabel}>模型</span>
            <span className={styles.modelRow}>
              <span className={styles.selectWrap}>
                <select
                  className={styles.select}
                  aria-label="模型"
                  value={model.modelId}
                  onChange={(event) => handleModelChange(event.target.value)}
                >
                  {modelOptions.map((preset) => (
                    <option key={preset.modelId} value={preset.modelId}>
                      {modelDisplayName(preset.modelId)}
                    </option>
                  ))}
                </select>
                <ChevronDown className={styles.chevron} size={14} aria-hidden="true" />
              </span>
              <button
                type="button"
                className={styles.iconButton}
                title="从 HuggingFace 拉取模型配置"
                aria-label="从 HuggingFace 拉取模型配置"
                onClick={() => setHfOpen(true)}
              >
                <CloudDownload size={16} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </span>
          </label>
        </div>
      </header>

      <p id="surgical-target-note" className={styles.screenReaderOnly}>
        当前手术步骤正在调整此参数，可随时暂停或单步执行。
      </p>

      <div className={styles.layout}>
        <section className={styles.sideCard} aria-label="参数设置">
          <div className={styles.group}>
            <span className={styles.groupLabel}>核心参数</span>
            <RangeField
              label="单次批次大小"
              value={config.batchSize}
              min={1}
              max={8}
              step={1}
              targeted={activeStep?.configPatch.batchSize !== undefined}
              onChange={(value) => patch({ batchSize: value })}
            />
            <RangeField
              label="序列长度"
              value={config.seqLen}
              min={512}
              max={32768}
              step={512}
              targeted={activeStep?.configPatch.seqLen !== undefined}
              onChange={(value) => patch({ seqLen: value })}
            />
            <RangeField
              label="LoRA 秩"
              value={config.loraRank}
              min={4}
              max={64}
              step={4}
              targeted={activeStep?.configPatch.loraRank !== undefined}
              onChange={(value) => patch({ loraRank: value })}
            />
          </div>

          <div className={styles.group}>
            <span className={styles.groupLabel}>省显存开关</span>
            <ToggleRow
              label="4-bit 量化（QLoRA）"
              checked={config.mode === 'qlora_4bit'}
              targeted={activeStep?.configPatch.mode !== undefined}
              onChange={() => patch({ mode: config.mode === 'qlora_4bit' ? 'lora' : 'qlora_4bit' })}
            />
            <ToggleRow
              label="梯度检查点"
              checked={config.gradCheckpointing}
              targeted={activeStep?.configPatch.gradCheckpointing !== undefined}
              onChange={() => patch({ gradCheckpointing: !config.gradCheckpointing })}
            />
            <ToggleRow
              label="Flash 注意力"
              checked={config.flashAttention2}
              targeted={activeStep?.configPatch.flashAttention2 !== undefined}
              onChange={() => patch({ flashAttention2: !config.flashAttention2 })}
            />
            <ToggleRow
              label="融合交叉熵"
              checked={config.fusedCrossEntropy}
              targeted={activeStep?.configPatch.fusedCrossEntropy !== undefined}
              onChange={() => patch({ fusedCrossEntropy: !config.fusedCrossEntropy })}
            />
          </div>

          <div className={styles.advanced}>
            <button
              type="button"
              className={styles.advancedToggle}
              onClick={() => setAdvancedOpen(!advancedOpen)}
              aria-expanded={advancedOpen}
            >
              更多高级设置
              <ChevronDown
                size={16}
                strokeWidth={1.8}
                className={`${styles.advancedChevron} ${advancedOpen ? styles.advancedChevronOpen : ''}`}
                aria-hidden="true"
              />
            </button>

            {advancedOpen ? (
              <div className={styles.advancedBody}>
                <RangeField
                  label="梯度累积"
                  value={config.gradAccumSteps}
                  min={1}
                  max={32}
                  step={1}
                  targeted={activeStep?.configPatch.gradAccumSteps !== undefined}
                  onChange={(value) => patch({ gradAccumSteps: value })}
                />
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>系统环境</span>
                  <div className={styles.segmented} role="group" aria-label="系统环境">
                    <button
                      type="button"
                      className={`${styles.segmentButton} ${
                        config.osEnv === 'windows_wddm' ? styles.segmentActive : ''
                      }`}
                      onClick={() => patch({ osEnv: 'windows_wddm' })}
                      aria-pressed={config.osEnv === 'windows_wddm'}
                    >
                      Windows（WDDM）
                    </button>
                    <button
                      type="button"
                      className={`${styles.segmentButton} ${
                        config.osEnv === 'linux_headless' ? styles.segmentActive : ''
                      }`}
                      onClick={() => patch({ osEnv: 'linux_headless' })}
                      aria-pressed={config.osEnv === 'linux_headless'}
                    >
                      Linux（CUDA）
                    </button>
                  </div>
                </div>
                <div
                  className={`${styles.field} ${optimizerTargeted ? styles.surgicalTarget : ''}`}
                  data-surgical-target-root={optimizerTargeted ? 'true' : undefined}
                >
                  <span className={styles.fieldLabel}>
                    优化器
                    {optimizerTargeted ? (
                      <span className={styles.targetNote}>当前手术步骤</span>
                    ) : null}
                  </span>
                  <span className={styles.selectWrap}>
                    <select
                      className={styles.select}
                      aria-label="优化器"
                      aria-describedby={optimizerTargeted ? 'surgical-target-note' : undefined}
                      data-surgical-target={optimizerTargeted ? 'true' : undefined}
                      value={config.optimizer}
                      onChange={(event) =>
                        patch({ optimizer: event.target.value as OptimizerKind })
                      }
                    >
                      {(Object.keys(OPTIMIZER_LABELS) as OptimizerKind[]).map((key) => (
                        <option key={key} value={key}>
                          {OPTIMIZER_LABELS[key]}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className={styles.chevron}
                      size={16}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                  </span>
                </div>
                <ToggleRow
                  label="显存防碎片"
                  checked={config.expandableSegments}
                  targeted={activeStep?.configPatch.expandableSegments !== undefined}
                  onChange={() => patch({ expandableSegments: !config.expandableSegments })}
                />
              </div>
            ) : null}
          </div>
        </section>

        <section className={styles.stage} aria-label="显存视图">
          <div
            className={styles.readoutCard}
            data-testid="vram-readout"
            data-heal-status={healStatus}
            data-heal-step={healStepIndex}
          >
            <div className={styles.readoutHead}>
              <span className={styles.readoutLabel}>当前预计占用</span>
              <motion.span
                key={isOom ? 'oom' : 'safe'}
                className={isOom ? styles.badgeDanger : styles.badgeSuccess}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              >
                <span className={styles.badgeDot} aria-hidden="true" />
                {isOom ? `超出 ${formatGib(overflow)} GB` : '安全运行'}
              </motion.span>
            </div>
            <div className={styles.readoutValue}>
              <span
                className={`${styles.bigValue} mono-num`}
                data-testid="vram-value"
              >
                <AnimatedNumber value={total} animated={animateBars} />
              </span>
              <span className={`${styles.capacityValue} mono-num`}>
                / {formatGib(capacity)} GB
              </span>
            </div>
            <p className={styles.readoutMeta}>
              {gpu.name.replace('NVIDIA GeForce ', '')} · {modelDisplayName(model.modelId)} ·{' '}
              {MODE_LABELS[config.mode]} · 批大小 {config.batchSize} · 序列 {config.seqLen} · LoRA 秩{' '}
              {config.loraRank} · <span className={styles.bottleneck}>{bottleneck}</span>
            </p>
            <p className={styles.readoutNote}>
              由核心引擎按字节级公式实时计算 · 点击任意色块可查看推导
            </p>
            <UnitNote />
            <div className={styles.ctaRow}>
              <button
                type="button"
                className={styles.healButton}
                data-testid="heal-button"
                onClick={healed ? handleRestore : handleHeal}
                disabled={isActive || (!healed && previewPlan.steps.length === 0)}
              >
                {isPlaying ? (
                  <Activity size={18} strokeWidth={1.8} aria-hidden="true" />
                ) : healed ? (
                  <RotateCcw size={18} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Sparkles size={18} strokeWidth={1.8} aria-hidden="true" />
                )}
                {isPlaying
                  ? `正在执行 ${healStepIndex} / ${plan?.steps.length ?? 0} 步`
                  : isPaused
                    ? `已暂停 · 下一条 ${healStepIndex + 1} / ${plan?.steps.length ?? 0}`
                    : healed
                      ? '还原到优化前'
                      : '一键智能瘦身'}
              </button>
              {isActive ? (
                <button
                  type="button"
                  className={styles.ghostButton}
                  data-testid={isPaused ? 'resume-heal-button' : 'pause-heal-button'}
                  onClick={isPaused ? resumeHeal : pauseHeal}
                >
                  {isPaused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
                  {isPaused ? '继续播放' : '暂停'}
                </button>
              ) : null}
              {isActive ? (
                <button
                  type="button"
                  className={styles.ghostButton}
                  data-testid="step-heal-button"
                  onClick={stepHeal}
                >
                  <StepForward size={16} aria-hidden="true" />
                  单步执行
                </button>
              ) : null}
              <button
                type="button"
                className={styles.ghostButton}
                data-testid="details-button"
                onClick={() =>
                  setDrawer(plan ? { kind: 'steps' } : { kind: 'formula', key: top.key })
                }
              >
                {plan ? '查看手术账单' : '查看公式明细'}
              </button>
              {isActive ? (
                <button
                  type="button"
                  className={styles.ghostButton}
                  data-testid="stop-heal-button"
                  onClick={handleRestore}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  停止并还原
                </button>
              ) : null}
            </div>
            <p className={styles.ctaNote}>
              {isActive
                ? '每一步均来自核心 SurgicalPlan；暂停停止计时，单步只推进一条，改参数会停止当前计划。'
                : healed
                  ? '手术由核心引擎求解，可随时还原。'
                  : '点击后按手术步骤逐项收敛，全程可打断、可还原。'}
            </p>
          </div>

          <div className={styles.barCard}>
            <div className={styles.barHead}>
              <div className={styles.barTitleGroup}>
                <span className={styles.cardHeading}>显存分布</span>
                <span className={styles.barHint}>悬停查看分项 · 点击色块或图例看公式</span>
              </div>
              <div className={styles.chamberToolbar} role="group" aria-label="显存视图">
                <button
                  type="button"
                  className={chamberMode === '3d' ? styles.chamberToolActive : ''}
                  aria-pressed={chamberMode === '3d'}
                  onClick={() => {
                    if (supportsChamberWebGL()) {
                      setChamberMode('3d');
                    }
                  }}
                >
                  3D 解剖
                </button>
                <button
                  type="button"
                  className={chamberMode === '2d' ? styles.chamberToolActive : ''}
                  aria-pressed={chamberMode === '2d'}
                  onClick={() => setChamberMode('2d')}
                >
                  2D 标尺
                </button>
                {chamberMode === '3d' ? (
                  <>
                    <button
                      type="button"
                      className={chamberExploded ? styles.chamberToolActive : ''}
                      aria-pressed={chamberExploded}
                      onClick={() => setChamberExploded((value) => !value)}
                    >
                      拆解视图
                    </button>
                    <button
                      type="button"
                      onClick={() => setChamberResetSignal((value) => value + 1)}
                    >
                      重置视角
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {chamberMode === '3d' ? (
              <Suspense
                fallback={
                  <MemoryBar
                    segments={segments}
                    capacity={capacity}
                    size="lg"
                    animated={animateBars}
                    onSelect={(key) => setDrawer({ kind: 'formula', key })}
                  />
                }
              >
                <VramChamber3D
                  breakdown={breakdown}
                  config={config}
                  immediate={!isPlaying}
                  exploded={chamberExploded}
                  resetSignal={chamberResetSignal}
                  viewpoint={viewpoint ?? 'iso'}
                  reducedMotion={Boolean(reduceMotion)}
                  onSelectLayer={(key) =>
                    setDrawer(key ? { kind: 'formula', key } : null)
                  }
                  onFailure={() => setChamberMode('2d')}
                />
              </Suspense>
            ) : (
              <MemoryBar
                segments={segments}
                capacity={capacity}
                size="lg"
                animated={animateBars}
                onSelect={(key) => setDrawer({ kind: 'formula', key })}
              />
            )}

            <div className={styles.legend}>
              {segments.map((segment) => (
                <button
                  key={segment.key}
                  type="button"
                  className={styles.legendItem}
                  onClick={() => setDrawer({ kind: 'formula', key: segment.key })}
                >
                  <span
                    className={`${styles.legendDot} ${DOT_CLASS[segment.key]}`}
                    aria-hidden="true"
                  />
                  <span className={styles.legendLabel}>{CATEGORY_LABELS[segment.key]}</span>
                  <span className={`${styles.legendValue} mono-num`}>{formatGib(segment.value)} GB</span>
                </button>
              ))}
            </div>

            <p className={styles.verdict}>
              <Lightbulb size={16} strokeWidth={1.8} aria-hidden="true" />
              {isActive && plan
                ? `${isPaused ? '已暂停' : '正在执行'}第 ${healStepIndex + 1} / ${plan.steps.length} 步：${describeSurgicalStep(
                    plan.steps[Math.min(healStepIndex, plan.steps.length - 1)],
                  )}。可随时暂停、单步或停止并还原。`
                : healed && plan
                  ? plan.isHealed
                    ? `已执行 ${plan.steps.length} 步手术，省下 ${formatGib(plan.totalSavedGib)} GB，当前已进入安全线。`
                    : `已执行 ${plan.steps.length} 步手术，省下 ${formatGib(plan.totalSavedGib)} GB，仍有 ${formatGib(
                        overflow,
                      )} GB 超出。`
                  : `${diagnosticAdvice.headline}。${diagnosticAdvice.actionHint}`}
            </p>

            <section className={styles.timeline} aria-label="Surgical Timeline">
              <div className={styles.timelineHead}>
                <span className={styles.cardHeading}>Surgical Timeline</span>
                <span className={styles.timelineStatus}>
                  {isPaused ? '已暂停' : isPlaying ? '自动播放中' : healed ? '已完成' : '预演路径'}
                </span>
              </div>
              <ol className={styles.timelineList} aria-live="polite">
                {timelinePlan.steps.map((step) => {
                  const completed =
                    healStatus === 'complete' ||
                    (isActive && plan !== null && step.stepIndex <= healStepIndex);
                  const active = isActive && plan !== null && step.stepIndex === healStepIndex + 1;
                  const state = completed ? 'completed' : active ? (isPaused ? 'paused' : 'active') : 'pending';
                  return (
                    <li
                      key={step.stepIndex}
                      className={`${styles.timelineStep} ${active ? styles.timelineStepActive : ''}`}
                      data-timeline-index={step.stepIndex}
                      data-timeline-state={state}
                      aria-current={active ? 'step' : undefined}
                    >
                      <span className={styles.timelineNumber} aria-hidden="true">
                        {completed ? <CheckCircle2 size={14} /> : step.stepIndex}
                      </span>
                      <span className={styles.timelineAction}>{describeSurgicalStep(step)}</span>
                      <span className={`${styles.timelineSaved} mono-num`}>-{formatGib(step.savedGib)} GB</span>
                      <span className={styles.timelineState}>
                        {completed ? '已完成' : active ? (isPaused ? '已暂停' : '执行中') : '待执行'}
                      </span>
                    </li>
                  );
                })}
              </ol>
              {timelinePlan.steps.length === 0 ? (
                <p className={styles.timelineEmpty}>当前配置已在安全线，无需手术。</p>
              ) : null}
            </section>

            <AnimatePresence>
              {healed && plan ? (
                <motion.div
                  className={styles.savings}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                >
                  <CheckCircle2 size={16} strokeWidth={1.8} aria-hidden="true" />
                  已省下 <span className="mono-num">{formatGib(plan.totalSavedGib)} GB</span> · 当前{' '}
                  <span className="mono-num">
                    {formatGib(total)} / {formatGib(capacity)} GB
                  </span>
                  {plan.isHealed ? ' · 可随时还原' : ''}
                </motion.div>
              ) : null}
            </AnimatePresence>

          </div>
        </section>
      </div>

      <AnimatePresence>
        {drawer ? (
          <>
            <motion.div
              className={styles.drawerOverlay}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setDrawer(null)}
            />
            <motion.aside
              className={styles.drawer}
              role="dialog"
              aria-modal="true"
              aria-label="公式与优化明细"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%', transition: { duration: 0.16, ease: EASE_IN } }}
              transition={{ duration: 0.24, ease: EASE_EXPO }}
            >
              <div className={styles.drawerHead}>
                <div>
                  <h2 className={styles.drawerTitle}>公式与优化明细</h2>
                  <p className={styles.drawerSubtitle}>
                    {drawer.kind === 'steps' ? '每一步省了多少，副作用是什么。' : '每一项显存占用，都能追溯到字节推导。'}
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.drawerClose}
                  onClick={() => setDrawer(null)}
                  aria-label="关闭明细抽屉"
                  autoFocus
                >
                  <X size={18} strokeWidth={1.8} aria-hidden="true" />
                </button>
              </div>

              {drawer.kind === 'formula' ? (
                <>
                  <div className={styles.drawerList}>
                    {segments.map((segment) => (
                      <button
                        key={segment.key}
                        type="button"
                        className={`${styles.drawerRow} ${
                          segment.key === drawer.key ? styles.drawerRowActive : ''
                        }`}
                        onClick={() => setDrawer({ kind: 'formula', key: segment.key })}
                      >
                        <span
                          className={`${styles.legendDot} ${DOT_CLASS[segment.key]}`}
                          aria-hidden="true"
                        />
                        <span className={styles.drawerRowLabel}>{CATEGORY_LABELS[segment.key]}</span>
                        <span className={`${styles.drawerRowValue} mono-num`}>
                          {formatGib(segment.value)} GB
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className={styles.formulaBox}>
                    <span className={styles.formulaCategory}>{formula?.label}</span>
                    <span className={`${styles.formulaGib} mono-num`}>
                      {formula ? formatGib(formula.gib) : '—'} GB
                    </span>
                    <p className={`${styles.formulaText} mono-num`}>
                      {formula?.note ?? '请选择一个分项查看公式。'}
                    </p>
                  </div>
                </>
              ) : (
                <div className={styles.stepsList}>
                  {plan && plan.steps.length > 0 ? (
                    plan.steps.map((step) => {
                      const completed =
                        healStatus === 'complete' ||
                        ((healStatus === 'playing' || healStatus === 'paused') &&
                          step.stepIndex <= healStepIndex);
                      const active =
                        (healStatus === 'playing' || healStatus === 'paused') &&
                        step.stepIndex === healStepIndex + 1;
                      const state = completed ? 'completed' : active ? 'active' : 'pending';
                      return (
                        <div
                          key={step.stepIndex}
                          className={`${styles.stepRow} ${
                            completed ? styles.stepRowComplete : active ? styles.stepRowActive : ''
                          }`}
                          data-step-index={step.stepIndex}
                          data-step-state={state}
                        >
                          <span className={styles.stepNumber}>{step.stepIndex}</span>
                          <div className={styles.stepBody}>
                            <div className={styles.stepTop}>
                              <span className={styles.stepAction}>{describeSurgicalStep(step)}</span>
                              <span className={`${styles.stepSaved} mono-num`}>
                                {completed
                                  ? '已完成'
                                  : active
                                    ? healStatus === 'paused'
                                      ? '已暂停'
                                      : '执行中'
                                    : '待执行'}{' '}
                                · -{formatGib(step.savedGib)} GB
                              </span>
                            </div>
                            <p className={`${styles.stepMeta} mono-num`}>
                              {formatGib(step.beforeGib)} → {formatGib(step.afterGib)} GB
                            </p>
                            <p className={styles.stepEffect}>{step.sideEffectNote}</p>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className={styles.drawerEmpty}>先执行一次「一键智能瘦身」，这里会显示真实手术步骤。</p>
                  )}
                </div>
              )}

              <p className={styles.drawerNote}>公式与步骤均由核心引擎生成，前端只渲染。</p>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {hfOpen ? (
          <motion.div
            className={styles.hfOverlay}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={closeHfDialog}
          >
            <motion.div
              className={styles.hfDialog}
              role="dialog"
              aria-modal="true"
              aria-labelledby="hf-title"
              onClick={(event) => event.stopPropagation()}
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4, transition: { duration: 0.12, ease: EASE_IN } }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            >
              <div className={styles.hfHead}>
                <h2 id="hf-title" className={styles.hfTitle}>
                  从 HuggingFace 拉取模型配置
                </h2>
                <button
                  type="button"
                  className={styles.drawerClose}
                  onClick={closeHfDialog}
                  aria-label="关闭拉取弹窗"
                >
                  <X size={18} strokeWidth={1.8} aria-hidden="true" />
                </button>
              </div>
              <p className={styles.hfDesc}>
                输入模型仓库 ID，自动读取 config.json 并反推参数量。优先 huggingface，失败自动降级 hf-mirror。
              </p>
              <input
                className={styles.hfInput}
                value={repoId}
                onChange={(event) => setRepoId(event.target.value)}
                placeholder="例如 Qwen/Qwen2.5-7B-Instruct"
                spellCheck={false}
                aria-label="模型仓库 ID"
              />
              {hfStatus === 'error' ? <p className={styles.hfError}>{hfError}</p> : null}
              <div className={styles.hfActions}>
                <button
                  type="button"
                  className={styles.ghostButton}
                  onClick={closeHfDialog}
                >
                  取消
                </button>
                <button
                  type="button"
                  className={styles.healButton}
                  onClick={runFetch}
                  disabled={hfStatus === 'loading' || repoId.trim().length === 0}
                >
                  {hfStatus === 'loading' ? '拉取中…' : '拉取模型配置'}
                </button>
              </div>
              <p className={styles.hfNote}>只读取公开的模型配置文件，不上传任何本地数据。</p>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}