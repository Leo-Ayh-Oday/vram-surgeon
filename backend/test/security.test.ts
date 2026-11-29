import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../src/config.js';
import { loadConfig } from '../src/config.js';
import { executeTelemetryProbe } from '../src/adapters/probe.js';
import type { ProbeRunner } from '../src/adapters/probe.js';
import { parseModel } from '../src/domain/models.js';
import { toApiError } from '../src/http/errors.js';
import { modelParseSchema, probeSchema } from '../src/schemas.js';
import { fetchPublicModelConfig, safeModelFetch, validatePublicRepoId } from '../src/security/network.js';
import type { SafeFetch } from '../src/security/network.js';
import { isWithin, PathError, resolveWithinRoot } from '../src/security/paths.js';
import { safeLog, safeText } from '../src/security/redaction.js';

const HOST_SECRET = 'host-only-secret-must-not-reach-probe';
const PROBE_EXECUTABLE = '/configured/python/bin/python3';
const MODEL_ID = 'Public_Owner/public-model-1.0';
const PROBE_INPUT = probeSchema.parse({
  model: {
    modelId: MODEL_ID,
    numParams: 1_000,
    hiddenSize: 64,
    intermediateSize: 128,
    numHiddenLayers: 2,
    numAttentionHeads: 4,
    numKeyValueHeads: 2,
    headDim: 16,
    vocabSize: 256,
    tieWordEmbeddings: false,
    maxPositionEmbeddings: 512,
  },
  config: {
    mode: 'lora',
    batchSize: 2,
    seqLen: 128,
    gradAccumSteps: 1,
    loraRank: 8,
    loraAlpha: 16,
    loraTargetModules: ['q_proj'],
    optimizer: 'adamw_8bit',
    gradCheckpointing: true,
    flashAttention2: false,
    fusedCrossEntropy: false,
    osEnv: 'linux_headless',
    expandableSegments: false,
    dynamicPadding: false,
  },
  expectedGpuId: 'rtx-5050-8g',
  bandwidth: true,
});

let sandbox: string;

