/**
 * Text normalisation and chunk-splitting helpers shared by all parsers.
 * Pure functions only.
 */

/** Maximum characters in a single chunk before it is split. */
export const MAX_CHUNK_CHARS = 1600;
/** Chunks shorter than this are treated as noise and dropped. */
export const MIN_CHUNK_CHARS = 8;

/**
 * Collapse whitespace while preserving paragraph breaks.
 * Also strips zero-width characters and normalises NBSP / ideographic space.
 */
export function normalizeText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B-\u200F\uFEFF]/g, "")
    .replace(/[\u00A0\u3000]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Collapse all whitespace (including newlines) to single spaces. */
export function flattenText(s: string): string {
  return normalizeText(s).replace(/\s+/g, " ").trim();
}

/** True when the string carries no meaningful content. */
export function isBlank(s: string): boolean {
  return flattenText(s).length === 0;
}

/**
 * Split a long text into chunks no larger than maxChars, preferring to break on
 * paragraph boundaries, then sentence boundaries (CJK and Latin), then hard length.
 * Returns the input as a single element when it already fits.
 */
export function splitLongText(
  text: string,
  maxChars: number = MAX_CHUNK_CHARS
): string[] {
  const t = normalizeText(text);
  if (t.length <= maxChars) return t.length > 0 ? [t] : [];

  const units = splitIntoUnits(t);
  const out: string[] = [];
  let cur = "";

  for (const unit of units) {
    if (unit.length > maxChars) {
      // A single oversized unit: flush, then hard-split it.
      if (cur.trim()) { out.push(cur.trim()); cur = ""; }
      for (let i = 0; i < unit.length; i += maxChars) {
        out.push(unit.slice(i, i + maxChars).trim());
      }
      continue;
    }
    if (cur.length + unit.length > maxChars) {
      if (cur.trim()) out.push(cur.trim());
      cur = unit;
    } else {
      cur += unit;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter((s) => s.length > 0);
}

/** Break text into paragraph- or sentence-sized units that keep their delimiters. */
function splitIntoUnits(t: string): string[] {
  const paras = t.split(/(?<=\n\n)/);
  const units: string[] = [];
  for (const p of paras) {
    if (p.length <= MAX_CHUNK_CHARS) {
      units.push(p);
      continue;
    }
    // Sentence split: CJK 。！？； and Latin .!? followed by space.
    const sentences = p.split(/(?<=[。！？；])|(?<=[.!?])\s+/);
    for (const s of sentences) units.push(s);
  }
  return units.filter((u) => u.length > 0);
}

/** Drop HTML comments (e.g. GovInfo <!-- PDFPage:52 -->) from a raw string. */
export function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

/**
 * Decode a Buffer to a string, honouring a charset declared in a <meta> tag
 * when it is not UTF-8. Defaults to UTF-8.
 */
export function decodeHtmlBuffer(buf: Buffer): string {
  const head = buf.subarray(0, 4096).toString("latin1");
  const m =
    head.match(/<meta[^>]+charset=["']?\s*([\w-]+)/i) ??
    head.match(/encoding=["']\s*([\w-]+)["']/i);
  const declared = m?.[1]?.toLowerCase();

  if (declared && !/^utf-?8$/.test(declared)) {
    const label = declared === "gb2312" || declared === "gbk" ? "gbk" : declared;
    try {
      return new TextDecoder(label).decode(buf);
    } catch {
      // Unsupported label — fall through to UTF-8.
    }
  }
  return buf.toString("utf8");
}
