import { ApiError } from '../http/errors.js';

export const jobStatuses = ['draft', 'validating', 'queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type JobStatus = typeof jobStatuses[number];

const transitions: Record<JobStatus, readonly JobStatus[]> = {
  draft: ['validating'],
  validating: ['queued', 'failed'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled'],
  succeeded: [],
  failed: ['queued'],
  cancelled: ['queued'],
};

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!transitions[from].includes(to)) {
    throw new ApiError(409, 'INVALID_JOB_STATE', 'The requested action is not valid for the current job state.');
  }
}
