# TrustLens architecture

TrustLens is a local-first Next.js App Router application. The browser renders a Chinese/English interface and calls server route handlers. After input validation and global queue admission, an explicitly enabled enterprise search runs first; bounded local legal retrieval and review follow. Active databases are loaded through `.data/retrieval/current.json`. Only the selected provider is used when its server-side configuration is present.

The data path is layered:

1. **Ingestion** reads allowlisted dataset paths, parses documents, verifies hashes, writes `legal.sqlite` and `humanities.sqlite`, and atomically updates `current.json`.
2. **Retrieval** shares the ingestion tokenizer, builds safe FTS5 queries, applies hard scope and provenance filters, reranks, packs evidence, hydrates citation metadata, and emits a trace.
3. **Providers** are separate Grok and OpenAI-compatible adapters. Legal review uses only the local search tool. An explicit enterprise-web opt-in runs one isolated Bocha Web Search API request, then optionally one selected GPT/Grok evidence-selection request; credentials and provider boundaries remain server-side.
4. **Review guards** validate model output and citations. Remote enterprise evidence is a separate provider-attested display layer and never enters legal verdicts. Humanities candidates are never injected into legal calls. An optional independent no-tool request selects original humanities sentences for display only and cannot alter legal verdict fields.
5. **UI** displays legal, enterprise, and humanities layers separately, with fixed-snapshot disclosure, selected provenance fields beside evidence, and an explicit legal-assistance notice.

M8 adds a request-policy layer around route handlers. A process-wide FIFO scheduler, registered with `globalThis`/`Symbol.for` so independent route bundles share it, permits two active audits and six waiting audits; a full queue returns a structured 429. Origin, rate and bounded ingress/body checks remain before admission. Abort signals propagate through the scheduler and provider transport, and active slots are released only after work settles. Production headers add permissions and transport policies while keeping development HMR compatibility.

The production build uses `next start`. The local hardening scripts test the built bundle, the actual HTTP server, and a temporary clone. `.data`, `.cache`, `.next`, `.env.local`, and raw datasets are local artifacts and are not served as public files.

The shared provider transport limits each Claude, GPT (Aizex or Scitrace), and Grok HTTP call to 120 seconds, including receipt of the full response body. Legal review rounds, standalone web search and humanities selection use the same cap, bounded by any earlier enclosing deadline. Claim review and code review each have a 120-second total deadline, both starting before queueing. Enterprise search still reserves 30 seconds for legal review, so it can wait at most 90 seconds within a freshly admitted 120-second claim request and less after queueing.

Remote evidence uses independent `evidence_id` values, not local chunk IDs. One native Responses request asks for candidate JSON and native URL citations, enforces `max_tool_calls=1`, validates subject/date/source/citation consistency, and caps accepted candidates at six. An unavailable search does not prevent a completed local legal review; it never feeds evidence into the legal prompt or verdict guard. The 120-second request deadline starts before queueing; search is capped at 90 seconds and reserves 30 seconds for the legal stage.

The LRU/in-flight store lives only in one server process: 10-minute success TTL, 30-second failure TTL, 128 entries, and 2 MiB serialized UTF-8 payload. Shared flights have independent subscriber cancellation and stop upstream only after the last subscriber leaves. Active slots are not released while provider or parallel humanities work is still unsettled. Process-local UTC daily search attempts are capped at 32; restart resets the counter, so account-level hard billing limits remain necessary.

The small-host deployment profile is a single `next start` process with semantic models disabled and prebuilt artifacts. HTTPS, trusted proxy headers, ingress/body/connection limits and timeouts belong to the reverse proxy. No Redis, distributed worker queue, vector database, local enterprise index, or multi-process clustering is required or supported by these limits.
