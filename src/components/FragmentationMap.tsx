import { useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { OomDiagnosisResult } from '../core';
import { formatGib } from '../lib/vram';
import styles from './FragmentationMap.module.css';

type FragmentationMapProps = {
  diagnosis: OomDiagnosisResult;
};

const VIEW_WIDTH = 720;
const RAIL_X = 20;
const RAIL_WIDTH = 680;
const REQUEST_Y = 38;
const RAIL_Y = 112;
const RAIL_HEIGHT = 64;
const GAP_FRACTIONS = [0.16, 0.09, 0.19, 0.07, 0.14, 0.1, 0.17, 0.08] as const;
const SPRING = { stiffness: 380, damping: 30, mass: 0.9 } as const;

function ratio(value: number, capacity: number) {
  return capacity > 0 ? Math.min(1, Math.max(0, value / capacity)) : 0;
}

export function FragmentationMap({ diagnosis }: FragmentationMapProps) {
  const patternId = `fragment-${useId().replace(/:/g, '')}`;
  const reducedMotion = useReducedMotion() === true;
  const capacity = diagnosis.totalCapacityGib;
  const allocatedRatio = ratio(diagnosis.allocatedGib, capacity);
  const gapRatio = ratio(diagnosis.unallocatedGapGib, capacity);
  const requestRatio = ratio(diagnosis.triedToAllocateGib, capacity);
  const allocatedWidth = RAIL_WIDTH * allocatedRatio;
  const gapWidth = RAIL_WIDTH * gapRatio;
  const gapX = RAIL_X + allocatedWidth;

  return (
    <figure className={styles.figure} data-testid="fragmentation-map">
      <svg
        className={styles.svg}
        viewBox={`0 0 ${VIEW_WIDTH} 244`}
        role="img"
        aria-label={`显存空间示意：容量 ${formatGib(capacity)} GB，已分配 ${formatGib(diagnosis.allocatedGib)} GB，预留但未分配 ${formatGib(diagnosis.unallocatedGapGib)} GB，本次申请 ${formatGib(diagnosis.triedToAllocateGib)} GB。当前探针未提供最大连续空闲指标。`}
        data-capacity={capacity}
        data-allocated={diagnosis.allocatedGib}
        data-gap={diagnosis.unallocatedGapGib}
        data-tried={diagnosis.triedToAllocateGib}
        data-request-ratio={requestRatio}
      >
        <title>OOM 显存碎片空间示意</title>
        <desc>
          左侧为已分配显存，右侧为预留但未分配的碎片，顶部红色申请块按容量比例绘制。碎块形状仅为示意，不是探针实测布局。
        </desc>
        <defs>
          <pattern id={patternId} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="10" height="10" fill="var(--surface-muted)" />
            <line x1="0" y1="0" x2="0" y2="10" stroke="var(--border-strong)" strokeWidth="3" />
          </pattern>
        </defs>

        <text x={RAIL_X} y={20} className={styles.svgLabel}>
          本次申请 · 按显卡容量比例
        </text>
        <rect
          data-testid="fragmentation-request-track"
          x={RAIL_X}
          y={REQUEST_Y}
          width={RAIL_WIDTH}
          height="34"
          rx="6"
          className={styles.requestTrack}
        />
        <motion.rect
          data-testid="fragmentation-request"
          x={RAIL_X}
          y={REQUEST_Y}
          width={RAIL_WIDTH}
          height="34"
          rx="6"
          className={styles.requestBlock}
          style={{ transformBox: 'fill-box', transformOrigin: 'left center' }}
          initial={reducedMotion ? { opacity: 1, scaleX: requestRatio } : { opacity: 0, scaleX: 0 }}
          animate={{ opacity: 1, scaleX: requestRatio }}
          transition={reducedMotion ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.18 } }}
        />

        <text x={RAIL_X} y={100} className={styles.svgLabel}>
          {formatGib(capacity)} GB 容量
        </text>
        <rect
          x={RAIL_X}
          y={RAIL_Y}
          width={RAIL_WIDTH}
          height={RAIL_HEIGHT}
          rx="8"
          className={styles.rail}
        />
        <g data-testid="fragmentation-allocated" data-gib={diagnosis.allocatedGib}>
          {Array.from({ length: 6 }, (_, index) => {
            const blockWidth = Math.max(0, allocatedWidth / 6 - 3);
            return (
              <rect
                key={index}
                x={RAIL_X + (allocatedWidth / 6) * index + 1.5}
                y={RAIL_Y + 2}
                width={blockWidth}
                height={RAIL_HEIGHT - 4}
                rx="3"
                className={styles.allocatedBlock}
              />
            );
          })}
        </g>
        <g data-testid="fragmentation-gap" data-gib={diagnosis.unallocatedGapGib}>
          {GAP_FRACTIONS.map((fraction, index) => {
            const preceding = GAP_FRACTIONS.slice(0, index).reduce((sum, value) => sum + value, 0);
            return (
              <rect
                key={index}
                x={gapX + gapWidth * preceding + 2}
                y={RAIL_Y + 2}
                width={Math.max(0, gapWidth * fraction - 4)}
                height={RAIL_HEIGHT - 4}
                rx="2"
                fill={`url(#${patternId})`}
                className={styles.gapBlock}
              />
            );
          })}
        </g>
        <line
          x1={RAIL_X + allocatedWidth}
          y1={RAIL_Y - 6}
          x2={RAIL_X + allocatedWidth}
          y2={RAIL_Y + RAIL_HEIGHT + 6}
          className={styles.divider}
        />
        <text x={RAIL_X} y={204} className={styles.regionLabel}>
          已分配
        </text>
        <text x={RAIL_X + RAIL_WIDTH} y={204} textAnchor="end" className={styles.regionLabel}>
          预留但未分配 / 其余容量
        </text>
        <text x={RAIL_X} y={228} className={styles.svgNote}>
          碎块与窄缝为空间关系示意，不代表实测块大小或最大连续段。
        </text>
      </svg>
      <figcaption className={styles.caption}>
        <span><i className={styles.allocatedDot} aria-hidden="true" />已分配 {formatGib(diagnosis.allocatedGib)} GB</span>
        <span><i className={styles.gapDot} aria-hidden="true" />碎片闲置 {formatGib(diagnosis.unallocatedGapGib)} GB</span>
        <span><i className={styles.requestDot} aria-hidden="true" />申请 {formatGib(diagnosis.triedToAllocateGib)} GB</span>
      </figcaption>
      <p className={styles.disclosure}>当前探针未提供最大连续空闲指标</p>
    </figure>
  );
}
