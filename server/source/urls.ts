/**
 * Pure-JS resource URL resolution, MIME typing, UTF-8 decoding, and capture
 * findings (`src/leaf/source/resource_urls.py`,
 * `src/leaf/source/capture_refusals.py`,
 * `src/leaf/source/revision_artifact.py:resource_type`).
 */
import { Result } from "effect";
import { extractJsImports } from "./scripts";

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
// and digests match Python's `bytes.decode("utf-8")`.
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

export interface SourceFinding {
  readonly code: string;
  readonly severity: "error" | "advice";
  readonly values: Readonly<Record<string, unknown>>;
  readonly text: string;
}

const IMPORT_BY_URL =
  "import a file under page/ by its path, or a package by its full http(s) URL (such as https://esm.sh/NAME)";
const MOVE_UNDER_PAGE =
  "move the file into page/ beside index.html and name it by that path, such as page/style.css or page/app.js";

const CAPTURED_KEEPS =
  "each revision draws every file it names, the same wherever it is shown";
const CONFINED_KEEPS = "no file from outside the page enters a revision or its export";
const SHOWS_KEEPS = "the user sees what the agent wrote";

const captureWhere = (values: Readonly<Record<string, unknown>>): string => {
  const file = typeof values.file === "string" ? `${values.file}: ` : "";
  const spec =
    typeof values.specifier === "string" ? `${JSON.stringify(values.specifier)}: ` : "";
  return file + spec;
};

export const captureFinding = (
  code: string,
  file?: string,
  specifier?: string,
  extra?: Readonly<Record<string, unknown>>,
): SourceFinding => {
  const values: Record<string, unknown> = { ...(extra ?? {}) };
  if (file !== undefined) values.file = file;
  if (specifier !== undefined) values.specifier = specifier;

  const where = captureWhere(values);
  let body: string;
  let keeps = CAPTURED_KEEPS;

  switch (code) {
    case "dependency-url":
      body = `${where}invalid dependency URL: ${String(values.error ?? "")}`;
      break;
    case "dependency-not-local":
      body = `${where}dependency must be a local URL (module URLs have no query or fragment), or an http(s) URL`;
      break;
    case "dependency-escapes":
      body = `${where}dependency escapes the page`;
      keeps = CONFINED_KEEPS;
      break;
    case "dependency-outside-page":
      body = `${where}a page's own files (stylesheets, scripts, images, data) live under page/ or media/; ${MOVE_UNDER_PAGE}`;
      break;
    case "dependency-symlink":
      body = `${where}dependency escapes its source directory through a symlink`;
      keeps = CONFINED_KEEPS;
      break;
    case "dependency-unreadable":
      body = `${where}cannot capture dependency: ${String(values.error ?? "")}`;
      break;
    case "module-not-local":
      body = `${where}a bare module name has no import map to resolve it; ${IMPORT_BY_URL}`;
      break;
    case "module-type":
      body = `${where}a module dependency must be JavaScript or JSON`;
      break;
    case "module-outside-page":
      body = `${where}a module the page imports is a public entry point such as /runtime/widget-api.js, a declared layer widget module under /widgets/, an http(s) URL, or the page's own file under page/; ${MOVE_UNDER_PAGE}`;
      break;
    case "script-not-utf8":
      body = `${where}JavaScript is not UTF-8`;
      break;
    case "stylesheet-type":
      body = `${where}a stylesheet dependency must have CSS MIME type`;
      break;
    case "css-not-utf8":
      body = `${where}CSS is not UTF-8`;
      break;
    case "unserved-media":
      body = `${String(values.ref ?? "")} isn't a name \`leaf page media\` gives, so the page never serves it`;
      keeps = SHOWS_KEEPS;
      break;
    case "missing-media":
      body = `${String(values.ref ?? "")} isn't in the page directory; \`leaf page media\` puts it there`;
      keeps = SHOWS_KEEPS;
      break;
    default:
      body = `${where}${code}`;
      break;
  }

  return {
    code,
    severity: "error",
    values,
    text: `${body} (refused so that ${keeps})`,
  };
};

export const formatFindingsMessage = (findings: ReadonlyArray<SourceFinding>): string =>
  findings.map((f) => f.text).join("\n");

/** Structured finding payload for `RefusedError.findings` (`Finding.json(text=False)`). */
export const findingJson = (finding: SourceFinding) => ({
  code: finding.code,
  severity: finding.severity,
  ...(Object.keys(finding.values).length > 0 ? { values: finding.values } : {}),
});

/**
 * Percent-decode UTF-8 byte runs in `value`, leaving invalid `%` sequences
 * literal (matching Python's `urllib.parse.unquote` without throwing).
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
 * Normalize a POSIX path without relying on `node:path` (`posixpath.normpath`),
 * preserving leading `//` exactly as Python's `posixpath.normpath` does so
 * protocol-relative escapes are detected.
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

const encodeImporterPath = (importer: string): string =>
  importer
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");

interface ReferenceProblem {
  readonly code: string;
  readonly error?: string | undefined;
}

/**
 * Resolve one browser URL relative to `importer` (`resource_urls.resource_reference`).
 * Succeeds with `null` for external origins, `data:` URLs, and same-document
 * `#fragment` links.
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
    captureFinding(
      problem.code,
      importer,
      specifier,
      problem.error !== undefined ? { error: problem.error } : undefined,
    ),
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
      return Result.fail(captureFinding("module-outside-page", importer, specifier));
    }
  } else if (!resolved.startsWith("/page/") && !resolved.startsWith(`/${MEDIA_DIR}/`)) {
    return Result.fail(captureFinding("dependency-outside-page", importer, specifier));
  }
  return Result.succeed(resolved);
};

const refuseBareImport = (
  specifier: string,
  importer: string,
): SourceFinding | undefined => {
  if (
    !specifier.startsWith("/") &&
    !specifier.startsWith("./") &&
    !specifier.startsWith("../") &&
    URL.parse(specifier) === null
  ) {
    return captureFinding("module-not-local", importer, specifier);
  }
  return undefined;
};

/**
 * Resolve every local literal import in an authored JavaScript file or inline
 * script (`resource_urls.authored_imports`).
 */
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
      findings: [captureFinding("script-not-utf8", path)],
    };
  }
  const findings: Array<SourceFinding> = [];
  const imports: Array<string> = [];
  for (const specifier of extractJsImports(decoded.success)) {
    const bare = refuseBareImport(specifier, path);
    if (bare !== undefined) {
      findings.push(bare);
      continue;
    }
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
