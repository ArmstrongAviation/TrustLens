import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveRetrievalDataDir } from "@/config/env";
import { POLICY_VERSION, TOKENIZER_VERSION, SCHEMA_VERSION } from "@/ingestion/versions";
import { getBochaSearchConfig, getWebSearchBackend, isProviderConfigured, getProviderConfig, getGPTBackupConfig } from "@/providers/config";
import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import {
  RequestPolicyError,
  beginRequest,
  optionsResponse,
  requestPolicyResponse,
  safeErrorCategory,
  type RequestLease,
} from "@/security/requestPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Zod schema for pointer validation.
 */
const LayerPointerSchema = z.object({
  path: z.string(),
  kb_version: z.string(),
  sources: z.number().int().nonnegative(),
  chunks: z.number().int().nonnegative(),
});

const RetrievalPointerSchema = z.object({
  schema_version: z.literal(1),
  built_at: z.string(),
  legal: LayerPointerSchema,
  humanities: LayerPointerSchema,
  parser_version: z.string(),
  tokenizer_version: z.string(),
  policy_version: z.string(),
  database_schema_version: z.string(),
  data_root_name: z.string(),
});

type RetrievalPointer = z.infer<typeof RetrievalPointerSchema>;

/**
 * Sanitized error codes for health endpoint.
 */
const ERROR_CODES = {
  POINTER_NOT_FOUND: "pointer_not_found",
  POINTER_INVALID_JSON: "pointer_invalid_json",
  POINTER_SCHEMA_MISMATCH: "pointer_schema_mismatch",
  DATABASE_NOT_FOUND: "database_not_found",
  DATABASE_OUTSIDE_BOUNDARY: "database_outside_boundary",
  DATABASE_UNREADABLE: "database_unreadable",
} as const;

/**
 * Validate that a resolved path is strictly within the allowed directory.
 */
function isPathWithinBoundary(resolvedPath: string, boundaryDir: string): boolean {
  const normalizedPath = path.normalize(resolvedPath);
  const normalizedBoundary = path.normalize(boundaryDir);
  return normalizedPath.startsWith(normalizedBoundary + path.sep) || normalizedPath === normalizedBoundary;
}

/**
 * GET /api/health
 *
 * System health and configuration status.
 * Returns only portable relative paths, no absolute paths or secrets.
 */
