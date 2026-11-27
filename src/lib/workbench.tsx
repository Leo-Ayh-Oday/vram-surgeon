import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  type ReactNode,
} from 'react';
import {
  computeVramBreakdown,
  getGpuById,
  getModelById,
  solveAutoHeal,
  type ConfigPatch,
  type GpuSpec,
  type HardwareTelemetryReport,
  type ModelArchitectureSpec,
  type OomDiagnosisResult,
  type SurgicalPlan,
  type TrainingConfig,
  type VramBreakdown,
} from '../core';
import { DEFAULT_SCENARIO, SCENARIOS, type ScenarioKey } from './scenarios';
import { DEFAULT_TELEMETRY } from './sampleTelemetry';
import {
  applyNextHealStep,
  beginHealPlayback,
  completeHealPlayback,
  pauseHealPlayback,
  resumeHealPlayback,
  type HealPlaybackState,
} from './healPlayback';
import {
  createConfigurationFingerprint,
  type TelemetryBinding,
} from './telemetry';

export type WorkbenchState = {
  scenario: ScenarioKey;
  gpuId: string;
  modelId: string;
  customModel: ModelArchitectureSpec | null;
  config: TrainingConfig;
  diagnosis: OomDiagnosisResult | null;
  playback: HealPlaybackState;
  telemetry: HardwareTelemetryReport | null;
  telemetryBinding: TelemetryBinding | null;
};

export type WorkbenchAction =
  | { type: 'scenario'; key: ScenarioKey }
  | { type: 'gpu'; id: string }
  | { type: 'model'; id: string }
  | { type: 'custom-model'; model: ModelArchitectureSpec }
  | { type: 'patch'; patch: ConfigPatch }
  | { type: 'diagnosis'; diagnosis: OomDiagnosisResult }
  | { type: 'heal'; plan: SurgicalPlan }
  | { type: 'advance-heal' }
  | { type: 'pause-heal' }
  | { type: 'resume-heal' }
  | { type: 'step-heal' }
  | { type: 'complete-heal' }
  | { type: 'cancel-heal' }
  | { type: 'restore' }
  | { type: 'telemetry'; report: HardwareTelemetryReport }
  | { type: 'confirm-telemetry'; binding: TelemetryBinding };

const INITIAL_SCENARIO = SCENARIOS[DEFAULT_SCENARIO];

const INITIAL_STATE: WorkbenchState = {
  scenario: DEFAULT_SCENARIO,
  gpuId: INITIAL_SCENARIO.gpuId,
  modelId: INITIAL_SCENARIO.modelId,
  customModel: null,
  config: INITIAL_SCENARIO.config,
  diagnosis: null,
  playback: { status: 'idle' },
  telemetry: DEFAULT_TELEMETRY,
  telemetryBinding: null,
};

export function createInitialWorkbenchState(): WorkbenchState {
  return structuredClone(INITIAL_STATE);
}

