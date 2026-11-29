import { createHash } from 'node:crypto';
import { repairCore } from '../adapters/core.js';
import { ApiError } from '../http/errors.js';
import type { DraftJob } from './jobs.js';
import { canonicalJson } from '../storage/atomicWrite.js';

export function previewRepair(draft: DraftJob, config: DraftJob['config'], oomLog?: string) {
  const repaired = repairCore(draft.gpu, draft.model, config, oomLog);
  const planSha256 = createHash('sha256').update(canonicalJson(repaired.plan), 'utf8').digest('hex');
  return { plan: repaired.plan, diagnosis: repaired.diagnosis, planSha256, coreVersion: repaired.coreVersion, coreSha256: repaired.coreSha256 };
}

export function validateRepairPlan(draft: DraftJob, config: DraftJob['config'], oomLog: string | undefined, expectedSha256: string): ReturnType<typeof previewRepair> {
  const preview = previewRepair(draft, config, oomLog);
  if (preview.planSha256 !== expectedSha256) throw new ApiError(409, 'REPAIR_PLAN_MISMATCH', 'The repair preview no longer matches the frozen job.');
  return preview;
}
