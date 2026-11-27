import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  FolderOpen,
  ScanLine,
  X,
} from 'lucide-react';
import { parseLocalConfig, parseOomTraceback } from '../core';
import {
  DIRECTORY_SCAN_LIMITS,
  scanDirectory,
  scanFileInput,
  type DirectoryPickerWindow,
  type DirectoryScanResult,
  type LocalCandidateKind,
  type LocalFileCandidate,
} from '../lib/directoryScanner';
import { parseOwnedLlamaFactoryYaml } from '../lib/ownedYaml';
import { parseTelemetryReport } from '../lib/telemetry';
import { useWorkbench } from '../lib/workbench';
import styles from './ImportModal.module.css';

type ImportModalProps = {
  onClose: () => void;
};

type Status =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'success'; text: string };

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const EASE_IN: [number, number, number, number] = [0.7, 0, 0.84, 0];

const KIND_LABELS: Record<LocalCandidateKind, string> = {
  'model-config': '模型 config.json',
  telemetry: '遥测报告',
  'training-yaml': 'LLaMA-Factory YAML',
  'oom-log': 'OOM 日志',
};

export function ImportModal({ onClose }: ImportModalProps) {
  const { setCustomModel, patchConfig, applyDiagnosis, setTelemetry } = useWorkbench();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [scan, setScan] = useState<DirectoryScanResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const supportsDirectoryPicker =
    typeof window !== 'undefined' &&
    typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const showScan = (result: DirectoryScanResult) => {
    setScan(result);
    if (result.candidates.length === 0) {
      setStatus({
        kind: 'error',
        text:
          result.issues.length > 0
            ? '没有可导入的候选文件；请查看下方的跳过、上限或权限原因。'
            : '没有发现 config.json、telemetry_report.json、YAML、TXT 或 LOG 候选。',
      });
      return;
    }
    setStatus({
      kind: 'success',
      text: `发现 ${result.candidates.length} 个候选文件。请逐个选择要导入的文件；未自动选择第一项。`,
    });
  };

  const runDirectoryScan = async () => {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) {
      setStatus({
        kind: 'error',
        text: '当前浏览器不支持 showDirectoryPicker，已启用“选择多个文件（降级）”路径；该路径不会自动递归。',
      });
      fileInputRef.current?.click();
      return;
    }
    setStatus({ kind: 'busy', text: '正在本地扫描目录，文件不会上传…' });
    try {
      const directory = await picker({ mode: 'read' });
      showScan(await scanDirectory(directory));
    } catch (error) {
      setScan(null);
      setStatus({
        kind: 'error',
        text:
          error instanceof DOMException && error.name === 'AbortError'
            ? '你取消了目录选择，或目录读取权限被拒绝；未读取任何文件。'
            : `目录扫描失败或权限被拒绝：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const runFileScan = async (files: FileList | readonly File[]) => {
    const selected = Array.from(files);
    if (selected.length === 0) {
      return;
    }
    setStatus({ kind: 'busy', text: '正在本地读取所选文件…' });
    try {
      showScan(await scanFileInput(selected));
    } catch (error) {
      setStatus({
        kind: 'error',
        text: `文件读取失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const importCandidate = (candidate: LocalFileCandidate) => {
    try {
      switch (candidate.kind) {
        case 'model-config': {
          const model = parseLocalConfig(
            candidate.content,
            candidate.name.replace(/\.json$/i, ''),
          );
          setCustomModel(model);
          window.location.hash = '#/sandbox';
          onClose();
          return;
        }
        case 'telemetry': {
          const report = parseTelemetryReport(candidate.content);
          setTelemetry(report);
          window.location.hash = '#/benchmark';
          onClose();
          return;
        }
        case 'training-yaml': {
          const imported = parseOwnedLlamaFactoryYaml(candidate.content);
          patchConfig(imported.patch);
          setStatus({
            kind: 'success',
            text: `已导入自有 YAML。未编码字段保持当前值：${imported.preservedFields.join('、')}。${
              imported.ignoredFields.length > 0
                ? `已知生成字段已忽略：${imported.ignoredFields.join('、')}。`
                : ''
            }`,
          });
          return;
        }
        case 'oom-log': {
          const diagnosis = parseOomTraceback(candidate.content);
          if (!diagnosis.parsed) {
            setStatus({ kind: 'error', text: '日志中未识别到可用的 PyTorch OOM 数字。' });
            return;
          }
          applyDiagnosis(diagnosis);
          window.location.hash = '#/diagnose?scenario=frag';
          onClose();
          return;
        }
      }
    } catch (error) {
      setStatus({
        kind: 'error',
        text: error instanceof Error ? error.message : '导入失败，请检查文件内容。',
      });
    }
  };

  return (
    <motion.div
      className={styles.overlay}
      role="presentation"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
    >
      <motion.div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        onClick={(event) => event.stopPropagation()}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void runFileScan(event.dataTransfer.files);
        }}
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 4, transition: { duration: 0.12, ease: EASE_IN } }}
        transition={{ duration: 0.18, ease: EASE_OUT }}
      >
        <div className={styles.header}>
          <div>
            <h2 id="import-modal-title" className={styles.title}>
              导入本机配置
            </h2>
            <p className={styles.subtitle}>
              识别模型、遥测、自有训练 YAML 或 OOM 日志，全程只在本机读取。
            </p>
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label="关闭导入弹窗" autoFocus>
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.options}>
          <button type="button" className={styles.option} onClick={() => void runDirectoryScan()}>
            <span className={styles.optionIcon}>
              <ScanLine size={18} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <span className={styles.optionBody}>
              <span className={styles.optionTitle}>扫描本地目录</span>
              <span className={styles.optionDesc}>
                {supportsDirectoryPicker ? 'Chromium 目录选择器 · 递归发现候选文件' : '目录 API 不可用 · 点击后进入多文件降级'}
              </span>
            </span>
            <span className={styles.optionTag}>{supportsDirectoryPicker ? '递归' : '降级'}</span>
          </button>

          <button
            type="button"
            className={styles.option}
            onClick={() => fileInputRef.current?.click()}
            data-testid="file-fallback"
          >
            <span className={styles.optionIcon}>
              <FolderOpen size={18} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <span className={styles.optionBody}>
              <span className={styles.optionTitle}>选择多个文件（降级）</span>
              <span className={styles.optionDesc}>不依赖目录 API；可一次选择多个候选，需手动逐项导入</span>
            </span>
            <span className={styles.optionTag}>多选</span>
          </button>

          <div className={styles.option}>
            <span className={styles.optionIcon}>
              <FileUp size={18} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <span className={styles.optionBody}>
              <span className={styles.optionTitle}>拖入一个或多个文件</span>
              <span className={styles.optionDesc}>与目录扫描共用候选列表和大小上限</span>
            </span>
            <span className={styles.optionTag}>本地</span>
          </div>
        </div>

        <p className={styles.limits}>
          深度 ≤ {DIRECTORY_SCAN_LIMITS.maxDepth} · 文件 ≤ {DIRECTORY_SCAN_LIMITS.maxFiles} · 单文本 ≤ 2 MiB · 总读取 ≤ 10 MiB；
          跳过 .git / node_modules / dist / .venv / venv / __pycache__ 与模型权重。
        </p>

        {status.kind !== 'idle' ? (
          <p
            className={`${styles.status} ${
              status.kind === 'error'
                ? styles.statusError
                : status.kind === 'success'
                  ? styles.statusSuccess
                  : styles.statusBusy
            }`}
            role="status"
          >
            {status.text}
          </p>
        ) : null}

        {scan ? (
          <section className={styles.scanResult} aria-label="目录扫描结果">
            <div className={styles.scanSummary}>
              <span>{scan.source === 'directory-picker' ? '目录选择器' : '多文件降级'}</span>
              <span>
                已访问 {scan.stats.visitedFiles} 文件 · 读取 {(scan.stats.readBytes / 1024 / 1024).toFixed(2)} MiB · 深度 {scan.stats.maxDepth}
              </span>
            </div>

            {scan.candidates.length > 0 ? (
              <div className={styles.candidateList}>
                {scan.candidates.map((candidate) => (
                  <button
                    type="button"
                    className={styles.candidate}
                    key={candidate.id}
                    onClick={() => importCandidate(candidate)}
                    data-candidate-kind={candidate.kind}
                  >
                    <span className={styles.candidateBody}>
                      <span className={styles.candidateName}>{candidate.path}</span>
                      <span className={styles.candidateMeta}>
                        {KIND_LABELS[candidate.kind]} · {(candidate.size / 1024).toFixed(1)} KiB
                      </span>
                    </span>
                    <span className={styles.candidateAction}>导入</span>
                  </button>
                ))}
              </div>
            ) : null}

            {scan.issues.length > 0 ? (
              <div className={styles.issueList} aria-label="跳过、上限与错误">
                {scan.issues.map((issue, index) => (
                  <p className={styles.issue} key={`${issue.path}:${index}`}>
                    <AlertTriangle size={13} strokeWidth={1.8} aria-hidden="true" />
                    <span>
                      <strong>{issue.kind === 'skipped' ? '已跳过' : issue.kind === 'limit' ? '达到上限' : '读取错误'}</strong>
                      {' '}{issue.path}：{issue.detail}
                    </span>
                  </p>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        <p className={styles.note}>
          任意第三方 YAML 明确不支持；只接受带 VRAM Surgeon 头标记的本工具生成文件。所有文件均不上传。
        </p>

        <div className={styles.footer}>
          {status.kind === 'success' && scan?.candidates.some((candidate) => candidate.kind === 'training-yaml') ? (
            <span className={styles.localSuccess}>
              <CheckCircle2 size={14} strokeWidth={1.8} aria-hidden="true" />
              已应用到你主动选择的 YAML
            </span>
          ) : null}
          <button type="button" className={styles.closeButton} onClick={onClose}>
            关闭
          </button>
        </div>

        <input
          ref={fileInputRef}
          className={styles.fileInput}
          type="file"
          accept=".json,.yaml,.yml,.txt,.log"
          multiple
          onChange={(event) => {
            if (event.target.files) {
              void runFileScan(event.target.files);
            }
            event.target.value = '';
          }}
          tabIndex={-1}
          aria-hidden="true"
        />
      </motion.div>
    </motion.div>
  );
}