export function workbenchReducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case 'scenario': {
      const preset = SCENARIOS[action.key];
      return {
        scenario: action.key,
        gpuId: preset.gpuId,
        modelId: preset.modelId,
        customModel: null,
        config: preset.config,
        diagnosis: null,
        playback: { status: 'idle' },
        telemetry: DEFAULT_TELEMETRY,
        telemetryBinding: null,
      };
    }
    case 'gpu':
      return { ...state, gpuId: action.id, playback: { status: 'idle' }, telemetryBinding: null };
    case 'model':
      return {
        ...state,
        modelId: action.id,
        customModel: null,
        playback: { status: 'idle' },
        telemetryBinding: null,
      };
    case 'custom-model':
      return {
        ...state,
        modelId: action.model.modelId,
        customModel: action.model,
        playback: { status: 'idle' },
        telemetryBinding: null,
      };
    case 'patch':
      return {
        ...state,
        config: { ...state.config, ...action.patch },
        playback: { status: 'idle' },
        telemetryBinding: null,
      };
    case 'diagnosis':
      return {
        ...state,
        diagnosis: action.diagnosis,
        scenario: 'frag',
        playback: { status: 'idle' },
      };
    case 'heal':
      return state.playback.status === 'idle'
        ? { ...state, playback: beginHealPlayback(action.plan), telemetryBinding: null }
        : state;
    case 'advance-heal': {
      if (state.playback.status !== 'playing') {
        return state;
      }
      const next = applyNextHealStep(state.playback, state.config);
      return { ...state, config: next.config, playback: next.playback, telemetryBinding: null };
    }
    case 'pause-heal':
      return state.playback.status === 'playing'
        ? { ...state, playback: pauseHealPlayback(state.playback) }
        : state;
    case 'resume-heal':
      return state.playback.status === 'paused'
        ? { ...state, playback: resumeHealPlayback(state.playback) }
        : state;
    case 'step-heal': {
      if (state.playback.status !== 'playing' && state.playback.status !== 'paused') {
        return state;
      }
      const next = applyNextHealStep(state.playback, state.config);
      return { ...state, config: next.config, playback: next.playback, telemetryBinding: null };
    }
    case 'complete-heal':
      return state.playback.status === 'idle'
        ? state
        : {
            ...state,
            config: state.playback.plan.healedConfig,
            playback: completeHealPlayback(state.playback),
            telemetryBinding: null,
          };
    case 'cancel-heal':
      return state.playback.status === 'playing' || state.playback.status === 'paused'
        ? { ...state, playback: { status: 'idle' } }
        : state;
    case 'restore': {
      const originalConfig = state.playback.status === 'idle' ? null : state.playback.plan.originalConfig;
      if (!originalConfig) {
        return state;
      }
      return {
        ...state,
        config: originalConfig,
        playback: { status: 'idle' },
        telemetryBinding: null,
      };
    }
    case 'telemetry':
      return { ...state, telemetry: action.report, telemetryBinding: null };
    case 'confirm-telemetry':
      return { ...state, telemetryBinding: action.binding };
  }
}

export type WorkbenchValue = {
  scenario: ScenarioKey;
  gpu: GpuSpec;
  model: ModelArchitectureSpec;
  config: TrainingConfig;
  breakdown: VramBreakdown;
  diagnosis: OomDiagnosisResult | null;
  plan: SurgicalPlan | null;
  previewPlan: SurgicalPlan;
  healStatus: HealPlaybackState['status'];
  healStepIndex: number;
  telemetry: HardwareTelemetryReport | null;
  telemetryBinding: TelemetryBinding | null;
  setGpu: (id: string) => void;
  setModel: (id: string) => void;
  setCustomModel: (model: ModelArchitectureSpec) => void;
  patchConfig: (patch: ConfigPatch) => void;
  loadScenario: (key: ScenarioKey) => void;
  applyDiagnosis: (diagnosis: OomDiagnosisResult) => void;
  heal: () => void;
  advanceHeal: () => void;
  pauseHeal: () => void;
  resumeHeal: () => void;
  stepHeal: () => void;
  completeHeal: () => void;
  cancelHeal: () => void;
  restore: () => void;
  setTelemetry: (report: HardwareTelemetryReport) => void;
  confirmTelemetry: () => void;
};

const WorkbenchContext = createContext<WorkbenchValue | null>(null);

function requireGpu(id: string): GpuSpec {
  const gpu = getGpuById(id);
  if (!gpu) {
    throw new Error(`未知显卡预设：${id}`);
  }
  return gpu;
}

