/**
 * Pointer contract for retrieval database references.
 * Schema version 1.
 */

export interface RetrievalPointer {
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
  path: string; // Relative path within retrieval directory
  kb_version: string;
  sources: number;
  chunks: number;
}
