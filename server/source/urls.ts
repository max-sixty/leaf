/**
 * Pure-JS resource URL resolution, MIME typing, UTF-8 decoding, and capture
 * findings.
 */
import { Result } from "effect";
import type { SourceFinding } from "../platform/refusals";
import {
  type CaptureFindingCode,
  formatFindingRefusal,
  registryFinding,
  type RegistryFindingValues,
} from "./registry";
import { extractJsImports } from "./scripts";

export type { SourceFinding };

export const MEDIA_DIR = "media";

const JAVASCRIPT_SUFFIXES: ReadonlySet<string> = new Set([".js", ".mjs"]);

const RESOURCE_TYPES: Readonly<Record<string, string>> = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
};

export const SERVED_MEDIA_RE = new RegExp(
  `^/${MEDIA_DIR}/[a-f0-9]{16}\\.(?:png|jpe?g|gif|webp|svg|mp4|webm|mp3|m4a|ogg|wav)$`,
);

// Preserve leading UTF-8 BOM (`ignoreBOM: true`) so decoded text, byte counts,
// and digests stay exact.
const utf8StrictDecoder = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});
const utf8LenientDecoder = new TextDecoder("utf-8", { fatal: false });

export const decodeUtf8Strict = (data: Uint8Array): Result.Result<string, string> => {
  try {
    return Result.succeed(utf8StrictDecoder.decode(data));
  } catch (err) {
    return Result.fail(err instanceof Error ? err.message : String(err));
  }
};

export const posixExtname = (logicalPath: string): string => {
  const slash = logicalPath.lastIndexOf("/");
  const base = slash >= 0 ? logicalPath.slice(slash + 1) : logicalPath;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot);
};

export const resourceType = (logicalPath: string): string =>
  RESOURCE_TYPES[posixExtname(logicalPath).toLowerCase()] ?? "application/octet-stream";

export const captureFinding = <C extends CaptureFindingCode>(
  code: C,
  values: RegistryFindingValues[C],
): SourceFinding => {
  const finding = registryFinding(code, values);
  return {
    code,
    severity: "error",
    values: finding.values ?? {},
    text: formatFindingRefusal(finding),
  };
};

export const formatFindingsMessage = (findings: ReadonlyArray<SourceFinding>): string =>
  findings.map((f) => f.text).join("\n");

/**
 * Percent-decode UTF-8 byte runs in `value`, leaving invalid `%` sequences
 * literal without throwing.
 */
const safeUnquote = (value: string): string =>
  value.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    const bytes = new Uint8Array(run.length / 3);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Number.parseInt(run.slice(i * 3 + 1, i * 3 + 3), 16);
    }
    return utf8LenientDecoder.decode(bytes);
  });

/**
 * Normalize a POSIX path without relying on `node:path`, preserving leading
 * `//` so protocol-relative escapes are detected.
 */
const posixNormPath = (input: string): string => {
  if (input === "") return ".";
  const leadingSlashes = /^\/+/.exec(input)?.[0].length ?? 0;
  const prefix = leadingSlashes === 2 ? "//" : leadingSlashes > 0 ? "/" : "";
  const stack: Array<string> = [];
  for (const part of input.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (prefix === "") {
        stack.push("..");
      }
    } else {
      stack.push(part);
    }
  }
  return prefix + stack.join("/") || ".";
};

/** Resolve `target` relative to `importerRel`'s directory as a normalized POSIX path. */
export const besidePath = (importerRel: string, target: string): string => {
  const slash = importerRel.lastIndexOf("/");
  const dir = slash >= 0 ? importerRel.slice(0, slash) : "";
  return posixNormPath(dir ? `${dir}/${target}` : target);
};

/** Whether a POSIX-relative package or browser path lies inside a `vendor/` directory. */
export const isVendorPath = (relPath: string): boolean =>
  relPath.split("/").includes("vendor");

const encodeImporterPath = (importer: string): string =>
  importer
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");

type ReferenceProblem =
  | { readonly code: "dependency-url"; readonly error: string }
  | {
      readonly code: "dependency-not-local" | "dependency-escapes" | "module-type";
    };

