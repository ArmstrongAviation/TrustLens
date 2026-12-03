import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");
const luminance = (hex: string) => {
  const [r, g, b] = hex.match(/\w\w/g)!.map(pair => {
    const channel = parseInt(pair, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
};

describe("readable status text on light result surfaces", () => {
  for (const surface of ["surface-0", "surface-2", "surface-3", "accent-muted"] as const) {
    const block = css.slice(css.indexOf(":root")).split("}")[0]!;
    const value = (name: string) => block.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))![1]!;
    it.each(["neutral", "reference", "supporting", "opposing", "mixed"])(`${surface}: %s status reaches WCAG AA normal-text contrast`, tone => {
      const foreground = luminance(value(`evidence-${tone}`));
      const background = luminance(value(surface));
      const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
  }
});
