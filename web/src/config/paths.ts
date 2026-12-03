/**
 * Safe path resolution for DATA_ROOT and local storage directories.
 * Prevents directory traversal, enforces NFC normalization, and works on Windows and POSIX.
 */

import path from "path";
import fs from "fs";
import os from "os";

/** The project root — always process.cwd() so scripts and route handlers agree. */
export const WEB_ROOT: string = process.cwd();

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Normalise a path to POSIX separators and NFC Unicode. */
function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").normalize("NFC");
}

/** On win32 compare paths case-insensitively; on POSIX case-sensitively. */
function pathsEqual(a: string, b: string): boolean {
  if (process.platform === "win32") {
    return a.toLowerCase() === b.toLowerCase();
  }
  return a === b;
}

/**
 * Check whether `child` is inside `parent` (or equal to it).
 * Both paths must already be absolute realpaths.
 */
function isInsideOrEqual(child: string, parent: string): boolean {
  const nc = normalizePath(child);
  const np = normalizePath(parent);
  if (pathsEqual(nc, np)) return true;
  const sep = "/";
  return nc.startsWith(np.endsWith(sep) ? np : np + sep);
}

/**
 * Resolve an absolute or relative path to an absolute path anchored at
 * `anchor` (default: WEB_ROOT). Normalises to NFC and POSIX separators.
 * Does NOT verify that the path exists.
 */
export function resolvePath(p: string, anchor: string = WEB_ROOT): string {
  const resolved = path.resolve(anchor, p);
  return normalizePath(resolved);
}

/**
 * Verify that `targetPath` is inside `rootPath`, protecting against symlink
 * traversal and `../` escapes. Returns the normalised absolute path if safe,
 * throws a detailed error if not.
 *
 * The path need not exist (we can't realpath a missing file), so we resolve
 * it syntactically. The root must exist.
 */
export function assertContained(targetPath: string, rootPath: string): string {
  const normRoot = normalizePath(path.resolve(rootPath));
  const normTarget = normalizePath(path.resolve(rootPath, targetPath));

  if (!isInsideOrEqual(normTarget, normRoot)) {
    throw new Error(
      `Path traversal detected: "${normTarget}" is outside root "${normRoot}"`
    );
  }

  // If the target exists, also check the realpath for symlink escapes.
  try {
    const realTarget = normalizePath(fs.realpathSync(normTarget));
    const realRoot = normalizePath(fs.realpathSync(normRoot));
    if (!isInsideOrEqual(realTarget, realRoot)) {
      throw new Error(
        `Symlink escape detected: "${realTarget}" resolves outside root "${realRoot}"`
      );
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    // File does not exist yet — syntactic check is sufficient.
  }

  return normTarget;
}

/** Resolve DATA_ROOT to an absolute path from process.env. Never hard-coded. */
export function resolveDataRoot(): string {
  const raw = process.env["DATA_ROOT"] ?? "../upload_datasest";
  const resolved = resolvePath(raw);
  // DATA_ROOT itself is allowed to be outside WEB_ROOT (it's the sibling dataset dir).
  return resolved;
}

/** Build a safe path inside DATA_ROOT from a relative dataset path.
 *  Throws if the result would escape DATA_ROOT. */
export function dataPath(relPath: string): string {
  const root = resolveDataRoot();
  // Use assertContained with root as anchor; relPath is relative to root.
  return assertContained(relPath, root);
}

/** Resolve a local storage directory (always inside WEB_ROOT). */
export function resolveLocalDir(envVar: string, fallback: string): string {
  const raw = process.env[envVar] ?? fallback;
  const resolved = resolvePath(raw);
  // These dirs must be inside WEB_ROOT (or equal to it).
  if (!isInsideOrEqual(resolved, normalizePath(path.resolve(/*turbopackIgnore: true*/ WEB_ROOT)))) {
    throw new Error(
      `${envVar}="${resolved}" must be inside the project directory "${WEB_ROOT}"`
    );
  }
  return resolved;
}

export function resolveRetrievalDataDir(): string {
  return resolveLocalDir("RETRIEVAL_DATA_DIR", "./.data/retrieval");
}

export function resolveSemanticModelCacheDir(): string {
  return resolveLocalDir("SEMANTIC_MODEL_CACHE_DIR", "./.cache/models/semantic");
}

/** Convert a Windows or POSIX absolute path to a dataset-relative POSIX path.
 *  Returns null if the path is not inside DATA_ROOT. */
export function toDataRelPath(absPath: string): string | null {
  const root = normalizePath(path.resolve(resolveDataRoot()));
  const norm = normalizePath(path.resolve(absPath));
  if (!isInsideOrEqual(norm, root)) return null;
  const rel = path.posix.relative(root.replace(/\\/g, "/"), norm.replace(/\\/g, "/"));
  return rel;
}

/** Expand a data-relative path that may use backslashes into a POSIX-relative path. */
export function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, "/").normalize("NFC");
}
