import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GPTAdapter } from "@/providers/gpt";
import { GrokAdapter } from "@/providers/grok";
import { ClaudeAdapter } from "@/providers/claude";
import { getGPTConfig, getGrokConfig, getClaudeConfig } from "@/providers/config";
import { callProvider, buildLocalRetrievalTool } from "@/providers/adapter";
import { reviewClaim } from "@/review/orchestrator";
import { retrieve } from "@/retrieval/orchestrator";
import { POST as biasPost } from "@/app/api/bias-review/route";
import { NextRequest } from "next/server";
import { _resetEnvCache, getEnv } from "@/config/env";
import { resetRequestPolicyState } from "@/security/requestPolicy";
import { extractHumanities } from "@/review/humanitiesExcerpts";
import type { EvidenceItem } from "@/contracts/evidence";

vi.mock("@/retrieval/orchestrator", () => ({ retrieve: vi.fn() }));
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
const answer = (text = '{"overall_assessment":"OK","findings":[],"limitations":[]}') => ({
  id: "resp_test", model: "test-model", status: "completed",
  output: [{ type: "message", id: "msg_test", role: "assistant", status: "completed", content: [{ type: "output_text", text }] }],
  usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
});
const input = () => ({
  instructions: "Review only the supplied text.", previousOutput: [], userMessage: "const value = 1;",
  toolChoice: "none" as const, includeReasoning: false, jsonSchema: null, deadlineMs: Date.now() + 5000,
});
let saved: NodeJS.ProcessEnv;
beforeEach(() => {
  saved = { ...process.env };
  process.env.API_BASE_URL = "https://fallback.invalid/v1";
  process.env.OPENAI_PROVIDER = "aizex";
  process.env.AIZEX_BASE_URL = "https://ca.memofun.net/v1";
  delete process.env.OPENAI_BASE_URL;
  process.env.OPENAI_API_KEY = "test-gpt-token";
  process.env.OPENAI_MODEL = "gpt-5.5";
  process.env.OPENAI_ACTOR_AUTHORIZATION = "local-image-extension";
  process.env.GROK_BASE_URL = "https://sub.scitrace.cc/v1";
  process.env.GROK_API_KEY = "test-grok-token";
  process.env.GROK_MODEL = "grok-4.5";
  process.env.ANTHROPIC_BASE_URL = "https://sub.scitrace.cc";
  process.env.ANTHROPIC_AUTH_TOKEN = "test-claude-token";
  delete process.env.ANTHROPIC_API_KEY;
  vi.mocked(retrieve).mockResolvedValue({ evidence: [], trace: {} } as never);
  resetRequestPolicyState();
  _resetEnvCache();
});
afterEach(() => { process.env = saved; vi.restoreAllMocks(); _resetEnvCache(); });

