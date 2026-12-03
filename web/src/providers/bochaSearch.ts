import "server-only";

import type {
  EnterpriseWebEvidenceResult,
  RemoteEnterpriseEvidenceRejection,
} from "@/contracts/evidence";
import { getBochaSearchConfig, type ProviderConfig } from "./config";
import {
  classifySource,
  enterpriseSearchDomains,
  isIsoCalendarDate,
  parseDate,
  subjectMatches,
  type WebSearchProvider,
} from "./webSearch";
import { postProviderJson, ProviderError } from "./transport";

export interface BochaSearchInput {
  companyName: string;
  claim: string;
  claimDate?: string | null;
  maxResults?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
}

export interface BochaSearchRequestWire {
  url: string;
  body: {
    query: string;
    freshness: "noLimit";
    count: number;
    include: string;
    summary: true;
    stream: false;
  };
}

const MAX_RESULTS = 6;
const MAX_TEXT_CHARS = 4_000;
// Public HEAD checks on 2026-10-08: HTTP 307 -> HTTPS xiaomi.com,
// HTTPS 301 -> mi.com/about/ -> /about (200). No runtime page fetch.
// Exact URL only: other paths, queries, ports and hosts remain rejected.
const REVIEWED_HTTPS_URLS: Readonly<Record<string, string>> = {
  "http://www.xiaomi.com/about/": "https://www.mi.com/about",
};
const HTTPS_MAPPING_NOTE = "Original HTTP URL mapped using an operator-checked HTTPS redirect; page contents were not independently verified.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function boundedMaxResults(value: number | undefined): number {
  if (!Number.isFinite(value)) return MAX_RESULTS;
  return Math.max(1, Math.min(MAX_RESULTS, Math.floor(value as number)));
}

function rejection(item: Record<string, unknown>, reason: RemoteEnterpriseEvidenceRejection["reason"]): RemoteEnterpriseEvidenceRejection {
  return {
    citation_id: stringValue(item.id) ?? stringValue(item.url),
    url: stringValue(item.url),
    reason,
  };
}

function baseResult(provider: WebSearchProvider, input: BochaSearchInput): EnterpriseWebEvidenceResult {
  return {
    provider,
    search_backend: "bocha",
    query: `${input.companyName}: ${input.claim}`,
    status: "search_unavailable",
    evidence: [],
    rejected: [],
    warnings: [],
    usage: null,
    model: "bocha-web-search",
    received_count: 0,
    accepted_count: 0,
    search_scope: { mode: "official_domains", domains: enterpriseSearchDomains(input.companyName) },
  };
}

function findCandidates(raw: unknown): unknown[] {
  if (!isRecord(raw)) return [];
  const roots: unknown[] = [raw, raw.data];
  for (const root of roots) {
    if (!isRecord(root)) continue;
    const pages = root.webPages ?? root.web_pages;
    if (isRecord(pages) && Array.isArray(pages.value)) return pages.value;
    if (Array.isArray(root.results)) return root.results;
    if (Array.isArray(root.value)) return root.value;
  }
  return [];
}

export function buildBochaSearchRequest(
  config: { apiBaseUrl: string; apiKey?: string | null; maxResults?: number },
  input: BochaSearchInput,
): BochaSearchRequestWire {
  const companyName = input.companyName.trim();
  const claim = input.claim.trim();
  if (!companyName || !claim) throw new ProviderError("bocha", "validation_error", "Company and claim are required");
  const count = Math.min(boundedMaxResults(input.maxResults), boundedMaxResults(config.maxResults));
  return {
    url: `${config.apiBaseUrl.replace(/\/+$/u, "")}/web-search`,
    body: {
      query: `${companyName}: ${claim}`,
      freshness: "noLimit",
      count,
      include: enterpriseSearchDomains(companyName).join("|"),
      summary: true,
      stream: false,
    },
  };
}

