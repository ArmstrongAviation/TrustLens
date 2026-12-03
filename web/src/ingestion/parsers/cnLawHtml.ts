/**
 * Chinese law official HTML parser.
 *
 * Handles both source layouts present in the dataset:
 *   - samr.gov.cn pages (advertising law, AUCL, consumer rights, PIPL)
 *   - cac.gov.cn pages (Civil Code, paginated p1..p7)
 *
 * Articles are located by the 第X条 marker at the start of a paragraph. Text that
 * precedes the first article (tables of contents, adoption notes, breadcrumbs) is
 * discarded: it is navigation chrome, not legal text.
 *
 * Continuation paragraphs (款) that follow an article and do not themselves start
 * with 第X条 are appended to the article currently open, preserving paragraph breaks.
 *
 * Pure function: no filesystem, DB, or network access.
 */

import * as cheerio from "cheerio";
import { provisionKey } from "@contracts/ids";
import type { ParsedChunk, ParsedDoc, ParserContext } from "./types";
import { PARSER_VERSION } from "./types";
import {
  MAX_CHUNK_CHARS,
  MIN_CHUNK_CHARS,
  decodeHtmlBuffer,
  flattenText,
  normalizeText,
  splitLongText,
} from "./text";

const PARSER_NAME = "cnLawHtml";

/** Matches an article heading at the start of a paragraph: 第一条 / 第1条 / 第九百九十九条. */
const ARTICLE_HEAD = /^第([零〇一二三四五六七八九十百千\d]+)条/u;

/** Chapter/section headings — kept as structural context, never indexed alone. */
const STRUCTURAL_HEAD =
  /^第[零〇一二三四五六七八九十百千\d]+[章节编分]/u;

/** Navigation / chrome text that must never be treated as legal content. */
const CHROME_PATTERNS: RegExp[] = [
  /^你的位置/u,
  /^首页/u,
  /^政务/u,
  /^政府信息公开/u,
  /^目\s*录$/u,
  /^发布时间/u,
  /^【字体/u,
  /^打印本页$/u,
  /^分享到/u,
  /^扫一扫/u,
  /^来源[:：]/u,
  /^责任编辑/u,
  /^上一篇/u,
  /^下一篇/u,
  /^相关链接/u,
  /^网站地图/u,
  /^版权所有/u,
  /^京ICP备/u,
];

function isChrome(s: string): boolean {
  return CHROME_PATTERNS.some((re) => re.test(s));
}

export function parseCnLawHtml(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const html = decodeHtmlBuffer(buf);
  const $ = cheerio.load(html);
  const warnings: string[] = [];

  const title =
    flattenText($("meta[name='ArticleTitle']").attr("content") ?? "") ||
    flattenText($("title").first().text()).split("_")[0]?.trim() ||
    ctx.title ||
    null;

  // Remove non-content elements before extracting paragraph text.
  $("script, style, noscript, iframe, link, meta").remove();

  // Collect candidate blocks in document order.
  const blocks: string[] = [];
  $("p, div.TRS_Editor > div, td").each((_i, el) => {
    const $el = $(el);
    // Skip containers that hold other paragraphs; we want leaf text.
    if ($el.find("p").length > 0) return;
    const t = normalizeText($el.text());
    if (t.length === 0) return;
    blocks.push(t);
  });

  if (blocks.length === 0) {
    warnings.push("No paragraph blocks found — page layout not recognised");
  }

  const chunks: ParsedChunk[] = [];
  let openLocator: string | null = null;
  let openKey: string | null = null;
  let openParts: string[] = [];
  let sawFirstArticle = false;
  let skippedChrome = 0;

  const flush = () => {
    if (!openLocator || openParts.length === 0) return;
    const body = normalizeText(openParts.join("\n"));
    if (body.length < MIN_CHUNK_CHARS) {
      openParts = [];
      return;
    }
    // One article may exceed the chunk ceiling (e.g. long enumerated lists).
    const pieces = splitLongText(body, MAX_CHUNK_CHARS);
    for (const piece of pieces) {
      chunks.push({
        provision_key: openKey,
        locator: openLocator,
        text_original: piece,
      });
    }
    openParts = [];
  };

  for (const raw of blocks) {
    // A block may contain several articles when the page uses one <td> per chapter.
    const segments = splitArticleRuns(raw);

    for (const seg of segments) {
      const m = seg.match(ARTICLE_HEAD);

      if (m) {
        flush();
        sawFirstArticle = true;
        const head = m[0];
        openLocator = head;
        openKey = provisionKey(head);
        const rest = seg.slice(head.length).replace(/^[\s　:：.、]+/u, "");
        openParts = rest.length > 0 ? [rest] : [];
        continue;
      }

      if (!sawFirstArticle) {
        // Front matter: TOC, adoption note, breadcrumbs.
        continue;
      }

      if (isChrome(seg)) {
        skippedChrome++;
        continue;
      }

      if (STRUCTURAL_HEAD.test(seg) && seg.length <= 30) {
        // Chapter heading between articles closes the current article.
        flush();
        openLocator = null;
        openKey = null;
        continue;
      }

      if (openLocator) openParts.push(seg);
    }
  }
  flush();

  if (chunks.length === 0) {
    warnings.push("No 第X条 articles extracted — check selector coverage");
  }
  if (skippedChrome > 0) {
    warnings.push(`Skipped ${skippedChrome} navigation/chrome block(s)`);
  }

  return {
    rel_path: ctx.rel_path,
    title,
    manifestation_label: "html",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}

/**
 * Split a block that contains more than one article run into separate segments.
 * Keeps the 第X条 marker at the head of each segment.
 */
function splitArticleRuns(block: string): string[] {
  const lines = block.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const out: string[] = [];
  for (const line of lines) {
    // Some pages put several articles on one line.
    const parts = line.split(/(?=第[零〇一二三四五六七八九十百千\d]+条)/u);
    for (const p of parts) {
      const t = p.trim();
      if (t.length > 0) out.push(t);
    }
  }
  return out;
}
