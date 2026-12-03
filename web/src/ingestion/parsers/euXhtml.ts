/**
 * EUR-Lex CONVEX XHTML parser (EU AI Act, UCPD, GDPR).
 *
 * EUR-Lex publishes each act as an XHTML document with ELI container divs:
 *   <div class="eli-subdivision" id="art_50">   ← article
 *     <p class="oj-ti-art">Article 50</p>
 *     <p class="oj-sti-art">Transparency obligations …</p>
 *     <p class="oj-normal">…body…</p>
 *   <div class="eli-subdivision" id="rct_1">    ← recital (numbered in a table)
 *   <div class="eli-subdivision" id="anx_I">    ← annex
 *
 * Articles, recitals and annexes are indexed. Signature blocks, footnote
 * tables and the preamble citation chain are not legal provisions and are skipped.
 *
 * Pure function: no filesystem, DB, or network access.
 */

import * as cheerio from "cheerio";
import type { Element } from "domhandler";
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

const PARSER_NAME = "euXhtml";

export function parseEuXhtml(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const xml = decodeHtmlBuffer(buf);
  const $ = cheerio.load(xml, { xmlMode: false });
  const warnings: string[] = [];

  const title =
    flattenText($("p.oj-doc-ti").first().text()) || ctx.title || null;

  const chunks: ParsedChunk[] = [];

  // ── Articles ──────────────────────────────────────────────────────────────
  let articleCount = 0;
  $("div[id^='art_']").each((_i, el) => {
    const $el = $(el);
    // Skip nested subdivisions: only handle the outermost article container.
    if ($el.parents("div[id^='art_']").length > 0) return;

    const heading = flattenText($el.find("p.oj-ti-art").first().text());
    if (!heading) return;

    const subtitle = flattenText($el.find("p.oj-sti-art").first().text());
    const locator = subtitle ? `${heading} — ${subtitle}` : heading;
    const key = provisionKey(heading);

    const body = extractBody($, $el, ["oj-ti-art", "oj-sti-art"]);
    if (body.length < MIN_CHUNK_CHARS) return;

    articleCount++;
    pushSplit(chunks, key, locator, body);
  });

  // ── Recitals ──────────────────────────────────────────────────────────────
  let recitalCount = 0;
  $("div[id^='rct_']").each((_i, el) => {
    const $el = $(el);
    if ($el.parents("div[id^='rct_']").length > 0) return;

    const idAttr = $el.attr("id") ?? "";
    const num = idAttr.replace(/^rct_/, "");
    const body = extractBody($, $el, []);
    // The recital number appears as its own cell, e.g. "(1)"; strip it.
    const cleaned = body.replace(/^\(\s*\d+\s*\)\s*/, "");
    if (cleaned.length < MIN_CHUNK_CHARS) return;

    recitalCount++;
    pushSplit(chunks, `rct-${num}`, `Recital (${num})`, cleaned);
  });

  // ── Annexes ───────────────────────────────────────────────────────────────
  let annexCount = 0;
  $("div[id^='anx_']").each((_i, el) => {
    const $el = $(el);
    if ($el.parents("div[id^='anx_']").length > 0) return;

    const heading =
      flattenText($el.find("p.oj-doc-ti, p.oj-ti-grseq-1").first().text()) ||
      `Annex ${($el.attr("id") ?? "").replace(/^anx_/, "")}`;
    const body = extractBody($, $el, []);
    if (body.length < MIN_CHUNK_CHARS) return;

    annexCount++;
    pushSplit(chunks, provisionKey(heading), heading, body);
  });

  if (articleCount === 0) {
    warnings.push("No articles (div[id^='art_']) found — check ELI structure");
  }
  warnings.push(
    `Extracted ${articleCount} article(s), ${recitalCount} recital(s), ${annexCount} annex(es)`
  );

  return {
    rel_path: ctx.rel_path,
    title,
    manifestation_label: "xml",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}

/**
 * Collect the text of a container, dropping heading paragraphs and footnote
 * markers. Paragraph boundaries are preserved so chunk splitting stays readable.
 */
function extractBody(
  $: cheerio.CheerioAPI,
  $container: cheerio.Cheerio<Element>,
  skipClasses: string[]
): string {
  const parts: string[] = [];
  $container.find("p").each((_i, p) => {
    const $p = $(p);
    const cls = $p.attr("class") ?? "";
    if (skipClasses.some((c) => cls.includes(c))) return;
    // Footnote reference superscripts carry no legal text.
    const clone = $p.clone();
    clone.find("span.oj-super, span.oj-note-tag").remove();
    const t = normalizeText(clone.text());
    if (t.length > 0) parts.push(t);
  });
  return normalizeText(parts.join("\n"));
}

function pushSplit(
  chunks: ParsedChunk[],
  key: string | null,
  locator: string,
  body: string
): void {
  for (const piece of splitLongText(body, MAX_CHUNK_CHARS)) {
    chunks.push({ provision_key: key, locator, text_original: piece });
  }
}