function requireModel(id: string): ModelArchitectureSpec {
  const model = getModelById(id);
  if (!model) {
    throw new Error(`未知模型预设：${id}`);
  }
  return model;
}

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(workbenchReducer, undefined, createInitialWorkbenchState);

  const gpu = useMemo(() => requireGpu(state.gpuId), [state.gpuId]);
  const model = useMemo(
    () => state.customModel ?? requireModel(state.modelId),
    [state.customModel, state.modelId],
  );
  const breakdown = useMemo(
    () => computeVramBreakdown(gpu, model, state.config),
    [gpu, model, state.config],
  );
  const previewPlan = useMemo(
    () => solveAutoHeal(gpu, model, state.config, state.diagnosis ?? undefined),
    [gpu, model, state.config, state.diagnosis],
  );
  const plan = state.playback.status === 'idle' ? null : state.playback.plan;

  const setGpu = useCallback((id: string) => dispatch({ type: 'gpu', id }), []);
  const setModel = useCallback((id: string) => dispatch({ type: 'model', id }), []);
  const setCustomModel = useCallback(
    (custom: ModelArchitectureSpec) => dispatch({ type: 'custom-model', model: custom }),
    [],
  );
  const patchConfig = useCallback(
    (patch: ConfigPatch) => dispatch({ type: 'patch', patch }),
    [],
  );
  const loadScenario = useCallback(
    (key: ScenarioKey) => dispatch({ type: 'scenario', key }),
    [],
  );
  const applyDiagnosis = useCallback(
    (diagnosis: OomDiagnosisResult) => dispatch({ type: 'diagnosis', diagnosis }),
    [],
  );
  const heal = useCallback(() => dispatch({ type: 'heal', plan: previewPlan }), [previewPlan]);
  const advanceHeal = useCallback(() => dispatch({ type: 'advance-heal' }), []);
  const pauseHeal = useCallback(() => dispatch({ type: 'pause-heal' }), []);
  const resumeHeal = useCallback(() => dispatch({ type: 'resume-heal' }), []);
  const stepHeal = useCallback(() => dispatch({ type: 'step-heal' }), []);
  const completeHeal = useCallback(() => dispatch({ type: 'complete-heal' }), []);
  const cancelHeal = useCallback(() => dispatch({ type: 'cancel-heal' }), []);
  const restore = useCallback(() => dispatch({ type: 'restore' }), []);
  const setTelemetry = useCallback(
    (report: HardwareTelemetryReport) => dispatch({ type: 'telemetry', report }),
    [],
  );
  const confirmTelemetry = useCallback(() => {
    if (!state.telemetry) {
      return;
    }
    dispatch({
      type: 'confirm-telemetry',
      binding: {
        fingerprint: createConfigurationFingerprint(gpu, model, state.config),
        confirmedAtUtc: new Date().toISOString(),
      },
    });
  }, [gpu, model, state.config, state.telemetry]);

  const value = useMemo<WorkbenchValue>(
    () => ({
      scenario: state.scenario,
      gpu,
      model,
      config: state.config,
      breakdown,
      diagnosis: state.diagnosis,
      plan,
      previewPlan,
      healStatus: state.playback.status,
      healStepIndex: state.playback.status === 'idle' ? 0 : state.playback.nextStepIndex,
      telemetry: state.telemetry,
      telemetryBinding: state.telemetryBinding,
      setGpu,
      setModel,
      setCustomModel,
      patchConfig,
      loadScenario,
      applyDiagnosis,
      heal,
      advanceHeal,
      pauseHeal,
      resumeHeal,
      stepHeal,
      completeHeal,
      cancelHeal,
      restore,
      setTelemetry,
      confirmTelemetry,
    }),
    [
      state.scenario,
      state.config,
      state.diagnosis,
      state.playback,
      state.telemetry,
      state.telemetryBinding,
      gpu,
      model,
      breakdown,
      previewPlan,
      plan,
      setGpu,
      setModel,
      setCustomModel,
      patchConfig,
      loadScenario,
      applyDiagnosis,
      heal,
      advanceHeal,
      pauseHeal,
      resumeHeal,
      stepHeal,
      completeHeal,
      cancelHeal,
      restore,
      setTelemetry,
      confirmTelemetry,
    ],
  );

  return <WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider>;
}

export function useWorkbench(): WorkbenchValue {
  const value = useContext(WorkbenchContext);
  if (!value) {
    throw new Error('useWorkbench 必须在 WorkbenchProvider 内使用');
  }
  return value;
}
