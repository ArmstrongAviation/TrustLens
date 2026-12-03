/**
 * current.json pointer contract.
 *
 * Written atomically by the ingestion pipeline to signal a successful build. The web
 * app and health endpoint read this to locate the active databases.
 */

/** The current.json pointer structure. */
export interface CurrentPointer {
  schema_version: 1;
  built_at: string; // ISO 8601
  legal: LayerPointer;
  humanities: LayerPointer;
  parser_version: string;
  tokenizer_version: string;
  policy_version: string;
  database_schema_version: string;
  data_root_name: string;
}

export interface LayerPointer {
  /** Relative to RETRIEVAL_DATA_DIR, e.g. "legal.sqlite" */
  path: string;
  kb_version: string;
  sources: number;
  chunks: number;
}

/**
 * Zod schema for strict current.json validation.
 * Use this in tests and health checks to verify the pointer is well-formed.
 */
import { z } from "zod";

export const LayerPointerSchema = z.object({
  path: z.string().min(1),
  kb_version: z.string().regex(/^kb-[0-9a-f]{12}$/),
  sources: z.number().int().nonnegative(),
  chunks: z.number().int().nonnegative(),
});

export const CurrentPointerSchema = z.object({
  schema_version: z.literal(1),
  built_at: z.string().datetime(),
  legal: LayerPointerSchema,
  humanities: LayerPointerSchema,
  parser_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  tokenizer_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  policy_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  database_schema_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  data_root_name: z.string().min(1),
});
