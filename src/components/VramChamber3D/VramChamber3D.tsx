import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrainingConfig, VramBreakdown } from '../../core';
import { CATEGORY_LABELS, breakdownToSegments, formatGib, type CategoryKey } from '../../lib/vram';
import { MemoryBar } from '../MemoryBar';
import { ChamberEngine, type ChamberViewpoint } from './chamberEngine';
import { deriveChamberLayout } from './chamberMath';
import styles from './VramChamber3D.module.css';

const LAYER_KEYS: CategoryKey[] = ['sysfrag', 'weights', 'gradopt', 'activations', 'logits'];

function supportsWebGL2(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    if (!context) {
      return false;
    }
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

type VramChamber3DProps = {
  breakdown: VramBreakdown;
  config: TrainingConfig;
  immediate: boolean;
  exploded: boolean;
  resetSignal: number;
  viewpoint: ChamberViewpoint;
  reducedMotion: boolean;
  selectedLayer?: CategoryKey | null;
  mode?: 'sandbox' | 'showcase';
  onSelectLayer: (key: CategoryKey | null) => void;
  onFailure: () => void;
};

export function VramChamber3D({
  breakdown,
  config,
  immediate,
  exploded,
  resetSignal,
  viewpoint,
  reducedMotion,
  selectedLayer,
  mode = 'sandbox',
  onSelectLayer,
  onFailure,
}: VramChamber3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ChamberEngine | null>(null);
  const labelElementsRef = useRef(new Map<CategoryKey, HTMLElement>());
  const onSelectRef = useRef(onSelectLayer);
  const onFailureRef = useRef(onFailure);
  const initialViewpointRef = useRef(viewpoint);
  const initialReducedMotionRef = useRef(reducedMotion);
  const [internalSelected, setInternalSelected] = useState<CategoryKey | null>(null);
  const [failed, setFailed] = useState(false);
  const selected = selectedLayer === undefined ? internalSelected : selectedLayer;
  const layout = useMemo(() => deriveChamberLayout(breakdown, config), [breakdown, config]);
  const segments = useMemo(() => breakdownToSegments(breakdown), [breakdown]);

  const selectLayer = (key: CategoryKey | null) => {
    setInternalSelected(key);
    onSelectRef.current(key);
  };

  useEffect(() => {
    onSelectRef.current = onSelectLayer;
    onFailureRef.current = onFailure;
  }, [onSelectLayer, onFailure]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    if (!supportsWebGL2()) {
      setFailed(true);
      onFailureRef.current();
      return;
    }
    let engine: ChamberEngine;
    try {
      engine = new ChamberEngine(container, initialViewpointRef.current, initialReducedMotionRef.current, {
        onSelectLayer: selectLayer,
        onError: () => {
          setFailed(true);
          onFailureRef.current();
        },
      });
    } catch {
      setFailed(true);
      onFailureRef.current();
      return;
    }
    engineRef.current = engine;
    engine.updateTargets(layout, true);
    engine.setLayerElements(Object.fromEntries(labelElementsRef.current));
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (selected) {
      engineRef.current?.focusLayer(selected);
    } else {
      engineRef.current?.clearFocus();
    }
  }, [selected]);

  useEffect(() => {
    engineRef.current?.updateTargets(layout, immediate);
  }, [layout, immediate]);

  useEffect(() => {
    engineRef.current?.setLayerElements(Object.fromEntries(labelElementsRef.current));
  }, [layout]);

  useEffect(() => {
    engineRef.current?.setViewpoint(viewpoint);
  }, [viewpoint]);

  useEffect(() => {
    engineRef.current?.setExploded(exploded);
  }, [exploded]);

  useEffect(() => {
    engineRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    if (resetSignal > 0) {
      selectLayer(null);
      engineRef.current?.resetView();
    }
  }, [resetSignal]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      selectLayer(null);
      engineRef.current?.clearFocus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (failed) {
    return (
      <MemoryBar
        segments={segments}
        capacity={breakdown.summary.gpuCapacityGib}
        size={mode === 'showcase' ? 'sm' : 'lg'}
        animated={!reducedMotion}
        selected={selected}
        onSelect={selectLayer}
      />
    );
  }

  return (
    <div
      className={`${styles.root} ${mode === 'showcase' ? styles.showcase : ''}`}
      ref={containerRef}
      data-testid="vram-chamber-3d"
      data-chamber-mode={mode}
    >
      <div className={styles.labels} aria-label="显存层级">
        {LAYER_KEYS.map((key) => {
          const layer = layout.layers.find((item) => item.key === key);
          return (
            <button
              key={key}
              ref={(element) => {
                if (element) {
                  labelElementsRef.current.set(key, element);
                } else {
                  labelElementsRef.current.delete(key);
                }
              }}
              type="button"
              className={`${styles.layerLabel} ${selected === key ? styles.layerLabelActive : ''}`}
              aria-label={`查看${CATEGORY_LABELS[key]}的公式明细`}
              aria-pressed={selected === key}
              data-chamber-layer={key}
              onClick={() => {
                selectLayer(key);
                engineRef.current?.focusLayer(key);
              }}
            >
              <span>{CATEGORY_LABELS[key]}</span>
              <strong className="mono-num">{formatGib(layer?.gib ?? 0)} GB</strong>
            </button>
          );
        })}
      </div>
      {layout.compressionLabel ? (
        <span className={styles.compressionLabel}>{layout.compressionLabel}</span>
      ) : null}
      {layout.pagedTray.active ? (
        <span className={styles.pagedLabel}>CPU 分页 {(layout.pagedTray.fraction * 100).toFixed(0)}%</span>
      ) : null}
      <span className={styles.capacityLabel}>
        安全线 {formatGib(breakdown.summary.gpuCapacityGib * 0.85)} GB · 容量{' '}
        {formatGib(breakdown.summary.gpuCapacityGib)} GB
      </span>
    </div>
  );
}

export default VramChamber3D;
