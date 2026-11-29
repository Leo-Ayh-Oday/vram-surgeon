import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const base = 'https://vram-surgeon-mwp9ka0l9bk.qoder.zone';
const out = path.resolve('docs/07_v2_evidence/public-backend-audit/deployment');
const dist = path.resolve('dist');
mkdirSync(path.join(out, 'public-assets'), { recursive: true });
const sha = b => createHash('sha256').update(b).digest('hex');
const publicIndex = readFileSync(path.join(out, 'public-index.html'));
const localIndex = readFileSync(path.join(dist, 'index.html'));
const refs = html => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
const publicRefs = [...new Set(refs(publicIndex.toString()))];
const localRefs = [...new Set(refs(localIndex.toString()))];
const localAssets = readdirSync(path.join(dist, 'assets')).filter(n => /\.(js|css)$/.test(n));
const names = [...new Set([...publicRefs.map(x => path.basename(x)), ...localAssets])];
const comparisons = [];
for (const name of names) {
  const localPath = path.join(dist, 'assets', name);
  let local = null;
  try { local = readFileSync(localPath); } catch {}
  const response = await fetch(`${base}/assets/${name}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (response.ok) writeFileSync(path.join(out, 'public-assets', name), body);
  comparisons.push({ name, localExists: local !== null, publicStatus: response.status, localBytes: local?.length ?? null, publicBytes: body.length, localSha256: local ? sha(local) : null, publicSha256: sha(body), identical: local !== null && response.ok && local.equals(body) });
}
const report = {
  checkedAt: new Date().toISOString(),
  publicIndexSha256: sha(publicIndex), localIndexSha256: sha(localIndex),
  publicRefs, localRefs, refsIdentical: JSON.stringify(publicRefs) === JSON.stringify(localRefs),
  comparisons,
  summary: { assets: comparisons.length, identical: comparisons.filter(x => x.identical).length, missingLocal: comparisons.filter(x => !x.localExists).map(x=>x.name), missingPublic: comparisons.filter(x=>x.publicStatus!==200).map(x=>x.name), mismatched: comparisons.filter(x=>x.localExists&&x.publicStatus===200&&!x.identical).map(x=>x.name) },
  conclusion: 'PENDING'
};
report.conclusion = report.refsIdentical && report.summary.identical === report.summary.assets ? 'PUBLIC_DIST_MATCHES_LATEST_LOCAL_BUILD' : 'PUBLIC_DIST_DOES_NOT_MATCH';
writeFileSync(path.join(out, 'comparison.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary, null, 2));
console.log(report.conclusion);
