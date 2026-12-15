import { ACCESS_DENIED_BACKOFF_MS, REQUEST_RATE_PER_SECOND } from "../config/network";
import { AccessDeniedError } from "./errors";

type GateEntry = {
  run: () => Promise<void>;
  rejectBlocked: () => void;
};

type RequestGateOptions = {
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  ratePerSecond?: number;
  backoffMs?: readonly number[];
};

const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class RequestGate {
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly intervalMs: number;
  private readonly backoffMs: readonly number[];
  private readonly queue: GateEntry[] = [];
  private processing = false;
  private lastStartedAt: number | null = null;
  private blockedUntilValue: number | null = null;
  private backoffIndex = 0;
  private probeInFlight = false;

  constructor(options: RequestGateOptions = {}) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? sleep;
    this.intervalMs =
      1000 / (options.ratePerSecond ?? REQUEST_RATE_PER_SECOND);
    this.backoffMs = options.backoffMs ?? ACCESS_DENIED_BACKOFF_MS;
    if (this.backoffMs.length === 0)
      throw new Error("RequestGate requires at least one backoff step");
  }

  run<T>(fn: () => Promise<T>, beforeStart?: () => Promise<void>): Promise<T> {
    let isProbe = false;
    if (this.blockedUntilValue !== null) {
      if (this.now() < this.blockedUntilValue || this.probeInFlight)
        return Promise.reject(new AccessDeniedError());
      this.probeInFlight = true;
      isProbe = true;
    }

    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        run: async () => {
          try {
            resolve(await this.execute(fn, isProbe, beforeStart));
          } catch (error) {
            reject(error);
            if (error instanceof AccessDeniedError)
              this.rejectQueuedRequests();
          }
        },
        rejectBlocked: () => reject(new AccessDeniedError()),
      });
      void this.processQueue();
    });
  }

  isBlocked(): boolean {
    return this.blockedUntilValue !== null;
  }

  retryAt(): number | null {
    return this.blockedUntilValue;
  }

  /**
   * Clears the block, the backoff index and the probe flag, e.g. after the gate token changed.
   * Queued entries stay queued. A probe that was already running is not cancelled: if it fails,
   * it re-blocks the gate.
   */
  reset(): void {
    this.blockedUntilValue = null;
    this.backoffIndex = 0;
    this.probeInFlight = false;
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const entry = this.queue.shift();
        if (entry !== undefined) await entry.run();
      }
    } finally {
      this.processing = false;
      if (this.queue.length > 0) void this.processQueue();
    }
  }

  private async execute<T>(
    fn: () => Promise<T>, isProbe: boolean, beforeStart?: () => Promise<void>,
  ): Promise<T> {
    let started = false;
    try {
      if (this.blockedUntilValue !== null && !isProbe)
        throw new AccessDeniedError();
      await this.waitForStartSlot();
      if (this.blockedUntilValue !== null && !isProbe)
        throw new AccessDeniedError();

      await beforeStart?.();
      this.lastStartedAt = this.now();
      started = true;
      const result = await fn();
      if (isProbe) this.reset();
      return result;
    } catch (error) {
      if (started && error instanceof AccessDeniedError) {
        this.blockAfterAccessDenied();
      } else if (isProbe) {
        this.probeInFlight = false;
      }
      throw error;
    }
  }

  private async waitForStartSlot(): Promise<void> {
    if (this.lastStartedAt === null) return;
    let remaining = this.lastStartedAt + this.intervalMs - this.now();
    while (remaining > 0) {
      await this.sleep(remaining);
      remaining = this.lastStartedAt + this.intervalMs - this.now();
    }
  }

  private blockAfterAccessDenied(): void {
    const step = this.backoffMs[
      Math.min(this.backoffIndex, this.backoffMs.length - 1)
    ];
    if (step === undefined) throw new Error("RequestGate backoff step is missing");
    this.blockedUntilValue = this.now() + step;
    this.backoffIndex = Math.min(this.backoffIndex + 1, this.backoffMs.length - 1);
    this.probeInFlight = false;
  }

  private rejectQueuedRequests(): void {
    for (const entry of this.queue.splice(0)) entry.rejectBlocked();
  }
}
