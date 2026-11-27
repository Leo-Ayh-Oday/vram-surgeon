import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  ChevronDown,
  ClipboardPaste,
  Search,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { parseOomTraceback, type OomDiagnosisResult, type OomRootCause } from '../core';
import { FragmentationMap } from '../components/FragmentationMap';
import { useWorkbench } from '../lib/workbench';
import { formatGib } from '../lib/vram';
import styles from './DiagnosePage.module.css';

type DiagnosePageProps = {
  scenario: string | null;
};

const SAMPLE_TRACEBACK = `torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.32 GiB. GPU 0 has a total capacity of 8.00 GiB of which 0 bytes is free. Of the allocated memory 5.12 GiB is allocated by PyTorch, and 1.18 GiB is reserved by PyTorch but unallocated. If reserved but unallocated memory is large try setting PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
  File "train.py", line 214, in <module>
    loss.backward()
RuntimeError: CUDA error: out of memory
CUDA kernel errors might be asynchronously reported at some other API call.`;

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

const ROOT_CAUSE_COPY: Record<OomRootCause, { title: string; desc: string }> = {
  ALLOCATOR_FRAGMENTATION: {
    title: '假性 OOM：碎片把显存拆散了',
    desc: '显卡总量其实够用，但空闲显存不连续，本次申请仍然失败。开启可扩展显存段后，通常可以把这个缺口补上。',
  },
  VOCAB_LOGITS_SPIKE: {
    title: '输出层词表峰值顶爆显存',
    desc: '大词表 logits 与交叉熵在反向传播时出现瞬时尖峰。可以开启融合交叉熵，跳过整张概率矩阵。',
  },
  ACTIVATION_EXPLOSION: {
    title: '激活值随序列长度爆炸',
    desc: '序列越长，注意力矩阵按平方增长。可以开启 Flash 注意力或梯度检查点，把激活峰值压下来。',
  },
  WEIGHT_OVERFLOW: {
    title: '模型权重本身就超出容量',
    desc: '当前显卡容量装不下这个精度下的权重。可以开启 QLoRA 4-bit 量化，把权重压到约四分之一。',
  },
  UNKNOWN: {
    title: '暂时没定位到明确死因',
    desc: '已解析出显存数字，但没有匹配到已知模式。可以查看解析细节，或直接到沙盘尝试一键瘦身。',
  },
};

