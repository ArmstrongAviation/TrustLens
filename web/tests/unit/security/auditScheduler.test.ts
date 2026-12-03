import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuditScheduler,
  RequestAbortedError,
} from "@/security/auditScheduler";

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
};

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

async function nextTurn(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("AuditScheduler", () => {
  const schedulers: AuditScheduler[] = [];

  afterEach(() => {
    for (const scheduler of schedulers.splice(0)) scheduler.dispose();
  });

  function createScheduler(): AuditScheduler {
    const scheduler = new AuditScheduler({ maxActive: 2, maxWaiting: 6 });
    schedulers.push(scheduler);
    return scheduler;
  }

  it("starts two jobs and drains additional jobs in FIFO order", async () => {
    const scheduler = createScheduler();
    const started: string[] = [];
    const releases = new Map<string, Deferred<void>>();

    const jobs = ["a", "b", "c", "d"].map((name) => {
      const gate = deferred<void>();
      releases.set(name, gate);
      return scheduler.run(async () => {
        started.push(name);
        await gate.promise;
        return name;
      });
    });

    await nextTurn();
    expect(started).toEqual(["a", "b"]);
    expect(scheduler.snapshot()).toMatchObject({ active: 2, waiting: 2 });

    releases.get("a")!.resolve();
    await nextTurn();
    expect(started).toEqual(["a", "b", "c"]);

    releases.get("b")!.resolve();
    await nextTurn();
    expect(started).toEqual(["a", "b", "c", "d"]);

    for (const name of ["c", "d"]) releases.get(name)!.resolve();
    await expect(Promise.all(jobs)).resolves.toEqual(["a", "b", "c", "d"]);
    expect(scheduler.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it("rejects the ninth job with queue depth and retry information", async () => {
    const scheduler = createScheduler();
    const releases = Array.from({ length: 8 }, () => deferred<void>());
    const accepted = releases.map((gate, index) =>
      scheduler.run(async () => {
        await gate.promise;
        return index;
      })
    );

    await nextTurn();
    await expect(scheduler.run(async () => "rejected")).rejects.toMatchObject({
      code: "QUEUE_FULL",
      status: 429,
      queueDepth: 6,
      retryAfterSeconds: expect.any(Number),
    });

    for (const gate of releases) gate.resolve();
    await expect(Promise.all(accepted)).resolves.toHaveLength(8);
  });

  it("removes an aborted waiting job without consuming a slot", async () => {
    const scheduler = createScheduler();
    const first = deferred<void>();
    const second = deferred<void>();
    const started: string[] = [];

    const firstJob = scheduler.run(async () => {
      started.push("first");
      await first.promise;
    });
    const secondJob = scheduler.run(async () => {
      started.push("second");
      await second.promise;
    });

    const cancelled = new AbortController();
    const cancelledJob = scheduler.run(async () => {
      started.push("cancelled");
    }, { signal: cancelled.signal });
    const nextJob = scheduler.run(async () => {
      started.push("next");
    });

    await nextTurn();
    cancelled.abort();
    await expect(cancelledJob).rejects.toBeInstanceOf(RequestAbortedError);
    expect(scheduler.snapshot()).toMatchObject({ active: 2, waiting: 1 });

    first.resolve();
    await nextTurn();
    expect(started).toEqual(["first", "second", "next"]);

    second.resolve();
    await expect(Promise.all([firstJob, secondJob, nextJob])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(scheduler.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it("propagates active cancellation to the job signal and releases the slot after settlement", async () => {
    const scheduler = createScheduler();
    const gate = deferred<void>();
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;

    const job = scheduler.run(async (signal) => {
      observedSignal = signal;
      await gate.promise;
    }, { signal: controller.signal });

    await nextTurn();
    controller.abort();
    expect(observedSignal?.aborted).toBe(true);
    expect(scheduler.snapshot()).toMatchObject({ active: 1, waiting: 0 });

    gate.resolve();
    await job;
    expect(scheduler.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it("does not refill an aborted active slot until the job actually settles", async () => {
    const scheduler = new AuditScheduler({ maxActive: 1, maxWaiting: 1 });
    schedulers.push(scheduler);
    const activeGate = deferred<void>();
    const controller = new AbortController();
    let queuedStarted = false;

    const activeJob = scheduler.run(async () => {
      await activeGate.promise;
    }, { signal: controller.signal });
    const queuedJob = scheduler.run(async () => {
      queuedStarted = true;
    });

    await nextTurn();
    controller.abort();
    await nextTurn();
    expect(queuedStarted).toBe(false);
    expect(scheduler.snapshot()).toMatchObject({ active: 1, waiting: 1 });

    activeGate.resolve();
    await activeJob;
    await queuedJob;
    expect(queuedStarted).toBe(true);
    expect(scheduler.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it("shares admission across independently evaluated route module graphs", async () => {
    const firstGraph = await import("@/security/auditScheduler");
    vi.resetModules();
    const secondGraph = await import("@/security/auditScheduler");
    const gate = deferred<void>();
    let nextStarted = false;
    const jobs = [firstGraph.auditScheduler.run(async () => gate.promise), firstGraph.auditScheduler.run(async () => gate.promise),
      secondGraph.auditScheduler.run(async () => { nextStarted = true; })];
    await nextTurn();
    const beforeRelease = { nextStarted, ...firstGraph.auditScheduler.snapshot() };
    gate.resolve(); await Promise.all(jobs);
    expect(secondGraph.auditScheduler).toBe(firstGraph.auditScheduler);
    expect(beforeRelease).toMatchObject({ nextStarted: false, active: 2, waiting: 1 });
  });
});
