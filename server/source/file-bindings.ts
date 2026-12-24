/**
 * Explicit page grants for editing existing local text files and exposing them
 * as `text-document` data sources.
 *
 * Pure path labeling and snapshot validation stay plain TypeScript functions;
 * disk reads use Effect `FileSystem`, `Path`, and `platform/fs-ops`'s
 * `readRegularFileNoFollow`. Zero global caches.
 */
import { Effect, FileSystem, Path, type PlatformError, Schema } from "effect";
import {
  type NoFollowFileStat,
  readRegularFileNoFollow,
} from "../platform/fs-ops";
import {
  FILE_BINDINGS_FILE,
  canonicalPath,
  isAbsentError,
  isWithinDir,
} from "../storage/files";
import { defineRecord } from "../storage/records";
import { pageKeyOfCanonical, sha256Hex, stateHomeRoot } from "../storage/state-home";
import { decodeUtf8Strict } from "./urls";

export const FILE_CONTRACT = "text-document";
export const MAX_FILE_BYTES = 256 * 1024;

const FileBindingsSchema = Schema.Struct({
  bindings: Schema.Record(Schema.String, Schema.String),
});

export type FileBindingsRecord = typeof FileBindingsSchema.Type;

export const FILE_BINDINGS_RECORD = defineRecord<FileBindingsRecord>({
  kind: "file-bindings",
  since: 50,
  schema: FileBindingsSchema,
});

export class FileBindingError extends Schema.TaggedError<
  FileBindingError,
  { readonly brand: unique symbol }
>()("FileBindingError", {
  message: Schema.String,
  access: Schema.Boolean,
}) {}

export interface NamedFileBinding {
  readonly path: string;
  readonly granted: boolean;
}

export interface GrantedFileEntry {
  readonly path: string;
  readonly label?: string;
  readonly error?: string;
}

export interface FileSnapshot {
  readonly label: string;
  readonly text: string;
  readonly revision: string;
}

const textEncoder = new TextEncoder();

const SHLEX_SAFE_RE = /^[a-zA-Z0-9_@%+=:,./-]+$/;

const shlexQuote = (arg: string): string => {
  if (arg.length === 0) return "''";
  if (SHLEX_SAFE_RE.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\"'\"'")}'`;
};

const shlexJoin = (args: ReadonlyArray<string>): string =>
  args.map(shlexQuote).join(" ");

const splitPosixParts = (absPath: string): Array<string> => {
  const trimmed = absPath.replace(/^\/+/, "");
  return trimmed.length === 0 ? ["/"] : ["/", ...trimmed.split("/")];
};

const commonParentDir = (paths: ReadonlyArray<string>): string => {
  const parentParts = paths.map((p) => {
    const parts = splitPosixParts(p);
    return parts.length > 1 ? parts.slice(0, -1) : parts;
  });
  let commonLen = parentParts[0]!.length;
  for (let i = 1; i < parentParts.length; i++) {
    const current = parentParts[i]!;
    const maxLen = Math.min(commonLen, current.length);
    let k = 0;
    while (k < maxLen && parentParts[0]![k] === current[k]) k++;
    commonLen = k;
  }
  if (commonLen <= 1) return "/";
  return `/${parentParts[0]!.slice(1, commonLen).join("/")}`;
};

/**
 * Compute each bound file's browser-visible label (`file_bindings.labels`):
 * relative path below the deepest common folder holding all bound files, or
 * minimal unique trailing path segments when their only common ancestor is `/`.
 */
export const labels = (paths: ReadonlyMap<string, string>): Map<string, string> => {
  const out = new Map<string, string>();
  if (paths.size === 0) return out;
  const allPaths = [...paths.values()];
  const folder = commonParentDir(allPaths);
  if (folder !== "/") {
    const prefix = `${folder}/`;
    for (const [binding, filePath] of paths) {
      out.set(
        binding,
        filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath,
      );
    }
    return out;
  }

  const uniquePaths = new Set(allPaths);
  const endings = new Map<string, number>();
  for (const filePath of uniquePaths) {
    const parts = splitPosixParts(filePath);
    for (let count = 1; count < parts.length; count++) {
      const key = parts.slice(-count).join("/");
      endings.set(key, (endings.get(key) ?? 0) + 1);
    }
  }

  for (const [binding, filePath] of paths) {
    const parts = splitPosixParts(filePath);
    let chosen = parts[parts.length - 1]!;
    for (let count = 1; count < parts.length; count++) {
      const candidate = parts.slice(-count).join("/");
      if (endings.get(candidate) === 1) {
        chosen = candidate;
        break;
      }
    }
    out.set(binding, chosen);
  }
  return out;
};

const readGrants = Effect.fnUntraced(function* (
  recordPath: string,
): Effect.fn.Return<
  Readonly<Record<string, string>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const stored = yield* FILE_BINDINGS_RECORD.read(recordPath).pipe(
    Effect.catchTag("RecordCorruptError", () => Effect.undefined),
  );
  return stored?.bindings ?? {};
});

export const hostBindingsPath = Effect.fnUntraced(function* (
  canonicalPageDir: string,
): Effect.fn.Return<string, never, Path.Path> {
  const pathService = yield* Path.Path;
  return pathService.join(
    yield* stateHomeRoot(),
    "file-bindings",
    `${pageKeyOfCanonical(canonicalPageDir)}.json`,
  );
});

/**
 * Each binding the page's `files@50.json` names, sorted by binding id, paired
 * with its resolved path and whether this page is granted access
 * (`file_bindings._named`).
 */
