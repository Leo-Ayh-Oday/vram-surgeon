# WebGL evidence scripts

These scripts use the repository's existing Playwright dependency and require no additional packages.

Start a local server in one terminal:

```bash
npm run dev -- --host 127.0.0.1 --port 4173
```

Collect real renderer/rAF metrics in another terminal:

```bash
node scripts/collect-webgl-metrics.mjs \
  'http://127.0.0.1:4173/?viewpoint=iso#/sandbox?scenario=32k' \
  --out docs/07_v2_evidence/b-r1-webgl-metrics/metrics.json \
  --wait-ms 6000 --timeout-ms 20000 --size 1280x800
```

The script sets a real viewport, waits for `window.__collectMetrics`, rejects hangs, records browser errors, and exits non-zero when a performance threshold fails.

Capture Light/Dark front/iso/mobile evidence:

```bash
node scripts/capture-viewpoints.mjs \
  'http://127.0.0.1:4173/?viewpoint=iso#/sandbox?scenario=32k' \
  --out docs/07_v2_evidence/b-r1-viewpoints \
  --theme both --viewports front,iso,mobile
```

The script changes the real camera through `?viewpoint=`, records label transforms and material colors, uses a 390×844 mobile viewport, and fails if front/iso transforms are identical or browser errors occur. Mobile captures focus the chamber element so the stage is visible in the PNG.

Probe actual dispose method calls on floorGrid geometry, ordinary geometry, material, controls and renderer:

```bash
node scripts/probe-dispose.mjs \
  'http://127.0.0.1:4173/?viewpoint=iso#/sandbox?scenario=32k' \
  --out docs/07_v2_evidence/b-r2-dispose-probe.json
```

The probe wraps the real resource objects before route unmount and fails if any required `dispose()` call is missing. It also verifies that the application owns no textures.

Validate the evidence manifest:

```bash
node "${WEB3D_SKILL_ROOT:-$HOME/projects/web3d-pro-max}/scripts/cli.mjs" validate evidence \
  docs/07_v2_evidence/b-r1-webgl-evidence.json
```

Baton C adds five local-only evidence commands:

```bash
node scripts/rehearse-offline.mjs http://127.0.0.1:4174
node scripts/capture-baton-c.mjs http://127.0.0.1:4174
node scripts/collect-web-vitals.mjs http://127.0.0.1:4174
node scripts/audit-accessibility.mjs http://127.0.0.1:4174
node scripts/audit-touch-targets.mjs http://127.0.0.1:4174
```

`rehearse-offline.mjs` blocks non-localhost requests and exercises the complete homepage-to-calibration journey. `capture-baton-c.mjs` records the required themes, viewports, and product states. `collect-web-vitals.mjs` records lab INP/LCP/CLS and actual eager JavaScript gzip bytes from `dist/`. `audit-accessibility.mjs` runs axe WCAG A/AA across five routes, two themes, and desktop/mobile viewports. `audit-touch-targets.mjs` records visible interactive target geometry across the same route and viewport matrix.
