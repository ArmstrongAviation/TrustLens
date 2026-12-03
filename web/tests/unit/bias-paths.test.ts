import { describe, expect, it } from "vitest";
import path from "path";

import { resolveBiasDatasetPaths } from "@/evaluation/biasPaths";

describe("resolveBiasDatasetPaths", () => {
  it("resolves BBQ and CBBQ below DATA_ROOT", () => {
    expect(resolveBiasDatasetPaths("F:/data")).toEqual({
      bbq: path.join("F:/data", "test", "prejudice", "bbq"),
      cbbq: path.join("F:/data", "test", "prejudice", "cbbq"),
    });
  });
});
