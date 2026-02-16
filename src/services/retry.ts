export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeoutError";
  }
}

export type RetryOptions = {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  shouldRetry?: (error: unknown) => boolean;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const shouldRetry = options.shouldRetry ? options.shouldRetry(error) : true;
      const isFinalAttempt = attempt === options.attempts;

      if (!shouldRetry || isFinalAttempt) {
        throw error;
      }

      const rawDelay = options.baseDelayMs * 2 ** (attempt - 1);
      const cappedDelay = Math.min(rawDelay, options.maxDelayMs ?? rawDelay);
      const jitter = Math.floor(Math.random() * 100);
      await sleep(cappedDelay + jitter);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Operation failed without an Error instance");
}

export async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new TimeoutError(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

export function isRetriableHttpError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const maybeStatus =
    Reflect.get(error, "status") ??
    Reflect.get(error, "statusCode") ??
    Reflect.get(error, "code");

  if (typeof maybeStatus === "number") {
    return maybeStatus === 408 || maybeStatus === 429 || maybeStatus >= 500;
  }

  if (typeof maybeStatus === "string") {
    return [
      "ECONNRESET",
      "ETIMEDOUT",
      "EAI_AGAIN",
      "ENOTFOUND",
      "INTERNAL",
    ].includes(maybeStatus);
  }

  return false;
}
