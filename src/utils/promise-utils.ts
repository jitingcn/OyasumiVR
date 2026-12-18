export function pTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutError: unknown = new Error('Promise timed out')
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(timeoutError);
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pRetry<T>(
  promise: () => Promise<T>,
  retries: number,
  retryDelay: number
): Promise<T> {
  let attempts = 0;
  let error: unknown;

  while (attempts <= retries) {
    try {
      return await promise();
    } catch (err) {
      error = err;
      attempts++;

      if (attempts <= retries) {
        await sleep(retryDelay);
      }
    }
  }

  throw error;
}

export interface DebouncedFunction<Args extends unknown[]> {
  (...args: Args): void;
  cancel(): void;
  flush(): void;
  readonly pending: boolean;
}

export function debounce<Args extends unknown[]>(
  fn: (...args: Args) => void,
  waitMs: number
): DebouncedFunction<Args> {
  let timer: number | undefined;
  let latestArgs: Args | null = null;

  const invoke = () => {
    const args = latestArgs;
    timer = undefined;
    latestArgs = null;
    if (args) fn(...args);
  };

  const debounced = ((...args: Args) => {
    latestArgs = args;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(invoke, waitMs);
  }) as DebouncedFunction<Args>;

  debounced.cancel = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    latestArgs = null;
  };

  debounced.flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      invoke();
    }
  };

  Object.defineProperty(debounced, 'pending', {
    get: () => timer !== undefined,
  });

  return debounced;
}

export interface ThrottleOptions {
  leading?: boolean;
  trailing?: boolean;
}

export interface ThrottledFunction<Args extends unknown[]> {
  (...args: Args): void;
  cancel(): void;
}

export function throttle<Args extends unknown[]>(
  fn: (...args: Args) => void,
  intervalMs: number,
  options: ThrottleOptions = {}
): ThrottledFunction<Args> {
  const leading = options.leading ?? true;
  const trailing = options.trailing ?? true;
  let lastInvokeTime = 0;
  let timer: number | undefined;
  let trailingArgs: Args | null = null;

  const invoke = (args: Args) => {
    lastInvokeTime = Date.now();
    fn(...args);
  };

  const throttled = ((...args: Args) => {
    const now = Date.now();
    if (lastInvokeTime === 0 && !leading) {
      lastInvokeTime = now;
    }
    const remaining = intervalMs - (now - lastInvokeTime);
    if (remaining <= 0 || remaining > intervalMs) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      trailingArgs = null;
      invoke(args);
    } else if (trailing) {
      trailingArgs = args;
      if (timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          const pending = trailingArgs;
          trailingArgs = null;
          if (pending) invoke(pending);
        }, remaining);
      }
    }
  }) as ThrottledFunction<Args>;

  throttled.cancel = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    trailingArgs = null;
    lastInvokeTime = 0;
  };

  return throttled;
}

export type MutexRelease = () => void;

/** FIFO mutual-exclusion lock for serializing async critical sections. */
export class Mutex {
  private locked = false;
  private waiters: Array<() => void> = [];

  public get isLocked(): boolean {
    return this.locked;
  }

  public acquire(): Promise<MutexRelease> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve(this.createRelease());
    }
    return new Promise<MutexRelease>((resolve) => {
      this.waiters.push(() => resolve(this.createRelease()));
    });
  }

  public async runExclusive<T>(fn: () => T | Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private createRelease(): MutexRelease {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        next();
      } else {
        this.locked = false;
      }
    };
  }
}

/** FIFO async work queue with configurable concurrency (default 1). */
export class AsyncQueue {
  private readonly concurrency: number;
  private active = 0;
  private queue: Array<() => void> = [];
  private drainWaiters: Array<() => void> = [];

  constructor(concurrency = 1) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError(`AsyncQueue concurrency must be a positive integer, got ${concurrency}`);
    }
    this.concurrency = concurrency;
  }

  public get activeCount(): number {
    return this.active;
  }

  public get pendingCount(): number {
    return this.queue.length;
  }

  public enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active++;
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            this.pump();
          });
      };
      this.queue.push(start);
      this.pump();
    });
  }

  public drain(): Promise<void> {
    if (this.active === 0 && this.queue.length === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.drainWaiters.push(resolve);
    });
  }

  private pump(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    }
    if (this.active === 0 && this.queue.length === 0 && this.drainWaiters.length > 0) {
      const waiters = this.drainWaiters.splice(0, this.drainWaiters.length);
      for (const resolve of waiters) resolve();
    }
  }
}
