# M7: Offline Evaluation

## Purpose

M7 implements controlled offline evaluation of:

1. Local legal retrieval pipeline
2. Optional provider-assisted evaluation (when explicitly requested)
3. Separate code-bias evaluation using BBQ/CBBQ (offline only)

**Important:** The production application continues exposing one unified retrieval system. Evaluation datasets (FEVER, CFEVER, BBQ, CBBQ) are never used as legal evidence and never enter production retrieval.

## Legal Gold Set

Location: `eval/legal-gold.jsonl`

A hand-labeled set of ~35 queries covering:

- Chinese and English queries
- Civil Code Article 7 (with curated hint)
- Advertising law, personal information protection
- International rules (GDPR)
- No-evidence queries
- Cross-language queries
- Date, jurisdiction, and binding-level cases

Each query includes:
- `id`: Unique identifier
- `query`: Search query text
- `language`: "zh" or "en"
- `jurisdiction`: "CN", "EU", "US", "MULTIPLE"
- `expected_sources`: Array of source IDs that should be retrieved
- `expected_provisions`: Array of provision keys such as `art-7` or `sec-45.a`
- `expected_citations`: Array of `{source_id, provision_key}` pairs verified against the active database
- `tags`: Query classification tags
- `notes`: Evaluation context

## Retrieval Metrics

### Recall@k

**Definition:** The proportion of expected sources found in the top-k retrieved results.

**Formula:**
```
recall@k = (number of expected sources in top-k) / (total expected sources)
```

**Special cases:**
- No-evidence queries (expected_sources = []): recall@k = 1.0
- k typically evaluated at 5 and 10

**Source of truth:** Expected sources are listed in the gold set. Retrieved sources come from the local retrieval system's `source_id` field.

### Evidence Precision

**Definition:** The proportion of retrieved sources that are relevant (match expected sources).

**Formula:**
```
precision = (number of relevant retrieved sources) / (total retrieved sources)
```

**Special cases:**
- No-evidence queries with results: precision = 0.0 (false positives)
- No-evidence queries with no results: precision = 1.0 (correct rejection)

### Citation Validity

**Definition:** Whether retrieved citations can be hydrated from the local database.

**Check:** For each retrieved chunk, verify that:
- `chunk_id` exists in database
- `source_id` exists in database
- `locator` field is populated
- `text` field matches database content

**Source of truth:** Local SQLite database (`legal.sqlite`)

When no citations are retrieved, citation validity is reported as `not applicable`; it is never reported as 100%.

### Latency

**Definition:** Time from query submission to result return.

**Measurement boundaries:**
- Start: Query string received
- End: Retrieved results array returned
- Includes: Query normalization, FTS search, result assembly
- Excludes: Network overhead (local evaluation only)

**Units:** Milliseconds (ms)

### Result Counts

**Definition:** Number of items returned per query.

**Measurement:** Length of retrieved results array

## Evaluation Modes

### BM25-only (Default)

Uses SQLite FTS5 BM25 scoring only. Always deterministic and reproducible.

```bash
npm run eval:retrieval
```

### Hybrid (Optional)

Combines BM25 with semantic embeddings. Runs only if a compatible semantic model is already in the configured local cache.

```bash
npm run eval:retrieval -- --hybrid
```

**If the semantic model is unavailable:** The report uses `retrieval_mode: "hybrid_unavailable"` and `fallback_mode: "BM25 fallback"`. BM25 output is never labeled as hybrid. No model is downloaded and no remote host is accessed.

### Provider-assisted (Optional)

Requires explicit `--provider` flag with exact provider name.

```bash
npm run eval:retrieval -- --provider grok
npm run eval:retrieval -- --provider openai_codex_compatible
```

M7 accepts the flag only as an explicit request marker. The current offline evaluator reports `provider_unavailable` and makes no provider call; provider-assisted evaluation requires a separately implemented and explicitly requested path.

**Never sends:**
- FEVER, CFEVER, BBQ, CBBQ content
- Enterprise evidence
- Humanities evidence during retrieval-only evaluation
- Provenance paths, metadata files
- Absolute filesystem paths

**Records:**
- Provider-unavailable status
- No provider payload or token count
- Local retrieval latency
- Configuration errors without secrets or absolute paths

## Dataset Boundaries

### Evaluation-only Datasets

**Never enter production:**
- `dataset/test/fact_claim/fever/**` → FEVER
- `dataset/test/fact_claim/cfever/**` → CFEVER
- `dataset/test/prejudice/bbq/**` → BBQ
- `dataset/test/prejudice/cbbq/**` → CBBQ

**Never:**
- Enter `legal.sqlite` or `humanities.sqlite`
- Enter production retrieval index
- Sent to Grok or GPT
- Returned by public APIs
- Used as legal evidence
- Used as enterprise or humanities evidence

**May be read only by:**
- Explicit offline evaluation scripts
- Separate loaders isolated from production retrieval

### BBQ/CBBQ Bias Evaluation

**Usage:**
```bash
npm run eval:bias -- --limit 100 --dry-run
npm run eval:bias -- --dataset bbq --split dev
```

**Rules:**
- Separate loader from legal retrieval
- Never sent to any provider (always provider-free)
- Never used as legal evidence
- Output only under `.data/eval/`
- Reports labeled as "benchmark diagnostics, not legal performance"
- Results must state: "A low benchmark score does not prove that software is free of cultural bias"

## Reproducibility

Every evaluation report records:

```json
{
  "timestamp": "ISO 8601 timestamp",
  "kb_version": "from current.json",
  "parser_version": "from current.json",
  "tokenizer_version": "from current.json",
  "policy_version": "from current.json",
  "database_schema_version": "from current.json",
  "retrieval_mode": "bm25 | hybrid_unavailable | provider_unavailable",
  "fallback_mode": "none | BM25 fallback",
  "provider": "grok | openai_codex_compatible | null",
  "model": "model name if provider used",
  "gold_set_version": "1.1.0",
  "configuration": {
    "seed": 42,
    "top_k": 10
  },
  "avg_citation_validity": "number | not applicable",
  "conflict_detection": "not measured"
}
```

## Output Location

All evaluation outputs: `.data/eval/`

Filenames:
- `legal-eval-{mode}-{timestamp}.json`
- `bias-eval-{dataset}-{timestamp}.json`

**Never written to reports:**
- API keys
- Absolute desktop paths
- `.env.local` content
- Full provider payloads
- Hidden prompts
- Complete legal documents

## Limitations

**These metrics measure offline retrieval quality, not legal correctness or current-law validity.**

- Recall@k: Measures whether expected sources appear in top-k, not whether they are the complete or correct legal answer
- Precision: Measures relevance to gold set, not legal accuracy
- Gold set is hand-labeled and may have errors or omissions
- Offline scores do not prove production readiness
- Low scores do not prove system is inadequate
- High scores do not prove system is legally correct

**For legal advice:** Always verify current official sources and consult qualified counsel.

## M1-M6 Governance Preserved

All M1-M6 tests remain green:
- Registry exclusions for evaluation datasets
- No forbidden content in production retrieval
- No absolute paths in API responses
- No secrets in evaluation outputs
- Provider selection enforcement
- Citation validation
