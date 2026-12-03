import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type {
  ClaimReviewResponse,
  ClaimConfigErrorResponse,
  ApplicableRule,
} from "@/contracts/api";
import { reviewClaim } from "@/review/orchestrator";
import { isProviderConfigured, getProviderConfig, ProviderConfigurationError } from "@/providers/config";
import { ProviderError } from "@/providers/transport";
import { retrieve } from "@/retrieval/orchestrator";
import { classifyClaim } from "@/review/classification";
import { getKbVersion } from "@/retrieval/dbLoader";
import { AUDIT_MAX_ACTIVE, AUDIT_MAX_WAITING, auditScheduler, RequestAbortedError } from "@/security/auditScheduler";
import {
  CLAIM_BODY_LIMIT_BYTES,
  CLAIM_ROUTE_TIMEOUT_MS,
  RequestPolicyError,
  beginRequest,
  isRequestPolicyError,
  optionsResponse,
  readJsonBody,
  requestPolicyResponse,
  safeErrorCategory,
  withRequestTimeout,
  type RequestLease,
} from "@/security/requestPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ClaimReviewRequestSchema = z.object({
  claim: z.string().max(2000).trim().min(1),
  jurisdiction: z.enum(["CN", "US", "EU"]),
  claimDate: z.string().date().nullable(),
  companyName: z.string().max(200).trim().nullable(),
  language: z.enum(["zh", "en"]),
  responseLanguage: z.enum(["zh", "en"]).default("en"),
  includeHumanitiesContext: z.boolean().nullable(),
  includeEnterpriseWebEvidence: z.boolean().default(false),
  provider: z.enum(["grok", "openai_codex_compatible"]),
});

