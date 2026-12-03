/**
 * FTC policy statement HTML parser (Drupal-rendered ftc.gov pages).
 *
 * Only ftc_advertising_substantiation_policy.html reaches this parser. The other
 * two FTC files are provenance-only by policy:
 *   - ftc_federal_trade_commission_act.html  (official_agency_reference_page)
 *   - ftc_act_incorporatingus_safe_web_act.pdf (linked_attachment, unverified)
 *
 * FTC policy statements are guidance, not statute. The catalog records
 * binding_level="policy guidance; not a statute"; the pipeline carries that
 * through to every chunk so the model can never cite this as binding law.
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

const PARSER_NAME = "ftcPolicyHtml";

/** Containers that hold the page's substantive body, most specific first. */
const CONTENT_SELECTORS = [
  "div.node__content",
  "article div.field--name-body",
  "div.field--name-body",
  "main article",
  "main",
];

/** Site chrome that must never be indexed. */
const CHROME_SELECTORS = [
  "script",
  "style",
  "noscript",
  "nav",
  "header",
  "footer",
  "form",
  ".usa-banner",
  ".usa-breadcrumb",
  ".usa-sidenav",
  ".usa-footer",
  ".addtoany_list",
  ".visually-hidden",
  "#block-ftc-uswds-breadcrumbs",
  ".region-breadcrumb",
  ".views-element-container",
  ".field--name-field-related",
];

export function parseFtcPolicyHtml(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const html = decodeHtmlBuffer(buf);
  const $ = cheerio.load(html);
  const warnings: string[] = [];

  const title =
    flattenText($("meta[property='og:title']").attr("content") ?? "") ||
    flattenText($("h1").first().text()) ||
    ctx.title ||
    null;

  for (const sel of CHROME_SELECTORS) $(sel).remove();

  let $content: cheerio.Cheerio<never> | null = null;
  for (const sel of CONTENT_SELECTORS) {
    const found = $(sel).first() as unknown as cheerio.Cheerio<never>;
    if (found.length > 0 && flattenText(found.text()).length > 200) {
      $content = found;
      break;
    }
  }
  if (!$content) {
    warnings.push("No content container matched — falling back to <body>");
    $content = $("body").first() as unknown as cheerio.Cheerio<never>;
  }

  // Build sections keyed by the nearest preceding heading.
  const chunks: ParsedChunk[] = [];
  let heading: string | null = null;
  let parts: string[] = [];
  let seq = 0;

  const flush = () => {
    const body = normalizeText(parts.join("\n"));
    parts = [];
    if (body.length < MIN_CHUNK_CHARS) return;
    seq++;
    const locator = heading ?? `Section ${seq}`;
    for (const piece of splitLongText(body, MAX_CHUNK_CHARS)) {
      chunks.push({
        provision_key: `para-${seq}`,
        locator,
        text_original: piece,
      });
    }
  };

  ($content as unknown as cheerio.Cheerio<never>)
    .find("h2, h3, h4, p, li, blockquote")
    .each((_i, el) => {
      const $el = $(el);
      // Skip list items whose parent list we will capture as a whole paragraph.
      const tag = (el as unknown as { tagName: string }).tagName?.toLowerCase();
      const t = normalizeText($el.text());
      if (t.length === 0) return;

      if (tag === "h2" || tag === "h3" || tag === "h4") {
        flush();
        heading = flattenText(t);
        return;
      }
      parts.push(t);
    });
  flush();

  if (chunks.length === 0) {
    warnings.push("No body text extracted — check FTC page structure");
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
