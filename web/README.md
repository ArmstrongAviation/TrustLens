# TrustLens

## Public course repository

Start with the [teacher’s quick start and a reproducible example](../README.md).
The public checkout ships the active databases and runtime catalog. From this
directory use `npm ci`, `npm run setup` and `npm run dev -- --hostname 127.0.0.1`.
Open the site using `http://localhost:3000`. Local retrieval works with empty model keys.
The public setup template points the active GPT, Grok and Claude configurations
at their official service endpoints. Configure the endpoint and model for your account
before supplying credentials. Source credit and reuse details are in
[the data notices](public/notices/data-sources.txt).

## Original classroom engineering notes

The material below documents the October classroom development checkout and its
third-party relays. Instructions that validate or re-ingest the full source corpus
require the separately maintained raw input directory. The public checkout already
contains the two built SQLite files.

TrustLens is a local-first classroom application for evidence-oriented claim review and code cultural-bias review. It combines a governed SQLite/FTS5 knowledge base with explicit provider adapters. It is research assistance, not legal advice.

The exact legal-assistance notice shown in the application is:

> This tool provides evidence-oriented research assistance, not legal advice. Verify the current official source and consult qualified counsel before relying on any result.

Every public page also includes `This website was developed with assistance from Codex and Claude.`.

## Requirements

- Node.js 24.15 or newer (`.nvmrc` records the expected major version).
- A checkout of this repository and a dataset directory supplied through `DATA_ROOT`.
- Windows PowerShell users should use `npm.cmd`; macOS/Linux users may use `npm`.

The project is local-only by default. It does not publish a public URL, configure a tunnel, or assume a deployment provider. Public deployment requires an explicitly configured `PUBLIC_ORIGIN`, HTTPS, a trusted reverse proxy, and an operator-owned rate/body-limit policy.

## First setup

Run these commands from the repository root:

```powershell
npm.cmd ci
npm.cmd run setup
$env:DATA_ROOT = "..\upload_datasest" # production package; excludes local enterprise evidence
npm.cmd run data:validate
npm.cmd run data:ingest
npm.cmd test
npm.cmd run test:ui
npm.cmd run typecheck
npm.cmd run build
```

`setup` verifies Node, ICU segmentation, and SQLite FTS5, creates ignored local directories, and creates `.env.local` from `.env.example` only when `.env.local` is absent. It never overwrites an existing environment file. `data:ingest` writes the ignored `.data/retrieval/current.json` pointer and the two SQLite databases only after governance checks pass.

For a production smoke check after `build`, run `npm.cmd run test:smoke`. The script starts `next start`, checks `/`, `/privacy`, `/api/health`, 404 handling, `OPTIONS`, security headers, the footer, and a cross-origin request, then stops the child process. `SMOKE_PORT` and `SMOKE_ORIGIN` are optional.

The full release checks are:

```powershell
npm.cmd run test:bundle
npm.cmd run test:smoke
npm.cmd run test:clean-clone
npm.cmd run eval:retrieval
```

`test:clean-clone` clones the committed checkout to a temporary directory, runs `npm ci`, setup, validation, ingestion with an absolute `DATA_ROOT`, tests, typecheck, and build. Set `KEEP_CLEAN_CLONE=1` to keep the temporary checkout for inspection.

## Configuration

Copying `.env.example` is sufficient for a local retrieval-only demo. Provider keys are server-side variables only:

