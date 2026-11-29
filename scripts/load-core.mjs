import { createServer } from 'vite';

export async function loadCoreModules() {
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  try {
    const core = await server.ssrLoadModule('/src/core/index.ts');
    const { SCENARIOS } = await server.ssrLoadModule('/src/lib/scenarios.ts');
    const { formatGib } = await server.ssrLoadModule('/src/lib/vram.ts');
    return { core, SCENARIOS, formatGib, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}