beforeEach(() => {
  sandbox = mkdtempSync(path.join(tmpdir(), 'vram-surgeon-security-'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(sandbox, { recursive: true, force: true });
});

function testConfig(): Config {
  const home = path.join(sandbox, 'home');
  return loadConfig({
    HOST: '127.0.0.1',
    PORT: '4178',
    VRAM_SURGEON_TOKEN: 'security-test-token-at-least-24-characters',
    VRAM_SURGEON_HOME: home,
    VRAM_SURGEON_WORKSPACE_ROOT: path.join(home, 'workspace'),
    VRAM_SURGEON_ARTIFACT_ROOT: path.join(home, 'artifacts'),
    VRAM_SURGEON_PROBE_PYTHON: PROBE_EXECUTABLE,
    VRAM_SURGEON_HF_ALLOW_NETWORK: 'true',
  });
}

function expectPathError(action: () => unknown, code: PathError['code']): void {
  let thrown: unknown;
  try {
    action();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(PathError);
  if (!(thrown instanceof PathError)) throw new Error(`Expected PathError ${code}`);
  expect(thrown.code).toBe(code);
}

describe('validatePublicRepoId', () => {
  it.each([
    ['full URL', 'https://huggingface.co/owner/repo'],
    ['absolute path', '/owner/repo'],
    ['Windows absolute path', 'C:\\owner\\repo'],
    ['leading traversal', '../repo'],
    ['nested traversal', 'owner/../repo'],
    ['query', 'owner/repo?download=true'],
    ['fragment', 'owner/repo#config'],
    ['space', 'owner/re po'],
    ['tab', 'owner/re\tpo'],
    ['newline', 'owner/re\npo'],
    ['extra slash', 'owner/repo/extra'],
    ['double slash', 'owner//repo'],
    ['trailing slash', 'owner/repo/'],
    ['URL userinfo', 'user@host/repo'],
    ['encoded separator', 'owner/repo%2Fprivate'],
    ['NUL', 'owner/repo\0private'],
    ['at sign', 'owner/repo@private'],
    ['colon', 'owner/repo:private'],
    ['backslash', 'owner/repo\\private'],
    ['Unicode', 'owner/répo'],
    ['missing owner', '/repo'],
    ['missing repository', 'owner/'],
    ['empty', ''],
  ])('rejects %s', (_label, value) => {
    expect(() => validatePublicRepoId(value)).toThrowError('HF_REPO_INVALID');
  });

  it.each([
    'owner/repo',
    'Public_Owner/public-model-1.0',
    `${'o'.repeat(64)}/${'r'.repeat(96)}`,
  ])('accepts only a public owner/repository identifier: %s', (value) => {
    expect(validatePublicRepoId(value)).toBe(value);
  });

  it.each([
    `${'o'.repeat(65)}/repo`,
    `owner/${'r'.repeat(97)}`,
    '.owner/repo',
    'owner/.repo',
  ])('rejects invalid identifiers and overlong segments: %s', (value) => {
    expect(() => validatePublicRepoId(value)).toThrowError('HF_REPO_INVALID');
  });
});

describe('safeModelFetch', () => {
  it.each([
    ['cross-host', 'https://example.com/private/config.json'],
    ['allowlist lookalike', 'https://huggingface.co.example.com/config.json'],
    ['off-allowlist mirror', 'https://mirror.example.com/config.json'],
    ['protocol-relative off-allowlist', '//example.com/config.json'],
    ['HTTP downgrade', 'http://huggingface.co/owner/repo/config.json'],
    ['embedded credentials', 'https://user:password@huggingface.co/config.json'],
  ])('rejects a %s redirect before issuing another request', async (_label, location) => {
    const fetchImplementation = vi.fn<SafeFetch>(async () => new Response(null, {
      status: 302,
      headers: { location },
    }));

    await expect(safeModelFetch(fetchImplementation)(
      `https://huggingface.co/${MODEL_ID}/resolve/main/config.json`,
      { redirect: 'follow' },
    )).rejects.toThrowError('HF_REPO_INVALID');

    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(fetchImplementation.mock.calls[0]?.[0]).toBe(
      `https://huggingface.co/${MODEL_ID}/resolve/main/config.json`,
    );
    expect(fetchImplementation.mock.calls[0]?.[1].redirect).toBe('manual');
  });

  it('follows a redirect to an allowed host with manual redirect mode', async () => {
    const redirectedUrl = `https://hf-mirror.com/${MODEL_ID}/resolve/main/config.json`;
    const fetchImplementation = vi.fn<SafeFetch>(async (input) => {
      if (input === redirectedUrl) return Response.json({ hidden_size: 64 });
      return new Response(null, { status: 307, headers: { location: redirectedUrl } });
    });

    const response = await safeModelFetch(fetchImplementation, { allowMirror: true, maxResponseBytes: 1024 })(
      `https://huggingface.co/${MODEL_ID}/resolve/main/config.json`,
      { headers: { accept: 'application/json' } },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hidden_size: 64 });
    expect(fetchImplementation.mock.calls.map(([input]) => input)).toEqual([
      `https://huggingface.co/${MODEL_ID}/resolve/main/config.json`,
      redirectedUrl,
    ]);
    for (const [, init] of fetchImplementation.mock.calls) expect(init.redirect).toBe('manual');
  });

  it.each([
    'http://huggingface.co/owner/repo',
    'https://example.com/owner/repo',
    'https://user:password@huggingface.co/owner/repo',
  ])('rejects a disallowed initial URL without fetching: %s', async (input) => {
    const fetchImplementation = vi.fn<SafeFetch>();
    await expect(safeModelFetch(fetchImplementation)(input, {})).rejects.toThrowError('HF_REPO_INVALID');
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it('builds the network URL only from the validated repository ID', async () => {
    const privateContent = 'PRIVATE_INLINE_CONTENT';
    const privateModelId = 'PRIVATE_MODEL_ID?token=private';
    const privatePath = '/home/private/config.json';
    const input = modelParseSchema.parse({
      mode: 'huggingface',
      repoId: MODEL_ID,
      allowNetwork: true,
      content: privateContent,
      filePath: privatePath,
      modelId: privateModelId,
    });
    const fetchImplementation = vi.fn<typeof fetch>(async () => Response.json({
      hidden_size: 64,
      intermediate_size: 128,
      num_hidden_layers: 2,
      num_attention_heads: 4,
      num_key_value_heads: 2,
      head_dim: 16,
      vocab_size: 256,
      max_position_embeddings: 512,
      tie_word_embeddings: false,
    }));

    const result = await parseModel(testConfig(), input, fetchImplementation);

    expect(result.model.modelId).toBe(MODEL_ID);
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    const [inputUrl, init] = fetchImplementation.mock.calls[0] ?? [];
    expect(inputUrl).toBe(`https://huggingface.co/${MODEL_ID}/resolve/main/config.json`);
    if (typeof inputUrl !== 'string') throw new Error('Expected a string network URL');
    const url = new URL(inputUrl);
    expect(url.username).toBe('');
    expect(url.password).toBe('');
    expect(url.search).toBe('');
    expect(url.hash).toBe('');
    expect(inputUrl).not.toContain(privateContent);
    expect(inputUrl).not.toContain(privateModelId);
    expect(inputUrl).not.toContain(privatePath);
    expect(init?.headers).toEqual({ accept: 'application/json' });
  });

  it('rejects invalid repository IDs before any network request', async () => {
    const fetchImplementation = vi.fn<SafeFetch>();
    await expect(fetchPublicModelConfig('owner/repo?private=true', fetchImplementation))
      .rejects.toThrowError('HF_REPO_INVALID');
    expect(fetchImplementation).not.toHaveBeenCalled();
  });
});

describe('executeTelemetryProbe', () => {
  it('uses the configured executable, argv, restricted environment, and contained paths', async () => {
    vi.stubEnv('ARBITRARY_HOST_SECRET', HOST_SECRET);
    const config = testConfig();
    let invocation: {
      executable: string;
      args: string[];
      options: Parameters<ProbeRunner>[2];
    } | undefined;
    const runner: ProbeRunner = async (executable, args, options) => {
      invocation = { executable, args, options };
      return { stdout: '{"probeVersion":"real-probe/1"}', stderr: '', exitCode: 0, signal: null };
    };

    const execution = await executeTelemetryProbe(config, PROBE_INPUT.model, PROBE_INPUT.config, '.', true, runner);

    expect(execution.mock).toBe(false);
    expect(execution.probeExecutable).toBe(PROBE_EXECUTABLE);
    expect(invocation).toBeDefined();
    if (invocation === undefined) throw new Error('Probe runner was not called');
    expect(invocation.executable).toBe(config.probePython);
    expect(Array.isArray(invocation.args)).toBe(true);
    expect(invocation.args).toEqual([
      config.probePath,
      '--model-id', MODEL_ID,
      '--hidden-size', '64',
      '--num-layers', '2',
      '--vocab-size', '256',
      '--num-heads', '4',
      '--num-kv-heads', '2',
      '--intermediate-size', '128',
      '--head-dim', '16',
      '--seq-len', '128',
      '--batch-size', '2',
      '--output', expect.stringMatching(/\.json$/),
      '--bandwidth',
    ]);
    expect(invocation.options.shell).toBe(false);
    expect(invocation.options.timeout).toBe(120_000);
    expect(invocation.options.cwd).toBe(realpathSync(config.workspaceRoot));
    expect(isWithin(realpathSync(config.workspaceRoot), invocation.options.cwd)).toBe(false);
    expect(resolveWithinRoot(config.workspaceRoot, '.', true).absolute).toBe(invocation.options.cwd);

    expect(Object.keys(invocation.options.env).sort()).toEqual([
      'CUDA_VISIBLE_DEVICES',
      'PATH',
      'PYTHONIOENCODING',
      'SystemRoot',
      'TEMP',
      'TMP',
      'WINDIR',
    ]);
    expect(Object.hasOwn(invocation.options.env, 'ARBITRARY_HOST_SECRET')).toBe(false);
    expect(Object.hasOwn(invocation.options.env, 'VRAM_SURGEON_TOKEN')).toBe(false);
    expect(Object.values(invocation.options.env).some((value) => value.includes(HOST_SECRET))).toBe(false);

    const outputFlag = invocation.args.indexOf('--output');
    expect(outputFlag).toBeGreaterThanOrEqual(0);
    const output = invocation.args[outputFlag + 1];
    expect(output).toBeDefined();
    if (output === undefined) throw new Error('Missing probe output argument');
    const probeDirectory = path.join(realpathSync(config.artifactRoot), 'probes');
    expect(path.dirname(output)).toBe(probeDirectory);
    expect(isWithin(realpathSync(config.artifactRoot), output)).toBe(true);
    expect(path.basename(output)).toMatch(/^[0-9a-f-]{36}\.json$/);
  });

  it.each([1, 2, 127])('maps nonzero exit code %s to PROBE_UNAVAILABLE', async (exitCode) => {
    const runner: ProbeRunner = async () => ({
      stdout: '{"probeVersion":"real-probe/1"}',
      stderr: 'probe failed',
      exitCode,
      signal: null,
    });
    await expect(executeTelemetryProbe(testConfig(), PROBE_INPUT.model, PROBE_INPUT.config, '.', false, runner))
      .rejects.toThrowError('PROBE_UNAVAILABLE');
  });

  it.each(['', 'not-json', '{"truncated"'])('maps invalid stdout %j to PROBE_FAILED', async (stdout) => {
    const runner: ProbeRunner = async () => ({ stdout, stderr: '', exitCode: 0, signal: null });
    await expect(executeTelemetryProbe(testConfig(), PROBE_INPUT.model, PROBE_INPUT.config, '.', false, runner))
      .rejects.toThrowError('PROBE_FAILED');
  });
});

describe('resolveWithinRoot', () => {
  it.each([
    '../outside.txt',
    'nested/../../outside.txt',
    '..\\outside.txt',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    '\\\\server\\share\\file.txt',
    'safe\0.txt',
    '',
    '   ',
  ])('rejects traversal, absolute paths, NUL, and empty input: %j', (userPath) => {
    const root = path.join(sandbox, 'root');
    mkdirSync(root);
    expectPathError(() => resolveWithinRoot(root, userPath), 'PATH_INVALID');
  });

  it('resolves an existing file inside the root', () => {
    const root = path.join(sandbox, 'root');
    mkdirSync(path.join(root, 'nested'), { recursive: true });
    const file = path.join(root, 'nested', 'model.json');
    writeFileSync(file, '{}');

    const resolved = resolveWithinRoot(root, 'nested/model.json');
    expect(resolved.absolute).toBe(realpathSync(file));
    expect(resolved.relative).toBe(path.join('nested', 'model.json'));
  });

  it('rejects a symlink that escapes the root', () => {
    const root = path.join(sandbox, 'root');
    const outside = path.join(sandbox, 'outside');
    mkdirSync(root);
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    symlinkSync(outside, path.join(root, 'escape'), 'dir');

    expectPathError(() => resolveWithinRoot(root, 'escape/secret.txt'), 'PATH_OUTSIDE_ROOT');
  });

  it('reports a missing in-root path separately', () => {
    const root = path.join(sandbox, 'root');
    mkdirSync(root);
    expectPathError(() => resolveWithinRoot(root, 'missing.json'), 'PATH_NOT_FOUND');
  });
});

describe('error redaction', () => {
  it('safeText removes POSIX and Windows absolute paths and control characters', () => {
    const redacted = safeText('failed at /home/alice/private/model.json and C:\\Users\\alice\\secret\r\nnext\u0000tail\u007f');
    expect(redacted).not.toContain('/home/alice');
    expect(redacted).not.toContain('C:\\Users\\alice');
    expect(redacted).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/u);
    expect(redacted).toContain('[path]');
    expect(redacted).toContain('failed at');
    expect(redacted).toContain('next tail');
  });

  it('safeText enforces its output length after redaction', () => {
    const redacted = safeText('prefix /home/alice/private/config.json ' + 'x'.repeat(200), 40);
    expect(redacted).toHaveLength(40);
    expect(redacted).not.toContain('/home/alice');
  });

  it('safeLog removes secret-like keys and redacts paths in remaining values', () => {
    const logged = safeLog({
      requestId: 'request-123',
      authorization: 'Bearer private',
      hostSecret: HOST_SECRET,
      message: 'cannot read /home/alice/private/config.json',
    });
    expect(logged).toEqual({
      requestId: 'request-123',
      message: 'cannot read [path]',
    });
  });

  it('maps an untrusted error to a generic API error without leaking its path or secret', () => {
    const privatePath = `/home/alice/private/${HOST_SECRET}\nconfig.json`;
    const apiError = toApiError(new Error(`failed to read ${privatePath}`));
    const responseBody = JSON.stringify({
      error: { code: apiError.code, message: apiError.message, details: apiError.details },
    });

    expect(apiError.statusCode).toBe(400);
    expect(apiError.code).toBe('INVALID_CONFIG');
    expect(apiError.message).toBe('Invalid configuration.');
    expect(responseBody).not.toContain('/home/alice');
    expect(responseBody).not.toContain(HOST_SECRET);
    expect(responseBody).not.toContain('\\nconfig.json');
  });
});
