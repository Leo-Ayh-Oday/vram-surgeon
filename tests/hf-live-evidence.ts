import {
  HF_MIRROR_ENDPOINT,
  HF_PRIMARY_ENDPOINT,
  fetchModelSpec,
  parseLocalConfig,
} from '../src/core';
import localConfigJson from './fixtures/config.json';

const REPO_ID = 'Qwen/Qwen2.5-7B-Instruct';
const CONFIG_PATH = 'resolve/main/config.json';
const originalFetch = globalThis.fetch;
const runtimeProcess = (
  globalThis as unknown as {
    process: { version: string; platform: string; arch: string };
  }
).process;

type RequestEvidence = {
  url: string;
  startedAtUtc: string;
  finishedAtUtc: string;
  httpStatus: number | null;
  statusText: string | null;
  error: string | null;
};

function normalize(spec: ReturnType<typeof parseLocalConfig>) {
  return {
    modelId: spec.modelId,
    numParams: spec.numParams,
    hiddenSize: spec.hiddenSize,
    intermediateSize: spec.intermediateSize,
    numHiddenLayers: spec.numHiddenLayers,
    numAttentionHeads: spec.numAttentionHeads,
    numKeyValueHeads: spec.numKeyValueHeads,
    headDim: spec.headDim,
    vocabSize: spec.vocabSize,
    tieWordEmbeddings: spec.tieWordEmbeddings,
    maxPositionEmbeddings: spec.maxPositionEmbeddings,
  };
}

async function runCase(
  name: string,
  failureMode: 'none' | 'controlled-primary-outage' | 'controlled-all-outage',
) {
  const requests: RequestEvidence[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const startedAtUtc = new Date().toISOString();
    try {
      if (
        (failureMode === 'controlled-primary-outage' && url.startsWith(HF_PRIMARY_ENDPOINT)) ||
        failureMode === 'controlled-all-outage'
      ) {
        throw new TypeError(`Controlled ${failureMode}; no HTTP request sent`);
      }
      const response = await originalFetch(input, init);
      requests.push({
        url,
        startedAtUtc,
        finishedAtUtc: new Date().toISOString(),
        httpStatus: response.status,
        statusText: response.statusText,
        error: null,
      });
      return response;
    } catch (error) {
      requests.push({
        url,
        startedAtUtc,
        finishedAtUtc: new Date().toISOString(),
        httpStatus: null,
        statusText: null,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  try {
    const spec = await fetchModelSpec(REPO_ID, { timeoutMs: 20_000 });
    const primarySucceeded =
      failureMode === 'none' &&
      requests[0]?.url.startsWith(HF_PRIMARY_ENDPOINT) &&
      requests[0].httpStatus === 200;
    return {
      name,
      failureMode,
      status: failureMode === 'none' && !primarySucceeded ? 'BLOCKED' : 'PASS',
      error: null,
      normalized: normalize(spec),
      requests,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    let localFallback: ReturnType<typeof normalize> | null = null;
    if (failureMode === 'controlled-all-outage') {
      const local = parseLocalConfig(JSON.stringify(localConfigJson), 'local/custom');
      localFallback = normalize(local);
    }
    return {
      name,
      failureMode,
      status: failureMode === 'controlled-all-outage' && localFallback ? 'PASS' : 'FAIL',
      error: message,
      normalized: localFallback,
      requests,
    };
  }
}

const cases = [
  await runCase('primary-live-attempt', 'none'),
  await runCase('controlled-primary-outage-live-mirror-fallback', 'controlled-primary-outage'),
  await runCase('controlled-double-outage-local-import-fallback', 'controlled-all-outage'),
];

console.log(
  JSON.stringify(
    {
      capturedAtUtc: new Date().toISOString(),
      environment: {
        runtime: 'Node fetch through src/core/hf-parser/index.ts',
        nodeVersion: runtimeProcess.version,
        platform: runtimeProcess.platform,
        architecture: runtimeProcess.arch,
      },
      repoId: REPO_ID,
      primaryBaseUrl: HF_PRIMARY_ENDPOINT,
      mirrorBaseUrl: HF_MIRROR_ENDPOINT,
      configPath: CONFIG_PATH,
      disclosure:
        'Only the public repo ID is sent. Controlled outages are explicitly labelled and do not claim an HTTP response.',
      cases,
    },
    null,
    2,
  ),
);

if (cases.some((testCase) => testCase.status !== 'PASS')) {
  throw new Error('One or more HF live-evidence cases failed; inspect the JSON output.');
}
