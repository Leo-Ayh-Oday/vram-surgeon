import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from '../config.js';
import { safeLog } from '../security/redaction.js';

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const SAFE_MESSAGES: Record<string, string> = {
  UNKNOWN_GPU: 'Unknown GPU.',  UNKNOWN_MODEL: 'Unknown model.',
  INVALID_CONFIG: 'Invalid configuration.', TELEMETRY_SCHEMA_INVALID: 'Invalid telemetry schema.',
  TELEMETRY_VALUE_INVALID: 'Telemetry values must be finite and nonnegative.',
  TELEMETRY_GPU_MISMATCH: 'Telemetry GPU capacity does not match.', TELEMETRY_OS_INVALID: 'Telemetry OS fields are inconsistent.',
  PROBE_UNAVAILABLE: 'Telemetry probe is unavailable.', PROBE_FAILED: 'Telemetry probe failed.',
  NETWORK_DISABLED: 'Network access is disabled.', HF_REPO_INVALID: 'Invalid public Hugging Face repository ID.',
  NETWORK_FAILED: 'Model fetch failed.', STORAGE_CORRUPT: 'Storage is corrupt; service fails closed.',
  PATH_INVALID: 'Invalid path.', PATH_OUTSIDE_ROOT: 'Path is outside the allowed root.',
  PATH_NOT_FOUND: 'Path was not found.', PATH_TOO_LARGE: 'Path exceeds the allowed size.',
  JOB_NOT_FOUND: 'Job not found.', IDEMPOTENCY_CONFLICT: 'Idempotency key was used with different content.',
  INVALID_JOB_STATE: 'The requested action is not valid for the current job state.',
  TRAINING_CONFIG_REQUIRED: 'A frozen training script and arguments are required.',
  TRAINING_SCRIPT_INVALID: 'The training script must be a Python file inside the workspace root.',
  REPAIR_PLAN_MISMATCH: 'The repair preview no longer matches the frozen job.',
  ATTEMPT_LIMIT: 'The job has reached its attempt limit.',
  ARTIFACT_NOT_FOUND: 'Artifact not found.', ARTIFACT_TOO_LARGE: 'A generated artifact exceeds the configured size limit.',
  TELEMETRY_INVALID: 'The training process returned invalid telemetry.',
  HOME_LOCKED: 'Another service instance owns this runtime home.',
  PROCESS_OWNERSHIP_UNVERIFIED: 'An interrupted process cannot be safely verified; service fails closed.',
  PROCESS_RECOVERY_TIMEOUT: 'The interrupted process tree did not exit; service fails closed.',
  PROCESS_IDENTITY_UNAVAILABLE: 'The training process identity could not be captured.',
  SSE_CONNECTION_LIMIT: 'The SSE connection limit has been reached.',
  EVENT_CURSOR_INVALID: 'The SSE event cursor is invalid.',
};

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ZodError) return new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed.');
  if (error instanceof Error && Object.hasOwn(SAFE_MESSAGES, error.message)) {
    const code = error.message;
    const status = code === 'STORAGE_CORRUPT' || code === 'PROCESS_OWNERSHIP_UNVERIFIED' || code === 'PROCESS_RECOVERY_TIMEOUT' ? 500 : code === 'SSE_CONNECTION_LIMIT' ? 503 : code.startsWith('PROBE_') ? 503 : code.startsWith('TELEMETRY_') ? 422 : code.startsWith('PATH_') || code.startsWith('HF_') || code === 'EVENT_CURSOR_INVALID' ? 400 : code === 'NETWORK_DISABLED' ? 403 : code === 'NETWORK_FAILED' ? 502 : code === 'JOB_NOT_FOUND' || code === 'ARTIFACT_NOT_FOUND' ? 404 : code === 'IDEMPOTENCY_CONFLICT' || code === 'INVALID_JOB_STATE' || code === 'REPAIR_PLAN_MISMATCH' || code === 'ATTEMPT_LIMIT' || code === 'HOME_LOCKED' ? 409 : 422;
    return new ApiError(status, code, SAFE_MESSAGES[code] ?? 'Request failed.');
  }
  return new ApiError(400, 'INVALID_CONFIG', SAFE_MESSAGES.INVALID_CONFIG);
}

export function errorHandler(error: unknown, request: FastifyRequest, reply: FastifyReply, config: Config): void {
  const requestId = request.id;
  const fastifyError = error as FastifyError;
  let apiError = toApiError(error);
  if (fastifyError.statusCode === 400 && fastifyError.code === 'FST_ERR_VALIDATION') apiError = new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed.');
  else if (fastifyError.statusCode === 413) apiError = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  else if (fastifyError.statusCode === 400 && fastifyError.code === 'FST_ERR_CTP_INVALID_JSON_BODY') apiError = new ApiError(400, 'MALFORMED_JSON', 'Request body must be valid JSON.');
  else if (fastifyError.statusCode === 400 && fastifyError.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') apiError = new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.');
  request.log.warn(safeLog({ requestId, code: apiError.code, status: apiError.statusCode }));
  void config;
  reply.code(apiError.statusCode).send({ error: { code: apiError.code, message: apiError.message, requestId, details: apiError.details } });
}
