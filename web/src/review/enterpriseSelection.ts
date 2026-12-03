import "server-only";

import { z } from "zod";
import type { EnterpriseEvidenceSelection, RemoteEnterpriseEvidence } from "@/contracts/evidence";
import type { ProviderConfig } from "@/providers/config";
import { requestResponses } from "@/providers/responses";
import { ProviderError } from "@/providers/transport";

const SelectionSchema = z.object({
  selected_evidence_ids: z.array(z.string().min(1).max(512)).max(6),
  summary: z.string().max(2_000).nullable(),
  uncertainty: z.string().max(1_000).nullable(),
}).strict();

export interface EnterpriseSelectionInput {
  companyName: string;
  claim: string;
  evidence: RemoteEnterpriseEvidence[];
  deadlineMs: number;
  signal?: AbortSignal;
}

function unavailable(error: unknown): EnterpriseEvidenceSelection {
  return {
    status: "unavailable",
    selected_evidence_ids: [],
    summary: null,
    uncertainty: null,
    model: null,
    usage: null,
    ...(error instanceof ProviderError ? { error_code: error.code } : { error_code: "PROVIDER_ERROR" }),
  };
}

export async function selectEnterpriseEvidence(
  provider: ProviderConfig,
  input: EnterpriseSelectionInput,
): Promise<EnterpriseEvidenceSelection> {
  if (!input.evidence.length) {
    return { status: "no_selection", selected_evidence_ids: [], summary: null, uncertainty: null, model: provider.modelName, usage: null };
  }
  if (input.deadlineMs <= Date.now()) return unavailable(new ProviderError(provider.name, "timeout", "Enterprise selection deadline exceeded"));

  const candidates = input.evidence.map(item => ({
    evidence_id: item.evidence_id,
    title: item.title,
    url: item.url,
    publisher: item.publisher,
    subject: item.subject,
    published_date: item.published_date,
    source_type: item.source_type,
    search_excerpt: item.excerpt.slice(0, 1_000),
  }));
  try {
    const response = await requestResponses({ ...provider, headers: provider.headers ?? {}, includeReasoning: false }, {
      instructions: [
        "You are selecting already-validated enterprise search results for display only.",
        "Do not browse, invent facts, add URLs, change dates, or create citation IDs.",
        "Select zero or more evidence_id values exactly from the supplied candidates.",
        "Return only JSON: {\"selected_evidence_ids\":[],\"summary\":null,\"uncertainty\":null}.",
      ].join(" "),
      input: [{
        type: "message",
        role: "user",
        content: JSON.stringify({ company_name: input.companyName, claim: input.claim, candidates }),
      }],
      jsonSchema: {
        type: "object",
        additionalProperties: false,
        required: ["selected_evidence_ids", "summary", "uncertainty"],
        properties: {
          selected_evidence_ids: { type: "array", items: { type: "string", maxLength: 512 }, maxItems: 6 },
          summary: { type: ["string", "null"], maxLength: 2_000 },
          uncertainty: { type: ["string", "null"], maxLength: 1_000 },
        },
      },
      includeReasoning: false,
      maxOutputTokens: 1_024,
      deadlineMs: input.deadlineMs,
      signal: input.signal,
    });
    const parsed = SelectionSchema.parse(JSON.parse(response.text ?? ""));
    const allowed = new Set(input.evidence.map(item => item.evidence_id));
    const selected = [...new Set(parsed.selected_evidence_ids)].filter(id => allowed.has(id));
    return {
      status: selected.length ? "selected" : "no_selection",
      selected_evidence_ids: selected,
      summary: parsed.summary,
      uncertainty: parsed.uncertainty,
      model: response.model,
      usage: response.usage,
    };
  } catch (error) {
    return unavailable(error);
  }
}
