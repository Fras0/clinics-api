/**
 * Explicit failure type for backing-store unavailability (FR-015): every cache /
 * lock operation rejects with this instead of queuing silently or faking success.
 */
export class CacheStoreUnavailableError extends Error {
  constructor(message: string) {
    super(`Cache/lock store unavailable: ${message}`);
    this.name = 'CacheStoreUnavailableError';
  }
}

/** Boundary rejection for non-positive or non-integer TTL arguments. */
export class CacheInvalidTtlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CacheInvalidTtlError';
  }
}

const CONNECTIVITY_SIGNATURES: readonly RegExp[] = [
  /offline queue/i,
  /stream isn't writeable/i,
  /connection is closed/i,
  /max retries per request/i,
  /command failed while reconnecting/i,
  /econnrefused/i,
  /econnreset/i,
  /etimedout/i,
  /command timed out/i,
  /timed out/i,
];

/** True when the underlying cause looks like store unavailability (not caller misuse). */
export function isConnectivityFailure(err: unknown): boolean {
  if (err instanceof CacheStoreUnavailableError) {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  return CONNECTIVITY_SIGNATURES.some((sig) => sig.test(message));
}
