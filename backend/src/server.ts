import { loadConfig } from './config.js';
import { buildApp } from './app.js';

const config = loadConfig();
const app = await buildApp(config);
if (config.generatedToken) process.stdout.write(`VRAM_SURGEON_TOKEN=${config.token}\nThis generated token is shown once and is not persisted.\n`);
await app.listen({ host: config.host, port: config.port });
process.stdout.write(`VRAM Surgeon backend listening on http://${config.host}:${config.port}\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => { void app.close(); });
}
