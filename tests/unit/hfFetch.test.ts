import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HF_MIRROR_ENDPOINT,
  HF_PRIMARY_ENDPOINT,
  fetchModelSpec,
  parseLocalConfig,
} from '../../src/core';

const REPO_ID = 'Qwen/Qwen2.5-7B-Instruct';
const CONFIG_PATH = 'resolve/main/config.json';
const RAW_CONFIG = {
  hidden_size: 3584,
  intermediate_size: 18944,
  num_hidden_layers: 28,
  num_attention_heads: 28,
  num_key_value_heads: 4,
  vocab_size: 152064,
  max_position_embeddings: 32768,
  tie_word_embeddings: false,
  hidden_act: 'silu',
};

function response(status = 200): Response {
  return new Response(JSON.stringify(RAW_CONFIG), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HuggingFace fetch evidence paths', () => {
  it('uses the default public repo ID URL and normalizes a primary success', async () => {
    const fetchMock = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetchMock);

    const spec = await fetchModelSpec(REPO_ID, { timeoutMs: 100 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `${HF_PRIMARY_ENDPOINT}/${REPO_ID}/${CONFIG_PATH}`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(spec).toMatchObject({
      modelId: REPO_ID,
      hiddenSize: 3584,
      intermediateSize: 18944,
      numHiddenLayers: 28,
      numAttentionHeads: 28,
      numKeyValueHeads: 4,
      vocabSize: 152064,
      tieWordEmbeddings: false,
    });
  });

  it('falls back to hf-mirror after a primary HTTP failure', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(response());
    vi.stubGlobal('fetch', fetchMock);

    const spec = await fetchModelSpec(REPO_ID, { timeoutMs: 100 });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${HF_PRIMARY_ENDPOINT}/${REPO_ID}/${CONFIG_PATH}`,
      `${HF_MIRROR_ENDPOINT}/${REPO_ID}/${CONFIG_PATH}`,
    ]);
    expect(spec.modelId).toBe(REPO_ID);
  });

  it('reports both failures and permits an explicit local config fallback', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('network blocked'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchModelSpec(REPO_ID, { timeoutMs: 100 })).rejects.toThrow(/both endpoints/);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const local = parseLocalConfig(JSON.stringify(RAW_CONFIG), 'local/custom');
    expect(local).toMatchObject({ modelId: 'local/custom', hiddenSize: 3584, vocabSize: 152064 });
  });
});
