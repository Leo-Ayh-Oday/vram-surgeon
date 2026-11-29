import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CategoryKey } from '../../lib/vram';
import {
  CAPACITY_HEIGHT,
  EXPLODED_GAP,
  type ChamberLayout,
  type ChamberLayer,
} from './chamberMath';

export type ChamberViewpoint = 'front' | 'iso' | 'mobile';

export type ChamberMetrics = {
  fpsMedian: number;
  drawCallsPeak: number;
  trianglesPeak: number;
  consoleErrors: number;
  idleRafStarts: number;
  renderedFrames: number;
  durationMs: number;
  viewpoint: ChamberViewpoint;
  reducedMotion: boolean;
};

export type ChamberDebugState = {
  materialColors: Record<CategoryKey, string>;
  resources: { geometries: number; textures: number };
  floorGridGeometryRegistered: boolean;
  disposed: boolean;
  sampling: boolean;
  offscreen: boolean;
};

type ChamberDisposal = {
  floorGridGeometryDisposed: boolean;
  controlsDisposed: boolean;
  rendererDisposed: boolean;
  geometryCount: number;
  materialCount: number;
  ownedTextureCount: number;
  rendererTextureCountBeforeDispose: number;
};

export type ChamberDisposeCalls = {
  floorGridGeometry: number;
  geometry: number;
  material: number;
  controls: number;
  renderer: number;
  ownedTextureCount: number;
};

type EngineCallbacks = {
  onSelectLayer: (key: CategoryKey | null) => void;
  onError: () => void;
};

type LayerMotion = {
  layer: ChamberLayer;
  group: THREE.Group;
  mesh: THREE.Mesh | THREE.InstancedMesh;
  material: THREE.MeshStandardMaterial;
  height: number;
  targetHeight: number;
  heightVelocity: number;
  baseY: number;
  targetBaseY: number;
  baseVelocity: number;
};

type BlockMotion = {
  current: THREE.Vector3;
  target: THREE.Vector3;
};

const LAYER_KEYS: CategoryKey[] = ['sysfrag', 'weights', 'gradopt', 'activations', 'logits'];
const LABEL_SIDE: Record<CategoryKey, number> = {
  sysfrag: -1,
  weights: 1,
  gradopt: -1,
  activations: 1,
  logits: 1,
};
const SPRING = { stiffness: 380, damping: 30, mass: 0.9 } as const;
const MAX_ACTIVATION_SHEETS = 16;
const MAX_LOGITS_SPIKES = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

declare global {
  interface Window {
    __collectMetrics?: (timeoutMs?: number) => Promise<ChamberMetrics>;
    __chamberDebug?: () => ChamberDebugState;
    __chamberInstallDisposeProbe?: () => void;
    __chamberDisposeCalls?: ChamberDisposeCalls;
  }
}

