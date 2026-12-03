/**
 * Stable ID construction and provision-key normalisation.
 * Frozen at M0.
 */

/** Convert a Chinese ordinal to an Arabic integer.
 *  第一条 → 1, 第九百九十九条 → 999, 第1条 → 1 */
export function chineseOrdinalToInt(s: string): number | null {
  // Arabic numerals embedded directly
  const arabic = s.match(/^(\d+)$/);
  if (arabic) return parseInt(arabic[1]!, 10);

  const map: Record<string, number> = {
    零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5,
    六: 6, 七: 7, 八: 8, 九: 9,
  };
  const mul: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

  let total = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch in map) {
      cur = map[ch]!;
    } else if (ch in mul) {
      const m = mul[ch]!;
      total += (cur === 0 && m === 10 ? 1 : cur) * m;
      cur = 0;
    }
  }
  total += cur;
  return total > 0 ? total : null;
}

/** Normalise a provision locator to a stable key.
 *
 *  Examples:
 *   "第九条" → "art-9"
 *   "Art. 50" / "Article 50" → "art-50"
 *   "§ 465.3" → "sec-465.3"
 *   "Section 5" → "sec-5"
 *   "recital-42" → "rct-42"
 */
export function provisionKey(raw: string): string {
  const s = raw.trim();

  // Chinese article: 第X条
  const cn = s.match(/第([零〇一二三四五六七八九十百千\d]+)条/u);
  if (cn) {
    const n = chineseOrdinalToInt(cn[1]!);
    return n != null ? `art-${n}` : `art-${cn[1]!}`;
  }

  // EU / international article
  const artMatch = s.match(/art(?:icle)?[.\s]*([\d]+(?:[./][\d]+)*)/i);
  if (artMatch) return `art-${artMatch[1]!}`;

  // CFR / USC section
  const secMatch = s.match(/(?:§|section)[\s.]*([\d]+(?:[./][\d]+)*)/i);
  if (secMatch) return `sec-${secMatch[1]!}`;

  // Recital
  const rctMatch = s.match(/recital[\s]*(\d+)/i);
  if (rctMatch) return `rct-${rctMatch[1]!}`;

  // Annex
  const anxMatch = s.match(/annex[\s]*([A-Z\d]+)/i);
  if (anxMatch) return `anx-${anxMatch[1]!.toLowerCase()}`;

  // Fallback: slugify
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Build a stable source_id for a Chinese law.
 *  Example: cn_advertising_law_2021 */
export function cnSourceId(lawSlug: string, versionYear: number | string): string {
  return `cn_${lawSlug}_${versionYear}`;
}

/** Build a document_id from a source_id and a manifestation label.
 *  Example: cn_advertising_law_2021__html */
export function documentId(sourceId: string, manifestation: string): string {
  return `${sourceId}__${manifestation.replace(/[^a-z0-9]+/g, "_")}`;
}

/** Build a chunk_id. Appends a 0-based suffix when multiple chunks share the same provision key. */
export function chunkId(docId: string, provKey: string, suffix?: number): string {
  const base = `${docId}::${provKey}`;
  return suffix != null && suffix > 0 ? `${base}.${suffix}` : base;
}

/** Derive a knowledge_base_version string from a sorted array of {path, sha256} pairs
 *  plus the current parser/tokenizer/policy/database-schema version strings.
 *  Returns a string like "kb-a1b2c3d4e5f6". */
export function kbVersion(
  entries: Array<{ path: string; sha256: string; metadata?: string }>,
  versions: { parser: string; tokenizer: string; policy: string; database_schema: string }
): string {
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  const payload =
    sorted.map((e) => `${e.path}:${e.sha256}:${e.metadata ?? ""}`).join("\n") +
    `\n__parser:${versions.parser}__tokenizer:${versions.tokenizer}` +
    `__policy:${versions.policy}__database_schema:${versions.database_schema}`;
  return `kb-${djb2hex(payload).slice(0, 12)}`;
}

/** Tiny non-crypto hash for ID derivation (not used for integrity checks). */
function djb2hex(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i);
  return (h >>> 0).toString(16).padStart(8, "0").repeat(2);
}
