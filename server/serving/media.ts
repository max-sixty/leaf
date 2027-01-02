/**
 * Content-addressed page media ingestion.
 *
 * `cmdMedia` copies author-selected files into `<pageDir>/media/` (`mediaName`): any
 * served media extension, and any other text, a saved web page included, as `.txt`,
 * which a browser shows without running or downloading it. Whoever has the page can read
 * the copy, and nothing else on the disk. `storeUploadedMedia` enforces the strict
 * browser raster MIME allowlist and verifies file magic signatures before writing under
 * `withPageTransaction`.
 */
import {
  Bytes,
  Data,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Result,
} from "effect";
import { imageSize } from "image-size";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError, errorMessage } from "../platform/refusals";
import { withPageTransaction } from "../records/transaction";
import { MEDIA_DIGEST, MEDIA_DIR, MEDIA_TYPES, decodeUtf8Strict } from "../source/urls";
import { atomicReplaceFiles, lstatIfExists } from "../storage/files";
import { sha256Hex } from "../storage/state-home";

export class MediaUploadError extends Data.TaggedError("MediaUploadError")<{
  readonly reason: string;
}> {}

const startsWith = (data: Uint8Array, prefix: ReadonlyArray<number>): boolean => {
  if (data.byteLength < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (data[i] !== prefix[i]) return false;
  }
  return true;
};

const UPLOAD_TYPES: Readonly<
  Record<
    string,
    {
      readonly suffix: string;
      readonly matches: (data: Uint8Array) => boolean;
    }
  >
> = {
  "image/gif": {
    suffix: ".gif",
    matches: (data) =>
      startsWith(data, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || // GIF87a
      startsWith(data, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), // GIF89a
  },
  "image/jpeg": {
    suffix: ".jpg",
    matches: (data) => startsWith(data, [0xff, 0xd8, 0xff]),
  },
  "image/png": {
    suffix: ".png",
    matches: (data) =>
      startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  "image/webp": {
    suffix: ".webp",
    matches: (data) =>
      data.byteLength >= 12 &&
      startsWith(data, [0x52, 0x49, 0x46, 0x46]) && // RIFF
      data[8] === 0x57 && // W
      data[9] === 0x45 && // E
      data[10] === 0x42 && // B
      data[11] === 0x50, // P
  },
};

// The pictures that have a size of their own. An SVG scales, so its page sizes it.
const SIZED_TYPES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

/** `.<width>x<height>` as a browser shows the picture, or nothing where it has no size or
 *  isn't a picture a browser could read. */
const pictureSize = (data: Uint8Array, suffix: string): string => {
  if (!SIZED_TYPES.has(suffix)) return "";
  try {
    const { width, height, orientation = 1 } = imageSize(data);
    return orientation >= 5 ? `.${height}x${width}` : `.${width}x${height}`;
  } catch {
    return "";
  }
};

/** Canonical content-addressed filename `<sha256[:16]>[.<width>x<height>]<ext>`. A
 *  picture's name states its size, so a page that names it holds its room before it loads
 *  (`browser/runtime/readings/declared-marks.ts`). */
export const mediaName = (data: Uint8Array, suffix: string): string => {
  const ext = suffix.toLowerCase();
  return sha256Hex(data).slice(0, MEDIA_DIGEST) + pictureSize(data, ext) + ext;
};

/**
 * Write `data` into `directory` under its content-addressed name unless
 * identical bytes already exist.
 */
const writeMedia = Effect.fn("media.writeMedia")(function* (
  directory: string,
  data: Uint8Array,
  suffix: string,
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const name = mediaName(data, suffix);
  const target = pathService.join(directory, name);
  yield* fs.makeDirectory(directory, { recursive: true });
  const existing = yield* lstatIfExists(target);
  if (existing !== undefined) {
    if (existing.type !== "File") {
      return yield* new RefusedError({
        reason: `${target} no longer holds the file it was made from; remove it, then add the file again`,
      });
    }
    const existingBytes = yield* fs.readFile(target);
    if (!Bytes.Equivalence(existingBytes, data)) {
      return yield* new RefusedError({
        reason: `${target} no longer holds the file it was made from; remove it, then add the file again`,
      });
    }
    return name;
  }
  yield* atomicReplaceFiles([{ path: target, data }]);
  return name;
});

const storeMedia = Effect.fn("media.storeMedia")(function* (
  pageDir: string,
  data: Uint8Array,
  suffix: string,
): Effect.fn.Return<
  string,
  RefusedError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const name = yield* withPageTransaction(pageDir, {}, () =>
    writeMedia(pathService.join(pageDir, MEDIA_DIR), data, suffix),
  );
  return `/${MEDIA_DIR}/${name}`;
});

const typeName = (mediaType: string): string =>
  mediaType.replace(/^image\//, "").toUpperCase();

/** Validate one browser raster upload and persist it. */
export const storeUploadedMedia = Effect.fn("media.storeUploadedMedia")(function* (
  pageDir: string,
  data: Uint8Array,
  contentType: string,
): Effect.fn.Return<
  string,
  | MediaUploadError
  | RefusedError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const mediaType = (contentType.split(";", 1)[0] ?? "").trim().toLowerCase();
  const declared = UPLOAD_TYPES[mediaType];
  if (declared === undefined) {
    const allowed = Object.keys(UPLOAD_TYPES).sort().map(typeName).join(", ");
    return yield* new MediaUploadError({
      reason: `image type must be one of: ${allowed}`,
    });
  }
  if (!declared.matches(data)) {
    return yield* new MediaUploadError({
      reason: `the file isn’t a ${typeName(mediaType)} image`,
    });
  }
  return yield* storeMedia(pageDir, data, declared.suffix);
});

/** Copy author-chosen media files into `<pageDir>/media/`, or none if one can't be read. */
export const cmdMedia = Effect.fn("media.cmdMedia")(function* (
  pageDir: string,
  files: ReadonlyArray<string>,
): Effect.fn.Return<
  ReadonlyArray<{ readonly path: string; readonly source: string }>,
  RefusedError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const read = yield* Effect.forEach(files, (src) =>
    Effect.gen(function* () {
      const data = yield* fs
        .readFile(src)
        .pipe(
          Effect.mapError(
            (error) => new RefusedError({ reason: errorMessage(error), exitCode: 2 }),
          ),
        );
      const ending = pathService.extname(src).toLowerCase();
      if (ending in MEDIA_TYPES && ending !== ".txt")
        return { source: src, suffix: ending, data };
      if (data.includes(0) || Result.isFailure(decodeUtf8Strict(data))) {
        const allowed = Object.keys(MEDIA_TYPES).sort().join(", ");
        return yield* new RefusedError({
          reason:
            `${src}: not text, nor a media type leaf serves — ${allowed}. ` +
            "To let the user download it, copy it under the page's page/ folder and link it with `download`.",
        });
      }
      return { source: src, suffix: ".txt", data };
    }),
  );
  return yield* Effect.forEach(read, ({ data, source, suffix }) =>
    storeMedia(pageDir, data, suffix).pipe(Effect.map((path) => ({ path, source }))),
  );
});