export async function GET(request?: NextRequest) {
  let lease: RequestLease | undefined;
  try {
    const policyRequest = request ?? new NextRequest("http://localhost/api/health");
    lease = beginRequest(policyRequest, { scope: "health", rateLimitMax: 120 });
    const retrievalDir = resolveRetrievalDataDir();
    const currentPointerPath = path.join(retrievalDir, "current.json");

    // Load and validate pointer
    let pointer: RetrievalPointer | null = null;
    let pointerError: { code: string; message: string } | null = null;

    try {
      if (!fs.existsSync(currentPointerPath)) {
        throw new Error(ERROR_CODES.POINTER_NOT_FOUND);
      }

      const pointerContent = fs.readFileSync(currentPointerPath, "utf-8");
      let pointerData: unknown;

      try {
        pointerData = JSON.parse(pointerContent);
      } catch {
        throw new Error(ERROR_CODES.POINTER_INVALID_JSON);
      }

      const validationResult = RetrievalPointerSchema.safeParse(pointerData);
      if (!validationResult.success) {
        throw new Error(ERROR_CODES.POINTER_SCHEMA_MISMATCH);
      }

      pointer = validationResult.data;

      // Verify database files exist and are within boundary
      for (const layer of ["legal", "humanities"] as const) {
        const layerPointer = pointer[layer];
        const dbPath = path.join(retrievalDir, layerPointer.path);

        if (!fs.existsSync(dbPath)) {
          throw new Error(`${ERROR_CODES.DATABASE_NOT_FOUND}:${layer}`);
        }

        const resolvedDbPath = path.resolve(dbPath);
        if (!isPathWithinBoundary(resolvedDbPath, retrievalDir)) {
          throw new Error(`${ERROR_CODES.DATABASE_OUTSIDE_BOUNDARY}:${layer}`);
        }

        // Verify file is readable
        try {
          fs.accessSync(dbPath, fs.constants.R_OK);
        } catch {
          throw new Error(`${ERROR_CODES.DATABASE_UNREADABLE}:${layer}`);
        }
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const parts = errorMessage.includes(":")
        ? errorMessage.split(":", 2)
        : [errorMessage, ""];

      const code = parts[0] || "unknown_error";
      const detail = parts[1] || "";

      pointerError = {
        code,
        message: detail || code,
      };
    }

    // Provider configuration status
    const grokConfigured = isProviderConfigured("grok");
    const gptConfigured = isProviderConfigured("gpt");
    const gptConfig = getProviderConfig("gpt");
    const gptBackupConfig = getGPTBackupConfig();
    const searchBackend = getWebSearchBackend();
    const bochaConfig = getBochaSearchConfig();

    const grokStatus = grokConfigured
      ? {
          configured: true,
          model: getProviderConfig("grok").modelName,
          capabilities: {
            tools: getProviderConfig("grok").capabilities?.tool_calls ?? false,
            web_search: getProviderConfig("grok").capabilities?.web_search_status ?? "unknown",
            structured_output: getProviderConfig("grok").capabilities?.structured_output ?? false,
          },
        }
      : { configured: false, capabilities: {
          web_search: getProviderConfig("grok").capabilities.web_search_status ?? "unknown",
        } };

    const gptStatus = gptConfigured
      ? {
          configured: true,
          model: gptConfig.modelName,
          provider: gptConfig.providerVariant ?? "aizex",
          backup: {
            provider: "scitrace",
            configured: isProviderConfigured(gptBackupConfig),
            capabilities: {
              web_search: gptBackupConfig.capabilities?.web_search_status ?? "unknown",
            },
          },
          capabilities: {
            tools: gptConfig.capabilities?.tool_calls ?? false,
            web_search: gptConfig.capabilities?.web_search_status ?? "unknown",
            structured_output: gptConfig.capabilities?.structured_output ?? false,
          },
        }
      : {
          configured: false,
          provider: gptConfig.providerVariant ?? "aizex",
          backup: {
            provider: "scitrace",
            configured: isProviderConfigured(gptBackupConfig),
            capabilities: {
              web_search: gptBackupConfig.capabilities?.web_search_status ?? "unknown",
            },
          },
          capabilities: {
            web_search: gptConfig.capabilities.web_search_status ?? "unknown",
          },
        };

    // Build response
    const response = {
      status: pointerError ? "degraded" : "healthy",
      timestamp: new Date().toISOString(),
      retrieval: pointer
        ? {
            pointer: {
              schema_version: pointer.schema_version,
              built_at: pointer.built_at,
              data_root_name: pointer.data_root_name,
            },
            legal: {
              path: pointer.legal.path,
              kb_version: pointer.legal.kb_version,
              sources: pointer.legal.sources,
              chunks: pointer.legal.chunks,
            },
            humanities: {
              path: pointer.humanities.path,
              kb_version: pointer.humanities.kb_version,
              sources: pointer.humanities.sources,
              chunks: pointer.humanities.chunks,
            },
            versions: {
              parser: pointer.parser_version,
              tokenizer: pointer.tokenizer_version,
              policy: pointer.policy_version,
              database_schema: pointer.database_schema_version,
            },
          }
        : null,
      pointer_error: pointerError,
      providers: {
        grok: grokStatus,
        gpt: gptStatus,
      },
      enterprise_search: {
        backend: searchBackend,
        configured: searchBackend === "bocha" ? Boolean(bochaConfig.apiKey) : Boolean(gptConfig.apiKey || getProviderConfig("grok").apiKey),
        max_results: bochaConfig.maxResults,
      },
      enterprise: {
        status: "not_ready",
      },
      evaluation: {
        datasets: {
          FEVER: "offline_only",
          CFEVER: "offline_only",
          BBQ: "offline_only",
          CBBQ: "offline_only",
        },
      },
    };

    return NextResponse.json(response);
  } catch (err) {
    if (err instanceof RequestPolicyError) return requestPolicyResponse(err);
    return NextResponse.json(
      {
        status: "error",
        message: "Health check failed",
        error_category: safeErrorCategory(err),
      },
      { status: 500 }
    );
  } finally {
    lease?.release();
  }
}

export function OPTIONS(request: NextRequest): NextResponse {
  try {
    // Reuse the same origin policy for preflight requests.
    const lease = beginRequest(request, { scope: "health", rateLimitMax: 120 });
    lease.release();
    return optionsResponse();
  } catch (error) {
    if (error instanceof RequestPolicyError) return requestPolicyResponse(error);
    throw error;
  }
}