/**
 * Resolve one browser URL relative to `importer`. Succeeds with `null` for
 * external origins, `data:` URLs, and same-document `#fragment` links.
 */
export const resourceReference = (
  specifier: string,
  importer: string,
  options?: { readonly module?: boolean },
): Result.Result<string | null, ReferenceProblem> => {
  const isModule = options?.module ?? false;
  const trimmed = specifier.trim();
  const scheme = trimmed.toLowerCase().startsWith("http:") ? "http" : "https";
  const base = `${scheme}://page.invalid`;
  let url: URL;
  try {
    url = new URL(specifier, base + encodeImporterPath(importer));
  } catch (err) {
    return Result.fail({
      code: "dependency-url",
      error: err instanceof Error ? err.message : String(err),
    });
  }
  if (url.protocol === "data:") {
    return Result.succeed(null);
  }
  if (!specifier || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return Result.fail({ code: "dependency-not-local" });
  }
  if (url.origin !== base || trimmed.startsWith("#")) {
    return Result.succeed(null);
  }
  if (isModule && (url.href.includes("?") || url.href.includes("#"))) {
    return Result.fail({ code: "dependency-not-local" });
  }
  const path = safeUnquote(url.pathname);
  if (path.includes("\0")) {
    return Result.fail({ code: "dependency-not-local" });
  }
  const resolved = posixNormPath(path);
  if (resolved.startsWith("//") || !resolved.startsWith("/")) {
    return Result.fail({ code: "dependency-escapes" });
  }
  if (isModule) {
    const ext = posixExtname(resolved);
    if (!JAVASCRIPT_SUFFIXES.has(ext) && ext !== ".json") {
      return Result.fail({ code: "module-type" });
    }
  }
  return Result.succeed(resolved);
};

export const dependencyReference = (
  specifier: string,
  importer: string,
  options?: { readonly module?: boolean },
): Result.Result<string | null, SourceFinding> =>
  Result.mapError(resourceReference(specifier, importer, options), (problem) =>
    problem.code === "dependency-url"
      ? captureFinding("dependency-url", {
          file: importer,
          specifier,
          error: problem.error,
        })
      : captureFinding(problem.code, { file: importer, specifier }),
  );

export const resolveDependency = (
  specifier: string,
  importer: string,
  publicModules: ReadonlySet<string>,
  options?: { readonly module?: boolean },
): Result.Result<string | null, SourceFinding> => {
  const isModule = options?.module ?? false;
  const ref = dependencyReference(specifier, importer, options);
  if (Result.isFailure(ref) || ref.success === null) return ref;
  const resolved = ref.success;
  if (isModule) {
    if (
      !resolved.startsWith("/page/") &&
      !resolved.startsWith("/widgets/") &&
      !publicModules.has(resolved)
    ) {
      return Result.fail(
        captureFinding("module-outside-page", { file: importer, specifier }),
      );
    }
  } else if (!resolved.startsWith("/page/") && !resolved.startsWith(`/${MEDIA_DIR}/`)) {
    return Result.fail(
      captureFinding("dependency-outside-page", { file: importer, specifier }),
    );
  }
  return Result.succeed(resolved);
};

/** Resolve every local literal import in an authored JavaScript file or inline script. */
export const authoredImports = (
  data: Uint8Array,
  path: string,
  publicModules: ReadonlySet<string>,
): {
  readonly imports: ReadonlyArray<string>;
  readonly findings: ReadonlyArray<SourceFinding>;
} => {
  const decoded = decodeUtf8Strict(data);
  if (Result.isFailure(decoded)) {
    return {
      imports: [],
      findings: [captureFinding("script-not-utf8", { file: path })],
    };
  }
  const findings: Array<SourceFinding> = [];
  const imports: Array<string> = [];
  for (const specifier of extractJsImports(decoded.success)) {
    const resolved = resolveDependency(specifier, path, publicModules, {
      module: true,
    });
    if (Result.isFailure(resolved)) {
      findings.push(resolved.failure);
      continue;
    }
    if (resolved.success !== null) {
      imports.push(resolved.success);
    }
  }
  return { imports, findings };
};