function requestSignal(request: NextRequest, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort("deadline");
  }, timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort(request.signal.reason);
  if (request.signal.aborted) controller.abort(request.signal.reason);
  else request.signal.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", onAbort);
    },
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let lease: RequestLease | undefined;
  try {
    // One bounded ingress slot reaches scheduler admission to return QUEUE_FULL.
    lease = beginRequest(request, { scope: "claim-review", concurrencyLimit: AUDIT_MAX_ACTIVE + AUDIT_MAX_WAITING + 1 });
    const body = await readJsonBody<unknown>(request, CLAIM_BODY_LIMIT_BYTES);
    const validated = ClaimReviewRequestSchema.parse(body);

    if (validated.includeEnterpriseWebEvidence && !validated.companyName?.trim()) {
      return NextResponse.json(
        {
          error: {
            code: "COMPANY_NAME_REQUIRED_FOR_WEB_EVIDENCE",
            message: "Company name is required when enterprise web evidence is enabled",
            request_id: `req_${Date.now()}`,
          },
        },
        { status: 400 },
      );
    }

    // Map provider name to internal key
    const providerKey = validated.provider === "grok" ? "grok" : "gpt";

    // Check provider configuration
    if (!isProviderConfigured(providerKey)) {
      // Return preview-only response when provider is not configured
      const legalResult = await withRequestTimeout(
        retrieve({
          query: validated.claim,
          layer: "legal",
          scope_filter: {
            jurisdictions: [validated.jurisdiction],
            claim_date: validated.claimDate || undefined,
          },
          limit: 20,
        }),
        CLAIM_ROUTE_TIMEOUT_MS
      );

      const claimType = classifyClaim(validated.claim);

      const preview = {
        type: "retrieval_preview_no_model_judgment" as const,
        label: "retrieval preview — no model judgment" as const,
        claim_type: claimType.type,
        results: legalResult.evidence.map((e) => ({
          chunk_id: e.chunk_id,
          locator: e.locator,
          text: e.text,
          source_id: e.source_id,
        })),
      };

      const errorResponse: ClaimConfigErrorResponse = {
        error: {
          code: "PROVIDER_NOT_CONFIGURED",
          message: `${validated.provider === "grok" ? "Grok" : "OpenAI"} API key not configured`,
          request_id: `req_${Date.now()}`,
        },
        preview,
        mockFixturesAvailable: true,
      };

      return NextResponse.json(errorResponse, { status: 503 });
    }

    // Get provider config and proceed with the globally scheduled full review.
    const providerConfig = getProviderConfig(providerKey);
    const deadlineMs = Date.now() + CLAIM_ROUTE_TIMEOUT_MS;
    const linked = requestSignal(request, Math.max(0, deadlineMs - Date.now()));
    let result;
    try {
      result = await auditScheduler.run(
        (signal) => reviewClaim(
          {
            claim: validated.claim,
            jurisdiction: validated.jurisdiction,
            claim_date: validated.claimDate || undefined,
            company_name: validated.companyName,
            provider: providerKey,
            include_humanities_context: validated.includeHumanitiesContext ?? false,
            include_enterprise_web_evidence: validated.includeEnterpriseWebEvidence,
            responseLanguage: validated.responseLanguage,
          },
          providerConfig,
          deadlineMs,
          signal,
        ),
        { signal: linked.signal },
      );
      if (linked.timedOut() || Date.now() >= deadlineMs) throw new RequestPolicyError("REQUEST_TIMEOUT");
      if (request.signal.aborted) throw new RequestPolicyError("REQUEST_ABORTED");
    } catch (error) {
      if (linked.timedOut() || Date.now() >= deadlineMs) throw new RequestPolicyError("REQUEST_TIMEOUT");
      if (request.signal.aborted || error instanceof RequestAbortedError) {
        throw new RequestPolicyError("REQUEST_ABORTED");
      }
      throw error;
    } finally {
      linked.cleanup();
    }

    // Map orchestrator result to API response
    const applicableRules: ApplicableRule[] = result.applicable_rules.map((ruleId) => {
      // Find the evidence item that matches this rule ID
      const evidence = result.legal_layer.evidence.find(
        (e) => e.source_id === ruleId || e.chunk_id === ruleId
      );
      return {
        source_id: evidence?.source_id || ruleId,
        locator: evidence?.locator || "",
        title: evidence?.title || "",
        jurisdiction: evidence?.jurisdiction || null,
        binding_class: evidence?.binding_class || null,
        official_url: evidence?.official_url || null,
      };
    });

    // Extract supporting and conflicting evidence using citation roles
    const supportingEvidence = result.legal_layer.evidence.filter((e) =>
      result.citation_roles.supporting_chunk_ids.includes(e.chunk_id)
    );
    const conflictingEvidence = result.legal_layer.evidence.filter((e) =>
      result.citation_roles.conflicting_chunk_ids.includes(e.chunk_id)
    );

    const response: ClaimReviewResponse = {
      model_used: result.model_used,
      status: result.verdict,
      risk_level: result.risk_level,
      claim_type: result.classification as ClaimReviewResponse["claim_type"],
      claim: validated.claim,
      jurisdiction: validated.jurisdiction,
      as_of_date: validated.claimDate,
      summary: result.reasoning,
      review_explanation: result.review_explanation,
      enterprise_web_evidence: result.enterprise_web_evidence,
      layers: {
        legal: result.legal_layer,
        enterprise: result.enterprise_layer,
        humanities: result.humanities_layer,
      },
      remote_enterprise_evidence: result.enterprise_layer.remote_evidence ?? [],
      supporting_evidence: supportingEvidence,
      conflicting_evidence: conflictingEvidence,
      missing_evidence: result.legal_layer.missing_evidence,
      applicable_rules: applicableRules,
      human_review_actions: result.requires_human_review
        ? ["Manual legal review required"]
        : [],
      limitations: result.legal_layer.limitations,
      knowledge_base_version: getKbVersion() || "unknown",
      retrieval_trace: result.trace,
    };

    return NextResponse.json(response);
  } catch (error) {
    if (isRequestPolicyError(error)) {
      return requestPolicyResponse(error);
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Request validation failed",
            request_id: `req_${Date.now()}`,
            details: error.issues,
          },
        },
        { status: 400 }
      );
    }
    if (error instanceof ProviderConfigurationError) {
      return NextResponse.json({
        error: {
          code: "PROVIDER_NOT_CONFIGURED",
          message: "Selected provider is not configured",
          request_id: `req_${Date.now()}`,
        },
      }, { status: 503 });
    }
    if (error instanceof ProviderError) {
      if (error.code === "timeout" || error.code === "aborted") {
        const status = error.code === "timeout" ? 504 : 499;
        return NextResponse.json({
          error: {
            code: error.code === "timeout" ? "PROVIDER_TIMEOUT" : "REQUEST_ABORTED",
            message: status === 504 ? "Selected provider timed out" : "Request cancelled",
            request_id: `req_${Date.now()}`,
          },
        }, { status });
      }
    }

    console.error(JSON.stringify({
      route: "claim-review",
      error_category: safeErrorCategory(error),
    }));
    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Failed to process claim review",
          request_id: `req_${Date.now()}`,
        },
      },
      { status: 500 }
    );
  } finally {
    lease?.release();
  }
}

export function OPTIONS(request: NextRequest): NextResponse {
  return optionsResponse(request);
}
