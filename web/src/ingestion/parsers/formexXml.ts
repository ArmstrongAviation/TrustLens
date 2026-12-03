/**
 * Formex XML parser (EU AI Act annexes, L_202401689EN.*.fmx.xml).
 *
 * Formex is the EU's publication format. Each file holds one ANNEX (or ACT)
 * instance with a bibliographic header and a CONTENTS tree:
 *   <ANNEX><BIB.INSTANCE>…</BIB.INSTANCE>
 *     <TITLE><TI><P>ANNEX I</P></TI><STI><P>List of …</P></STI></TITLE>
 *     <CONTENTS><GR.SEQ LEVEL="1"><TITLE>…</TITLE>
 *       <NP><NO.P>1.</NO.P><TXT>…</TXT></NP>
 *
 * The toc and doc files are PROVENANCE_ONLY (policy.ts): a table of contents and a
 * document-level wrapper, neither of which is legal text. They never reach here.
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

const PARSER_NAME = "formexXml";

export function parseFormexXml(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const xml = buf.toString("utf8");
  const $ = cheerio.load(xml, { xmlMode: true });
  const warnings: string[] = [];

  // Document title: "ANNEX I" plus its subtitle.
  const ti = flattenText($("TITLE > TI").first().text());
  const sti = flattenText($("TITLE > STI").first().text());
  const docTitle = [ti, sti].filter(Boolean).join(" — ") || ctx.title || null;

  // Annex number drives the provision key: "ANNEX I" → anx-i.
  const annexKey = ti ? provisionKey(ti) : null;

  const chunks: ParsedChunk[] = [];

  // ── ACT instance (the main regulation body) ──────────────────────────────
  // The ACT file has no <CONTENTS>: articles live under <ENACTING.TERMS> and
  // recitals under <GR.CONSID>. Handle it first and return.
  if ($("ACT").length > 0 && $("CONTENTS").length === 0) {
    return parseActInstance($, ctx, warnings);
  }

  // Each GR.SEQ is a titled group (e.g. "Section A. List of …").
  const groups = $("CONTENTS > GR.SEQ");
  if (groups.length > 0) {
    groups.each((gi, g) => {
      const $g = $(g);
      const gTitle = flattenText($g.find("> TITLE").first().text());
      const body = collectNumberedParagraphs($, $g);
      if (body.length < MIN_CHUNK_CHARS) return;
      const locator = [ti, gTitle].filter(Boolean).join(" — ") || `Group ${gi + 1}`;
      pushSplit(chunks, annexKey, locator, body);
    });
  }

  // Paragraphs that sit directly under CONTENTS without a GR.SEQ wrapper.
  const direct = collectNumberedParagraphs($, $("CONTENTS").first(), true);
  if (direct.length >= MIN_CHUNK_CHARS) {
    pushSplit(chunks, annexKey, ti || "Contents", direct);
  }

  if (chunks.length === 0) {
    // Last resort: the whole CONTENTS as one block.
    const all = normalizeText($("CONTENTS").first().text());
    if (all.length >= MIN_CHUNK_CHARS) {
      warnings.push("No NP/GR.SEQ structure matched — indexed CONTENTS as one block");
      pushSplit(chunks, annexKey, ti || "Contents", all);
    } else {
      warnings.push("No indexable text found in Formex CONTENTS");
    }
  }

  return {
    rel_path: ctx.rel_path,
    title: docTitle,
    manifestation_label: "fmx",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}

/**
 * Parse an ACT instance: the regulation's own articles and recitals.
 *
 *   <GR.CONSID><CONSID><NP><NO.P>(1)</NO.P><TXT>…</TXT></NP></CONSID>
 *   <ENACTING.TERMS><ARTICLE IDENTIFIER="001"><TI.ART>Article 1</TI.ART>
 *     <STI.ART><P>Subject matter</P></STI.ART>
 *     <PARAG IDENTIFIER="001.001"><NO.PARAG>1.</NO.PARAG><ALINEA>…</ALINEA>
 */
function parseActInstance(
  $: cheerio.CheerioAPI,
  ctx: ParserContext,
  warnings: string[]
): ParsedDoc {
  const chunks: ParsedChunk[] = [];

  const docTitle =
    flattenText($("TITLE").first().find("TI, P").first().text()) || ctx.title || null;

  // ── Articles ──────────────────────────────────────────────────────────────
  let articleCount = 0;
  $("ARTICLE").each((_i, el) => {
    const $a = $(el);
    const heading = flattenText($a.find("> TI\\.ART").first().text());
    if (!heading) return;
    const subtitle = flattenText($a.find("> STI\\.ART").first().text());
    const locator = subtitle ? `${heading} — ${subtitle}` : heading;

    // Body: numbered paragraphs, then anything else that carries text.
    const parts: string[] = [];
    const parags = $a.find("> PARAG");
    if (parags.length > 0) {
      parags.each((_j, pg) => {
        const $pg = $(pg);
        const no = flattenText($pg.find("> NO\\.PARAG").first().text());
        const body = normalizeText(
          $pg
            .find("ALINEA, P, TXT")
            .map((_k, n) => normalizeText($(n).text()))
            .get()
            .join("\n")
        );
        if (body.length === 0) return;
        parts.push(no ? `${no} ${body}` : body);
      });
    } else {
      const body = normalizeText(
        $a
          .find("ALINEA, P, TXT")
          .map((_k, n) => normalizeText($(n).text()))
          .get()
          .join("\n")
      );
      if (body.length > 0) parts.push(body);
    }

    const text = normalizeText(parts.join("\n"));
    if (text.length < MIN_CHUNK_CHARS) return;
    articleCount++;
    pushSplit(chunks, provisionKey(heading), locator, text);
  });

  // ── Recitals ──────────────────────────────────────────────────────────────
  let recitalCount = 0;
  $("GR\\.CONSID > CONSID, CONSID").each((_i, el) => {
    const $c = $(el);
    const no = flattenText($c.find("NO\\.P").first().text()).replace(/[()]/g, "");
    const text = normalizeText($c.find("TXT").map((_j, n) => normalizeText($(n).text())).get().join("\n"));
    if (text.length < MIN_CHUNK_CHARS) return;
    recitalCount++;
    pushSplit(
      chunks,
      no ? `rct-${no}` : null,
      no ? `Recital (${no})` : "Recital",
      text
    );
  });

  if (articleCount === 0 && recitalCount === 0) {
    warnings.push("ACT instance yielded no articles or recitals");
  } else {
    warnings.push(
      `Formex ACT: extracted ${articleCount} article(s), ${recitalCount} recital(s)`
    );
  }

  return {
    rel_path: ctx.rel_path,
    title: docTitle,
    manifestation_label: "fmx",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}

/**
 * Join <NP> items as "1. text" lines, plus any bare <P>/<TXT> content.
 * When directOnly is true, skip items nested inside a GR.SEQ (already handled).
 */
function collectNumberedParagraphs(
  $: cheerio.CheerioAPI,
  $scope: cheerio.Cheerio<Element>,
  directOnly = false
): string {
  const parts: string[] = [];

  $scope.find("NP").each((_i, np) => {
    const $np = $(np);
    if (directOnly && $np.parents("GR.SEQ").length > 0) return;
    const no = flattenText($np.find("> NO\\.P").first().text());
    const txt = normalizeText($np.find("> TXT").text());
    if (txt.length === 0) return;
    parts.push(no ? `${no} ${txt}` : txt);
  });

  // Paragraphs outside the NP structure (e.g. introductory sentences).
  $scope.find("> P, > TXT").each((_i, p) => {
    const t = normalizeText($(p).text());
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
