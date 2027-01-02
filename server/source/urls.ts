/**
 * Pure-JS resource URL resolution, MIME typing, UTF-8 decoding, and capture
 * findings.
 */
import { Option, Result } from "effect";
import { Mime } from "effect/http";
import type { StructuredFinding } from "../platform/refusals";
import {
  type CaptureFindingCode,
  GUARANTEES,
  type RegistryFindingOf,
  registryFinding,
  type RegistryFindingValues,
} from "./registry";
import {
  extractJsImportSpans,
  fileSpecifier,
  type ParseProgramResult,
  parseProgramResult,
  type ScriptUse,
} from "./scripts";

export const CAPTURED_KEEPS = GUARANTEES.captured;

export const MEDIA_DIR = "media";
export const MEDIA_DIGEST = 16;

export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  // A source a page cites: a paper, or any text. A saved web page is text too, since as
  // HTML it could still send its reader to its publisher from a file outside Leaf's
  // server, where no header holds it and its own policy can't stop a refresh.
  ".pdf": "application/pdf",
  ".txt": "text/plain",
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".html": "text/html",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".md": "text/markdown",
  // Source text here; the tables below know the ending as MPEG video.
  ".ts": "text/plain",
  ".mts": "text/plain",
  ...MEDIA_TYPES,
};

export const JAVASCRIPT_SUFFIXES: ReadonlySet<string> = new Set([".js", ".mjs"]);

/** A media file's name (`serving/media.ts`, `mediaName`). */
const MEDIA_NAME_PATTERN = `[a-f0-9]{${MEDIA_DIGEST}}(?:\\.\\d+x\\d+)?(?:${Object.keys(
  MEDIA_TYPES,
)
  .map((ext) => RegExp.escape(ext))
  .join("|")})`;

export const SERVED_MEDIA_RE = new RegExp(`^/${MEDIA_DIR}/${MEDIA_NAME_PATTERN}$`);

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

/** The type Leaf's own table gives a file, which decides what capture and delivery read. */
export const leafType = (logicalPath: string): string | undefined =>
  CONTENT_TYPES[posixExtname(logicalPath).toLowerCase()];

/** The type a file is served with, by its ending: raw bytes where no table knows it. */
export const resourceType = (logicalPath: string): string =>
  leafType(logicalPath) ??
  Option.getOrElse(Mime.getType(`/${logicalPath}`), () =>
    Bun.file(logicalPath).type.replace(/;.*/, ""),
  );

export const captureFinding = <C extends CaptureFindingCode>(
  code: C,
  values: RegistryFindingValues[C],
): RegistryFindingOf<C> => registryFinding(code, values);

/**
 * Percent-decode UTF-8 byte runs in `value`, leaving invalid `%` sequences
 * literal without throwing.
 */
export const safeUnquote = (value: string): string =>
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
export const posixNormPath = (input: string): string => {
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

export const quotePath = (logicalPath: string): string =>
  logicalPath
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
    url = new URL(specifier, base + quotePath(importer));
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
): Result.Result<string | null, StructuredFinding> =>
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
): Result.Result<string | null, StructuredFinding> => {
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

/** One import of a page's script: the module it names here, or null for a package's name,
 *  which the page serves nothing by, the names it takes, or null for a dynamic one, and
 *  whether it asks for JSON. */
interface AuthoredImport {
  readonly specifier: string;
  readonly target: string | null;
  readonly names: ReadonlyArray<string> | null;
  readonly json: boolean;
}

/** An authored JavaScript file or inline script, as read. */
export interface ReadScript {
  readonly file: string;
  readonly source: string;
  readonly parsed: ParseProgramResult;
  readonly imports: ReadonlyArray<AuthoredImport>;
}

/** Read an authored JavaScript file or inline script, resolving each literal import but
 *  another server's. Null where it is no UTF-8. */
export const readScript = (
  data: Uint8Array,
  file: string,
  publicModules: ReadonlySet<string>,
  use?: ScriptUse,
): {
  readonly script: ReadScript | null;
  readonly findings: ReadonlyArray<StructuredFinding>;
} => {
  const decoded = decodeUtf8Strict(data);
  if (Result.isFailure(decoded)) {
    return { script: null, findings: [captureFinding("script-not-utf8", { file })] };
  }
  const source = decoded.success;
  const parsed = parseProgramResult(source, use);
  const findings: Array<StructuredFinding> = [];
  const imports: Array<AuthoredImport> = [];
  for (const [start, end, names, json] of extractJsImportSpans(source, parsed)) {
    const raw = source.slice(start + 1, end - 1);
    const specifier = fileSpecifier(raw);
    if (specifier === null) {
      // The browser reads an escaped name or a `data:` module.
      if (!/^data:|\\/i.test(raw))
        imports.push({ specifier: raw, target: null, names, json });
      continue;
    }
    const resolved = resolveDependency(specifier, file, publicModules, {
      module: true,
    });
    if (Result.isFailure(resolved)) findings.push(resolved.failure);
    else if (resolved.success !== null)
      imports.push({ specifier, target: resolved.success, names, json });
  }
  return { script: { file, source, parsed, imports }, findings };
};
