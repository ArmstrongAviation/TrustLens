# TrustLens classroom demo script

The walkthrough uses synthetic teaching inputs and does not require live provider calls. If a provider is not configured, show the structured configuration error and the local retrieval preview. Load a MOCK fixture only after the user explicitly selects the teaching-example action; never present it silently as an API fallback.

1. Open the local URL from `npm run dev` and verify the English workspace, the footer `This website was developed with assistance from Codex and Claude.`, and the exact notice: “This tool provides evidence-oriented research assistance, not legal advice.”
2. On every entry or reload, read the disclaimer modal. Verify the dynamic source, version, date, scope, and the required `I understand` acknowledgement. The modal traps focus and cannot be dismissed with Escape.
3. The workspace opens on Home. Select Claim Lens in the navigation, or choose `Open Claim Lens` from the Home overview. Enter the example claim about advertising or trust, choose a jurisdiction, and submit it.
4. Keep web evidence disabled for the offline walkthrough. Show the loading state, then the local evidence preview or structured provider-configuration error. Confirm that a missing key never produces a model judgment.
5. For this offline walkthrough, inspect the “Search public web for enterprise evidence” toggle and required company field without submitting a paid search. Explain that only the selected provider is used, with a one-tool-call cap. In the mocked UI tests, inspect the provider-attested label, subject, date, clickable citation and explicit limitation that the app did not independently fetch the source; the legal verdict remains unchanged. Missing capability and failed validation remain distinct from no evidence.
6. Inspect the legal law title, provision heading, Source ID, Locator, Official URL, Jurisdiction, and Integrity fields. Confirm that no local absolute path is displayed. Enterprise citations use remote evidence IDs and do not become legal chunks.
6. Expand the retrieval trace and explain the normalized query, scope filters, BM25/reranking metrics, evidence packing, database schema version, and stop reason.
7. Switch to Code Lens. Submit a short synthetic code sample with no credentials. Show findings only when returned snippets occur verbatim in the submitted code.
8. Demonstrate the secret guard with a clearly synthetic token-shaped test string, then delete it. Confirm that the request is rejected before any provider call and that only masked type/line details are shown.
9. Choose the explicit `Teaching examples (MOCK)` action and show a mocked loading/error/empty/conflict state. Point out the `MOCK FIXTURE` label and that the fixture is not evidence.
10. Open `/privacy`. Explain default disabled persistent retention, optional de-identified samples, the bounded 10-minute enterprise RAM cache, provider/relay retention, and language-only browser storage. Inputs, pending requests, and results remain in memory during in-page section navigation and clear on refresh or close. Verify `/api/health` contains separate Grok/GPT web-search capability states and offline-only dataset status, with no credentials or absolute paths. A configured capability is not proof of a successful live search.

For a no-provider classroom run, use the local databases and the retrieval preview. Do not paste real personal data, credentials, API keys, enterprise evidence, or confidential code into the demo.

11. Toggle the compact 中文 / EN control and verify labels, forms, modal and privacy text. The Chinese interface shows `TrustLens | 立信审计台`. Typed content and returned model/source text must stay unchanged. Verify the five legal-evidence fields remain visible in both languages.

12. Use mocked route/scheduler tests to demonstrate two active and six waiting audits, ninth-request `429 QUEUE_FULL`, queued timeout, cancellation, dedup reuse, and retained slots until providers settle. Do not send eight paid live calls to demonstrate queue capacity. Cancellation may not reverse supplier charges; the process-local UTC budget resets after restart and needs an upstream account hard spend cap.
