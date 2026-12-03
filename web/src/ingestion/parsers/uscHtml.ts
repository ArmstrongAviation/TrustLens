/**
 * GovInfo US Code HTML parser (15 U.S.C. 45 — FTC Act Section 5).
 *
 * This is the primary retrieval text for us_ftc_act_s5. The sibling GovInfo PDF is
 * an alternate manifestation (suppressed while this HTML is healthy), and both FTC
 * files are provenance-only — see source_manifestations.csv.
 *
 * Structure:
 *   <h3 class="section-head">§45. Unfair methods of competition …</h3>
 *   <h4 class="subsection-head">(a) Declaration of unlawfulness …</h4>
 *   <p class="statutory-body">(1) …</p>
 *   <p class="statutory-body-1em">(A) …</p>    ← nested indent levels
 *   <!-- PDFPage:52 -->                        ← page markers, stripped
 *
 * Chunking is per subsection: each <h4 class="subsection-head"> opens a chunk that
 * accumulates the statutory-body paragraphs following it. Editorial notes
 * (field-start:sourcecredit / notes) are NOT statutory text and are skipped.
 *
 * Pure function: no filesystem, DB, or network access.
 */

import * as cheerio from "cheerio";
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

const PARSER_NAME = "uscHtml";

/** Paragraph classes that carry statutory text. */
const BODY_CLASS = /^statutory-body/;

export function parseUscHtml(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const html = decodeHtmlBuffer(buf);
  const $ = cheerio.load(html);
  const warnings: string[] = [];

  const sectionHead = flattenText($("h3.section-head").first().text());
  const title = sectionHead || ctx.title || null;

  // The statutory section number, e.g. "45" from "§45. Unfair methods …".
  // The character class would otherwise swallow the sentence period after the
  // number ("45."), producing doubled dots once a subsection suffix is appended.
  const secNum =
    sectionHead.match(/§\s*([\d\w.]+)/)?.[1]?.replace(/\.+$/, "") ?? null;

  $("script, style").remove();

  const chunks: ParsedChunk[] = [];
  let openLocator: string | null = null;
  let openKey: string | null = null;
  let openParts: string[] = [];
  let inNotes = false;

  const flush = () => {
    if (!openLocator) return;
    const body = normalizeText(openParts.join("\n"));
    openParts = [];
    if (body.length < MIN_CHUNK_CHARS) return;
    for (const piece of splitLongText(body, MAX_CHUNK_CHARS)) {
      chunks.push({
        provision_key: openKey,
        locator: openLocator,
        text_original: piece,
      });
    }
  };

  // Walk the body in document order, tracking editorial-note boundaries via
  // GovInfo's field-start/field-end comments.
  $("body")
    .contents()
    .each(function walk(_i, node) {
      if (node.type === "comment") {
        const c = (node as unknown as { data: string }).data ?? "";
        if (/field-start:(sourcecredit|notes|analysis)/i.test(c)) inNotes = true;
        if (/field-end:(sourcecredit|notes|analysis)/i.test(c)) inNotes = false;
        return;
      }
      if (node.type !== "tag") return;
      const el = node as unknown as { tagName: string };
      const $el = $(node as never);
      const tag = el.tagName?.toLowerCase();
      const cls = $el.attr("class") ?? "";

      if (inNotes) return;

      if (tag === "h4" && cls.includes("subsection-head")) {
        flush();
        const head = flattenText($el.text());
        openLocator = secNum ? `15 U.S.C. § ${secNum}${subsecSuffix(head)}` : head;
        openKey = secNum
          ? `sec-${secNum}${subsecKeySuffix(head)}`
          : null;
        openParts = head.length > 0 ? [head] : [];
        return;
      }

      if (tag === "p" && BODY_CLASS.test(cls)) {
        if (!openLocator) {
          // Text before the first subsection heading still belongs to the section.
          openLocator = secNum ? `15 U.S.C. § ${secNum}` : sectionHead;
          openKey = secNum ? `sec-${secNum}` : null;
        }
        const t = normalizeText($el.text());
        if (t.length > 0) openParts.push(t);
      }
    });
  flush();

  if (chunks.length === 0) {
    warnings.push("No statutory subsections extracted — check USC HTML classes");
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

/** "(a) Declaration of unlawfulness …" → "(a)" */
function subsecSuffix(head: string): string {
  const m = head.match(/^\(([a-z0-9]+)\)/i);
  return m ? `(${m[1]})` : "";
}

/** "(a) Declaration …" → ".a" for the provision key. */
function subsecKeySuffix(head: string): string {
  const m = head.match(/^\(([a-z0-9]+)\)/i);
  return m ? `.${m[1]!.toLowerCase()}` : "";
}