export function parseBochaSearchResponse(
  provider: WebSearchProvider,
  raw: unknown,
  input: BochaSearchInput,
): EnterpriseWebEvidenceResult {
  const result = baseResult(provider, input);
  const candidates = findCandidates(raw);
  result.received_count = candidates.length;
  if (!candidates.length) {
    result.status = "validation_failed";
    result.warnings.push("Bocha returned no web-search candidates.");
    return result;
  }

  const seenUrls = new Set<string>();
  for (const candidate of candidates) {
    if (!isRecord(candidate)) {
      result.rejected.push({ citation_id: null, url: null, reason: "invalid_url" });
      continue;
    }
    const urlValue = stringValue(candidate.url);
    let url: URL;
    try { url = new URL(urlValue ?? ""); }
    catch { result.rejected.push(rejection(candidate, "invalid_url")); continue; }
    const originalUrl = url.toString();
    const mappedUrl = url.protocol === "http:" && !url.username && !url.password &&
      enterpriseSearchDomains(input.companyName).includes("xiaomi.com")
      ? REVIEWED_HTTPS_URLS[urlValue ?? ""] : undefined;
    if (mappedUrl) url = new URL(mappedUrl);
    if (url.protocol !== "https:" || url.username || url.password) {
      result.rejected.push(rejection(candidate, "non_https_url")); continue;
    }
    const canonicalUrl = url.toString();
    if (seenUrls.has(canonicalUrl)) {
      result.rejected.push(rejection(candidate, "duplicate_url")); continue;
    }
    const title = stringValue(candidate.name ?? candidate.title);
    if (!title) { result.rejected.push(rejection(candidate, "missing_title")); continue; }
    const excerpt = stringValue(candidate.summary ?? candidate.snippet ?? candidate.description);
    if (!excerpt) { result.rejected.push(rejection(candidate, "missing_excerpt")); continue; }
    if (excerpt.length > MAX_TEXT_CHARS) {
      result.rejected.push(rejection(candidate, "excerpt_mismatch")); continue;
    }
    const date = parseDate({
      published_date: candidate.datePublished ?? candidate.date_published ?? candidate.published_date,
    });
    if (!date) { result.rejected.push(rejection(candidate, "missing_date")); continue; }
    if (!isIsoCalendarDate(date)) { result.rejected.push(rejection(candidate, "invalid_date")); continue; }
    if (input.claimDate && date > input.claimDate.slice(0, 10)) {
      result.rejected.push(rejection(candidate, "date_after_claim")); continue;
    }
    const publisher = stringValue(candidate.siteName ?? candidate.publisher);
    const sourceType = classifySource(url.hostname, input.companyName, candidate.source_type);
    if (!sourceType) { result.rejected.push(rejection(candidate, "unsupported_source")); continue; }
    if (!subjectMatches(input.companyName, `${title} ${publisher ?? ""} ${excerpt}`)) {
      result.rejected.push(rejection(candidate, "subject_mismatch")); continue;
    }
    if (result.evidence.length >= boundedMaxResults(input.maxResults)) {
      result.rejected.push(rejection(candidate, "max_results")); continue;
    }
    const citationId = `bocha:url:${canonicalUrl}`;
    seenUrls.add(canonicalUrl);
    result.evidence.push({
      evidence_id: citationId,
      provider,
      search_backend: "bocha",
      citation_id: citationId,
      url: canonicalUrl,
      ...(mappedUrl ? { original_url: originalUrl, url_normalization: "operator_checked_https_mapping" as const } : {}),
      title,
      publisher,
      source_type: sourceType,
      subject: input.companyName,
      published_date: date,
      excerpt,
      provider_excerpt: excerpt,
      raw_excerpt: excerpt,
      validation_status: "search_api_attested",
      validation_reasons: mappedUrl ? [HTTPS_MAPPING_NOTE] : [],
      retrieved_at: new Date().toISOString(),
    });
  }
  result.status = result.evidence.length ? "search_api_attested" : "validation_failed";
  result.accepted_count = result.evidence.length;
  if (result.status === "validation_failed") result.warnings.push("Bocha results failed enterprise evidence validation.");
  return result;
}

export async function searchBochaEnterpriseWebEvidence(
  provider: ProviderConfig,
  input: BochaSearchInput,
): Promise<EnterpriseWebEvidenceResult> {
  const config = getBochaSearchConfig();
  if (!config.apiKey) throw new ProviderError(provider.name, "BOCHA_NOT_CONFIGURED", "Bocha API key is not configured");
  const request = buildBochaSearchRequest(config, input);
  const transportConfig: ProviderConfig = {
    ...provider,
    apiKey: config.apiKey,
    apiBaseUrl: config.apiBaseUrl,
    headers: {},
    includeReasoning: false,
  };
  const raw = await postProviderJson(
    transportConfig,
    request.url,
    request.body,
    input.deadlineMs ?? Date.now() + 120_000,
    input.signal,
  );
  return parseBochaSearchResponse(provider.name as WebSearchProvider, raw, input);
}