describe("native wire protocols", () => {
  it.each(["claude", "gpt", "grok"] as const)("%s aborts a slow API reply at 120000ms even with a longer audit deadline", async provider => {
    vi.useFakeTimers();
    try {
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      }));
      const adapter = provider === "claude" ? new ClaudeAdapter() : provider === "grok" ? new GrokAdapter() : new GPTAdapter();
      const pending = adapter.createTurn({ ...input(), deadlineMs: Date.now() + 180_000 }).catch(error => error);

      await vi.advanceTimersByTimeAsync(119_999);
      expect(spy.mock.calls[0]![1]!.signal!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(spy.mock.calls[0]![1]!.signal!.aborted).toBe(true);
      expect(await pending).toMatchObject({ provider, code: "timeout" });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it.each(["gpt", "grok"] as const)("%s claim review accepts a complete reply after sixty seconds within the eighty-second call limit", async provider => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(json(answer(JSON.stringify({
          status: "insufficient_evidence", risk_level: "low", requires_enterprise_facts: false, citations: [],
        })))), 65_000);
        init!.signal!.addEventListener("abort", () => {
          clearTimeout(timer); reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      }));
      const config = provider === "gpt" ? getGPTConfig() : getGrokConfig();
      const pending = reviewClaim({ claim: "A claim", provider }, config, Date.now() + 120_000).catch(error => error);
      await vi.advanceTimersByTimeAsync(65_000);
      expect(await pending).toMatchObject({ verdict: "insufficient_evidence", model_used: "test-model" });
    } finally { vi.useRealTimers(); }
  });

  it.each(["gpt", "grok"] as const)("%s humanities selection can finish after the former fifteen-second limit", async provider => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(json(answer('{"selections":[["0:0"]]}'))), 20_000);
        init!.signal!.addEventListener("abort", () => {
          clearTimeout(timer); reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      }));
      const pending = extractHumanities({ query: "Trust", enabled: true,
        config: provider === "gpt" ? getGPTConfig() : getGrokConfig(), deadlineMs: Date.now() + 120_000,
        evidence: [{ layer: "humanities", integrity: "verified", chunk_id: "h", text: "Trust matters.",
          source_id: "allowed_humanities", title: "Trust", locator: "Chapter 1" } as EvidenceItem] });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await pending).toMatchObject({ status: "selected", excerpts: [{ text: "Trust matters." }] });
    } finally { vi.useRealTimers(); }
  });

  it.each(["gpt", "grok"])("%s humanities extraction sends a fresh bounded native request without legal data or tools", async provider => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(answer('{"selections":[["0:0"]]}')));
    const config = provider === "gpt" ? getGPTConfig() : getGrokConfig();
    const result = await extractHumanities({ query: "Trust", enabled: true, config, deadlineMs: Date.now() + 15000,
      evidence: [{ layer: "humanities", integrity: "verified", chunk_id: "h", text: "Trust matters.",
        source_id: "allowed_humanities", title: "Trust", locator: "Chapter 1" } as EvidenceItem] });
    const body = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ model: config.modelName, store: false, stream: false,
      text: { format: { type: "json_schema", strict: true } } });
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("previous_response_id");
    expect(body.input).toHaveLength(1);
    expect(body.input[0].role).toBe("user");
    expect(JSON.parse(body.input[0].content)).toEqual({ query: "Trust", sentences: [{ id: "0:0", text: "Trust matters." }] });
    expect(JSON.stringify(body)).not.toContain(config.apiKey);
    expect(result).toMatchObject({ status: "selected", model_used: "test-model", excerpts: [{ text: "Trust matters." }] });
  });
  it("aborts the humanities HTTP request at its deadline and reports a timeout without retrying", async () => {
    vi.useFakeTimers();
    try {
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }));
      const pending = extractHumanities({ query: "Trust", enabled: true, config: getGPTConfig(), deadlineMs: Date.now() + 1000,
        evidence: [{ layer: "humanities", integrity: "verified", chunk_id: "h", text: "Trust matters." } as EvidenceItem] });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toMatchObject({ status: "failed", reason: "timeout" });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it("GPT uses root /responses, Bearer and the supplied actor header", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(answer()));
    const result = await new GPTAdapter().createTurn(input());
    const [url, init] = spy.mock.calls[0]!;
    const body = JSON.parse(init!.body as string);
    expect(url).toBe("https://ca.memofun.net/v1/responses");
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer test-gpt-token");
    expect(new Headers(init!.headers).get("x-openai-actor-authorization")).toBe("local-image-extension");
    expect(body.instructions).toBe(input().instructions);
    expect(body.input).toEqual([{ type: "message", role: "user", content: input().userMessage }]);
    expect(body).toMatchObject({ model: "gpt-5.5", store: false });
    expect(body).not.toHaveProperty("messages");
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("response_format");
    expect(body).not.toHaveProperty("tool_choice");
    expect(result.text).toContain("overall_assessment");
    expect(result.model).toBe("test-model");
    expect(result.usage).toEqual({ input_tokens: 20, output_tokens: 10 });
  });

  it("Grok keeps /v1, its own key, flattened function schema and encrypted reasoning", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(answer()));
    await new GrokAdapter().createTurn({ ...input(), tools: [buildLocalRetrievalTool()], toolChoice: "required", includeReasoning: true });
    const [url, init] = spy.mock.calls[0]!;
    const body = JSON.parse(init!.body as string);
    expect(url).toBe("https://sub.scitrace.cc/v1/responses");
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer test-grok-token");
    expect(new Headers(init!.headers).has("x-openai-actor-authorization")).toBe(false);
    expect(body.tools).toHaveLength(1);
    expect(body.tools[0]).toMatchObject({ type: "function", name: "search_local_legal_knowledge_base", strict: true });
    expect(body.tools[0]).not.toHaveProperty("function");
    expect(body.include).toEqual(["reasoning.encrypted_content"]);
    expect(body.tool_choice).toBe("required");
    expect(body.parallel_tool_calls).toBe(false);
  });

  it("claim review also uses Responses and replays reasoning, function call and matching call_id", async () => {
    const nativeOutput = [
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "opaque-reasoning" },
      { type: "function_call", id: "fc_1", call_id: "call_1", name: "search_local_legal_knowledge_base",
        arguments: JSON.stringify({ query: "诚信", jurisdiction: "CN", claim_date: null, source_ids: null, document_types: null, max_results: 5, search_mode: "keyword", search_reason: "initial_search" }) },
    ];
    const spy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ ...answer(), output: nativeOutput }))
      .mockResolvedValueOnce(json(answer(JSON.stringify({ status: "insufficient_evidence", risk_level: "low", citations: [], reasoning: "No evidence" }))));
    const result = await reviewClaim({ claim: "诚信原则", jurisdiction: "CN", provider: "gpt" }, getGPTConfig());
    expect(result.verdict).toBe("insufficient_evidence");
    expect(result.model_used).toBe("test-model");
    expect(spy).toHaveBeenCalledTimes(2);
    for (const [url] of spy.mock.calls) expect(url).toBe("https://ca.memofun.net/v1/responses");
    const second = JSON.parse(spy.mock.calls[1]![1]!.body as string);
    expect(second.input).toContainEqual(nativeOutput[0]);
    expect(second.input).toContainEqual(nativeOutput[1]);
    expect(second.input).toContainEqual(expect.objectContaining({ type: "function_call_output", call_id: "call_1" }));
    expect(second.input.filter((x: {role?: string}) => x.role === "user")).toHaveLength(1);
    expect(second).not.toHaveProperty("previous_response_id");
    expect(second.store).toBe(false);
  });

  it("Claude uses native Messages with AUTH_TOKEN Bearer, system, max_tokens and native content", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({
      id: "msg_1", type: "message", role: "assistant", model: "claude-test",
      content: [{ type: "text", text: '{"overall_assessment":"OK","findings":[],"limitations":[]}' }],
      stop_reason: "end_turn", usage: { input_tokens: 11, output_tokens: 5 },
    }));
    const result = await new ClaudeAdapter().createTurn(input());
    const [url, init] = spy.mock.calls[0]!;
    const body = JSON.parse(init!.body as string);
    const headers = new Headers(init!.headers);
    expect(url).toBe("https://sub.scitrace.cc/v1/messages");
    expect(headers.get("authorization")).toBe("Bearer test-claude-token");
    expect(headers.get("anthropic-version")).toBe("2023-06-01");
    expect(headers.has("x-api-key")).toBe(false);
    expect(headers.has("x-openai-actor-authorization")).toBe(false);
    expect(body.system).toBe(input().instructions);
    expect(body.messages).toEqual([{ role: "user", content: input().userMessage }]);
    expect(body.max_tokens).toBeGreaterThan(0);
    for (const key of ["store", "input", "response_format", "parallel_tool_calls", "tool_choice"]) expect(body).not.toHaveProperty(key);
    expect(result.text).toContain("overall_assessment");
    expect(result.usage).toEqual({ input_tokens: 11, output_tokens: 5 });
    expect(result.model).toBe("claude-test");
  });

  it("Claude accepts official x-api-key and does not duplicate an existing /v1 prefix", async () => {
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    process.env.ANTHROPIC_API_KEY = "test-official-key";
    process.env.ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1/";
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({
      type: "message", content: [{ type: "text", text: "OK" }], stop_reason: "end_turn",
    }));
    await new ClaudeAdapter().createTurn(input());
    expect(spy.mock.calls[0]![0]).toBe("https://api.anthropic.com/v1/messages");
    const h = new Headers(spy.mock.calls[0]![1]!.headers);
    expect(h.get("x-api-key")).toBe("test-official-key");
    expect(h.has("authorization")).toBe(false);
  });

  it.each(["gpt", "claude"])("bias route sends the correct structured schema for %s", async (provider) => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(provider === "gpt" ? answer() : {
      type: "message", content: [{ type: "text", text: '{"overall_assessment":"OK","findings":[],"limitations":[]}' }], stop_reason: "end_turn",
    }));
    const req = new NextRequest("http://localhost/api/bias-review", { method: "POST", body: JSON.stringify({
      code: "const value = 1;", programmingLanguage: "javascript", productContext: null, targetUsers: null,
      provider: provider === "gpt" ? "openai_codex_compatible" : "claude",
    }) });
    const res = await biasPost(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("completed");
    expect(data.model_used).toBe(provider === "gpt" ? "test-model" : getClaudeConfig().modelName);
    const body = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    const schema = provider === "gpt" ? body.text?.format?.schema : body.output_config?.format?.schema;
    expect(schema).toBeDefined();
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.findings.items.additionalProperties).toBe(false);
    expect(schema.properties.findings.items.required).toContain("line_start");
    expect(schema.properties.findings.items.required).toContain("line_end");
    expect(body.tools).toBeUndefined();
  });

  it("empty keys and unused provider base values do not break no-key local startup", () => {
    process.env.OPENAI_API_KEY = "";
    process.env.GROK_API_KEY = "";
    process.env.ANTHROPIC_API_KEY = "";
    process.env.ANTHROPIC_AUTH_TOKEN = "";
    expect(() => getEnv()).not.toThrow();
  });

  it("each provider has an independent URL without leaking GPT-only headers", () => {
    expect(getGPTConfig().apiBaseUrl).toBe("https://ca.memofun.net/v1");
    expect(getGrokConfig().apiBaseUrl).toBe("https://sub.scitrace.cc/v1");
    expect(getClaudeConfig().apiBaseUrl).toBe("https://sub.scitrace.cc");
    expect(getClaudeConfig().apiKey).toBe("test-claude-token");
  });

  it("does not fallback to completions if the Responses endpoint fails", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("no route", { status: 404 }));
    await expect(new GPTAdapter().createTurn(input())).rejects.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toBe("https://ca.memofun.net/v1/responses");
  });

  it("rejects unsupported model-generated remote tools", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({
      ...answer(), output: [{ type: "web_search_call", id: "ws_1", status: "completed" }],
    }));
    await expect(callProvider(getGPTConfig(), { model: "gpt-5.5", messages: [{role: "user", content: "test"}] })).rejects.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("does not accept a successful Chat Completions payload on a Responses route", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({
      choices: [{ message: { content: "wrong protocol" }, finish_reason: "stop" }],
    }));
    await expect(new GPTAdapter().createTurn(input())).rejects.toThrow("Invalid native Responses");
  });

  it("propagates HTTP status without exposing gateway bodies or credentials", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      'Bearer test-gpt-token; private submitted claim', { status: 401 },
    ));
    await expect(new GPTAdapter().createTurn(input())).rejects.toMatchObject({
      code: "http_401", message: "gpt error [http_401]: HTTP 401",
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("claim review rejects an incomplete Responses result", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ...answer(), status: "incomplete" }));
    await expect(callProvider(getGPTConfig(), {
      model: "gpt-5.5", messages: [{ role: "user", content: "claim" }],
    })).rejects.toMatchObject({ code: "MODEL_OUTPUT_TRUNCATED" });
  });

  it("replays prior Responses items in native adapter without duplicating the user message", async () => {
    const output = [
      { type: "reasoning", id: "rs_2", encrypted_content: "opaque" },
      { type: "function_call", id: "fc_2", call_id: "call_2", name: "search_local_legal_knowledge_base", arguments: "{}" },
      { type: "function_call_output", call_id: "call_2", output: "evidence" },
    ];
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(answer()));
    await new GPTAdapter().createTurn({ ...input(), previousOutput: output });
    const body = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    expect(body.input.slice(1)).toEqual(output);
    expect(body.input[0]).toMatchObject({ role: "user" });
  });

  it.each(["gpt", "claude"])("bias route rejects truncated output from %s", async (provider) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(provider === "gpt"
      ? { ...answer(), status: "incomplete" }
      : { type: "message", stop_reason: "max_tokens",
          content: [{ type: "text", text: '{"overall_assessment":"OK","findings":[],"limitations":[]}' }] }));
    const req = new NextRequest("http://localhost/api/bias-review", { method: "POST", body: JSON.stringify({
      code: "const value = 1;", programmingLanguage: null, productContext: null, targetUsers: null,
      provider: provider === "gpt" ? "openai_codex_compatible" : "claude",
    }) });
    const response = await biasPost(req);
    expect(response.status).toBe(500);
    expect((await response.json()).error.code).toBe("MODEL_OUTPUT_INVALID");
  });
});

