import { describe, expect, it, vi } from 'vitest';
import {
  DIRECTORY_SCAN_LIMITS,
  classifyLocalCandidate,
  isModelWeight,
  scanDirectory,
  scanFileInput,
  type VramFileSystemDirectoryHandle,
  type VramFileSystemFileHandle,
} from '../../src/lib/directoryScanner';

function fileHandle(
  name: string,
  content = '{}',
  size = content.length,
  lastModified = 1,
): VramFileSystemFileHandle {
  return {
    kind: 'file',
    name,
    getFile: vi.fn(async () => ({
      size,
      lastModified,
      text: vi.fn(async () => content),
    })),
  };
}

function directoryHandle(
  name: string,
  entries: Array<VramFileSystemFileHandle | VramFileSystemDirectoryHandle>,
): VramFileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name,
    values: async function* () {
      yield* entries;
    },
  };
}

function inputFile(
  name: string,
  content = '{}',
  size = content.length,
  webkitRelativePath?: string,
): File {
  return {
    name,
    size,
    lastModified: 1,
    text: async () => content,
    webkitRelativePath,
  } as File;
}

describe('directory scanner', () => {
  it('classifies supported candidates and model weights', () => {
    expect(classifyLocalCandidate('nested/config.json')).toBe('model-config');
    expect(classifyLocalCandidate('telemetry_report.json')).toBe('telemetry');
    expect(classifyLocalCandidate('train.yml')).toBe('training-yaml');
    expect(classifyLocalCandidate('oom.log')).toBe('oom-log');
    expect(classifyLocalCandidate('weights.safetensors')).toBeNull();
    expect(isModelWeight('MODEL.SAFETENSORS')).toBe(true);
    expect(isModelWeight('config.json')).toBe(false);
  });

  it('recurses locally, returns all candidates, and exposes skipped paths', async () => {
    const root = directoryHandle('project', [
      directoryHandle('.git', [fileHandle('config.json')]),
      directoryHandle('weights', [fileHandle('model.safetensors')]),
      directoryHandle('configs', [fileHandle('train.yaml', 'model: local')]),
      fileHandle('README.md'),
      fileHandle('telemetry_report.json'),
    ]);

    const result = await scanDirectory(root);

    expect(result.source).toBe('directory-picker');
    expect(result.candidates.map((candidate) => candidate.path)).toEqual(
      expect.arrayContaining([
        'project/configs/train.yaml',
        'project/telemetry_report.json',
      ]),
    );
    expect(result.candidates).toHaveLength(2);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'skipped', path: 'project/.git' }),
        expect.objectContaining({ kind: 'skipped', path: 'project/weights/model.safetensors' }),
      ]),
    );
    expect(result.stats).toMatchObject({ visitedFiles: 4, ignoredFiles: 1, readBytes: 14, maxDepth: 1 });
  });

  it('requests permission and reports denial without reading', async () => {
    const values = vi.fn(async function* () {
      yield fileHandle('config.json');
    });
    const root: VramFileSystemDirectoryHandle = {
      kind: 'directory',
      name: 'private',
      queryPermission: vi.fn(async (): Promise<PermissionState> => 'prompt'),
      requestPermission: vi.fn(async (): Promise<PermissionState> => 'denied'),
      values,
    };

    const result = await scanDirectory(root);

    expect(root.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
    expect(values).not.toHaveBeenCalled();
    expect(result.candidates).toEqual([]);
    expect(result.issues[0]).toMatchObject({ kind: 'error', detail: expect.stringContaining('权限被拒绝') });
  });

  it('reads files at depth six and refuses deeper recursion', async () => {
    let nested = directoryHandle('level7', [fileHandle('config.json')]);
    nested = directoryHandle('level6', [fileHandle('train.yaml', 'a: 1'), nested]);
    for (let depth = 5; depth >= 0; depth -= 1) {
      nested = directoryHandle(`level${depth}`, [nested]);
    }

    const result = await scanDirectory(nested);

    expect(result.candidates.map((candidate) => candidate.path)).toEqual([
      `${nested.name}/level1/level2/level3/level4/level5/level6/train.yaml`,
    ]);
    expect(result.stats.maxDepth).toBe(DIRECTORY_SCAN_LIMITS.maxDepth);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'limit', detail: expect.stringContaining('深度超过 6') }),
      ]),
    );
  });

  it('stops after more than 500 visited files', async () => {
    const entries = Array.from({ length: 501 }, (_, index) =>
      fileHandle(`candidate-${index}.yaml`, 'a: 1'),
    );
    const result = await scanDirectory(directoryHandle('many', entries));

    expect(result.candidates).toHaveLength(500);
    expect(result.stats.visitedFiles).toBe(501);
    expect(result.issues.at(-1)).toMatchObject({ kind: 'limit', detail: expect.stringContaining('500') });
  });

  it('does not read a file larger than 2 MiB', async () => {
    const handle = fileHandle('config.json', '{}', DIRECTORY_SCAN_LIMITS.maxFileBytes + 1);
    const result = await scanDirectory(directoryHandle('large', [handle]));

    expect(result.candidates).toEqual([]);
    expect(result.stats.readBytes).toBe(0);
    expect(result.issues[0]).toMatchObject({ kind: 'limit', detail: expect.stringContaining('2 MiB') });
    const file = await handle.getFile();
    expect(file.text).not.toHaveBeenCalled();
  });

  it('never reads more than 10 MiB in total', async () => {
    const size = DIRECTORY_SCAN_LIMITS.maxFileBytes;
    const entries = Array.from({ length: 6 }, (_, index) =>
      fileHandle(`candidate-${index}.yaml`, 'a: 1', size),
    );
    const result = await scanDirectory(directoryHandle('total', entries));

    expect(result.candidates).toHaveLength(5);
    expect(result.stats.readBytes).toBe(DIRECTORY_SCAN_LIMITS.maxTotalBytes);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'limit', detail: expect.stringContaining('10 MiB') }),
      ]),
    );
  });

  it('keeps directory enumeration and file read errors visible', async () => {
    const failing = fileHandle('config.json');
    vi.mocked(failing.getFile).mockRejectedValueOnce(new Error('denied'));
    const broken: VramFileSystemDirectoryHandle = {
      kind: 'directory',
      name: 'broken',
      values: async function* () {
        throw new Error('cannot enumerate');
      },
    };
    const result = await scanDirectory(directoryHandle('root', [failing, broken]));

    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'error', path: 'root/config.json' }),
        expect.objectContaining({ kind: 'error', path: 'root/broken' }),
      ]),
    );
  });

  it('provides a visible multi-file fallback with matching limits', async () => {
    const files = [
      inputFile('config.json', '{"hidden_size": 8}'),
      inputFile('train.yaml', 'a: 1'),
      inputFile('model.gguf'),
      inputFile(
        'config.json',
        '{}',
        2,
        'root/d1/d2/d3/d4/d5/d6/config.json',
      ),
      inputFile('too-deep.log', 'oom', 3, 'root/d1/d2/d3/d4/d5/d6/d7/oom.log'),
    ];

    const result = await scanFileInput(files);

    expect(result.source).toBe('file-input');
    expect(result.candidates).toHaveLength(3);
    expect(result.stats.maxDepth).toBe(6);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'skipped', path: 'model.gguf' }),
        expect.objectContaining({ kind: 'limit', path: 'root/d1/d2/d3/d4/d5/d6/d7/oom.log' }),
      ]),
    );
  });
});
