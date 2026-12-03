import { afterEach, describe, expect, it, vi } from "vitest";
import { getGPTConfig } from "@/providers/config";
import { MAX_PROVIDER_RESPONSE_BYTES, postProviderJson } from "@/providers/transport";
import { AuditScheduler } from "@/security/auditScheduler";

const config = { ...getGPTConfig(), apiKey: "test-key" };
const url = "https://sub.scitrace.cc/responses";

describe("bounded provider HTTP transport", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("cancels an unread HTTP error body and preserves the status code", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("private gateway error")); }, cancel,
    });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(stream, { status: 401 }));
    await expect(postProviderJson(config, url, {}, Date.now() + 30_000)).rejects.toMatchObject({ code: "http_401" });
    expect(cancel).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("cancels a declared oversized response before reading its body", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(stream, {
      status: 200, headers: { "content-length": String(MAX_PROVIDER_RESPONSE_BYTES + 1) },
    }));
    await expect(postProviderJson(config, url, {}, Date.now() + 30_000)).rejects.toMatchObject({ code: "response_too_large" });
    expect(cancel).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("cancels an oversized chunked response and preserves the size error", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(MAX_PROVIDER_RESPONSE_BYTES)); controller.enqueue(new Uint8Array(1)); }, cancel,
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(stream, { status: 200 }));
    await expect(postProviderJson(config, url, {}, Date.now() + 30_000)).rejects.toMatchObject({ code: "response_too_large" });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending body after headers when the caller aborts", async () => {
    const controller = new AbortController(); const cancel = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 200 }));
    const pending = postProviderJson(config, url, {}, Date.now() + 30_000, controller.signal);
    const assertion = expect(pending).rejects.toMatchObject({ code: "aborted" });
    await Promise.resolve(); controller.abort(); await assertion;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending body when the deadline expires", async () => {
    vi.useFakeTimers(); const cancel = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 200 }));
    const pending = postProviderJson(config, url, {}, Date.now() + 1000);
    const assertion = expect(pending).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(1000); await assertion;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("accepts a complete API reply just before the 120000ms limit and clears its timer", async () => {
    vi.useFakeTimers();
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => {
      setTimeout(() => resolve(new Response('{"ok":true}', { status: 200 })), 119_999);
    }));
    const pending = postProviderJson(config, url, {}, Date.now() + 120_000).catch(error => error);
    await vi.advanceTimersByTimeAsync(119_999);
    await expect(pending).resolves.toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch.mock.calls[0]![1]!.signal!.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("includes headers and body reading in the same 120000ms limit", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => {
      setTimeout(() => resolve(new Response(new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode('{"ok":')); }, cancel,
      }), { status: 200 })), 90_000);
    }));
    const pending = postProviderJson(config, url, {}, Date.now() + 120_000).catch(error => error);
    await vi.advanceTimersByTimeAsync(119_999);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    expect(await pending).toMatchObject({ code: "timeout" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps its audit slot until the 120000ms provider timeout settles, then starts the queued audit", async () => {
    vi.useFakeTimers();
    const scheduler = new AuditScheduler({ maxActive: 1, maxWaiting: 1 });
    try {
      vi.spyOn(globalThis, "fetch")
        .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        }))
        .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
      const first = scheduler.run(signal => postProviderJson(config, url, {}, Date.now() + 120_000, signal)).catch(error => error);
      const second = scheduler.run(signal => postProviderJson(config, url, {}, Date.now() + 120_000, signal)).catch(error => error);

      await vi.advanceTimersByTimeAsync(119_999);
      expect(scheduler.snapshot()).toMatchObject({ active: 1, waiting: 1 });
      await vi.advanceTimersByTimeAsync(1);
      expect(scheduler.snapshot()).toMatchObject({ active: 0, waiting: 0 });
      expect(await first).toMatchObject({ code: "timeout" });
      await expect(second).resolves.toEqual({ ok: true });
      expect(vi.getTimerCount()).toBe(0);
    } finally { scheduler.dispose(); }
  });
});
