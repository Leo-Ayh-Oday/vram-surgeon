import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  type AnimationPlaybackControls,
  type MotionValue,
} from 'framer-motion';
import { CATEGORY_LABELS, type CategoryKey, type SegmentDatum } from '../lib/vram';
import styles from './MemoryBar.module.css';

type MemoryBarProps = {
  segments: readonly SegmentDatum[];
  capacity: number;
  size?: 'sm' | 'lg';
  showCapacityLabel?: boolean;
  animated?: boolean;
  selected?: CategoryKey | null;
  onSelect?: (key: CategoryKey) => void;
};

type SegmentMotion = {
  x: MotionValue<number>;
  scaleX: MotionValue<number>;
};

type SegmentGeometry = {
  width: number;
  left: number;
};

type BarGeometry = {
  segments: Record<CategoryKey, SegmentGeometry>;
  capacityPct: number;
  overflowPct: number;
};

const SEGMENT_CLASS: Record<CategoryKey, string> = {
  weights: styles.weights,
  gradopt: styles.gradopt,
  activations: styles.activations,
  logits: styles.logits,
  sysfrag: styles.sysfrag,
};

const SPRING = { type: 'spring', stiffness: 380, damping: 30, mass: 0.9 } as const;

export function MemoryBar({
  segments,
  capacity,
  size = 'lg',
  showCapacityLabel = true,
  animated = true,
  selected = null,
  onSelect,
}: MemoryBarProps) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const compressed = total > capacity * 3;
  const scale = compressed ? capacity * 3 : Math.max(total, capacity);
  const capacityPct = (capacity / scale) * 100;
  const overflowing = total > capacity;
  const interactive = typeof onSelect === 'function';
  const reduceMotion = useReducedMotion();
  const shouldAnimate = animated && !reduceMotion;
  const trackRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLSpanElement | null>(null);
  const [tooltipLeft, setTooltipLeft] = useState<number | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [hovered, setHovered] = useState<CategoryKey | null>(null);
  const tooltipId = useId();
  const animationsRef = useRef(new Map<MotionValue<number>, AnimationPlaybackControls>());
  const segmentElementsRef = useRef(new Map<CategoryKey, HTMLElement>());
  const previousGeometryRef = useRef<BarGeometry | null>(null);
  const segmentMotion: Record<CategoryKey, SegmentMotion> = {
    weights: { x: useMotionValue(0), scaleX: useMotionValue(1) },
    gradopt: { x: useMotionValue(0), scaleX: useMotionValue(1) },
    activations: { x: useMotionValue(0), scaleX: useMotionValue(1) },
    logits: { x: useMotionValue(0), scaleX: useMotionValue(1) },
    sysfrag: { x: useMotionValue(0), scaleX: useMotionValue(1) },
  };
  const capacityX = useMotionValue(0);
  const overflowScaleX = useMotionValue(1);
  const overflowPct = overflowing ? 100 - capacityPct : 0;

  useEffect(() => {
    const animations = animationsRef.current;
    return () => {
      for (const controls of animations.values()) {
        controls.stop();
      }
      animations.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const animateValue = (value: MotionValue<number>, target: number, velocity: number) => {
      animationsRef.current.set(value, animate(value, target, { ...SPRING, velocity }));
    };
    const stopAnimations = () => {
      for (const controls of animationsRef.current.values()) {
        controls.stop();
      }
      animationsRef.current.clear();
    };
    const applyTransform = (key: CategoryKey, x: number, scaleX: number) => {
      segmentElementsRef.current.get(key)?.style.setProperty(
        'transform',
        `translateX(${x}px) scaleX(${scaleX})`,
      );
    };
    const nextSegments = {} as Record<CategoryKey, SegmentGeometry>;
    let left = 0;
    for (const segment of segments) {
      const displayValue = compressed ? (segment.value / total) * scale : segment.value;
      const width = (displayValue / scale) * 100;
      nextSegments[segment.key] = { width, left };
      left += width;
    }
    const nextGeometry: BarGeometry = { segments: nextSegments, capacityPct, overflowPct };
    const previous = previousGeometryRef.current;
    const trackWidth = trackRef.current?.getBoundingClientRect().width ?? 0;
    const changed =
      previous !== null &&
      (Math.abs(previous.capacityPct - capacityPct) > 1e-9 ||
        Math.abs(previous.overflowPct - overflowPct) > 1e-9 ||
        segments.some((segment) => {
          const before = previous.segments[segment.key];
          const after = nextSegments[segment.key];
          return Math.abs(before.width - after.width) > 1e-9 || Math.abs(before.left - after.left) > 1e-9;
        }));

    if (!previous || !shouldAnimate || trackWidth === 0) {
      stopAnimations();
      for (const segment of segments) {
        segmentMotion[segment.key].x.set(0);
        segmentMotion[segment.key].scaleX.set(1);
        applyTransform(segment.key, 0, 1);
      }
      capacityX.set(0);
      overflowScaleX.set(1);
      previousGeometryRef.current = nextGeometry;
      return;
    }
    if (!changed) {
      return;
    }

    for (const segment of segments) {
      const motionValues = segmentMotion[segment.key];
      const before = previous.segments[segment.key];
      const after = nextSegments[segment.key];
      const xVelocity = motionValues.x.getVelocity();
      const scaleVelocity = motionValues.scaleX.getVelocity();
      animationsRef.current.get(motionValues.x)?.stop();
      animationsRef.current.get(motionValues.scaleX)?.stop();
      const visualLeft = (before.left / 100) * trackWidth + motionValues.x.get();
      const visualWidth = (before.width / 100) * trackWidth * motionValues.scaleX.get();
      const nextWidth = (after.width / 100) * trackWidth;
      motionValues.x.set(visualLeft - (after.left / 100) * trackWidth);
      motionValues.scaleX.set(nextWidth > 0 ? visualWidth / nextWidth : 0);
      applyTransform(
        segment.key,
        visualLeft - (after.left / 100) * trackWidth,
        nextWidth > 0 ? visualWidth / nextWidth : 0,
      );
      animateValue(motionValues.x, 0, xVelocity);
      animateValue(motionValues.scaleX, 1, scaleVelocity);
    }

    const capacityVelocity = capacityX.getVelocity();
    animationsRef.current.get(capacityX)?.stop();
    capacityX.set(((previous.capacityPct - capacityPct) / 100) * trackWidth);
    animateValue(capacityX, 0, capacityVelocity);

    const overflowVelocity = overflowScaleX.getVelocity();
    const previousOverflowWidth = (previous.overflowPct / 100) * trackWidth;
    const nextOverflowWidth = (overflowPct / 100) * trackWidth;
    const visualOverflowWidth = previousOverflowWidth * overflowScaleX.get();
    if (nextOverflowWidth > 0) {
      animationsRef.current.get(overflowScaleX)?.stop();
      overflowScaleX.set(visualOverflowWidth / nextOverflowWidth);
      animateValue(overflowScaleX, 1, overflowVelocity);
    } else {
      overflowScaleX.set(1);
    }
    previousGeometryRef.current = nextGeometry;
  }, [shouldAnimate, capacityPct, compressed, overflowPct, scale, segments, capacityX, overflowScaleX]);

  const hoveredIndex = segments.findIndex((segment) => segment.key === hovered);
  const hoveredSegment = hoveredIndex < 0 ? null : segments[hoveredIndex];
  const hoveredWidthPct = hoveredSegment
    ? ((compressed ? (hoveredSegment.value / total) * scale : hoveredSegment.value) / scale) * 100
    : 0;
  const tooltipCenterPct =
    hoveredIndex < 0
      ? 0
      : segments.slice(0, hoveredIndex).reduce((sum, segment) => {
          const displayValue = compressed ? (segment.value / total) * scale : segment.value;
          return sum + (displayValue / scale) * 100;
        }, 0) +
        hoveredWidthPct / 2;

  useLayoutEffect(() => {
    if (hoveredIndex < 0) {
      setTooltipLeft(null);
      return;
    }
    const updateTooltipLeft = () => {
      const nextTrackWidth = trackRef.current?.getBoundingClientRect().width ?? 0;
      const tooltipWidth = tooltipRef.current?.getBoundingClientRect().width ?? 0;
      setTrackWidth(nextTrackWidth);
      if (nextTrackWidth === 0 || tooltipWidth === 0) {
        return;
      }
      const center = (tooltipCenterPct / 100) * nextTrackWidth;
      const halfWidth = tooltipWidth / 2;
      setTooltipLeft(
        tooltipWidth >= nextTrackWidth
          ? nextTrackWidth / 2
          : Math.max(halfWidth, Math.min(center, nextTrackWidth - halfWidth)),
      );
    };
    updateTooltipLeft();
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateTooltipLeft);
    if (trackRef.current) {
      observer?.observe(trackRef.current);
    }
    if (tooltipRef.current) {
      observer?.observe(tooltipRef.current);
    }
    return () => observer?.disconnect();
  }, [hoveredIndex, tooltipCenterPct]);

  return (
    <span
      className={`${styles.wrap} ${size === 'sm' ? styles.sm : ''}`}
      role={interactive ? 'group' : 'img'}
      aria-label={`显存分布：共 ${total.toFixed(2)} GB，容量 ${capacity.toFixed(2)} GB，${
        overflowing ? `超出 ${(total - capacity).toFixed(2)} GB` : '处于安全范围'
      }`}
      data-transform-only="motion-values-x-scaleX"
    >
      <span className={styles.trackBox}>
        {overflowing && showCapacityLabel ? (
          <span className={styles.capacityLabel} style={{ left: `${capacityPct}%` }}>
            {capacity.toFixed(0)} GB 红线
          </span>
        ) : null}
        {compressed ? <span className={styles.compressedTag}>比例压缩 · 极端溢出</span> : null}

        <span className={styles.trackClip} ref={trackRef} data-memory-track-clip="true">
          <span className={styles.track}>
            {segments.map((segment) => {
              const displayValue = compressed ? (segment.value / total) * scale : segment.value;
              const widthPct = (displayValue / scale) * 100;
              const segmentClass = `${styles.segment} ${SEGMENT_CLASS[segment.key]}`;
              const motionValues = segmentMotion[segment.key];
              const style = { width: `${widthPct}%`, x: motionValues.x, scaleX: motionValues.scaleX };

              return interactive ? (
                <motion.button
                  key={segment.key}
                  type="button"
                  className={`${segmentClass} ${styles.interactive} ${
                    selected === segment.key ? styles.segmentSelected : ''
                  }`}
                  style={style}
                  initial={false}
                  ref={(element) => {
                    if (element) {
                      segmentElementsRef.current.set(segment.key, element);
                    } else {
                      segmentElementsRef.current.delete(segment.key);
                    }
                  }}
                  onClick={() => onSelect(segment.key)}
                  onMouseEnter={() => setHovered(segment.key)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(segment.key)}
                  onBlur={() => setHovered(null)}
                  aria-label={`查看${CATEGORY_LABELS[segment.key]}的公式明细`}
                  aria-pressed={selected === segment.key}
                  aria-describedby={hovered === segment.key ? tooltipId : undefined}
                  data-segment={segment.key}
                  data-selected={selected === segment.key ? 'true' : undefined}
                  data-value={segment.value}
                />
              ) : (
                <motion.span
                  key={segment.key}
                  className={segmentClass}
                  style={style}
                  initial={false}
                  ref={(element) => {
                    if (element) {
                      segmentElementsRef.current.set(segment.key, element);
                    } else {
                      segmentElementsRef.current.delete(segment.key);
                    }
                  }}
                  onMouseEnter={() => setHovered(segment.key)}
                  onMouseLeave={() => setHovered(null)}
                  data-segment={segment.key}
                  data-value={segment.value}
                />
              );
            })}
          </span>
        </span>
        {hoveredSegment ? (
          <span
            ref={tooltipRef}
            id={tooltipId}
            className={styles.tip}
            style={{
              left: tooltipLeft === null ? `${tooltipCenterPct}%` : `${tooltipLeft}px`,
              maxWidth: trackWidth > 0 ? `${trackWidth}px` : '100%',
            }}
            role="tooltip"
          >
            {CATEGORY_LABELS[hoveredSegment.key]} · {hoveredSegment.value.toFixed(2)} GB
          </span>
        ) : null}
        <motion.span
          className={styles.overflow}
          style={{
            left: `${capacityPct}%`,
            width: `${overflowPct}%`,
            opacity: overflowing ? 1 : 0,
            scaleX: overflowScaleX,
          }}
          initial={false}
          aria-hidden="true"
        />
        <motion.span
          className={styles.capacityLine}
          style={{ left: `${capacityPct}%`, x: capacityX }}
          initial={false}
          aria-hidden="true"
        />
      </span>
    </span>
  );
}
