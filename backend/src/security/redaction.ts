const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;
const ABSOLUTE_PATH = /(?:[A-Za-z]:[\\/]|\/)[^\s"']+/g;

export function safeText(value: string, maxLength = 500): string {
  return value
    .replace(ABSOLUTE_PATH, '[path]')
    .replace(CONTROL_CHARACTERS, ' ')
    .slice(0, maxLength);
}

export function redactText(value: string, maxLength = 500, secrets: readonly string[] = []): string {
  let output = value;
  for (const secret of secrets) {
    if (secret.length >= 8) output = output.replaceAll(secret, '[redacted]');
  }
  return safeText(output, maxLength);
}

export function safeLog(value: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (/token|authorization|secret|env/i.test(key)) continue;
    output[key] = typeof raw === 'string' ? safeText(raw) : raw;
  }
  return output;
}
