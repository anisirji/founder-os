/** Browser demo build only: the small part of node:events the core event hub uses. */
type Listener = (...args: unknown[]) => void;

export class EventEmitter {
  private map = new Map<string | symbol, Listener[]>();
  setMaxListeners(_n: number): this {
    return this;
  }
  on(event: string | symbol, fn: Listener): this {
    this.map.set(event, [...(this.map.get(event) ?? []), fn]);
    return this;
  }
  addListener(event: string | symbol, fn: Listener): this {
    return this.on(event, fn);
  }
  once(event: string | symbol, fn: Listener): this {
    const w: Listener = (...a) => {
      this.off(event, w);
      fn(...a);
    };
    return this.on(event, w);
  }
  off(event: string | symbol, fn: Listener): this {
    this.map.set(
      event,
      (this.map.get(event) ?? []).filter((l) => l !== fn),
    );
    return this;
  }
  removeListener(event: string | symbol, fn: Listener): this {
    return this.off(event, fn);
  }
  removeAllListeners(event?: string | symbol): this {
    if (event === undefined) this.map.clear();
    else this.map.delete(event);
    return this;
  }
  listenerCount(event: string | symbol): number {
    return this.map.get(event)?.length ?? 0;
  }
  emit(event: string | symbol, ...args: unknown[]): boolean {
    const ls = this.map.get(event);
    if (!ls?.length) return false;
    for (const l of [...ls]) l(...args);
    return true;
  }
}
export default EventEmitter;
