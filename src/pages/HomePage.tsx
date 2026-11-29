import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Box, Gauge, Maximize2, Puzzle, Ruler, Search, ShieldCheck } from 'lucide-react';
import { MemoryBar } from '../components/MemoryBar';
import { UnitNote } from '../components/UnitNote';
import { useWorkbench } from '../lib/workbench';
import { SCENARIOS, type ScenarioKey } from '../lib/scenarios';
import {
  breakdownToSegments,
  CATEGORY_LABELS,
  formatGib,
  modelDisplayName,
  type CategoryKey,
} from '../lib/vram';
import {
  computeVramBreakdown,
  getGpuById,
  getModelById,
  solveAutoHeal,
} from '../core';
import styles from './HomePage.module.css';

const VramChamber3D = lazy(() => import('../components/VramChamber3D/VramChamber3D'));

type CompareMode = 'before' | 'after';
type HomeRange = '2k' | '8k' | '32k';
type PreviewView = '2d' | '3d';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const RANGE_OPTIONS: Record<HomeRange, { label: string; seqLen: number }> = {
  '2k': { label: '2K', seqLen: 2048 },
  '8k': { label: '8K', seqLen: 8192 },
  '32k': { label: '32K', seqLen: 32768 },
};

type SceneSpec = {
  scenario: ScenarioKey;
  href: string;
  icon: typeof Gauge;
  tone: string;
  title: string;
  desc: string;
  link: string;
};

function computeHomeShowcase(range: HomeRange) {
  const preset = range === '32k' ? SCENARIOS['32k'] : SCENARIOS['8g'];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error('首页场景预设缺失');
  }
  const config = { ...preset.config, seqLen: RANGE_OPTIONS[range].seqLen };
  return {
    gpu,
    model,
    config,
    before: computeVramBreakdown(gpu, model, config),
    plan: solveAutoHeal(gpu, model, config),
  };
}

const SCENES: readonly SceneSpec[] = [
  {
    scenario: '8g',
    href: '#/sandbox?scenario=8g',
    icon: Gauge,
    tone: styles.toneBlue,
    title: '8G 显卡爆显存抢救',
    desc: '显存顶破红线？自动给出能直接跑的参数组合。',
    link: '进入显存沙盘',
  },
  {
    scenario: '32k',
    href: '#/sandbox?scenario=32k',
    icon: Maximize2,
    tone: styles.toneAmber,
    title: '32K 长文本崩溃',
    desc: '序列一拉长就 OOM，看清注意力矩阵的平方级爆炸。',
    link: '进入显存沙盘',
  },
  {
    scenario: 'frag',
    href: '#/diagnose?scenario=frag',
    icon: Puzzle,
    tone: styles.toneTeal,
    title: '内存碎片假性 OOM',
    desc: '空闲显存明明够，却报 0 bytes is free。粘贴报错查真凶。',
    link: '进入报错急救',
  },
];

function formulaForLayer(
  breakdown: ReturnType<typeof computeHomeShowcase>['before'],
  layer: CategoryKey,
) {
  if (layer === 'sysfrag') {
    return breakdown.systemAndFrag.formulaNote;
  }
  if (layer === 'gradopt') {
    return breakdown.gradAndOpt.formulaNote;
  }
  if (layer === 'logits') {
    return breakdown.logitsPeak.formulaNote;
  }
  return breakdown[layer].formulaNote;
}

