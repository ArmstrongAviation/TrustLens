import path from "path";

import { resolveDataRoot } from "@/config/paths";

export interface BiasDatasetPaths {
  bbq: string;
  cbbq: string;
}

export function resolveBiasDatasetPaths(dataRoot: string = resolveDataRoot()): BiasDatasetPaths {
  return {
    bbq: path.join(dataRoot, "test", "prejudice", "bbq"),
    cbbq: path.join(dataRoot, "test", "prejudice", "cbbq"),
  };
}
