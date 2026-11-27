/** Estado observável mínimo para `useSyncExternalStore`: snapshot imutável + assinantes. */
export class Observable<T> {
  private state: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.state = initial;
  }

  readonly getSnapshot = (): T => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  protected setState(next: T): void {
    if (Object.is(next, this.state)) return;
    this.state = next;
    for (const l of Array.from(this.listeners)) l();
  }
}
