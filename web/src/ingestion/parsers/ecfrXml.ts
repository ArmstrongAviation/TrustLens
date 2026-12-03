/**
 * eCFR XML parser (16 CFR Part 465).
 *
 * This is the ONLY indexed manifestation of 16 CFR Part 465. The sibling
 * ecfr_16_cfr_part_465.html is a Federal Register access page carrying no legal
 * text; policy.ts classifies it PROVENANCE_ONLY and source_manifestations.csv
 * records it as retrieval_role=excluded_access_page.
 *
 * Structure:
 *   <DIV5 N="465" TYPE="PART"><HEAD>PART 465—…</HEAD>
 *     <AUTH>…</AUTH> <SOURCE>…</SOURCE>
 *     <DIV8 N="465.1" TYPE="SECTION"><HEAD>§ 465.1 Definitions.</HEAD><P>…</P>
 *
 * Reserved sections (<HEAD>§ 465.3 [Reserved]</HEAD> with no body) produce no
 * chunk — there is nothing to retrieve.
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
  flattenText,
  normalizeText,
  splitLongText,
} from "./text";

const PARSER_NAME = "ecfrXml";

export function parseEcfrXml(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const xml = buf.toString("utf8");
  const $ = cheerio.load(xml, { xmlMode: true });
  const warnings: string[] = [];

  const partHead = flattenText($("DIV5 > HEAD").first().text());
  const title = partHead || ctx.title || null;

  const chunks: ParsedChunk[] = [];
  let reserved = 0;

  // Match DIV8 generally rather than DIV8[TYPE='SECTION']: eCFR normally sets
  // TYPE="SECTION", but a DIV8 with the attribute absent is still a section. Only a
  // DIV8 that declares some *other* type is skipped.
  $("DIV8").each((_i, el) => {
    const $sec = $(el);
    const declaredType = $sec.attr("TYPE");
    if (declaredType && declaredType.toUpperCase() !== "SECTION") return;

    const head = flattenText($sec.find("HEAD").first().text());
    const num = $sec.attr("N") ?? "";

    // § 465.3 [Reserved] — no retrievable text.
    if (/\[reserved\]/i.test(head)) {
      reserved++;
      return;
    }

    const body = collectParagraphs($, $sec);
    if (body.length < MIN_CHUNK_CHARS) {
      warnings.push(`Section ${num || head} has no body text — skipped`);
      return;
    }

    const key = num ? `sec-${num}` : provisionKey(head);
    const locator = head || `§ ${num}`;
    for (const piece of splitLongText(body, MAX_CHUNK_CHARS)) {
      chunks.push({ provision_key: key, locator, text_original: piece });
    }
  });

  // Authority and Source notes are part of the published rule's apparatus.
  const auth = flattenText($("DIV5 > AUTH").first().text());
  if (auth.length >= MIN_CHUNK_CHARS) {
    chunks.push({
      provision_key: "auth",
      locator: "Authority",
      text_original: auth,
    });
  }
  const source = flattenText($("DIV5 > SOURCE").first().text());
  if (source.length >= MIN_CHUNK_CHARS) {
    chunks.push({
      provision_key: "source-note",
      locator: "Source",
      text_original: source,
    });
  }

  if (chunks.length === 0) {
    warnings.push("No sections extracted — check DIV8 structure");
  }
  if (reserved > 0) {
    warnings.push(`Skipped ${reserved} [Reserved] section(s) — no text to index`);
  }

  return {
    rel_path: ctx.rel_path,
    title,
    manifestation_label: "xml",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}

/** Join <P> descendants, preserving paragraph breaks and inline emphasis text. */
function collectParagraphs(
  $: cheerio.CheerioAPI,
  $sec: cheerio.Cheerio<Element>
): string {
  const parts: string[] = [];
  $sec.find("P").each((_i, p) => {
    const t = normalizeText($(p).text());
    if (t.length > 0) parts.push(t);
  });
  return normalizeText(parts.join("\n"));
}
