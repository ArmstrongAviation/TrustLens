import "server-only";
import { RequestPolicyError } from "@/security/requestPolicy";

export const AUDIT_MAX_ACTIVE = 2;
export const AUDIT_MAX_WAITING = 6;

export type AuditJob<T> = (signal: AbortSignal) => Promise<T> | T;

export interface AuditSchedulerOptions {
  maxActive?: number;
  maxWaiting?: number;
}

export interface AuditRunOptions {
  signal?: AbortSignal;
}

export interface AuditSchedulerSnapshot {
  active: number;
  waiting: number;
  maxActive: number;
  maxWaiting: number;
}

/** Error used when a queued audit is cancelled before it starts. */
export class RequestAbortedError extends Error {
  readonly code = "REQUEST_ABORTED";
  readonly status = 499;

  constructor() {
    super("The request was aborted");
    this.name = "AbortError";
  }
}

interface QueueEntry<T> {
  readonly job: AuditJob<T>;
  readonly callerSignal?: AbortSignal;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
  started: boolean;
  controller?: AbortController;
  abortListener?: () => void;
}

/**
 * Process-wide FIFO gate for expensive audit work.
 *
 * A slot is released only after the job settles. Aborting a running request
 * propagates to the job's signal, but cannot release the slot while the job is
 * still executing. This prevents a timed-out request from oversubscribing the
 * provider or causing a second job to start early.
 */
export class AuditScheduler {
  readonly maxActive: number;
  readonly maxWaiting: number;

  private activeCount = 0;
  private waitingEntries: QueueEntry<unknown>[] = [];
  private activeControllers = new Set<AbortController>();
  private disposed = false;

  constructor(options: AuditSchedulerOptions = {}) {
    this.maxActive = validateLimit(options.maxActive ?? AUDIT_MAX_ACTIVE, "maxActive");
    this.maxWaiting = validateLimit(options.maxWaiting ?? AUDIT_MAX_WAITING, "maxWaiting");
  }

  /** Queue and run one audit, preserving FIFO order across callers. */
  run<T>(job: AuditJob<T>, options: AuditRunOptions = {}): Promise<T> {
    const callerSignal = options.signal;
    if (this.disposed || callerSignal?.aborted) {
      return Promise.reject(new RequestAbortedError());
    }
    if (this.activeCount >= this.maxActive && this.waitingEntries.length >= this.maxWaiting) {
      return Promise.reject(this.queueFullError());
    }

    let resolvePromise!: (value: T | PromiseLike<T>) => void;
    let rejectPromise!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    const entry: QueueEntry<T> = {
      job,
      callerSignal,
      resolve: resolvePromise,
      reject: rejectPromise,
      started: false,
    };

    if (this.activeCount < this.maxActive) {
      this.start(entry);
      return promise;
    }

    entry.abortListener = () => {
      if (entry.started) {
        entry.controller?.abort(callerSignal?.reason);
        return;
      }
      const index = this.waitingEntries.indexOf(entry as QueueEntry<unknown>);
      if (index < 0) return;
      this.waitingEntries.splice(index, 1);
      this.cleanupEntry(entry);
      entry.reject(new RequestAbortedError());
    };
    callerSignal?.addEventListener("abort", entry.abortListener, { once: true });
    this.waitingEntries.push(entry as QueueEntry<unknown>);
    return promise;
  }

  snapshot(): AuditSchedulerSnapshot {
    return {
      active: this.activeCount,
      waiting: this.waitingEntries.length,
      maxActive: this.maxActive,
      maxWaiting: this.maxWaiting,
    };
  }

  /** Abort pending work when a host is shutting down or a test is resetting. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const pending = this.waitingEntries.splice(0);
    for (const entry of pending) {
      this.cleanupEntry(entry);
      entry.reject(new RequestAbortedError());
    }
    for (const controller of this.activeControllers) controller.abort();
  }

  private queueFullError(): RequestPolicyError {
    const queueDepth = this.waitingEntries.length;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((this.activeCount + queueDepth + 1) / this.maxActive),
    );
    return new RequestPolicyError("QUEUE_FULL", {
      queueDepth,
      retryAfterSeconds,
    });
  }

  private start<T>(entry: QueueEntry<T>): void {
    entry.started = true;
    // A queued entry already has a listener. Remove it before installing the
    // active-entry listener so a completed job cannot retain a stale handler.
    this.cleanupEntry(entry);
    entry.controller = new AbortController();
    this.activeControllers.add(entry.controller);
    this.activeCount += 1;

    entry.abortListener = () => {
      entry.controller?.abort(entry.callerSignal?.reason);
    };
    entry.callerSignal?.addEventListener("abort", entry.abortListener, { once: true });
    if (entry.callerSignal?.aborted) {
      entry.controller.abort(entry.callerSignal.reason);
    }

    Promise.resolve()
      .then(() => entry.job(entry.controller!.signal))
      .then(
        (value) => {
          this.finish(entry);
          entry.resolve(value);
        },
        (error: unknown) => {
          this.finish(entry);
          entry.reject(error);
        },
      );
  }

  private finish<T>(entry: QueueEntry<T>): void {
    this.cleanupEntry(entry);
    this.activeControllers.delete(entry.controller!);
    this.activeCount -= 1;
    this.drain();
  }

  private drain(): void {
    while (!this.disposed && this.activeCount < this.maxActive && this.waitingEntries.length > 0) {
      const entry = this.waitingEntries.shift()!;
      if (entry.callerSignal?.aborted) {
        this.cleanupEntry(entry);
        entry.reject(new RequestAbortedError());
        continue;
      }
      this.start(entry);
    }
  }

  private cleanupEntry<T>(entry: QueueEntry<T>): void {
    if (entry.abortListener && entry.callerSignal) {
      entry.callerSignal.removeEventListener("abort", entry.abortListener);
    }
    entry.abortListener = undefined;
  }
}

function validateLimit(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

/** Singleton gate shared by all audit routes in this process. */
const schedulerKey = Symbol.for("trustlens.audit-scheduler.v1");
const processSchedulers = globalThis as typeof globalThis & { [key: symbol]: AuditScheduler | undefined };
export const auditScheduler = processSchedulers[schedulerKey] ?? (processSchedulers[schedulerKey] = new AuditScheduler());