export function DiagnosePage({ scenario }: DiagnosePageProps) {
  const {
    gpu,
    diagnosis: appliedDiagnosis,
    applyDiagnosis,
    scenario: activeScenario,
    loadScenario,
  } = useWorkbench();
  const [text, setText] = useState('');
  const [diagnosis, setDiagnosis] = useState<OomDiagnosisResult | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const resultRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (scenario !== 'frag') {
      return;
    }
    if (activeScenario !== 'frag') {
      loadScenario('frag');
    }
    if (appliedDiagnosis?.rawLog) {
      setText(appliedDiagnosis.rawLog);
      setDiagnosis(appliedDiagnosis);
    } else {
      setText((current) => (current.length === 0 ? SAMPLE_TRACEBACK : current));
    }
  }, [scenario, activeScenario, loadScenario, appliedDiagnosis]);

  useEffect(() => {
    if (!diagnosis) {
      return;
    }
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resultRef.current?.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [diagnosis]);

  const fillSample = () => {
    setText(SAMPLE_TRACEBACK);
    setDiagnosis(null);
    setDetailsOpen(false);
  };

  const analyze = () => {
    const content = text.trim().length === 0 ? SAMPLE_TRACEBACK : text;
    if (text.trim().length === 0) {
      setText(SAMPLE_TRACEBACK);
    }
    const result = parseOomTraceback(content);
    setDiagnosis(result);
    setDetailsOpen(false);
  };

  const handleFile = async (file: File) => {
    try {
      const content = await file.text();
      setText(content);
      setDiagnosis(null);
      setDetailsOpen(false);
    } catch {
      setDiagnosis(null);
    }
  };

  const parsed = diagnosis?.parsed === true;
  const capacity =
    diagnosis && diagnosis.totalCapacityGib > 0 ? diagnosis.totalCapacityGib : gpu.vramGb;
  const allocated = diagnosis?.allocatedGib ?? 0;
  const gap = diagnosis?.unallocatedGapGib ?? 0;
  const reserved = diagnosis?.reservedGib ?? 0;
  const tried = diagnosis?.triedToAllocateGib ?? 0;
  const unreserved = Math.max(0, capacity - reserved);
  const shortfall = Math.max(0, tried - unreserved);
  const rootCopy = diagnosis ? ROOT_CAUSE_COPY[diagnosis.rootCause] : null;
  const applied = appliedDiagnosis === diagnosis && diagnosis !== null;
  const scenarioChip = scenario === 'frag' ? '碎片假性 OOM' : null;

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <div>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>报错急救</h1>
            {scenarioChip ? <span className={styles.scenarioChip}>{scenarioChip}</span> : null}
          </div>
          <p className={styles.desc}>粘贴报错，先分清是真爆显存，还是碎片在作怪。</p>
        </div>
      </header>

      <section
        className={styles.inputCard}
        aria-label="报错输入"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) {
            void handleFile(file);
          }
        }}
      >
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>粘贴 OOM 报错</h2>
          <span className={styles.cardHint}>支持 PyTorch / CUDA 报错全文</span>
        </div>
        <textarea
          className={styles.textarea}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="把训练中断时的 CUDA out of memory 报错整段粘贴到这里……"
          spellCheck={false}
          aria-label="OOM 报错内容"
        />
        <div className={styles.toolbar}>
          <button type="button" className={styles.ghostButton} onClick={fillSample}>
            <ClipboardPaste size={16} strokeWidth={1.8} aria-hidden="true" />
            填入示例报错
          </button>
          <button type="button" className={styles.primaryButton} onClick={analyze}>
            <Search size={16} strokeWidth={1.8} aria-hidden="true" />
            开始分析
          </button>
        </div>
        <p className={styles.cardNote}>解析在本机完成，不会上传任何内容。</p>
        <button
          type="button"
          className={styles.fileButton}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} strokeWidth={1.8} aria-hidden="true" />
          也可以拖入或选择 .log / .txt 报错文件
        </button>
        <input
          ref={fileInputRef}
          className={styles.fileInput}
          type="file"
          accept=".log,.txt,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void handleFile(file);
            }
          }}
          tabIndex={-1}
          aria-hidden="true"
        />
      </section>

      <section className={styles.steps} aria-label="诊断流程">
        <div className={styles.step}>
          <span className={styles.stepIndex}>1</span>
          <div>
            <p className={styles.stepTitle}>粘贴报错</p>
            <p className={styles.stepDesc}>整段 CUDA 日志直接贴进来</p>
          </div>
        </div>
        <div className={styles.step}>
          <span className={styles.stepIndex}>2</span>
          <div>
            <p className={styles.stepTitle}>看空间透视</p>
            <p className={styles.stepDesc}>分清有效占用与碎片浪费</p>
          </div>
        </div>
        <div className={styles.step}>
          <span className={styles.stepIndex}>3</span>
          <div>
            <p className={styles.stepTitle}>应用修复</p>
            <p className={styles.stepDesc}>带着方案回到显存沙盘</p>
          </div>
        </div>
      </section>

      {diagnosis ? (
        <motion.section
          ref={resultRef}
          className={styles.resultCard}
          aria-label="诊断结果"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: EASE_OUT }}
        >
          {!parsed ? (
            <div className={styles.errorBox}>
              <TriangleAlert size={20} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <p className={styles.errorTitle}>没能从文本里识别出显存数字</p>
                <p className={styles.errorDesc}>
                  请确认报错里包含 “Tried to allocate … GiB” 与 “total capacity … GiB” 这样的完整片段，
                  或点击「填入示例报错」体验完整流程。
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className={styles.resultHead}>
                <div>
                  <h2 className={styles.cardTitle}>显卡空间透视</h2>
                  <p className={styles.resultSubtitle}>
                    {formatGib(capacity)} GB 容量里，已分配 {formatGib(allocated)} GB，另有 {formatGib(gap)} GB 预留但未分配。
                  </p>
                </div>
                <span className={styles.localBadge}>本地解析</span>
              </div>

              <FragmentationMap diagnosis={diagnosis} />

              <div className={styles.stats}>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>有效占用</span>
                  <span className={`${styles.statValue} mono-num`}>{formatGib(allocated)} GB</span>
                  <span className={styles.statCaption}>模型、梯度与激活的真实占用</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>碎片闲置</span>
                  <span className={`${styles.statValue} mono-num`}>{formatGib(gap)} GB</span>
                  <span className={styles.statCaption}>已预留，但拼不成连续块</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>本次申请</span>
                  <span className={`${styles.statValue} ${styles.statValueDanger} mono-num`}>
                    {formatGib(tried)} GB
                  </span>
                  <span className={styles.statCaption}>
                    {shortfall > 0 ? `超过未预留容量 ${formatGib(shortfall)} GB` : '申请处于未预留容量范围内'}
                  </span>
                </div>
              </div>

              <div className={styles.conclusion}>
                <TriangleAlert size={18} strokeWidth={1.8} aria-hidden="true" />
                <div>
                  <p className={styles.conclusionTitle}>{rootCopy?.title}</p>
                  <p className={styles.conclusionDesc}>{rootCopy?.desc}</p>
                </div>
              </div>

              <div className={styles.actions}>
                <a
                  className={styles.primaryButton}
                  href="#/sandbox?scenario=frag"
                  onClick={() => {
                    loadScenario('frag');
                    applyDiagnosis(diagnosis);
                  }}
                >
                  应用修复方案并前往沙盘
                  <ArrowRight size={16} strokeWidth={1.8} aria-hidden="true" />
                </a>
                <button
                  type="button"
                  className={styles.ghostButton}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                  aria-expanded={detailsOpen}
                >
                  查看解析细节
                  <ChevronDown
                    size={16}
                    strokeWidth={1.8}
                    className={`${styles.chevron} ${detailsOpen ? styles.chevronOpen : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
              {applied ? <p className={styles.appliedNote}>诊断已带入沙盘，点击一键瘦身执行修复步骤。</p> : null}

              {detailsOpen ? (
                <motion.pre
                  className={styles.details}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16, ease: EASE_OUT }}
                >{`根因判定   ${diagnosis.rootCause}
尝试申请   ${formatGib(tried)} GB
已分配     ${formatGib(allocated)} GB
已预留     ${formatGib(reserved)} GB
碎片缺口   ${formatGib(gap)} GB
可用容量   ${formatGib(capacity)} GB
判定依据   ${diagnosis.evidence}`}</motion.pre>
              ) : null}
            </>
          )}
        </motion.section>
      ) : null}
    </div>
  );
}