export class ChamberEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly dummy = new THREE.Object3D();
  private readonly anchor = new THREE.Vector3();
  private readonly focusTarget = new THREE.Vector3();
  private readonly cameraDelta = new THREE.Vector3();
  private readonly colorProbe = document.createElement('canvas');
  private readonly colorContext: CanvasRenderingContext2D | null;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly disposedGeometries = new Set<THREE.BufferGeometry>();
  private readonly disposedMaterials = new Set<THREE.Material>();
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private readonly layerMotions = new Map<CategoryKey, LayerMotion>();
  private readonly layerElements = new Map<CategoryKey, HTMLElement>();
  private readonly labelHalfWidths = new Map<CategoryKey, number>();
  private readonly blockMotions: BlockMotion[] = [];
  private readonly pickables: THREE.Object3D[] = [];
  private readonly resizeObserver: ResizeObserver | null;
  private readonly intersectionObserver: IntersectionObserver | null;
  private readonly themeObserver: MutationObserver;
  private readonly containerEdges: THREE.LineSegments;
  private readonly containerGlass: THREE.Mesh;
  private readonly safetyRing: THREE.LineLoop;
  private readonly capacityTop: THREE.LineLoop;
  private readonly floorGrid: THREE.GridHelper;
  private readonly pagedTray = new THREE.Group();
  private readonly weightsGrid: THREE.LineSegments;
  private readonly sysfragMesh: THREE.InstancedMesh;
  private readonly activationMesh: THREE.InstancedMesh;
  private readonly logitsMesh: THREE.InstancedMesh;
  private readonly gradOptMesh: THREE.InstancedMesh;
  private readonly layerColors = new Map<CategoryKey, THREE.Color>();
  private layout: ChamberLayout | null = null;
  private viewpoint: ChamberViewpoint;
  private reducedMotion: boolean;
  private exploded = false;
  private explodeAmount = 0;
  private chamberHeight = CAPACITY_HEIGHT;
  private targetChamberHeight = CAPACITY_HEIGHT;
  private chamberVelocity = 0;
  private selected: CategoryKey | null = null;
  private hovered: CategoryKey | null = null;
  private frameId = 0;
  private ticking = false;
  private dirty = true;
  private disposed = false;
  private offscreen = false;
  private idleRafStarts = 0;
  private lastFrameTime = 0;
  private lastPickTime = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private sampling = false;
  private sampleStart = 0;
  private sampleTimes: number[] = [];
  private sampleDrawCalls = 0;
  private sampleTriangles = 0;
  private sampledConsoleErrors = 0;
  private originalConsoleError: typeof console.error | null = null;
  private resolveMetrics: ((metrics: ChamberMetrics) => void) | null = null;
  private rejectMetrics: ((error: Error) => void) | null = null;
  private metricsPromise: Promise<ChamberMetrics> | null = null;
  private metricsTimeoutId: number | null = null;

  constructor(
    container: HTMLElement,
    viewpoint: ChamberViewpoint,
    reducedMotion: boolean,
    callbacks: EngineCallbacks,
  ) {
    this.container = container;
    this.viewpoint = viewpoint;
    this.reducedMotion = reducedMotion;
    this.callbacks = callbacks;
    this.colorContext = this.colorProbe.getContext('2d');
    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = 'chamber-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.renderer.domElement.dataset.chamberCanvas = 'true';
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !reducedMotion;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 22;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = Math.PI / 2.05;
    this.controls.autoRotateSpeed = 0.65;
    this.controls.addEventListener('change', this.invalidate);

    const hemisphere = new THREE.HemisphereLight(0xffffff, 0x64748b, 2.1);
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
    keyLight.position.set(5, 9, 7);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.9);
    fillLight.position.set(-5, 4, -4);
    this.scene.add(hemisphere, keyLight, fillLight);

    this.floorGrid = new THREE.GridHelper(12, 12, 0x94a3b8, 0xcbd5e1);
    this.ownGeometry(this.floorGrid.geometry);
    this.floorGrid.position.y = -0.08;
    const floorMaterials = Array.isArray(this.floorGrid.material)
      ? this.floorGrid.material
      : [this.floorGrid.material];
    for (const material of floorMaterials) {
      material.transparent = true;
      material.opacity = 0.16;
      this.materials.push(material);
    }
    this.scene.add(this.floorGrid);

    const boxGeometry = this.ownGeometry(new THREE.BoxGeometry(3.25, 1, 2.45));
    boxGeometry.translate(0, 0.5, 0);
    const edgeGeometry = this.ownGeometry(new THREE.EdgesGeometry(boxGeometry));
    const edgeMaterial = this.ownMaterial(new THREE.LineBasicMaterial({ color: 0x94a3b8 }));
    this.containerEdges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    const glassMaterial = this.ownMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.055,
        roughness: 0.25,
        metalness: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.containerGlass = new THREE.Mesh(boxGeometry, glassMaterial);
    this.scene.add(this.containerEdges, this.containerGlass);

    this.safetyRing = this.createRing(0.85 * CAPACITY_HEIGHT, 3.45, 2.65, 0x22c55e);
    this.capacityTop = this.createRing(CAPACITY_HEIGHT, 3.45, 2.65, 0xef4444);
    this.scene.add(this.safetyRing, this.capacityTop);

    const trayGeometry = this.ownGeometry(new THREE.BoxGeometry(1.25, 0.28, 1.05));
    const trayMaterial = this.ownMaterial(
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.8 }),
    );
    const tray = new THREE.Mesh(trayGeometry, trayMaterial);
    tray.position.y = 0.14;
    const trayEdges = new THREE.LineSegments(
      this.ownGeometry(new THREE.EdgesGeometry(trayGeometry)),
      this.ownMaterial(new THREE.LineBasicMaterial({ color: 0x475569 })),
    );
    trayEdges.position.copy(tray.position);
    this.pagedTray.add(tray, trayEdges);
    this.pagedTray.position.set(2.45, 0, 0);
    this.pagedTray.visible = false;
    this.scene.add(this.pagedTray);

    this.sysfragMesh = new THREE.InstancedMesh(
      this.ownGeometry(new THREE.BoxGeometry(0.38, 0.38, 0.38)),
      this.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.92 })),
      24,
    );
    this.activationMesh = new THREE.InstancedMesh(
      this.ownGeometry(new THREE.BoxGeometry(2.25, 0.075, 1.65)),
      this.ownMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.76,
          roughness: 0.55,
        }),
      ),
      MAX_ACTIVATION_SHEETS,
    );
    this.logitsMesh = new THREE.InstancedMesh(
      this.ownGeometry(new THREE.ConeGeometry(0.18, 1, 5)),
      this.ownMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: 0.82,
          roughness: 0.5,
        }),
      ),
      MAX_LOGITS_SPIKES,
    );
    const logitsGeometry = this.logitsMesh.geometry;
    logitsGeometry.translate(0, 0.5, 0);
    this.gradOptMesh = new THREE.InstancedMesh(
      this.ownGeometry(new THREE.BoxGeometry(2.25, 0.16, 1.65)),
      this.ownMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xa78bfa,
          transparent: true,
          opacity: 0.78,
          roughness: 0.58,
        }),
      ),
      4,
    );
    for (const mesh of [this.sysfragMesh, this.activationMesh, this.logitsMesh, this.gradOptMesh]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.instancedMeshes.push(mesh);
    }
    this.weightsGrid = this.createWeightsGrid();

    for (const key of LAYER_KEYS) {
      const group = new THREE.Group();
      let mesh: THREE.Mesh | THREE.InstancedMesh;
      let material: THREE.MeshStandardMaterial;
      if (key === 'sysfrag') {
        mesh = this.sysfragMesh;
        material = this.sysfragMesh.material as THREE.MeshStandardMaterial;
      } else if (key === 'weights') {
        material = this.ownMaterial(
          new THREE.MeshStandardMaterial({ color: 0x6366f1, roughness: 0.62 }),
        );
        mesh = new THREE.Mesh(boxGeometry, material);
        group.add(mesh, this.weightsGrid);
      } else if (key === 'gradopt') {
        mesh = this.gradOptMesh;
        material = this.gradOptMesh.material as THREE.MeshStandardMaterial;
      } else if (key === 'activations') {
        mesh = this.activationMesh;
        material = this.activationMesh.material as THREE.MeshStandardMaterial;
      } else {
        mesh = this.logitsMesh;
        material = this.logitsMesh.material as THREE.MeshStandardMaterial;
      }
      if (key !== 'weights') {
        group.add(mesh);
      }
      mesh.userData.layerKey = key;
      this.pickables.push(mesh);
      this.scene.add(group);
      this.layerMotions.set(key, {
        layer: {
          key,
          gib: 0,
          height: 0,
          baseY: 0,
          compressed: false,
          shape: key === 'sysfrag' ? 'blocks' : key === 'weights' ? 'grid' : key === 'logits' ? 'spikes' : 'plates',
          sheetCount: 0,
          spikeCount: 0,
          flattened: false,
        },
        group,
        mesh,
        material,
        height: 0,
        targetHeight: 0,
        heightVelocity: 0,
        baseY: 0,
        targetBaseY: 0,
        baseVelocity: 0,
      });
    }

    for (let index = 0; index < 24; index += 1) {
      this.blockMotions.push({ current: new THREE.Vector3(), target: new THREE.Vector3() });
    }

    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('pointerleave', this.onPointerLeave);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(this.resize);
    this.resizeObserver?.observe(container);
    this.intersectionObserver =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            this.offscreen = !entries[0]?.isIntersecting;
            if (this.offscreen) {
              this.stopFrame();
              if (this.sampling) {
                this.abortSampling(new Error('Chamber metrics aborted: chamber became offscreen'));
              }
            } else {
              this.invalidate();
            }
          });
    this.intersectionObserver?.observe(container);
    this.themeObserver = new MutationObserver(() => this.refreshTheme());
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    this.refreshTheme();
    this.resize();
    this.applyViewpoint(viewpoint, true);
    window.__collectMetrics = (timeoutMs) => this.collectMetrics(timeoutMs);
    window.__chamberDebug = () => this.debugState();
    window.__chamberInstallDisposeProbe = () => this.installDisposeProbe();
  }

  private installDisposeProbe(): void {
    if (window.__chamberDisposeCalls) {
      return;
    }
    const calls: ChamberDisposeCalls = {
      floorGridGeometry: 0,
      geometry: 0,
      material: 0,
      controls: 0,
      renderer: 0,
      ownedTextureCount: 0,
    };
    const wrapDispose = (resource: { dispose: () => void }, key: keyof ChamberDisposeCalls) => {
      const original = resource.dispose.bind(resource);
      resource.dispose = () => {
        calls[key] += 1;
        original();
      };
    };
    wrapDispose(this.floorGrid.geometry, 'floorGridGeometry');
    wrapDispose(this.containerEdges.geometry, 'geometry');
    wrapDispose(this.materials[0], 'material');
    wrapDispose(this.controls, 'controls');
    wrapDispose(this.renderer, 'renderer');
    window.__chamberDisposeCalls = calls;
  }

  private debugState(): ChamberDebugState {
    const materialColors = {} as Record<CategoryKey, string>;
    for (const key of LAYER_KEYS) {
      materialColors[key] = `#${this.layerMotions.get(key)?.material.color.getHexString() ?? '000000'}`;
    }
    return {
      materialColors,
      resources: {
        geometries: this.geometries.length,
        textures: this.renderer.info.memory.textures,
      },
      floorGridGeometryRegistered: this.geometries.includes(this.floorGrid.geometry),
      disposed: this.disposed,
      sampling: this.sampling,
      offscreen: this.offscreen,
    };
  }

  private ownGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  private ownMaterial<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  private createRing(
    y: number,
    width: number,
    depth: number,
    color: number,
  ): THREE.LineLoop {
    const geometry = this.ownGeometry(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-width / 2, y, -depth / 2),
        new THREE.Vector3(width / 2, y, -depth / 2),
        new THREE.Vector3(width / 2, y, depth / 2),
        new THREE.Vector3(-width / 2, y, depth / 2),
      ]),
    );
    return new THREE.LineLoop(geometry, this.ownMaterial(new THREE.LineBasicMaterial({ color })));
  }

  private createWeightsGrid(): THREE.LineSegments {
    const positions: number[] = [];
    for (let index = 0; index <= 12; index += 1) {
      const x = -1.14 + (2.28 * index) / 12;
      positions.push(x, 0.02, 0.926, x, 0.98, 0.926);
    }
    for (let index = 0; index <= 8; index += 1) {
      const y = 0.02 + (0.96 * index) / 8;
      positions.push(-1.14, y, 0.926, 1.14, y, 0.926);
    }
    const geometry = this.ownGeometry(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return new THREE.LineSegments(
      geometry,
      this.ownMaterial(new THREE.LineBasicMaterial({ color: 0xe0e7ff, transparent: true, opacity: 0.5 })),
    );
  }

  private tokenColor(token: string, fallback: string): THREE.Color {
    if (!this.colorContext || !token) {
      return new THREE.Color(fallback);
    }
    this.colorContext.fillStyle = '#010203';
    this.colorContext.fillStyle = token;
    if (this.colorContext.fillStyle === '#010203') {
      return new THREE.Color(fallback);
    }
    this.colorContext.fillRect(0, 0, 1, 1);
    const pixel = this.colorContext.getImageData(0, 0, 1, 1).data;
    const color = new THREE.Color();
    color.setRGB(pixel[0] / 255, pixel[1] / 255, pixel[2] / 255, THREE.SRGBColorSpace);
    return color;
  }

  refreshTheme(): void {
    const style = getComputedStyle(this.container);
    const tokens: Record<CategoryKey, string> = {
      weights: '--viz-weights',
      gradopt: '--viz-gradopt',
      activations: '--viz-activations',
      logits: '--viz-logits',
      sysfrag: '--text-tertiary',
    };
    const fallbacks: Record<CategoryKey, string> = {
      weights: '#6366f1',
      gradopt: '#a78bfa',
      activations: '#38bdf8',
      logits: '#f59e0b',
      sysfrag: '#94a3b8',
    };
    for (const key of LAYER_KEYS) {
      const color = this.tokenColor(style.getPropertyValue(tokens[key]).trim(), fallbacks[key]);
      this.layerColors.set(key, color);
      const motion = this.layerMotions.get(key);
      if (motion) {
        motion.material.color.copy(color);
      }
    }
    const edgeMaterial = this.containerEdges.material as THREE.LineBasicMaterial;
    const glassMaterial = this.containerGlass.material as THREE.MeshPhysicalMaterial;
    const danger = this.tokenColor(style.getPropertyValue('--danger').trim(), '#ef4444');
    const safe = this.tokenColor(style.getPropertyValue('--success').trim(), '#22c55e');
    const border = this.tokenColor(style.getPropertyValue('--border-strong').trim(), '#94a3b8');
    edgeMaterial.color.copy(this.layout && this.layout.totalGib > this.layout.capacityGib ? danger : border);
    glassMaterial.color.copy(this.tokenColor(style.getPropertyValue('--text').trim(), '#0f172a'));
    (this.safetyRing.material as THREE.LineBasicMaterial).color.copy(safe);
    (this.capacityTop.material as THREE.LineBasicMaterial).color.copy(danger);
    this.applySelection();
    this.invalidate();
  }

  setLayerElements(elements: Partial<Record<CategoryKey, HTMLElement>>): void {
    this.layerElements.clear();
    this.labelHalfWidths.clear();
    for (const key of LAYER_KEYS) {
      const element = elements[key];
      if (element) {
        this.layerElements.set(key, element);
        this.labelHalfWidths.set(key, element.offsetWidth / 2);
      }
    }
    this.invalidate();
  }

  updateTargets(layout: ChamberLayout, immediate = false): void {
    this.layout = layout;
    this.targetChamberHeight = layout.geometryHeight;
    if (immediate || this.reducedMotion) {
      this.chamberHeight = layout.geometryHeight;
      this.chamberVelocity = 0;
    }
    for (const layer of layout.layers) {
      const motion = this.layerMotions.get(layer.key);
      if (!motion) {
        continue;
      }
      motion.layer = layer;
      motion.targetHeight = layer.height;
      motion.targetBaseY = layer.baseY;
      if (immediate || this.reducedMotion) {
        motion.height = layer.height;
        motion.baseY = layer.baseY;
        motion.heightVelocity = 0;
        motion.baseVelocity = 0;
      }
    }
    for (let index = 0; index < this.blockMotions.length; index += 1) {
      const block = this.blockMotions[index];
      const source = layout.sysfragBlocks[index];
      if (!source) {
        continue;
      }
      block.target.set(source.position[0], source.position[1], source.position[2]);
      if (immediate || this.reducedMotion) {
        block.current.copy(block.target);
      }
    }
    this.weightsGrid.visible = layout.weightsGrid;
    this.activationMesh.count = layout.activationSheetCount;
    this.logitsMesh.count = layout.logitsSpikeCount;
    this.pagedTray.visible = layout.pagedTray.active;
    const edgeMaterial = this.containerEdges.material as THREE.LineBasicMaterial;
    const style = getComputedStyle(this.container);
    edgeMaterial.color.copy(
      this.tokenColor(
        style.getPropertyValue(
          layout.totalGib > layout.capacityGib ? '--danger' : '--border-strong',
        ).trim(),
        layout.totalGib > layout.capacityGib ? '#ef4444' : '#94a3b8',
      ),
    );
    this.applySelection();
    this.dirty = true;
    this.invalidate();
  }

  setExploded(exploded: boolean): void {
    this.exploded = exploded;
    if (this.reducedMotion) {
      this.explodeAmount = exploded ? 1 : 0;
    }
    this.invalidate();
  }

  setReducedMotion(reducedMotion: boolean): void {
    this.reducedMotion = reducedMotion;
    this.controls.enableDamping = !reducedMotion;
    if (reducedMotion) {
      this.controls.autoRotate = false;
      this.explodeAmount = this.exploded ? 1 : 0;
      if (this.layout) {
        this.updateTargets(this.layout, true);
      }
    }
    this.invalidate();
  }

  setViewpoint(viewpoint: ChamberViewpoint): void {
    this.viewpoint = viewpoint;
    this.applyViewpoint(viewpoint, this.reducedMotion);
    this.invalidate();
  }

  resetView(): void {
    this.selected = null;
    this.applySelection();
    this.applyViewpoint(this.viewpoint, this.reducedMotion);
    this.invalidate();
  }

  focusLayer(key: CategoryKey): void {
    const motion = this.layerMotions.get(key);
    if (!motion) {
      return;
    }
    this.selected = key;
    this.focusTarget.set(0, motion.baseY + motion.height / 2, 0);
    this.cameraDelta.copy(this.focusTarget).sub(this.controls.target);
    this.controls.target.copy(this.focusTarget);
    this.camera.position.add(this.cameraDelta);
    this.applySelection();
    this.invalidate();
  }

  clearFocus(): void {
    this.selected = null;
    this.applySelection();
    this.invalidate();
  }

  private applySelection(): void {
    for (const key of LAYER_KEYS) {
      const material = this.layerMotions.get(key)?.material;
      if (!material) {
        continue;
      }
      const active = key === this.selected || key === this.hovered;
      material.emissive.copy(this.layerColors.get(key) ?? material.color);
      material.emissiveIntensity = active ? 0.2 : 0;
    }
  }

  private applyViewpoint(viewpoint: ChamberViewpoint, immediate: boolean): void {
    const height = Math.max(this.chamberHeight, this.targetChamberHeight);
    const mobile = viewpoint === 'mobile' || this.container.clientWidth < 520;
    const distance = mobile ? 16.5 : height > 7 ? 15.5 : 13;
    const targetY = height * 0.44;
    if (viewpoint === 'front') {
      this.camera.position.set(0, targetY + 1.1, distance);
    } else if (viewpoint === 'mobile') {
      this.camera.position.set(distance * 0.48, targetY + 2.4, distance * 0.82);
    } else {
      this.camera.position.set(distance * 0.62, targetY + 3.1, distance * 0.74);
    }
    this.controls.target.set(0, targetY, 0);
    this.camera.lookAt(this.controls.target);
    if (immediate) {
      this.controls.update();
    }
    this.dirty = true;
  }

  private resize = (): void => {
    if (this.disposed) {
      return;
    }
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const mobile = width < 520;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    for (const key of LAYER_KEYS) {
      const element = this.layerElements.get(key);
      if (element) {
        this.labelHalfWidths.set(key, element.offsetWidth / 2);
      }
    }
    this.dirty = true;
    this.invalidate();
  };

  private invalidate = (): void => {
    if (this.disposed || this.offscreen || this.ticking || this.frameId !== 0) {
      return;
    }
    this.frameId = requestAnimationFrame(this.tick);
  };

  private stopFrame(): void {
    if (this.frameId !== 0) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
  }

  private springValue(
    value: number,
    target: number,
    velocity: number,
    dt: number,
  ): { value: number; velocity: number; active: boolean } {
    const displacement = target - value;
    if (Math.abs(displacement) < 0.0005 && Math.abs(velocity) < 0.002) {
      return { value: target, velocity: 0, active: false };
    }
    const acceleration = (-SPRING.stiffness * displacement - SPRING.damping * velocity) / SPRING.mass;
    const nextVelocity = velocity + acceleration * dt;
    return { value: value + nextVelocity * dt, velocity: nextVelocity, active: true };
  }

  private advanceMotion(dt: number): boolean {
    let active = false;
    const chamber = this.springValue(
      this.chamberHeight,
      this.targetChamberHeight,
      this.chamberVelocity,
      dt,
    );
    this.chamberHeight = chamber.value;
    this.chamberVelocity = chamber.velocity;
    active ||= chamber.active;

    const explodeTarget = this.exploded ? 1 : 0;
    if (this.reducedMotion) {
      this.explodeAmount = explodeTarget;
    } else if (Math.abs(explodeTarget - this.explodeAmount) > 0.0005) {
      this.explodeAmount += (explodeTarget - this.explodeAmount) * (1 - Math.exp(-10 * dt));
      active = true;
    } else {
      this.explodeAmount = explodeTarget;
    }

    for (const key of LAYER_KEYS) {
      const motion = this.layerMotions.get(key);
      if (!motion) {
        continue;
      }
      const height = this.springValue(
        motion.height,
        motion.targetHeight,
        motion.heightVelocity,
        dt,
      );
      const base = this.springValue(motion.baseY, motion.targetBaseY, motion.baseVelocity, dt);
      motion.height = height.value;
      motion.heightVelocity = height.velocity;
      motion.baseY = base.value;
      motion.baseVelocity = base.velocity;
      active ||= height.active || base.active;
    }

    if (!this.reducedMotion) {
      for (let index = 0; index < this.blockMotions.length; index += 1) {
        const block = this.blockMotions[index];
        if (block.current.distanceToSquared(block.target) > 0.000001) {
          block.current.lerp(block.target, 1 - Math.exp(-12 * dt));
          active = true;
        } else {
          block.current.copy(block.target);
        }
      }
    }
    return active;
  }

  private updateScene(): void {
    this.containerEdges.scale.y = this.chamberHeight;
    this.containerGlass.scale.y = this.chamberHeight;
    for (let index = 0; index < LAYER_KEYS.length; index += 1) {
      const key = LAYER_KEYS[index];
      const motion = this.layerMotions.get(key);
      if (!motion) {
        continue;
      }
      const explodedOffset = this.explodeAmount * EXPLODED_GAP * index;
      motion.group.position.y = motion.baseY + explodedOffset;
      motion.group.scale.y = Math.max(0.0001, motion.height);
      motion.group.visible = motion.height > 0.0001;
      if (key === 'gradopt') {
        for (let plate = 0; plate < 4; plate += 1) {
          this.dummy.position.set(0, (plate + 1) / 5, 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.gradOptMesh.setMatrixAt(plate, this.dummy.matrix);
        }
        this.gradOptMesh.instanceMatrix.needsUpdate = true;
      } else if (key === 'activations') {
        for (let plate = 0; plate < this.activationMesh.count; plate += 1) {
          this.dummy.position.set(0, (plate + 1) / (this.activationMesh.count + 1), 0);
          this.dummy.scale.set(1 - (plate % 3) * 0.05, 1, 1 - (plate % 2) * 0.08);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.activationMesh.setMatrixAt(plate, this.dummy.matrix);
        }
        this.activationMesh.instanceMatrix.needsUpdate = true;
      } else if (key === 'logits') {
        for (let spike = 0; spike < this.logitsMesh.count; spike += 1) {
          const x = -0.95 + (1.9 * spike) / Math.max(1, this.logitsMesh.count - 1);
          const heightScale = this.layout?.logitsFlattened
            ? 0.08
            : 0.32 + ((spike % 4) / 3) * 0.68;
          this.dummy.position.set(x, 0, spike % 2 === 0 ? -0.25 : 0.25);
          this.dummy.scale.set(1, heightScale, 1);
          this.dummy.rotation.set(0, spike * 0.31, 0);
          this.dummy.updateMatrix();
          this.logitsMesh.setMatrixAt(spike, this.dummy.matrix);
        }
        this.logitsMesh.instanceMatrix.needsUpdate = true;
      }
    }
    for (let index = 0; index < this.blockMotions.length; index += 1) {
      const block = this.blockMotions[index];
      const source = this.layout?.sysfragBlocks[index];
      this.dummy.position.copy(block.current);
      this.dummy.scale.setScalar(source?.scale ?? 1);
      this.dummy.rotation.set(0, source?.rotation ?? 0, 0);
      this.dummy.updateMatrix();
      this.sysfragMesh.setMatrixAt(index, this.dummy.matrix);
    }
    this.sysfragMesh.instanceMatrix.needsUpdate = true;
    this.scene.updateMatrixWorld(true);
  }

  private updateLabels(): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const placements: Array<{
      key: CategoryKey;
      element: HTMLElement;
      x: number;
      y: number;
      visible: boolean;
    }> = [];
    for (const key of LAYER_KEYS) {
      const element = this.layerElements.get(key);
      const motion = this.layerMotions.get(key);
      if (!element || !motion) {
        continue;
      }
      this.anchor.set(LABEL_SIDE[key] * 1.38, 0.52, 0);
      motion.group.localToWorld(this.anchor);
      this.anchor.project(this.camera);
      const halfWidth = this.labelHalfWidths.get(key) ?? 52;
      const projectedX = (this.anchor.x * 0.5 + 0.5) * width;
      const sideX =
        LABEL_SIDE[key] < 0
          ? Math.min(projectedX, width / 2 - halfWidth - 8)
          : Math.max(projectedX, width / 2 + halfWidth + 8);
      const x = clamp(
        sideX,
        halfWidth + 6,
        Math.max(halfWidth + 6, width - halfWidth - 6),
      );
      const y = clamp((-this.anchor.y * 0.5 + 0.5) * height, 22, Math.max(22, height - 22));
      placements.push({
        key,
        element,
        x,
        y,
        visible: !(this.anchor.z > 1 || this.anchor.z < -1),
      });
    }
    for (const side of [-1, 1]) {
      const group = placements
        .filter((placement) => LABEL_SIDE[placement.key] === side)
        .sort((a, b) => a.y - b.y);
      for (let index = 1; index < group.length; index += 1) {
        group[index].y = Math.max(group[index].y, group[index - 1].y + 48);
      }
      const last = group.at(-1);
      const first = group[0];
      if (!last || !first) {
        continue;
      }
      let shift = Math.min(0, height - 22 - last.y);
      shift += Math.max(0, 22 - (first.y + shift));
      for (const placement of group) {
        placement.y += shift;
      }
    }
    for (const placement of placements) {
      placement.element.style.transform = `translate3d(${placement.x}px, ${placement.y}px, 0) translate(-50%, -50%)`;
      placement.element.style.visibility = placement.visible ? 'visible' : 'hidden';
    }
  }

  private tick = (time: number): void => {
    this.frameId = 0;
    this.ticking = true;
    if (this.disposed || this.offscreen) {
      this.ticking = false;
      return;
    }
    const dt = this.lastFrameTime === 0 ? 1 / 60 : Math.min((time - this.lastFrameTime) / 1000, 1 / 30);
    this.lastFrameTime = time;
    const samplingAtStart = this.sampling;
    const hadDirtyWork = this.dirty || this.hasActiveMotion();
    this.dirty = false;
    const moving = this.advanceMotion(dt);
    const controlsChanged = this.controls.update(dt);
    if (!hadDirtyWork && !moving && !controlsChanged && !samplingAtStart) {
      this.idleRafStarts += 1;
    }
    this.updateScene();
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();

    if (this.sampling) {
      this.sampleTimes.push(time);
      this.sampleDrawCalls = Math.max(this.sampleDrawCalls, this.renderer.info.render.calls);
      this.sampleTriangles = Math.max(this.sampleTriangles, this.renderer.info.render.triangles);
      const elapsed = time - this.sampleStart;
      if (this.sampleTimes.length >= 60 && elapsed >= 3000) {
        this.finishSampling();
      }
    }
    const shouldContinue = moving || this.sampling || (!this.reducedMotion && controlsChanged);
    if (!this.disposed && shouldContinue) {
      this.ticking = false;
      this.invalidate();
      return;
    }
    this.ticking = false;
  };

  private hasActiveMotion(): boolean {
    if (Math.abs(this.chamberHeight - this.targetChamberHeight) > 0.0005 || Math.abs(this.chamberVelocity) > 0.002) {
      return true;
    }
    if (Math.abs((this.exploded ? 1 : 0) - this.explodeAmount) > 0.0005) {
      return true;
    }
    for (const key of LAYER_KEYS) {
      const motion = this.layerMotions.get(key);
      if (
        motion &&
        (Math.abs(motion.height - motion.targetHeight) > 0.0005 ||
          Math.abs(motion.heightVelocity) > 0.002 ||
          Math.abs(motion.baseY - motion.targetBaseY) > 0.0005 ||
          Math.abs(motion.baseVelocity) > 0.002)
      ) {
        return true;
      }
    }
    return this.blockMotions.some((block) => block.current.distanceToSquared(block.target) > 0.000001);
  }

  private pick(clientX: number, clientY: number): CategoryKey | null {
    if (!this.layout) {
      return null;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    return (hit?.object.userData.layerKey as CategoryKey | undefined) ?? null;
  }

  private onPointerMove = (event: PointerEvent): void => {
    const now = performance.now();
    if (now - this.lastPickTime < 50) {
      return;
    }
    this.lastPickTime = now;
    const hovered = this.pick(event.clientX, event.clientY);
    if (hovered !== this.hovered) {
      this.hovered = hovered;
      this.renderer.domElement.style.cursor = hovered ? 'pointer' : 'grab';
      this.applySelection();
      this.invalidate();
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    this.pointerDownX = event.clientX;
    this.pointerDownY = event.clientY;
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (Math.hypot(event.clientX - this.pointerDownX, event.clientY - this.pointerDownY) > 5) {
      return;
    }
    this.callbacks.onSelectLayer(this.pick(event.clientX, event.clientY));
  };

  private onPointerLeave = (): void => {
    this.hovered = null;
    this.applySelection();
    this.invalidate();
  };

  private onContextLost = (event: Event): void => {
    event.preventDefault();
    this.stopFrame();
    this.abortSampling(new Error('Chamber metrics aborted: WebGL context lost'));
    this.callbacks.onError();
  };

  collectMetrics(timeoutMs = 15_000): Promise<ChamberMetrics> {
    if (this.disposed) {
      return Promise.reject(new Error('Chamber engine disposed before metrics sampling'));
    }
    if (this.offscreen) {
      return Promise.reject(new Error('Chamber metrics rejected: chamber is offscreen'));
    }
    if (this.metricsPromise) {
      return this.metricsPromise;
    }
    this.metricsPromise = new Promise<ChamberMetrics>((resolve, reject) => {
      this.resolveMetrics = resolve;
      this.rejectMetrics = reject;
      this.sampling = true;
      this.sampleStart = performance.now();
      this.sampleTimes = [];
      this.sampleDrawCalls = 0;
      this.sampleTriangles = 0;
      this.sampledConsoleErrors = 0;
      this.idleRafStarts = 0;
      this.originalConsoleError = console.error;
      console.error = (...args: unknown[]) => {
        this.sampledConsoleErrors += 1;
        this.originalConsoleError?.(...args);
      };
      this.controls.autoRotate = !this.reducedMotion;
      this.metricsTimeoutId = window.setTimeout(() => {
        this.abortSampling(new Error('Chamber metrics timed out'));
      }, Math.max(1, timeoutMs));
      this.invalidate();
    });
    return this.metricsPromise;
  }

  private restoreSamplingState(): void {
    this.sampling = false;
    this.controls.autoRotate = false;
    if (this.metricsTimeoutId !== null) {
      window.clearTimeout(this.metricsTimeoutId);
      this.metricsTimeoutId = null;
    }
    if (this.originalConsoleError) {
      console.error = this.originalConsoleError;
      this.originalConsoleError = null;
    }
  }

  private abortSampling(error: Error): void {
    if (!this.sampling && !this.originalConsoleError && !this.rejectMetrics) {
      return;
    }
    this.restoreSamplingState();
    this.rejectMetrics?.(error);
    this.resolveMetrics = null;
    this.rejectMetrics = null;
    this.metricsPromise = null;
  }

  private finishSampling(): void {
    this.restoreSamplingState();
    const intervals = this.sampleTimes
      .slice(1)
      .map((time, index) => time - this.sampleTimes[index])
      .filter((interval) => interval > 0 && interval < 250);
    const fps = intervals.map((interval) => 1000 / interval);
    const metrics: ChamberMetrics = {
      fpsMedian: median(fps),
      drawCallsPeak: this.sampleDrawCalls,
      trianglesPeak: this.sampleTriangles,
      consoleErrors: this.sampledConsoleErrors,
      idleRafStarts: this.idleRafStarts,
      renderedFrames: this.sampleTimes.length,
      durationMs: (this.sampleTimes.at(-1) ?? this.sampleStart) - this.sampleStart,
      viewpoint: this.viewpoint,
      reducedMotion: this.reducedMotion,
    };
    this.resolveMetrics?.(metrics);
    this.resolveMetrics = null;
    this.rejectMetrics = null;
    this.metricsPromise = null;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopFrame();
    this.abortSampling(new Error('Chamber engine disposed during metrics sampling'));
    delete window.__collectMetrics;
    delete window.__chamberDebug;
    delete window.__chamberInstallDisposeProbe;
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    this.themeObserver.disconnect();
    this.controls.removeEventListener('change', this.invalidate);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('pointerleave', this.onPointerLeave);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    for (const mesh of this.instancedMeshes) {
      mesh.dispose();
    }
    for (const geometry of this.geometries) {
      geometry.dispose();
      this.disposedGeometries.add(geometry);
    }
    for (const material of this.materials) {
      material.dispose();
      this.disposedMaterials.add(material);
    }
    const textureCount = this.renderer.info.memory.textures;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    const disposal: ChamberDisposal = {
      floorGridGeometryDisposed: this.disposedGeometries.has(this.floorGrid.geometry),
      controlsDisposed: true,
      rendererDisposed: true,
      geometryCount: this.disposedGeometries.size,
      materialCount: this.disposedMaterials.size,
      ownedTextureCount: 0,
      rendererTextureCountBeforeDispose: textureCount,
    };
    window.dispatchEvent(new CustomEvent<ChamberDisposal>('vram-chamber-disposed', { detail: disposal }));
  }
}
