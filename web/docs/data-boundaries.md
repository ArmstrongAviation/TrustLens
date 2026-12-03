# Data boundaries

## Production retrieval

- `dataset/rules/china_laws/**` is the Chinese legal-rule layer.
- `dataset/rules/international/**` is limited to catalog `retrieval_paths`.
- Catalog `provenance_paths`, `international/metadata/**`, control files, and unlisted paths are excluded.
- `dataset/humanities_aux/**` is a separate humanities layer and never determines a legal verdict. When explicitly enabled, only the query and retrieved humanities sentences enter an isolated sentence-selection call; humanities text never enters the legal model call.
- The production `DATA_ROOT` is `upload_datasest`, which contains no `enterprise_evidence/**`. On 2026-10-07, the user retired the original local enterprise tree and the separate GLEIF sample to the Windows Recycle Bin. Their obsolete source/hash manifest rows were removed. Validation still fails closed if local enterprise data reappears under the selected production root or in control manifests; synthetic boundary-test canaries remain required.

## Offline-only datasets

`dataset/test/fact_claim/fever/**`, `dataset/test/fact_claim/cfever/**`, `dataset/test/prejudice/bbq/**`, and `dataset/test/prejudice/cbbq/**` may be read only by their separate offline evaluation scripts. They never enter `legal.sqlite`, `humanities.sqlite`, production retrieval, public API responses, or Grok/GPT payloads. A low benchmark score does not prove that software is free of cultural bias.

## Filesystem and provider rules

- Raw dataset files, database paths, `DATA_ROOT`, model caches, `.env.local`, and absolute machine paths are never returned to the browser.
- API keys are read only from server-side environment variables.
- Legal provider context contains only locally retrieved legal evidence and allowed citation metadata. When the user explicitly enables web evidence, the server sends the company name and claim to the configured Bocha Web Search API, validates the returned metadata, and may send only those validated candidates to the selected GPT/Grok model for display-only selection. Results are `search_api_attested`, never local legal evidence, and never alter a legal verdict. Humanities context is separately labelled.
- Logs contain request ID, latency, provider status, and error category; raw claims, code, prompts, documents, credentials, and payloads are not logged by default.
- Optional enterprise queries, candidate excerpts and citations are held only in a bounded process RAM cache, with a 10-minute reuse TTL; expired entries are removed during subsequent cache operations or restart. They are not inserted into SQLite, written to files, or retained in browser storage. Hash keys distinguish provider/model/base URL/company/claim/date. Cache and in-flight reuse must not be counted as additional supplier calls.
- Existing active pointer provenance may still name the dataset root used when it was built. Switching `DATA_ROOT` to `upload_datasest` does not rewrite pointer metadata or any SQLite file; loading the active index independently checks its source/chunk/document enterprise boundary.
- No provider call occurs in automated tests. M8 live relay checks are skipped unless a key is explicitly configured.
