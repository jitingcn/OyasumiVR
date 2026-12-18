import { signal, type Accessor, type Signal } from 'nsh';

export type Unsubscribe = () => void;
export type Listener<T> = (value: T) => void;

export interface Subscribable<T> {
  subscribe(listener: Listener<T>): Unsubscribe;
}

/** Lightweight typed event stream replacing RxJS `Subject` without external packages. */
export class Subject<T = void> implements Subscribable<T> {
  protected readonly listeners = new Set<Listener<T>>();
  protected _closed = false;

  public get closed(): boolean {
    return this._closed;
  }

  public get subscriberCount(): number {
    return this.listeners.size;
  }

  public next(value: T): void {
    if (this._closed) return;
    for (const listener of [...this.listeners]) {
      listener(value);
    }
  }

  public subscribe(listener: Listener<T>): Unsubscribe {
    if (this._closed) return () => undefined;
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public once(predicate?: (value: T) => boolean): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this._closed) {
        reject(new Error('Subject is already completed'));
        return;
      }
      const unsub = this.subscribe((value) => {
        if (!predicate || predicate(value)) {
          unsub();
          resolve(value);
        }
      });
    });
  }

  public complete(): void {
    this._closed = true;
    this.listeners.clear();
  }
}

export interface BehaviorSubjectSubscribeOptions {
  emitCurrent?: boolean;
}

/**
 * Stateful typed stream replacing RxJS `BehaviorSubject`, with direct bridging to NSH signals.
 */
export class BehaviorSubject<T> extends Subject<T> {
  private _value: T;
  private _signal: Signal<T> | null = null;

  constructor(initialValue: T) {
    super();
    this._value = initialValue;
  }

  public get value(): T {
    return this._value;
  }

  public getValue(): T {
    return this._value;
  }

  public override next(value: T): void {
    if (this._closed) return;
    this._value = value;
    if (this._signal) {
      this._signal.set(value);
    }
    super.next(value);
  }

  public update(updater: (current: T) => T): void {
    this.next(updater(this._value));
  }

  public setIfChanged(value: T, equals: (a: T, b: T) => boolean = Object.is): boolean {
    if (equals(this._value, value)) return false;
    this.next(value);
    return true;
  }

  public override subscribe(
    listener: Listener<T>,
    options?: BehaviorSubjectSubscribeOptions
  ): Unsubscribe {
    const emitCurrent = options?.emitCurrent ?? true;
    if (this._closed) {
      if (emitCurrent) listener(this._value);
      return () => undefined;
    }
    this.listeners.add(listener);
    if (emitCurrent) {
      listener(this._value);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public override once(predicate?: (value: T) => boolean): Promise<T> {
    if (!predicate || predicate(this._value)) {
      return Promise.resolve(this._value);
    }
    return super.once(predicate);
  }

  /** Lazily returns a reactive NSH `Accessor<T>` synchronized with every emission. */
  public asSignal(): Accessor<T> {
    if (!this._signal) {
      this._signal = signal(this._value, { equals: false });
    }
    return this._signal;
  }
}

/** Typed multi-event pub/sub bus with `on`, `once`, `off`, `emit`, and `waitFor`. */
export class TypedEventBus<Events extends Record<string, unknown>> {
  private readonly channels = new Map<keyof Events, Set<Listener<unknown>>>();

  public on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): Unsubscribe {
    let set = this.channels.get(event);
    if (!set) {
      set = new Set();
      this.channels.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => this.off(event, listener);
  }

  public once<K extends keyof Events>(event: K, listener: Listener<Events[K]>): Unsubscribe {
    const unsub = this.on(event, (payload) => {
      unsub();
      listener(payload);
    });
    return unsub;
  }

  public off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): void {
    const set = this.channels.get(event);
    if (!set) return;
    set.delete(listener as Listener<unknown>);
    if (set.size === 0) this.channels.delete(event);
  }

  public emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.channels.get(event);
    if (!set) return;
    for (const listener of [...set]) {
      listener(payload);
    }
  }

  public waitFor<K extends keyof Events>(
    event: K,
    predicate?: (payload: Events[K]) => boolean
  ): Promise<Events[K]> {
    return new Promise<Events[K]>((resolve) => {
      const unsub = this.on(event, (payload) => {
        if (!predicate || predicate(payload)) {
          unsub();
          resolve(payload);
        }
      });
    });
  }

  public listenerCount<K extends keyof Events>(event: K): number {
    return this.channels.get(event)?.size ?? 0;
  }

  public clear<K extends keyof Events>(event?: K): void {
    if (event !== undefined) {
      this.channels.delete(event);
    } else {
      this.channels.clear();
    }
  }
}

/** Creates an NSH reactive `Accessor<T>` from any `BehaviorSubject<T>`. */
export function toSignal<T>(subject: BehaviorSubject<T>): Accessor<T> {
  return subject.asSignal();
}
