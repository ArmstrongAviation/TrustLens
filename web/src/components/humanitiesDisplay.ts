import type { LayerResult } from "@/contracts/evidence";

interface Span { start: number; end: number }
interface Line extends Span { text: string }

const SEPARATOR = /^(?:[=＝_\-*─━—]\s*){3,}$/u;
const METADATA = /^(?:作者|朝代|类别|标签|记录数|文明|主题|数据来源|来源\s*URL|来源链接|摘录说明|处理方式|整理|中文译本(?:参考)?|译本参考|译者|出版(?:社|信息|日期|时间)|版本|ISBN|publisher|publication|translator|translated by|edition|copyright|source\s*URL)\s*[:：]/iu;
const BIBLIOGRAPHY = /^(?:来源参考|参考来源|参考文献|参考资料|来源与引用|引用来源|书目|出版信息|版本信息|版权信息|(?:中文|英文)?译本(?:参考|信息)|references|bibliography|sources|publication(?: information)?|copyright(?: information)?)(?:\s*[:：（(].*)?$/iu;

function heading(line: string): { level: number; title: string } | null {
  const match = line.match(/^\s*(#{1,6})(?:\s+|$)(.*?)\s*#*\s*$/u);
  return match ? { level: match[1]!.length, title: match[2]!.trim() } : null;
}

function label(line: string): string {
  return (heading(line)?.title ?? line.trim()).replace(/^(?:[-*+•]\s+|\d+[.)、]\s*)/u, "");
}

function isBibliography(title: string): boolean {
  // "参考：SEP词条原文（节选）" introduces actual quotations, not a bibliography.
  if (/(?:原文|引文|节选|选段|excerpt|quotation)/iu.test(title)) return false;
  return BIBLIOGRAPHY.test(title.replace(/^[一二三四五六七八九十\d]+[、.．]\s*/u, ""));
}

function isMetadataParagraph(line: string): boolean {
  const value = label(line);
  return METADATA.test(value) || /^translated by\s+\S/iu.test(value) ||
    /^https?:\/\/\S+\s*$/iu.test(value) ||
    /^(?:[-*+•]\s+|\d+[.)]\s*)[^\n:：]{1,100}[:：]\s*https?:\/\/\S+(?:\s*[（(].*)?$/iu.test(line.trim()) ||
    /^[^。！？!?：:\n]{1,80}(?:出版社|University Press|Publishing House)(?:[，, ]+\d{4}年?)?$/iu.test(value);
}

/** Display spans keep UTF-16 offsets into the untouched API text. No indexing or model input changes. */
function bodySpans(text: string): Span[] {
  const lines: Line[] = [];
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/gu)) {
    if (!match[0]) continue;
    lines.push({ text: match[0].replace(/[\r\n]+$/u, ""), start: match.index, end: match.index + match[0].length });
  }

  // A leading title followed by explicit metadata is part of the file header.
  // Do not mistake a real section heading or unlabelled prose for metadata.
  let headerEnd = 0;
  let hasHeaderMetadata = false;
  for (const line of lines) {
    const value = line.text.trim();
    const h = heading(value);
    if (isBibliography(label(value))) break;
    if (!value || SEPARATOR.test(value) || h?.level === 1 || METADATA.test(label(value))) {
      hasHeaderMetadata ||= METADATA.test(label(value));
      headerEnd = line.end;
    } else break;
  }
  if (!hasHeaderMetadata) headerEnd = 0;

  const kept: Span[] = [];
  let excludedSection: number | null = null;
  let excludedParagraph = false;
  for (const line of lines) {
    if (line.start < headerEnd) continue;
    const value = line.text.trim();
    const h = heading(value);
    if (excludedSection !== null) {
      // Nested bibliography headings belong to the same excluded block.
      if (!h || h.level > excludedSection) continue;
      excludedSection = null;
    }
    if (isBibliography(label(value)) && (h || !METADATA.test(label(value)))) {
      excludedSection = h?.level ?? 6;
      excludedParagraph = false;
      continue;
    }
    if (h) excludedParagraph = false;
    if (!value) excludedParagraph = false;
    if (excludedParagraph) continue;
    if (SEPARATOR.test(value)) continue;
    if (isMetadataParagraph(value)) {
      excludedParagraph = true;
      continue;
    }
    const previous = kept[kept.length - 1];
    if (previous?.end === line.start) previous.end = line.end;
    else kept.push({ start: line.start, end: line.end });
  }
  return kept.map(span => trimSpan(text, span)).filter(span => span.start < span.end);
}

function trimSpan(text: string, span: Span): Span {
  const value = text.slice(span.start, span.end);
  const leading = value.length - value.trimStart().length;
  return { start: span.start + leading, end: span.end - (value.length - value.trimEnd().length) };
}

/** Remove whole presentation-only blocks and empty cards; preserve source data and quote offsets. */
export function humanitiesDisplayLayer(layer: LayerResult): LayerResult {
  const excerpts: NonNullable<LayerResult["excerpt_selection"]>["excerpts"] = [];
  const evidence = layer.evidence.flatMap(item => {
    const spans = bodySpans(item.text);
    const text = spans.map(span => item.text.slice(span.start, span.end)).join("\n\n");
    // A leftover title/separator alone is not a useful evidence card.
    if (!text.split(/\r?\n/u).some(line => line.trim() && !heading(line))) return [];
    for (const excerpt of layer.excerpt_selection?.excerpts ?? []) {
      if (excerpt.chunk_id !== item.chunk_id) continue;
      // Validated offsets remain anchored to the original. Never rescan an isolated
      // excerpt that may begin midway through a discarded bibliography section.
      if (!Number.isInteger(excerpt.start) || !Number.isInteger(excerpt.end) ||
        excerpt.start < 0 || excerpt.end > item.text.length || excerpt.start >= excerpt.end) continue;
      for (const span of spans) {
        const start = Math.max(span.start, excerpt.start);
        const end = Math.min(span.end, excerpt.end);
        if (end <= start) continue;
        const visible = trimSpan(item.text, { start, end });
        if (visible.end <= visible.start) continue;
        const quote = item.text.slice(visible.start, visible.end);
        if (!quote.split(/\r?\n/u).some(line => line.trim() && !heading(line))) continue;
        excerpts.push({ chunk_id: item.chunk_id, ...visible, text: quote });
      }
    }
    return [{ ...item, text }];
  });
  const selection = layer.excerpt_selection;
  return { ...layer, evidence,
    ...(selection ? { excerpt_selection: { ...selection, excerpts } } : {}) };
}
