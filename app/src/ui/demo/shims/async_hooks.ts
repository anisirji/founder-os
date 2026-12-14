/** Browser demo build only: AsyncLocalStorage without async propagation (the demo has a single "session"). */
export class AsyncLocalStorage<T> {
  private store: T | undefined;
  getStore(): T | undefined {
    return this.store;
  }
  run<R>(store: T, fn: () => R): R {
    const prev = this.store;
    this.store = store;
    try {
      return fn();
    } finally {
      this.store = prev;
    }
  }
}
export default { AsyncLocalStorage };
