/**
 * Resilience utilities: exponential-backoff retry + simple circuit breaker.
 * Fault-tolerance requirement: messaging and scheduling remain operational even
 * if one microservice fails; graceful degradation with retry and circuit breaker.
 */

// ── Retry with exponential back-off ─────────────────────────────────────────

export async function withRetry<T>(
  fn: () => Promise<T>,
  { maxAttempts = 3, baseDelayMs = 200, retryOn }: {
    maxAttempts?: number;
    baseDelayMs?: number;
    /** Return true to retry this error; defaults to all errors */
    retryOn?: (err: unknown) => boolean;
  } = {}
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (retryOn && !retryOn(err)) throw err;
      if (attempt === maxAttempts) break;
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      console.warn(`[retry] attempt ${attempt}/${maxAttempts} failed, retrying in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

// ── Circuit Breaker ──────────────────────────────────────────────────────────

type CircuitState = 'closed' | 'open' | 'half-open';

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount = 0;
  private lastFailureAt = 0;

  constructor(
    private readonly name: string,
    private readonly threshold = 5,        // failures before opening
    private readonly resetTimeoutMs = 30_000 // ms before half-open probe
  ) {}

  async call<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'open') {
      if (Date.now() - this.lastFailureAt > this.resetTimeoutMs) {
        this.state = 'half-open';
        console.log(`[circuit:${this.name}] half-open — probing`);
      } else {
        throw new Error(`[circuit:${this.name}] Circuit is OPEN — request rejected`);
      }
    }

    try {
      const result = await fn();
      if (this.state === 'half-open') {
        this.state = 'closed';
        this.failureCount = 0;
        console.log(`[circuit:${this.name}] closed — recovered`);
      }
      return result;
    } catch (err) {
      this.failureCount++;
      this.lastFailureAt = Date.now();
      if (this.failureCount >= this.threshold) {
        this.state = 'open';
        console.error(`[circuit:${this.name}] OPEN after ${this.failureCount} failures`);
      }
      throw err;
    }
  }

  get status(): CircuitState { return this.state; }
}

// Shared breakers — one per downstream dependency
export const dynamoBreaker = new CircuitBreaker('dynamodb', 5, 30_000);
