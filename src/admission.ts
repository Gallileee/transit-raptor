/**
 * How many dates' timetables requests may use at once. One takes some 200 MB for Prague with its
 * step-free and mirrored forms, and a request holds it until it is answered: requests for all the
 * dates of a feed at once would otherwise keep them all in memory.
 */

/** More requests are waiting for a date than the server can answer soon: HTTP 503. */
export class BusyError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("too many searches on different dates at once, try again in a few seconds");
  }
}

interface Waiting {
  readonly dates: readonly string[];
  readonly start: () => void;
}

export class Admission {
  /** How many requests use each date now. */
  private readonly users = new Map<string, number>();
  private readonly waiting: Waiting[] = [];

  /**
   * At most `dates` in use at once (or one request's own, if it needs more) and `queue` requests
   * waiting. `released` is called after a request is done with its dates.
   */
  constructor(
    private readonly dates: number,
    private readonly queue: number,
    private readonly released: () => void = () => {},
  ) {}

  inUse(date: string): boolean {
    return this.users.has(date);
  }

  /** Does `work` once all its dates may be used; one whose `signal` aborts first is never begun. */
  async using<T>(dates: readonly string[], signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const leave = () => {
        this.waiting.splice(this.waiting.indexOf(request), 1);
        reject(signal!.reason as Error);
        this.admit(); // it may have been the one the others waited behind
      };
      const request: Waiting = {
        dates,
        start: () => {
          signal?.removeEventListener("abort", leave);
          resolve();
        },
      };
      signal?.addEventListener("abort", leave, { once: true });
      this.waiting.push(request);
      this.admit();
      if (this.waiting.length > this.queue && this.waiting.at(-1) === request) {
        this.waiting.pop();
        signal?.removeEventListener("abort", leave);
        reject(new BusyError(5));
      }
    });
    try {
      return await work();
    } finally {
      for (const date of dates) {
        const left = this.users.get(date)! - 1;
        if (left > 0) this.users.set(date, left);
        else this.users.delete(date);
      }
      this.released();
      this.admit();
    }
  }

  /**
   * Starts the requests whose turn it is: in order, except that one for dates in use already
   * doesn't wait behind one for others.
   */
  private admit(): void {
    let full = false;
    for (let i = 0; i < this.waiting.length; ) {
      const request = this.waiting[i]!;
      const more = request.dates.filter((d) => !this.users.has(d)).length;
      if (more > 0 && (full || (this.users.size > 0 && this.users.size + more > this.dates))) {
        full = true;
        i++;
        continue;
      }
      this.waiting.splice(i, 1);
      for (const date of request.dates) this.users.set(date, (this.users.get(date) ?? 0) + 1);
      request.start();
    }
  }
}
