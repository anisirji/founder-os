/**
 * The app clock. Production: the system clock. Under `ANI_TEST_HOOKS=1` (unpackaged builds only) the
 * Electron test hooks replace the source with a frozen, settable clock so E2E tests are deterministic.
 * Main passes `appNow` to createRuntime (bus + jobs) and the scheduler/tray read it too.
 */
let source: () => Date = () => new Date();

export function appNow(): Date {
  return source();
}

export function setClockSource(fn: () => Date): void {
  source = fn;
}

export function resetClockSource(): void {
  source = () => new Date();
}