export function HomePage() {
  const [mode, setMode] = useState<CompareMode>('before');
  const [range, setRange] = useState<HomeRange>('2k');
  const [view, setView] = useState<PreviewView>(() =>
    window.matchMedia('(max-width: 767px), (prefers-reduced-motion: reduce)').matches ? '2d' : '3d',
  );
  const [selectedLayer, setSelectedLayer] = useState<CategoryKey | null>(null);
  const reducedMotion = useReducedMotion() === true;
  const { loadScenario } = useWorkbench();
  const home = useMemo(() => computeHomeShowcase(range), [range]);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px), (prefers-reduced-motion: reduce)');
    const update = () => {
      if (query.matches) {
        setView('2d');
      }
    };
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    setSelectedLayer(null);
  }, [range, mode]);

  const activeBreakdown = mode === 'before' ? home.before : home.plan.afterBreakdown;
  const activeConfig = mode === 'before' ? home.config : home.plan.healedConfig;
  const summary = activeBreakdown.summary;
  const segments = breakdownToSegments(activeBreakdown);
  const capacity = summary.gpuCapacityGib;
  const total = summary.totalReservedPeakGib;
  const overflow = total - capacity;
  const overflowing = summary.isOom;
  const healed = home.plan.isHealed;

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <span className={styles.heroTag}>
            <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
            本地计算 · 文件不上传
          </span>
          <h1 className={styles.title}>
            8G 显卡，
            <br />
            也能稳训大模型
          </h1>
          <p className={styles.subtitle}>
            先看清显存花在哪，再一键瘦身到安全线内。爆显存不再靠猜参数，每一步都有真实字节推导。
          </p>
          <div className={styles.actions}>
            <a className={styles.primaryButton} href="#/sandbox">
              <Gauge size={18} strokeWidth={1.8} aria-hidden="true" />
              打开显存沙盘
            </a>
            <a className={styles.secondaryButton} href="#/diagnose">
              <Search size={18} strokeWidth={1.8} aria-hidden="true" />
              我有报错要急救
            </a>
          </div>
          <p className={styles.trust}>
            <ShieldCheck size={14} strokeWidth={1.8} aria-hidden="true" />
            模型、日志与配置全程留在本机
          </p>
        </div>

        <div className={styles.compareCard} data-home-range={range} data-capacity={capacity}>
          <div className={styles.cardHeader}>
            <div>
              <span className={styles.cardEyebrow} data-testid="home-gpu-label">
                {home.gpu.name.replace('NVIDIA GeForce ', '')} · {modelDisplayName(home.model.modelId)}
              </span>
              <h2 className={styles.cardTitle}>优化前后，一眼看懂</h2>
            </div>
            <div className={styles.segmented} role="group" aria-label="对比状态">
              <button
                type="button"
                className={`${styles.segmentButton} ${mode === 'before' ? styles.segmentActive : ''}`}
                onClick={() => setMode('before')}
                aria-pressed={mode === 'before'}
              >
                优化前
              </button>
              <button
                type="button"
                className={`${styles.segmentButton} ${mode === 'after' ? styles.segmentActive : ''}`}
                onClick={() => setMode('after')}
                aria-pressed={mode === 'after'}
              >
                一键瘦身后
              </button>
            </div>
          </div>

          <div className={styles.previewControls}>
            <div className={styles.segmented} role="group" aria-label="首页序列长度预览">
              {(Object.keys(RANGE_OPTIONS) as HomeRange[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.segmentButton} ${range === key ? styles.segmentActive : ''}`}
                  onClick={() => setRange(key)}
                  aria-pressed={range === key}
                >
                  {RANGE_OPTIONS[key].label}
                </button>
              ))}
            </div>
            <div className={styles.segmented} role="group" aria-label="首页预览视图">
              <button
                type="button"
                className={`${styles.segmentButton} ${view === '3d' ? styles.segmentActive : ''}`}
                onClick={() => setView('3d')}
                aria-pressed={view === '3d'}
              >
                <Box size={14} strokeWidth={1.8} aria-hidden="true" />
                3D 解剖
              </button>
              <button
                type="button"
                className={`${styles.segmentButton} ${view === '2d' ? styles.segmentActive : ''}`}
                onClick={() => setView('2d')}
                aria-pressed={view === '2d'}
              >
                <Ruler size={14} strokeWidth={1.8} aria-hidden="true" />
                2D 标尺
              </button>
            </div>
          </div>

          <div className={styles.compareBody}>
            <span className={styles.compareHead}>
              <span className={styles.compareLabel}>预计显存占用</span>
              <motion.span
                key={`${range}-${mode}`}
                className={overflowing ? styles.badgeDanger : styles.badgeSuccess}
                data-testid="home-vram-badge"
                data-state={overflowing ? 'oom' : 'safe'}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: EASE_OUT }}
              >
                <span className={styles.badgeDot} aria-hidden="true" />
                {overflowing ? `超出 ${formatGib(overflow)} GB` : '安全运行'}
              </motion.span>
            </span>

            <span className={styles.bigNumber}>
              <span className="mono-num" data-testid="home-vram-value">
                {formatGib(total)}
              </span>
              <span className={`${styles.capacity} mono-num`}>/ {formatGib(capacity)} GB</span>
            </span>

            <div className={styles.bars} data-testid="home-visual">
              {view === '3d' ? (
                <Suspense
                  fallback={
                    <MemoryBar
                      segments={segments}
                      capacity={capacity}
                      size="sm"
                      showCapacityLabel={false}
                      animated={!reducedMotion}
                      selected={selectedLayer}
                    />
                  }
                >
                  <VramChamber3D
                    breakdown={activeBreakdown}
                    config={activeConfig}
                    immediate={reducedMotion}
                    exploded={false}
                    resetSignal={0}
                    viewpoint="iso"
                    reducedMotion={reducedMotion}
                    selectedLayer={selectedLayer}
                    mode="showcase"
                    onSelectLayer={setSelectedLayer}
                    onFailure={() => setView('2d')}
                  />
                </Suspense>
              ) : (
                <MemoryBar
                  segments={segments}
                  capacity={capacity}
                  size="sm"
                  showCapacityLabel={false}
                  animated={!reducedMotion}
                  selected={selectedLayer}
                  onSelect={setSelectedLayer}
                />
              )}
            </div>

            {selectedLayer ? (
              <span className={styles.formulaPeek} role="status">
                <strong>{CATEGORY_LABELS[selectedLayer]}</strong>
                <span>{formulaForLayer(activeBreakdown, selectedLayer)}</span>
              </span>
            ) : null}

            <span className={styles.compareFoot}>
              <span>
                {mode === 'before'
                  ? `优化前预计 ${formatGib(total)} GB，超出 ${formatGib(overflow)} GB`
                  : healed
                    ? `${home.plan.steps.length} 步瘦身后留出 ${formatGib(capacity - total)} GB 余量`
                    : `仍需再省 ${formatGib(total - capacity)} GB`}
              </span>
              <span className={styles.hint}>{RANGE_OPTIONS[range].label} 序列</span>
            </span>
          </div>

          <UnitNote />
          <p className={styles.demoNote}>首页预览独立计算 · 不写入沙盘配置 · 不联网</p>
        </div>
      </section>

      <section className={styles.scenes} aria-labelledby="scene-heading">
        <div className={styles.scenesHead}>
          <h2 id="scene-heading">从你遇到的麻烦开始</h2>
          <p>选一个场景，带着参数直接进入对应工作台。</p>
        </div>
        <div className={styles.sceneGrid}>
          {SCENES.map((scene) => {
            const Icon = scene.icon;
            return (
              <a
                key={scene.title}
                className={styles.sceneCard}
                href={scene.href}
                onClick={() => loadScenario(scene.scenario)}
              >
                <span className={`${styles.sceneIcon} ${scene.tone}`}>
                  <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className={styles.sceneTitle}>{scene.title}</span>
                <span className={styles.sceneDesc}>{scene.desc}</span>
                <span className={styles.sceneLink}>
                  {scene.link}
                  <ArrowRight size={16} strokeWidth={1.8} aria-hidden="true" />
                </span>
              </a>
            );
          })}
        </div>
      </section>

      <footer className={styles.footer}>
        <span>显存医生 · 核心引擎已通过 42 项测试 · 纯本地运行</span>
        <a className={styles.footerLink} href="#/benchmark">
          技术原理与真机校准
          <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
        </a>
      </footer>
    </div>
  );
}
