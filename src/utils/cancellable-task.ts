import { BehaviorSubject, type Listener, type Subscribable, type Unsubscribe } from './reactive-bus';

export type CancellableTaskStatus = 'waiting' | 'running' | 'completed' | 'cancelled' | 'error';

export class CancellableTask<T = unknown, E = unknown> {
  private error?: E;
  private result?: T;
  private readonly status = new BehaviorSubject<CancellableTaskStatus>('waiting');

  public readonly onComplete: Subscribable<T> = {
    subscribe: (listener: Listener<T>): Unsubscribe =>
      this.status.subscribe((s) => {
        if (s === 'completed') listener(this.result as T);
      }),
  };

  public readonly onCancelled: Subscribable<void> = {
    subscribe: (listener: Listener<void>): Unsubscribe =>
      this.status.subscribe((s) => {
        if (s === 'cancelled') listener();
      }),
  };

  public readonly onStart: Subscribable<void> = {
    subscribe: (listener: Listener<void>): Unsubscribe =>
      this.status.subscribe((s) => {
        if (s === 'running') listener();
      }),
  };

  public readonly onError: Subscribable<E> = {
    subscribe: (listener: Listener<E>): Unsubscribe =>
      this.status.subscribe((s) => {
        if (s === 'error') listener(this.error as E);
      }),
  };

  constructor(
    protected work: (
      task: CancellableTask<T, E>,
      status: CancellableTaskStatus
    ) => Promise<T> = async (): Promise<T> => undefined as T
  ) {}

  public async start(): Promise<T> {
    try {
      this.result = await this.work(this, this.status.value);
      this.status.next('completed');
      this.status.complete();
      return this.result;
    } catch (e) {
      this.error = e as E;
      this.status.next('error');
      this.status.complete();
      throw e;
    }
  }

  public cancel(): void {
    this.status.next('cancelled');
  }

  public isComplete(): boolean {
    return this.status.value === 'completed';
  }

  public isCancelled(): boolean {
    return this.status.value === 'cancelled';
  }

  public isError(): boolean {
    return this.status.value === 'error';
  }

  public isRunning(): boolean {
    return this.status.value === 'running';
  }
}
