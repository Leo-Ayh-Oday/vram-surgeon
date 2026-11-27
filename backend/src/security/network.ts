const OWNER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const REPOSITORY = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,95}$/;

export function validatePublicRepoId(value: string): string {
  const parts = value.split('/');
  if (parts.length !== 2 || !OWNER.test(parts[0]) || !REPOSITORY.test(parts[1])) {
    throw new Error('HF_REPO_INVALID');
  }
  return value;
}

export interface SafeFetch {
  (url: string, init: RequestInit): Promise<Response>;
}

export interface NetworkPolicy {
  allowMirror: boolean;
  maxResponseBytes: number;
}

export function safeModelFetch(fetchImplementation: SafeFetch = fetch, policy: NetworkPolicy = { allowMirror: false, maxResponseBytes: 1024 * 1024 }): SafeFetch {
  const allowedHosts = new Set(policy.allowMirror ? ['huggingface.co', 'hf-mirror.com'] : ['huggingface.co']);
  return async (input, init) => {
    const initial = new URL(input);
    if (initial.protocol !== 'https:' || !allowedHosts.has(initial.hostname) || initial.username !== '' || initial.password !== '') {
      throw new Error('HF_REPO_INVALID');
    }
    let current = initial;
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      const response = await fetchImplementation(current.toString(), { ...init, redirect: 'manual' });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (location === null) throw new Error('NETWORK_FAILED');
        current = new URL(location, current);
        if (current.protocol !== 'https:' || !allowedHosts.has(current.hostname) || current.username !== '' || current.password !== '') {
          throw new Error('HF_REPO_INVALID');
        }
        continue;
      }
      return response;
    }
    throw new Error('NETWORK_FAILED');
  };
}

export async function fetchPublicModelConfig(repoId: string, fetchImplementation: SafeFetch = fetch, allowMirror = false): Promise<Record<string, unknown>> {
  validatePublicRepoId(repoId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await safeModelFetch(fetchImplementation, { allowMirror, maxResponseBytes: 1024 * 1024 })(
      `https://huggingface.co/${repoId}/resolve/main/config.json`,
      { signal: controller.signal, headers: { accept: 'application/json' } },
    );
    if (!response.ok) throw new Error('NETWORK_FAILED');
    const declared = response.headers.get('content-length');
    if (declared !== null && Number(declared) > 1024 * 1024) throw new Error('NETWORK_FAILED');
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error('NETWORK_FAILED');
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 1024 * 1024) {
        controller.abort();
        throw new Error('NETWORK_FAILED');
      }
      chunks.push(part.value);
    }
    const bytes = Buffer.concat(chunks);
    const raw: unknown = JSON.parse(bytes.toString('utf8')) as unknown;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('NETWORK_FAILED');
    return raw as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && error.message === 'HF_REPO_INVALID') throw error;
    throw new Error('NETWORK_FAILED');
  } finally {
    clearTimeout(timer);
  }
}
