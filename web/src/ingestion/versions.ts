/** Ingestion pipeline version identifiers used in pointers and kb_meta. */

export const POLICY_VERSION = "1.1.0";
export const DATABASE_SCHEMA_VERSION = "1.1.0";
/** Compatibility alias for callers that still use the old name. */
export const SCHEMA_VERSION = DATABASE_SCHEMA_VERSION;
export { TOKENIZER_VERSION } from "@contracts/tokenize";
