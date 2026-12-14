/**
 * Error types shared between the capture service, attachment store and the
 * processing worker. Injected AI functions (transcribe / vision / extract)
 * should throw these (or errors carrying `status` / `code`) so the worker can
 * classify them.
 */

/** A required API key is missing or was rejected. Item goes to `needs_key`. */
export class NeedsKeyError extends Error {
  override readonly name = 'NeedsKeyError';
  constructor(
    readonly provider: 'openai' | 'anthropic',
    message = provider === 'openai'
      ? 'An OpenAI API key is needed for this. Add it in Settings → AI, then press Retry.'
      : 'An Anthropic API key is needed for this. Add it in Settings → AI, then press Retry.',
  ) {
    super(message);
  }
}

/** The daily automatic AI request cap was reached (SPEC §6.5). */
export class CapReachedError extends Error {
  override readonly name = 'CapReachedError';
  constructor(message = 'Paused: daily automatic AI limit reached. Press Process to run it now.') {
    super(message);
  }
}

/** Explicitly retryable (network, rate limit, 5xx). */
export class RetryableError extends Error {
  override readonly name = 'RetryableError';
  readonly retryable = true;
  constructor(
    message: string,
    readonly retryAfterMs?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** Explicitly fatal: retrying will not help (bad input, unsupported file). */
export class FatalError extends Error {
  override readonly name = 'FatalError';
  readonly retryable = false;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}

export type CaptureErrorCode =
  'empty' | 'too_large' | 'unsupported_type' | 'type_mismatch' | 'bad_path' | 'not_a_file' | 'command_failed';

/** Raised synchronously to the caller of capture*; nothing is persisted. */
export class CaptureError extends Error {
  override readonly name = 'CaptureError';
  constructor(
    readonly code: CaptureErrorCode,
    message: string,
  ) {
    super(message);
  }
}
