export const DIRECTORY_SCAN_LIMITS = {
  maxDepth: 6,
  maxFiles: 500,
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 10 * 1024 * 1024,
} as const;

const SKIPPED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  '.venv',
  'venv',
  '__pycache__',
]);

const MODEL_WEIGHT_EXTENSIONS = new Set([
  '.safetensors',
  '.ckpt',
  '.pt',
  '.pth',
  '.bin',
  '.gguf',
  '.onnx',
  '.h5',
  '.hdf5',
  '.msgpack',
  '.ot',
]);

export type LocalCandidateKind = 'model-config' | 'telemetry' | 'training-yaml' | 'oom-log';

export type LocalFileCandidate = {
  id: string;
  name: string;
  path: string;
  kind: LocalCandidateKind;
  size: number;
  lastModified: number;
  content: string;
};

export type DirectoryScanIssue = {
  kind: 'skipped' | 'limit' | 'error';
  path: string;
  detail: string;
};

export type DirectoryScanResult = {
  source: 'directory-picker' | 'file-input';
  candidates: LocalFileCandidate[];
  issues: DirectoryScanIssue[];
  stats: {
    visitedFiles: number;
    ignoredFiles: number;
    readBytes: number;
    maxDepth: number;
  };
};

export type VramFileSystemFileHandle = {
  kind: 'file';
  name: string;
  getFile: () => Promise<{
    size: number;
    lastModified: number;
    text: () => Promise<string>;
  }>;
};

export type VramFileSystemDirectoryHandle = {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<VramFileSystemFileHandle | VramFileSystemDirectoryHandle>;
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
};

export type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode?: 'read';
    multiple?: false;
  }) => Promise<VramFileSystemDirectoryHandle>;
};

export function classifyLocalCandidate(name: string): LocalCandidateKind | null {
  const baseName = name.split(/[\\/]/).pop()?.toLowerCase() ?? name.toLowerCase();
  if (baseName === 'config.json') {
    return 'model-config';
  }
  if (baseName === 'telemetry_report.json') {
    return 'telemetry';
  }
  if (/\.ya?ml$/.test(baseName)) {
    return 'training-yaml';
  }
  if (/\.(txt|log)$/.test(baseName)) {
    return 'oom-log';
  }
  return null;
}

export function isModelWeight(name: string): boolean {
  const lowerName = name.toLowerCase();
  return [...MODEL_WEIGHT_EXTENSIONS].some((extension) => lowerName.endsWith(extension));
}

function pathSegments(path: string): string[] {
  return path.split(/[\\/]/).filter((segment) => segment.length > 0);
}

function skippedDirectory(path: string): string | null {
  return pathSegments(path).find((segment) => SKIPPED_DIRECTORIES.has(segment.toLowerCase())) ?? null;
}

function emptyResult(source: DirectoryScanResult['source']): DirectoryScanResult {
  return {
    source,
    candidates: [],
    issues: [],
    stats: { visitedFiles: 0, ignoredFiles: 0, readBytes: 0, maxDepth: 0 },
  };
}

async function ensureReadPermission(root: VramFileSystemDirectoryHandle): Promise<boolean> {
  if (!root.queryPermission || !root.requestPermission) {
    return true;
  }
  let permission = await root.queryPermission({ mode: 'read' });
  if (permission !== 'granted') {
    permission = await root.requestPermission({ mode: 'read' });
  }
  return permission === 'granted';
}

async function readCandidate(
  handle: VramFileSystemFileHandle,
  path: string,
  result: DirectoryScanResult,
): Promise<void> {
  const kind = classifyLocalCandidate(handle.name);
  if (!kind) {
    result.stats.ignoredFiles += 1;
    return;
  }

  try {
    const file = await handle.getFile();
    if (file.size > DIRECTORY_SCAN_LIMITS.maxFileBytes) {
      result.issues.push({
        kind: 'limit',
        path,
        detail: `单文件 ${file.size} Bytes，超过 2 MiB 上限，未读取。`,
      });
      return;
    }
    if (result.stats.readBytes + file.size > DIRECTORY_SCAN_LIMITS.maxTotalBytes) {
      result.issues.push({
        kind: 'limit',
        path,
        detail: `继续读取会超过 10 MiB 总上限，已停止读取该文件。`,
      });
      return;
    }
    const content = await file.text();
    result.stats.readBytes += file.size;
    result.candidates.push({
      id: `${path}:${file.size}:${file.lastModified}`,
      name: handle.name,
      path,
      kind,
      size: file.size,
      lastModified: file.lastModified,
      content,
    });
  } catch (error) {
    result.issues.push({
      kind: 'error',
      path,
      detail: `读取失败或权限被拒绝：${error instanceof Error ? error.message : String(error)}`,
    });
  }
}