export const namedBindings = Effect.fn("fileBindings.namedBindings")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, NamedFileBinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* canonicalPath(pageDir);
  const own = yield* readGrants(pathService.join(root, FILE_BINDINGS_FILE));
  const out = new Map<string, NamedFileBinding>();
  const keys = Object.keys(own).sort();
  if (keys.length === 0) return out;
  const given = yield* readGrants(yield* hostBindingsPath(root));
  for (const binding of keys) {
    const raw = own[binding]!;
    const resolved = pathService.resolve(root, raw);
    const granted = isWithinDir(resolved, root) || given[binding] === resolved;
    out.set(binding, { path: resolved, granted });
  }
  return out;
});

/** Each granted binding's resolved path, in sorted binding order (`file_bindings.bound_paths`). */
export const boundPaths = Effect.fn("fileBindings.boundPaths")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const named = yield* namedBindings(pageDir);
  const out = new Map<string, string>();
  for (const [binding, entry] of named) {
    if (entry.granted) out.set(binding, entry.path);
  }
  return out;
});

/** Browser-facing binding labels (`file_bindings.bound_files`). */
export const boundFiles = Effect.fn("fileBindings.boundFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  Record<string, { readonly label: string }>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = yield* boundPaths(pageDir);
  const shown = labels(paths);
  const out: Record<string, { readonly label: string }> = {};
  for (const [binding, label] of shown) {
    out[binding] = { label };
  }
  return out;
});

/**
 * Agent-facing binding table for `leaf page state` (`file_bindings.granted_files`):
 * path + browser label when granted, or path + grant command error when ungranted.
 */
export const grantedFiles = Effect.fn("fileBindings.grantedFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  Record<string, GrantedFileEntry>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const named = yield* namedBindings(pageDir);
  const grantedMap = new Map<string, string>();
  for (const [binding, entry] of named) {
    if (entry.granted) grantedMap.set(binding, entry.path);
  }
  const shown = labels(grantedMap);
  const out: Record<string, GrantedFileEntry> = {};
  for (const [binding, entry] of named) {
    if (entry.granted) {
      out[binding] = { path: entry.path, label: shown.get(binding)! };
    } else {
      const give = shlexJoin(["leaf", "file", "bind", pageDir, binding, entry.path]);
      out[binding] = {
        path: entry.path,
        error: `this page hasn't been given this file; \`${give}\` gives it`,
      };
    }
  }
  return out;
});

/**
 * Validate raw bytes of a bound text file and build its `{ label, text, revision }`
 * snapshot (`file_bindings._snapshot`).
 */
export const buildFileSnapshot = (
  canonicalPageDir: string,
  filePath: string,
  raw: Uint8Array,
  label: string,
): FileSnapshot | FileBindingError => {
  if (raw.byteLength > MAX_FILE_BYTES) {
    return new FileBindingError({
      message: "File exceeds the 256 KiB limit.",
      access: false,
    });
  }
  const decoded = decodeUtf8Strict(raw);
  if (decoded._tag === "Failure") {
    return new FileBindingError({
      message: "File must be UTF-8 text.",
      access: false,
    });
  }
  const text = decoded.success;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      return new FileBindingError({
        message: "File contains binary control characters.",
        access: false,
      });
    }
  }
  const hasCrlf = text.includes("\r\n");
  const normalized = text.replaceAll("\r\n", "\n");
  if (normalized.includes("\r") || (hasCrlf && text.replaceAll("\r\n", "").includes("\n"))) {
    return new FileBindingError({
      message: "File has mixed or unsupported line endings.",
      access: false,
    });
  }
  const granted = isWithinDir(filePath, canonicalPageDir)
    ? filePath.slice(canonicalPageDir.length + 1)
    : filePath;
  const grantedBytes = textEncoder.encode(granted);
  const digestInput = new Uint8Array(grantedBytes.byteLength + 1 + raw.byteLength);
  digestInput.set(grantedBytes, 0);
  digestInput[grantedBytes.byteLength] = 0;
  digestInput.set(raw, grantedBytes.byteLength + 1);
  return {
    label,
    text: normalized,
    revision: sha256Hex(digestInput),
  };
};

/**
 * Read one granted bound file without following symlinks and validate its text
 * and line endings (`file_bindings.read_bound`).
 */
export const readBound = Effect.fn("fileBindings.readBound")(function* (
  pageDir: string,
  filePath: string,
  label: string,
): Effect.fn.Return<
  { readonly snapshot: FileSnapshot; readonly stat: NoFollowFileStat },
  FileBindingError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const resolvedReal = yield* fs.realPath(filePath).pipe(
    Effect.catchIf(isAbsentError, () => Effect.succeed(filePath)),
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: `Could not access the bound file: ${err.message}.`,
          access: true,
        }),
    ),
  );
  if (resolvedReal !== filePath) {
    return yield* new FileBindingError({
      message: "The bound file path now contains a symlink; bind it again.",
      access: false,
    });
  }
  const read = yield* readRegularFileNoFollow(filePath, MAX_FILE_BYTES + 1).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: err.message,
          access: err.kind === "os",
        }),
    ),
  );
  const root = yield* canonicalPath(pageDir).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: `Could not access the bound file: ${err.message}.`,
          access: true,
        }),
    ),
  );
  const snap = buildFileSnapshot(root, filePath, read.bytes, label);
  if (snap instanceof FileBindingError) {
    return yield* snap;
  }
  return { snapshot: snap, stat: read.stat };
});
