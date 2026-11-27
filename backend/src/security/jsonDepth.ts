export const MAX_JSON_DEPTH = 64;

export function assertParsedJsonDepth(value: unknown): void {
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined || current.value === null || typeof current.value !== 'object') continue;
    if (current.depth > MAX_JSON_DEPTH) throw new Error('JSON_DEPTH_EXCEEDED');
    for (const child of Object.values(current.value)) pending.push({ value: child, depth: current.depth + 1 });
  }
}

export function assertJsonDepth(content: string): void {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const character of content) {
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '{' || character === '[') {
      depth += 1;
      if (depth > MAX_JSON_DEPTH) throw new Error('JSON_DEPTH_EXCEEDED');
    } else if (character === '}' || character === ']') depth -= 1;
  }
}