export async function scanDirectory(root: VramFileSystemDirectoryHandle): Promise<DirectoryScanResult> {
  const result = emptyResult('directory-picker');
  try {
    if (!(await ensureReadPermission(root))) {
      result.issues.push({
        kind: 'error',
        path: root.name,
        detail: '目录读取权限被拒绝；未读取任何文件。',
      });
      return result;
    }
  } catch (error) {
    result.issues.push({
      kind: 'error',
      path: root.name,
      detail: `无法确认目录权限：${error instanceof Error ? error.message : String(error)}`,
    });
    return result;
  }

  const stack: Array<{ handle: VramFileSystemDirectoryHandle; path: string; depth: number }> = [
    { handle: root, path: root.name, depth: 0 },
  ];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      break;
    }
    result.stats.maxDepth = Math.max(result.stats.maxDepth, current.depth);

    let entries: Array<VramFileSystemFileHandle | VramFileSystemDirectoryHandle>;
    try {
      entries = [];
      for await (const entry of current.handle.values()) {
        entries.push(entry);
      }
    } catch (error) {
      result.issues.push({
        kind: 'error',
        path: current.path,
        detail: `枚举目录失败或权限被拒绝：${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }

    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const path = `${current.path}/${entry.name}`;
      if (entry.kind === 'directory') {
        const skipped = skippedDirectory(path);
        if (skipped) {
          result.issues.push({ kind: 'skipped', path, detail: `跳过目录：${skipped}` });
          continue;
        }
        if (current.depth >= DIRECTORY_SCAN_LIMITS.maxDepth) {
          result.issues.push({
            kind: 'limit',
            path,
            detail: '目录深度超过 6，未继续递归。',
          });
          continue;
        }
        stack.push({ handle: entry, path, depth: current.depth + 1 });
        continue;
      }

      result.stats.visitedFiles += 1;
      if (result.stats.visitedFiles > DIRECTORY_SCAN_LIMITS.maxFiles) {
        result.issues.push({
          kind: 'limit',
          path,
          detail: '发现文件超过 500 个，扫描已停止。',
        });
        return result;
      }
      if (isModelWeight(entry.name)) {
        result.issues.push({ kind: 'skipped', path, detail: '跳过模型权重文件。' });
        continue;
      }
      if (skippedDirectory(path)) {
        result.issues.push({ kind: 'skipped', path, detail: '文件位于跳过目录中。' });
        continue;
      }
      await readCandidate(entry, path, result);
    }
  }

  return result;
}

export async function scanFileInput(files: readonly File[]): Promise<DirectoryScanResult> {
  const result = emptyResult('file-input');
  for (const file of files) {
    result.stats.visitedFiles += 1;
    if (result.stats.visitedFiles > DIRECTORY_SCAN_LIMITS.maxFiles) {
      result.issues.push({
        kind: 'limit',
        path: file.name,
        detail: '选择文件超过 500 个，扫描已停止。',
      });
      break;
    }

    const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const displayPath = relativePath || file.name;
    const depth = relativePath
      ? Math.max(0, pathSegments(relativePath).length - 2)
      : 0;
    result.stats.maxDepth = Math.max(
      result.stats.maxDepth,
      Math.min(depth, DIRECTORY_SCAN_LIMITS.maxDepth),
    );
    const skipped = skippedDirectory(displayPath);
    if (skipped) {
      result.issues.push({ kind: 'skipped', path: displayPath, detail: `跳过目录：${skipped}` });
      continue;
    }
    if (depth > DIRECTORY_SCAN_LIMITS.maxDepth) {
      result.issues.push({
        kind: 'limit',
        path: displayPath,
        detail: '文件路径深度超过 6，未读取。',
      });
      continue;
    }
    if (isModelWeight(file.name)) {
      result.issues.push({ kind: 'skipped', path: displayPath, detail: '跳过模型权重文件。' });
      continue;
    }

    const kind = classifyLocalCandidate(file.name);
    if (!kind) {
      result.stats.ignoredFiles += 1;
      continue;
    }
    if (file.size > DIRECTORY_SCAN_LIMITS.maxFileBytes) {
      result.issues.push({
        kind: 'limit',
        path: displayPath,
        detail: `单文件 ${file.size} Bytes，超过 2 MiB 上限，未读取。`,
      });
      continue;
    }
    if (result.stats.readBytes + file.size > DIRECTORY_SCAN_LIMITS.maxTotalBytes) {
      result.issues.push({
        kind: 'limit',
        path: displayPath,
        detail: '继续读取会超过 10 MiB 总上限，已停止读取该文件。',
      });
      continue;
    }

    try {
      const content = await file.text();
      result.stats.readBytes += file.size;
      result.candidates.push({
        id: `${displayPath}:${file.size}:${file.lastModified}`,
        name: file.name,
        path: displayPath,
        kind,
        size: file.size,
        lastModified: file.lastModified,
        content,
      });
    } catch (error) {
      result.issues.push({
        kind: 'error',
        path: displayPath,
        detail: `读取失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return result;
}