- `GROK_API_KEY`, `GROK_MODEL`, and the Grok capability flags configure Enterprise Claim Review.
- `OPENAI_API_KEY`, `OPENAI_MODEL`, and the GPT capability flags configure the GPT option used by both Claim Review and Code Cultural Bias Review. The default GPT Responses relay is Aizex (`https://ca.memofun.net/v1`) and the default model is `gpt-6.1-sol`.
- Put the Aizex key in `OPENAI_API_KEY` in the project-root `.env.local` file. This variable is server-only and is never exposed to the browser. Do not use `NEXT_PUBLIC_` for it.
- Scitrace remains available as an explicit backup: put its key in `OPENAI_BACKUP_API_KEY`, keep `OPENAI_BACKUP_BASE_URL=https://sub.scitrace.cc`, and set `OPENAI_PROVIDER=scitrace` when you intentionally want to use it. There is no automatic failover, so one audit never silently sends the same request to both relays.
- GPT and Grok use native Responses. `OPENAI_BASE_URL` and `GROK_BASE_URL` override the legacy shared `API_BASE_URL`; the adapter appends `/responses` to the supplied base without inserting a version prefix. With the default configuration, GPT uses `https://ca.memofun.net/v1/responses` with model `gpt-6.1-sol`; Grok uses `https://sub.scitrace.cc/v1/responses` with model `grok-4.5`. Both send Bearer API-key authentication and `store: false`.
- `OPENAI_ACTOR_AUTHORIZATION=local-image-extension` supplies the GPT-only `x-openai-actor-authorization` header required by the supplied API-key example. It is never sent to Grok or Claude. Codex `requires_openai_auth` is a CLI login setting, not an HTTP field or a Chat Completions switch. This app uses API keys, not Codex login credentials.
- Claude uses native Anthropic Messages at `ANTHROPIC_BASE_URL` + `/v1/messages` (an existing `/v1` suffix is not duplicated). `ANTHROPIC_AUTH_TOKEN` uses Bearer auth and takes priority; otherwise `ANTHROPIC_API_KEY` uses `x-api-key`. Both use `anthropic-version: 2023-06-01`. `CLAUDE_MODEL` must match a model available to the gateway account; the supplied Claude settings did not specify a model.
- Code review uses native structured output: Responses `text.format`, or Messages `output_config.format`. The gateway/model must support it. Enterprise web evidence is a separate explicit opt-in: the selected GPT/Grok model receives one isolated Bocha Web Search API result set for evidence selection, with no fallback to native provider web search or local enterprise files.
- Enterprise search uses `WEB_SEARCH_BACKEND=bocha` and the server-side `BOCHA_API_KEY` when configured. The Bocha Web Search API returns URLs, titles, snippets, publishers, and dates; TrustLens validates these fields but does not fetch the original pages. Native Aizex/SciTrace/Grok search flags remain diagnostic compatibility settings and are not automatic fallbacks.
- Per-provider URLs and credentials are server-side only. Never use `NEXT_PUBLIC_`. Empty keys are valid for a retrieval-only local demo. Restart the app after editing `.env.local`.
- Each Claude, GPT (Aizex or Scitrace), and Grok API call has a 120,000 ms timeout, including waiting for headers and reading the complete response body. Legal review rounds, web search and humanities selection share this limit. A shorter remaining audit or search-stage deadline takes priority. Queueing and multi-step review deadlines are separate: 120 seconds for both claim review and code review, including queueing. The relay's average dialogue latency is not the complete audit duration.
- The protocol routing above is checked with mocked HTTP payloads; it does not establish live endpoint availability, model permissions, or successful real-key calls. See [Responses migration](https://developers.openai.com/api/docs/guides/migrate-to-responses) and [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create).
- `DATA_ROOT` points to the source dataset. `RETRIEVAL_DATA_DIR` and `SEMANTIC_MODEL_CACHE_DIR` remain inside the checkout by default.
- `PUBLIC_ORIGIN` is empty for local-only use. `TRUST_PROXY` must remain false unless the deployment operator has a documented trusted proxy.
- `SAMPLE_RETENTION` is `disabled` by default. Browser storage contains only the interface language; it never stores submissions, outputs, pending requests, or notice acknowledgement. Inputs, pending requests, and results remain in memory while users switch between sections on the current page, then clear on refresh or close. The entry notice must be acknowledged on every visit, including reloads.

If `SAMPLE_RETENTION=enabled` is deliberately selected for a course demonstration, only de-identified samples may be stored under `SAMPLE_RETENTION_DIR`. The purpose is debugging and teaching, the retention period is the operator-defined course period (there is no silent indefinite retention), deletion is performed by removing the sample files and clearing the directory, and filesystem permissions are the access control. Raw claims, submitted code, company names, personal identifiers, credentials, API keys, and model payloads must never be retained. A configured relay or model provider may apply its own logging and retention policy.

The application logs request IDs, latency, provider status, and error categories. It does not log raw request content by default.

### Enterprise web evidence and capacity

Bocha requests restrict search to vetted domains using `include`: known company domains, configured official/trusted domains, and allowed exchanges/regulators. Returned, accepted and model-selected counts are shown separately, with localized rejection reasons. HTTP results remain rejected except for an exact operator-checked Xiaomi URL redirect mapping that retains the original search URL; this does not independently verify the excerpt. See [first-party search test cases](docs/enterprise-search-test-cases.md) for copy-ready claims and acceptance criteria. Chinese subject matching and empty-summary fallback are unchanged in this iteration.

Web evidence is off by default. The user must opt in and supply a company name; only the selected Grok or GPT is called, never both. Native URL citations are cross-checked against bounded candidate metadata in the same response. The application does not download cited pages or independently verify their ownership or original text. Missing dates, unsupported hosts, malformed output, or unknown relay capability fail closed, with an explicit enterprise-layer state. Company aliases and unconfigured international sources can therefore be rejected conservatively. Operators can allow vetted domains with `WEB_SEARCH_OFFICIAL_DOMAINS` and `WEB_SEARCH_TRUSTED_DOMAINS` (comma-separated hostnames, no scheme).

The single-process audit queue has two active slots and six FIFO waiting slots. When full, it returns `429 QUEUE_FULL` with `Retry-After`. A claim request has a 120-second deadline including queueing. Its optional search stage is capped at 90 seconds and reserves 30 seconds for the legal stage; insufficient remaining time skips web search. Cancellation stops further work where possible, but an already-executed supplier call can still be billed. Shared searches remain active for other subscribers until all subscribers cancel or the call settles.

Each audit makes at most one web-search HTTP attempt, with `max_tool_calls=1`, at most six accepted remote citations, and bounded output. Search results have a 10-minute reuse TTL in RAM (128 entries / 2 MiB of serialized UTF-8 payload); failures have a short 30-second TTL and cancelled results are not cached. Expired entries are removed on subsequent cache activity or restart. Enterprise queries and source excerpts may be transiently present in this shared process cache, but are not written to disk. Usage traces distinguish cache/dedup reuse from new provider calls.

`WEB_SEARCH_DAILY_CALL_LIMIT` is a process-local UTC-day call budget, default/hard maximum 32; `0` disables new searches and invalid values fail closed. A restart clears the counter and cache. Bocha's free trial is finite rather than a permanent unlimited plan; configure account-side spending controls before the trial is exhausted.

For a 2-core / 2-GB / 40-GB host, use one Node 24.15+ `next start` process, keep `SEMANTIC_ENABLED=false`, and build in a development/CI environment matching the cloud host's OS and architecture before uploading production artifacts. Do not upload Windows native dependencies to a Linux host. Do not use a PM2 cluster or multiple containers with these in-memory limits. A reverse proxy must terminate HTTPS, overwrite trusted forwarding headers, limit body size and idle connections, and allow the 120-second application deadline. Only expose the proxy; bind Next to loopback. The eight admitted audits are bounded queue capacity, not eight parallel provider calls, and this is not a measured cloud load-test result.

## Data and generated files

The source dataset is not part of this Git repository. The indexed databases, FTS indexes, evaluation reports, semantic-model cache, and optional samples live under ignored local directories. A full offline demo needs the repository, the source dataset (or an already built `.data/retrieval` directory), and the lockfile. Databases and indexes can be regenerated with `data:validate` followed by `data:ingest`.

FEVER, CFEVER, BBQ, and CBBQ are offline evaluation inputs only. Local `enterprise_evidence` is excluded from the production data root and never enters SQLite, local retrieval, or legal provider context. An explicit web-evidence request may send the company name and claim to Bocha, then send validated candidates to the selected model for display-only selection. Results are marked `search_api_attested` and do not change the legal verdict. See [docs/data-boundaries.md](docs/data-boundaries.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Data boundaries](docs/data-boundaries.md)
- [Classroom demo](docs/demo-script.md)
- [Limitations](docs/limitations.md)
- [Privacy page](src/app/privacy/page.tsx)
- [M7 evaluation report](docs/m7-evaluation.md)
- [Iteration log](docs/iteration-log.md)

## Local run

```powershell
$env:DATA_ROOT = "..\upload_datasest"
npm.cmd run data:validate
npm.cmd run dev
```

Open the local URL printed by Next.js. Use the browser walkthrough in [docs/demo-script.md](docs/demo-script.md). If a provider key is absent, the app returns a structured configuration error and may show a retrieval preview; it never fabricates a model judgment. Teaching fixtures appear only after the user explicitly selects them and are never a silent fallback for a provider error.

An existing validated `.data/retrieval` index needs no routine rebuild. The original enterprise directory and old index backup remain excluded archives; do not delete them to enable web evidence.

### Interface display preferences

The header offers a compact Chinese/English switch. The language choice applies to interface labels, forms, notices, and result headings, and is the only interface preference saved locally. The Chinese interface uses the brand name `立信审计台` alongside `TrustLens`. Submitted text, code, source quotations, and provider-generated analysis remain verbatim; changing language does not trigger a provider request. Legal evidence cards display Source ID, Locator, Official URL, Jurisdiction, and Integrity; no local absolute path is displayed.
