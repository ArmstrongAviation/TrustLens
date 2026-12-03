/**
 * Shared tokenizer version token.
 * IMPORTANT: changing TOKENIZER_VERSION invalidates all existing retrieval databases.
 * Bump the version and regenerate with npm run data:ingest.
 */
export const TOKENIZER_VERSION = "1.0.0";

/** Tokenize text for FTS5 indexing and query building.
 *
 *  Strategy:
 *  - Normalise to NFKC (after extracting article references which use pre-NFKC patterns).
 *  - Use Intl.Segmenter for word-granularity segmentation (handles CJK correctly).
 *  - Emit CJK unigrams AND bigrams so single-char queries work.
 *  - Emit Latin/ASCII words lowercase.
 *  - mode "index": full bigrams for CJK (better recall).
 *  - mode "query": unigrams only (shorter MATCH strings, better recall for CJK).
 *  - mode "humanities": unigrams only (faster, simpler).
 */
export function tokenize(
  text: string,
  mode: "index" | "query" | "humanities" = "index"
): string[] {
  const normalised = text.normalize("NFKC");
  const seg = new Intl.Segmenter(undefined, { granularity: "word" });
  const tokens: string[] = [];
  let pending: string[] = [];

  const flushCjk = () => {
    if (pending.length === 0) return;
    if (mode === "index") {
      for (const c of pending) tokens.push(c);
      for (let i = 0; i < pending.length - 1; i++) {
        tokens.push(pending[i]! + pending[i + 1]!);
      }
    } else {
      for (const c of pending) tokens.push(c);
    }
    pending = [];
  };

  for (const { segment, isWordLike } of seg.segment(normalised)) {
    if (!isWordLike) {
      flushCjk();
      continue;
    }
    if (isCjk(segment)) {
      for (const ch of segment) pending.push(ch);
    } else {
      flushCjk();
      const word = segment.toLowerCase().trim();
      if (word.length > 0) tokens.push(word);
    }
  }
  flushCjk();

  return tokens.filter((t) => t.length > 0);
}

function isCjk(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x20000 && cp <= 0x2a6df) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0x3000 && cp <= 0x303f) ||
      (cp >= 0xff00 && cp <= 0xffef)
    ) {
      return true;
    }
  }
  return false;
}

/** Build a safe FTS5 MATCH string from tokens (prevents SQL injection via FTS5 query syntax). */
export function buildFts5Match(tokens: string[]): string {
  const capped = tokens.slice(0, 64);
  return capped
    .filter((t) => t.length > 0)
    .map((t) => '"' + t.replace(/"/g, '""') + '"')
    .join(" OR ");
}
