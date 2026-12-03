# Review explanations

The user-approved extension adds a readable assessment and practical corrections to both review panels. B1 uses the existing provider calls, without a second explanation-formatting request. B2 adds a separate optional humanities sentence-selection request as described below.

Both request bodies accept optional `responseLanguage` (`en` or `zh`, default `en`). The browser captures its current interface language when submitting; this does not change the claim's input-language hint. Changing the interface language after a result arrives does not translate that result or invoke a provider again.

Both successful response shapes include `review_explanation` with `text`, optional `suggested_revision` (nullable), `language`, and `origin` (`model` or `guard`). Older response fixtures remain renderable without the new field. Configuration errors and retrieval-only previews have no generated explanation.

For enterprise claims, the model provides an assessment, references by chunk ID, correction advice, and an optional revised statement. The server first applies the existing verdict rules and then checks every explanation reference against the tool results actually sent to that provider. Nonempty exact quotations must occur within the exposed snippet. Source title, locator and original text are hydrated from the active legal database. Missing metadata, explicit unhydrated citation forms, unavailable enterprise facts inconsistent with the verdict, or invalid references replace the model prose and rewrite with a guarded explanation. The user's explicit jurisdiction and as-of date constrain subsequent local legal searches. An explicitly enabled web-evidence request is isolated from this legal explanation: Bocha results passing server checks are shown as `search_api_attested` remote evidence, and selected-model summaries cannot enter `legal_basis` or change the verdict.

For code review, the single no-tool call produces explanations tied to finding indices. Types and original snippets are checked against submitted code; displayed line numbers are derived from those snippets. Invalid or discarded findings cannot survive through the overall assessment. Explicit unsupported legal and testing assertions are screened in findings, explanations, revisions and limitations. No legal retrieval is added to this panel.

The controls verify reference identity and text, not the semantic correctness of every model sentence. A source match does not prove that a law applies or that a proposed edit resolves a risk. Output describes potential risk, retains uncertainty, and does not certify legal compliance or pretend suggested code has been run. Free-text screening is conservative and is not a semantic proof.

Regression coverage includes both languages, capture of language at submission, one existing provider loop, fabricated references and code snippets, contradictory enterprise verdicts, date scope, safe fallback, legacy results, escaped rendering and preserving original code. Provider traffic in tests is mocked; live model quality is not claimed.

## B1 structured display contract

`review_explanation.sections` is additive: conclusion, evidence, correction and caveat. The server assigns evidence numbers after validation; legal references carry chunk IDs, law/provision headings and original text, while finding references carry indices in the returned findings list, snippets and server-derived line numbers. The UI does not parse or renumber prose. Legacy responses remain renderable. Invalid legal grounding replaces the entire explanation and proposed revision with a guarded three-section response, rather than retaining a potentially contaminated conclusion.

## B2 isolated humanities selection

The explicit user-approved boundary replaces humanities injection into the legal reviewer. `includeHumanitiesContext` now enables a separate request using the same selected claim provider, with no tools, history, legal evidence, companyName or evaluation datasets. Only the submitted query and allowlisted retrieved humanities sentences are supplied. No separate legal effect is inferred from selection.

The server segments up to five verified humanities candidates into complete sentences with IDs/offsets and a 12,000-character text budget. The model may choose up to three groups (each 1–2 consecutive sentences from one candidate, <=600 characters; total <=1,500). Every ID, range and budget is checked. The server slices original text; `EvidenceItem.text` is unchanged. Invalid outputs fail as a whole. No automatic retry or provider substitution occurs.

`layers.humanities.excerpt_selection` contains status (`not_requested`, `no_candidates`, `no_selection`, `selected`, `failed`), optional sanitized failure reason, actual returned model ID and verified original-text excerpts with chunk ID and UTF-16 start/end offsets. Failures and empty selections are distinct. Original candidates remain collapsed and expandable, including with the switch off. This metadata never changes the legal verdict or citation arrays.

The selection call runs in parallel with legal review, with an abortable HTTP deadline of min(120 seconds, remaining request time), matching the shared Claude/GPT/Grok API-call limit. Legal calls also respect the overall review deadline. Tests mock all external model traffic; successful unit/UI tests do not establish real model relevance or relay availability.
