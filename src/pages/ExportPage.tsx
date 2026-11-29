import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileCog,
  Info,
  Monitor,
  Terminal,
  TriangleAlert,
} from 'lucide-react';
import {
  generateArtifacts,
  type ChecklistSeverity,
} from '../core';
import { useWorkbench } from '../lib/workbench';
import styles from './ExportPage.module.css';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

type Framework = {
  id: string;
  name: string;
  desc: string;
  filename: string;
  tag: string;
  icon: typeof FileCode2;
  code: string;
};

const SEVERITY_CLASS: Record<ChecklistSeverity, string> = {
  critical: styles.severityCritical,
  warning: styles.severityWarning,
  info: styles.severityInfo,
};

export function ExportPage() {
  const { gpu, model, config, breakdown, plan, healStatus } = useWorkbench();
  const completedPlan = healStatus === 'complete' ? plan : null;
  const artifacts = useMemo(
    () => generateArtifacts(model, gpu, config, breakdown, completedPlan ?? undefined),
    [model, gpu, config, breakdown, completedPlan],
  );

  const frameworks = useMemo<readonly Framework[]>(
    () => [
      {
        id: 'llamafactory',
        name: 'LLaMA-Factory 配置',
        desc: '一份可直接喂给训练器的 QLoRA 配置。',
        filename: 'llamafactory_sft.yaml',
        tag: 'YAML',
        icon: FileCog,
        code: artifacts.llamaFactoryYaml,
      },
      {
        id: 'unsloth',
        name: 'Unsloth 脚本',
        desc: '显存优先的轻量训练入口脚本。',
        filename: 'train_unsloth.py',
        tag: 'PY',
        icon: FileCode2,
        code: artifacts.unslothPythonScript,
      },
      {
        id: 'windows',
        name: 'Windows 启动脚本',
        desc: '带碎片缓解环境变量的 PowerShell。',
        filename: 'run_windows.ps1',
        tag: 'PS1',
        icon: Monitor,
        code: artifacts.launchPowerShellScript,
      },
      {
        id: 'linux',
        name: 'Linux 启动脚本',
        desc: '同样的配置，换到 CUDA 环境直接跑。',
        filename: 'run_linux.sh',
        tag: 'SH',
        icon: Terminal,
        code: artifacts.launchShellScript,
      },
    ],
    [artifacts],
  );

  const [activeId, setActiveId] = useState(frameworks[0].id);
  const [copied, setCopied] = useState(false);
  const active = frameworks.find((framework) => framework.id === activeId) ?? frameworks[0];

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timeout = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(active.code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const downloadCode = () => {
    const blob = new Blob([active.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = active.filename;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <div>
          <h1 className={styles.title}>导出脚本</h1>
          <p className={styles.desc}>把当前沙盘配置变成能直接跑的文件。</p>
        </div>
        <span className={styles.liveChip}>
          <span className={styles.liveDot} aria-hidden="true" />
          {completedPlan ? '基于术后配置' : '基于当前配置'}实时生成
        </span>
      </header>

      <div className={styles.layout}>
        <div className={styles.frameworkList} role="group" aria-label="导出格式">
          {frameworks.map((framework) => {
            const Icon = framework.icon;
            const activeCard = framework.id === activeId;
            return (
              <button
                key={framework.id}
                type="button"
                aria-pressed={activeCard}
                className={`${styles.frameworkCard} ${activeCard ? styles.frameworkActive : ''}`}
                onClick={() => setActiveId(framework.id)}
              >
                <span className={styles.frameworkIcon}>
                  <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className={styles.frameworkBody}>
                  <span className={styles.frameworkName}>{framework.name}</span>
                  <span className={styles.frameworkDesc}>{framework.desc}</span>
                </span>
                <span className={styles.frameworkTag}>{framework.tag}</span>
              </button>
            );
          })}
        </div>

        <section className={styles.codeCard} aria-label="脚本预览">
          <div className={styles.codeHead}>
            <div className={styles.codeIdentity}>
              <span className={`${styles.filename} mono-num`}>{active.filename}</span>
              <span className={styles.fileTag}>{active.tag}</span>
            </div>
            <div className={styles.codeActions}>
              <button
                type="button"
                className={styles.actionButton}
                onClick={copyCode}
                aria-label="复制当前脚本"
              >
                {copied ? (
                  <Check size={15} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Copy size={15} strokeWidth={1.8} aria-hidden="true" />
                )}
                {copied ? '已复制' : '复制'}
              </button>
              <button
                type="button"
                className={styles.iconAction}
                onClick={downloadCode}
                aria-label="下载当前脚本"
              >
                <Download size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className={styles.codeBody} tabIndex={0} role="region" aria-label="可滚动脚本预览">
            <motion.pre
              key={active.id}
              className={styles.code}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
            >
              <code>{active.code}</code>
            </motion.pre>
          </div>
          <p className={styles.codeNote}>
            由核心引擎生成 · {completedPlan ? '已按术后配置生成' : '基于当前沙盘配置生成'}
          </p>
        </section>
      </div>

      <section className={styles.checklist} aria-labelledby="checklist-title">
        <h2 id="checklist-title" className={styles.checklistTitle}>
          导出前的检查清单
        </h2>
        <ul className={styles.checkList}>
          {artifacts.checklist.map((item) => (
            <li
              key={item.id}
              className={`${styles.checkItem} ${SEVERITY_CLASS[item.severity]}`}
            >
              <span className={styles.checkIcon}>
                {item.severity === 'info' ? (
                  <Info size={16} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <TriangleAlert size={16} strokeWidth={1.8} aria-hidden="true" />
                )}
              </span>
              <div className={styles.checkBody}>
                <p className={styles.checkTitle}>{item.title}</p>
                <p className={styles.checkDetail}>{item.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}