/** Bounded concurrency with a bounded wait queue. */
export class QueueFullError extends Error {}

export class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(
    private readonly max: number,
    private readonly maxQueue = 200,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve();
    }
    if (this.queue.length >= this.maxQueue) return Promise.reject(new QueueFullError("upstream queue full"));
    return new Promise((resolve) => this.queue.push(() => {
      this.active++;
      resolve();
    }));
  }

  release(): void {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}
