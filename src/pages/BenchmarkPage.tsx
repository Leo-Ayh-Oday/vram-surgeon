import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FileJson,
  Laptop,
  Link2,
  Upload,
} from 'lucide-react';
import { UnitNote } from '../components/UnitNote';
import { useWorkbench } from '../lib/workbench';
import { DEFAULT_TELEMETRY } from '../lib/sampleTelemetry';
import {
  evaluateTelemetryPairing,
  isMockTelemetry,
  parseTelemetryReport,
  telemetryGpuName,
  telemetryPeak,
  validateTelemetryImportSize,
} from '../lib/telemetry';
import { formatGib, modelDisplayName } from '../lib/vram';
import styles from './BenchmarkPage.module.css';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];


type ImportStatus = { kind: 'idle' } | { kind: 'error'; text: string } | { kind: 'success'; text: string };

export function BenchmarkPage() {
  const {
    gpu,
    model,
    config,
    breakdown,
    telemetry,
    telemetryBinding,
    setTelemetry,
    confirmTelemetry,
  } = useWorkbench();
  const [copied, setCopied] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [status, setStatus] = useState<ImportStatus>({ kind: 'idle' });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const report = telemetry ?? DEFAULT_TELEMETRY;
  const probeCommand = `python python-probe/vram_telemetry_probe.py --model-id "${model.modelId}" --seq-len ${config.seqLen} --batch-size ${config.batchSize}`;
  const pairing = evaluateTelemetryPairing(
    report,
    gpu,
    model,
    config,
    telemetryBinding,
    breakdown.summary.totalReservedPeakGib,
  );
  const paired = pairing.status === 'paired';
  const isMock = isMockTelemetry(report);
  const measuredPeak = telemetryPeak(report);
  const measuredPct = Math.min(1, measuredPeak / report.gpu.totalCapacityGib);
  const theoreticalPct = Math.min(
    1,
    breakdown.summary.totalReservedPeakGib / report.gpu.totalCapacityGib,
  );
  const rawText = JSON.stringify(report, null, 2);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timeout = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const copyProbe = async () => {
    try {
      await navigator.clipboard.writeText(probeCommand);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const handleFile = async (file: File) => {
    if (!/\.json$/i.test(file.name)) {
      setStatus({ kind: 'error', text: '请选择 telemetry_report.json 文件。' });
      return;
    }
    try {
      validateTelemetryImportSize(file.size);
      const parsed = parseTelemetryReport(await file.text());
      setTelemetry(parsed);
      setStatus({
        kind: 'success',
        text: `已导入 ${parsed.probeVersion} · 峰值保留 ${formatGib(telemetryPeak(parsed))} GB；请重新确认配置绑定。`,
      });
    } catch (error) {
      setStatus({
        kind: 'error',
        text: error instanceof Error ? `解析失败：${error.message}` : '解析失败。',
      });
    }
  };

  const pairingMessage =
    pairing.status === 'paired'
      ? '已按当前指纹确认，可查看总偏差。'
      : pairing.status === 'stale'
        ? 'GPU、模型或训练配置已变化，原确认失效；请重新确认。'
        : pairing.status === 'gpu-mismatch'
          ? pairing.reason
          : pairing.status === 'missing'
            ? '尚未导入遥测。'
            : '探针不携带配置元数据，必须由你明确确认后才能计算偏差。';

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <div>
          <h1 className={styles.title}>真机校准</h1>
          <p className={styles.desc}>用真机数据，验证公式算得准不准。</p>
        </div>
        <span className={isMock ? styles.mockChip : styles.realChip}>
          <Laptop size={13} strokeWidth={1.8} aria-hidden="true" />
          {isMock ? 'MOCK · 待真机校准' : '真机数据已导入'}
        </span>
      </header>

      <section className={styles.compareCard} aria-label="理论 vs 真机对比" data-pairing-status={pairing.status}>
        <div className={styles.cardHead}>
          <div>
            <h2 className={styles.cardTitle}>理论公式计算 vs {telemetryGpuName(report)} 真机实测</h2>
            <p className={styles.cardSubtitle}>
              探针 {report.probeVersion} · 采集于 {report.capturedAtUtc.slice(0, 10)}
            </p>
          </div>
          <span className={paired ? styles.pairedBadge : styles.pendingBadge}>
            {paired ? (isMock ? '已配对 · MOCK' : '已配对') : '待确认'}
          </span>
        </div>

        <div className={styles.rails}>
          <div className={styles.rail}>
            <div className={styles.railHead}>
              <span className={styles.railLabel}>理论公式计算</span>
              <span className={`${styles.railValue} mono-num`} data-testid="theoretical-peak">
                {paired ? `${formatGib(breakdown.summary.totalReservedPeakGib)} GB` : '— GB'}
              </span>
            </div>
            <div className={`${styles.railTrack} ${paired ? '' : styles.railTrackPending}`} aria-hidden="true">
              {paired ? (
                <span
                  className={`${styles.railFill} ${styles.railFillTheoretical}`}
                  style={{ transform: `scaleX(${theoreticalPct})` }}
                />
              ) : (
                <span className={styles.railPendingText}>确认“这份遥测来自当前沙盘配置”后显示</span>
              )}
            </div>
          </div>

          <div className={styles.rail}>
            <div className={styles.railHead}>
              <span className={styles.railLabel}>
                {telemetryGpuName(report)} {report.gpu.totalCapacityGib} GB 实测峰值保留
              </span>
              <span className={`${styles.railValue} mono-num`}>
                {formatGib(measuredPeak)} GB
              </span>
            </div>
            <div className={styles.railTrack} aria-hidden="true">
              <span
                className={`${styles.railFill} ${styles.railFillMeasured}`}
                style={{ transform: `scaleX(${measuredPct})` }}
              />
            </div>
          </div>
        </div>

        <div className={styles.deltaRow}>
          <span className={styles.deltaLabel}>理论 / 实测总偏差</span>
          <span className={`${styles.deltaValue} mono-num`} data-testid="total-deviation">
            {paired && pairing.status === 'paired'
              ? `${pairing.deviation.signedGib >= 0 ? '+' : '−'}${formatGib(pairing.deviation.absoluteGib)} GB / ${
                  pairing.deviation.percent >= 0 ? '+' : '−'
                }${Math.abs(pairing.deviation.percent).toFixed(1)}%`
              : '—'}
          </span>
          <span className={styles.deltaNote}>
            {paired && isMock
              ? '仅比较 totalReservedPeakGib 与 max(samples.maxReservedGib)；MOCK 数据不代表真机误差。'
              : '仅比较总峰值，不伪造分项实测。'}
          </span>
        </div>

        <div className={styles.bindingCard} data-testid="telemetry-binding">
          <div className={styles.bindingHead}>
            <Link2 size={16} strokeWidth={1.8} aria-hidden="true" />
            <div>
              <h2 className={styles.bindingTitle}>配置绑定</h2>
              <p className={styles.bindingConfig}>
                {gpu.name.replace('NVIDIA GeForce ', '')} · {modelDisplayName(model.modelId)} ·{' '}
                {config.mode} · batch {config.batchSize} · seq {config.seqLen}
              </p>
            </div>
          </div>
          <p className={styles.bindingMessage} role="status">
            {pairingMessage}
          </p>
          <button
            type="button"
            className={styles.confirmButton}
            onClick={confirmTelemetry}
            disabled={
              paired ||
              pairing.status === 'missing' ||
              pairing.status === 'gpu-mismatch'
            }
          >
            <Check size={15} strokeWidth={1.8} aria-hidden="true" />
            {paired
              ? '已确认当前配置'
              : pairing.status === 'stale'
                ? '重新确认：这份遥测来自当前沙盘配置'
                : '这份遥测来自当前沙盘配置'}
          </button>
          <p className={styles.bindingNote}>配置由用户确认，探针未携带配置元数据</p>
          {telemetryBinding ? (
            <p className={styles.bindingNote}>确认时间 {telemetryBinding.confirmedAtUtc}</p>
          ) : null}
        </div>

        <UnitNote />

        <div className={styles.sampleStats}>
          <span>空载基线 {formatGib(report.calibration.emptyProcessBaselineGib)} GB</span>
          <span>碎片率 {(report.calibration.fragmentationRatio * 100).toFixed(1)}%</span>
          <span>
            测量带宽{' '}
            {report.calibration.measuredBandwidthGbPerSec === null
              ? '—'
              : `${report.calibration.measuredBandwidthGbPerSec.toFixed(1)} GB/s`}
          </span>
          <span>探针版本 {report.probeVersion}</span>
        </div>
      </section>

      <section
        className={styles.probeCard}
        aria-labelledby="probe-title"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) {
            void handleFile(file);
          }
        }}
      >
        <div className={styles.probeHead}>
          <div>
            <h2 id="probe-title" className={styles.cardTitle}>
              本地探针命令
            </h2>
            <p className={styles.cardSubtitle}>在仓库根目录运行完整探针，按当前模型、序列与 batch 采样。</p>
          </div>
          <button type="button" className={styles.copyButton} onClick={copyProbe}>
            {copied ? (
              <Check size={15} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Copy size={15} strokeWidth={1.8} aria-hidden="true" />
            )}
            {copied ? '已复制' : '复制命令'}
          </button>
        </div>

        <pre className={styles.code} tabIndex={0} role="region" aria-label="探针命令">
          {probeCommand}
        </pre>

        <div className={styles.importRow}>
          <button
            type="button"
            className={styles.importButton}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} strokeWidth={1.8} aria-hidden="true" />
            导入 telemetry_report.json
          </button>
          <span className={styles.importHint}>也可以直接拖入；只读取本机文件，不上传</span>
          <input
            ref={fileInputRef}
            className={styles.importInput}
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void handleFile(file);
              }
              event.target.value = '';
            }}
            tabIndex={-1}
            aria-hidden="true"
          />
        </div>
        {status.kind !== 'idle' ? (
          <p
            className={`${styles.importStatus} ${
              status.kind === 'error' ? styles.importError : styles.importSuccess
            }`}
            role="status"
          >
            {status.text}
          </p>
        ) : null}

        <button
          type="button"
          className={styles.rawToggle}
          onClick={() => setRawOpen(!rawOpen)}
          aria-expanded={rawOpen}
        >
          <FileJson size={15} strokeWidth={1.8} aria-hidden="true" />
          查看原始遥测数据
          <ChevronDown
            size={15}
            strokeWidth={1.8}
            className={`${styles.rawChevron} ${rawOpen ? styles.rawChevronOpen : ''}`}
            aria-hidden="true"
          />
        </button>
        {rawOpen ? (
          <motion.pre
            className={styles.rawJson}
            tabIndex={0}
            role="region"
            aria-label="原始遥测 JSON"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
          >
            {rawText}
          </motion.pre>
        ) : null}
      </section>

      <section className={styles.principles} aria-labelledby="principles-title">
        <div className={styles.principlesHead}>
          <h2 id="principles-title" className={styles.cardTitle}>
            省显存的三个关键
          </h2>
          <p className={styles.cardSubtitle}>不靠玄学，每一招都能在公式里找到对应的字节数变化。</p>
        </div>
        <div className={styles.principleGrid}>
          <article className={styles.principleCard}>
            <div className={styles.diagramBars} aria-hidden="true">
              <div className={styles.barLine}>
                <span className={styles.barLabel}>FP16</span>
                <span className={styles.barTrack}>
                  <span className={styles.barFillFull} />
                </span>
              </div>
              <div className={styles.barLine}>
                <span className={styles.barLabel}>NF4</span>
                <span className={styles.barTrack}>
                  <span className={styles.barFillQuarter} />
                </span>
              </div>
            </div>
            <h3 className={styles.principleTitle}>QLoRA 4-bit 量化</h3>
            <p className={styles.principleDesc}>权重常驻显存压到约四分之一，7B 模型也能塞进 8 GB。</p>
          </article>

          <article className={styles.principleCard}>
            <div className={styles.diagramMatrix} aria-hidden="true">
              <span />
              <span className={styles.tileHot} />
              <span />
              <span />
              <span className={styles.tileHot} />
              <span />
              <span />
              <span className={styles.tileHot} />
            </div>
            <h3 className={styles.principleTitle}>FlashAttention 分块计算</h3>
            <p className={styles.principleDesc}>注意力分块流式计算，S² 矩阵不再整块常驻显存。</p>
          </article>

          <article className={styles.principleCard}>
            <div className={styles.diagramMerge} aria-hidden="true">
              <span className={styles.mergeBlock}>词表</span>
              <span className={styles.mergeBlock}>损失</span>
              <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
              <span className={`${styles.mergeBlock} ${styles.mergeBlockHot}`}>融合</span>
            </div>
            <h3 className={styles.principleTitle}>融合交叉熵</h3>
            <p className={styles.principleDesc}>跳过完整的词表概率矩阵，长序列下的输出层峰值明显变小。</p>
          </article>
        </div>
      </section>
    </div>
  );
}
