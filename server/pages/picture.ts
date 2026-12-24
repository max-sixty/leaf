/**
 * Picture a drawing comment as the user saw it: validates the comment and its
 * drawing, captures the revision snapshot frozen through `comment.seq`, serves
 * it over an ephemeral preview `PageServer`, and renders the cropped PNG via
 * the pluggable `PictureBrowser` Effect `Context.Service`.
 */
import {
  Context,
  Data,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Predicate,
} from "effect";
import type { HttpServerError } from "effect/http";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import { startPageServer } from "../serving/page-server";
import type { ServingRuntime } from "../serving/runtime";
import type { PageServices } from "../serving/service-record";
import type {
  LlmProvider,
  PresenceProvider,
  WakeNotifier,
} from "../serving/services";
import { type RevisionCache, loadRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import {
  type StateHome,
  pageKeyOfCanonical,
  stateHomeRoot,
} from "../storage/state-home";
import { capturePageSnapshot } from "./snapshot";

/** Page context margin kept around drawing ink, in CSS pixels on each side. */
export const PICTURE_CONTEXT_PX = 120;

export class PictureBrowserError extends Data.TaggedError("PictureBrowserError")<{
  readonly kind: "no-browser" | "not-ready" | "no-ink" | "outside-window" | "failed";
  readonly message: string;
}> {}

export interface PictureRenderRequest {
  readonly url: string;
  readonly outPath: string;
  readonly messageId: string;
  readonly revision: number;
  readonly viewport: readonly [width: number, height: number];
  readonly colorScheme: "light" | "dark";
  readonly anchorElement: string | undefined;
  readonly contextPx: number;
}

interface PictureBrowserService {
  readonly renderPicture: (
    request: PictureRenderRequest,
  ) => Effect.Effect<void, PictureBrowserError>;
}

export class PictureBrowser extends Context.Service<
  PictureBrowser,
  PictureBrowserService
>()("leaf/server/pages/PictureBrowser") {
  static readonly unavailableLayer: Layer.Layer<PictureBrowser> = Layer.succeed(
    PictureBrowser,
    {
      renderPicture: () =>
        Effect.fail(
          new PictureBrowserError({
            kind: "no-browser",
            message: "no headless browser is configured in this runtime.",
          }),
        ),
    },
  );
}

/**
 * State-home directory for derived per-page files (`pictures/`, `screens/`),
 * named `<basename>-<pageKey[:12]>`.
 */
export const pageFilesDir = Effect.fnUntraced(function* (
  kind: string,
  canonicalPageDir: string,
): Effect.fn.Return<string, never, Path.Path> {
  const pathService = yield* Path.Path;
  const home = yield* stateHomeRoot();
  const name = pathService.basename(canonicalPageDir);
  const key = pageKeyOfCanonical(canonicalPageDir).slice(0, 12);
  return pathService.join(home, kind, `${name}-${key}`);
});

const isSafeSingleSegment = (id: string, pathService: Path.Path): boolean =>
  id.length > 0 &&
  id !== "." &&
  id !== ".." &&
  !id.includes("/") &&
  !id.includes("\\") &&
  pathService.basename(id) === id;

interface PictureResult {
  readonly file: string;
}

/**
 * Capture and render the drawing in comment `message` over its revision as it
 * stood at `comment.seq`, returning the output PNG path.
 */
export const cmdPicture = Effect.fn("picture.cmdPicture")(function* (
  pageDir: string,
  message: string,
): Effect.fn.Return<
  PictureResult,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | HttpServerError.ServeError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | ServingRuntime
  | PresenceProvider
  | WakeNotifier
  | LlmProvider
  | StateHome
  | PageServices
  | PictureBrowser
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const browser = yield* PictureBrowser;
  const canonicalDir = yield* canonicalPath(pageDir);

  const events = yield* readEvents(canonicalDir);
  const comment = events.find((ev) => ev.id === message);
  if (comment === undefined || !isSafeSingleSegment(message, pathService)) {
    return yield* new RefusedError({
      reason: `${canonicalDir} has no message ${message}`,
    });
  }
  if (comment.kind !== "comment" || comment.drawing === undefined) {
    return yield* new RefusedError({
      reason: `message ${message} carries no drawing`,
    });
  }

  const outDir = yield* pageFilesDir("pictures", canonicalDir);
  const outPath = pathService.join(outDir, `${message}.png`);
  yield* fs.makeDirectory(outDir, { recursive: true });

  const revision = comment.revision;
  const drawing = comment.drawing;
  const anchorElement =
    comment.anchor !== undefined && Predicate.isString(comment.anchor.element)
      ? comment.anchor.element
      : undefined;

  const snapshot = yield* fileLock.withLock(
    canonicalDir,
    () =>
      Effect.gen(function* () {
        const loaded = yield* loadRevision(canonicalDir, revision, events);
        return yield* capturePageSnapshot(
          canonicalDir,
          loaded.reading.document,
          revision,
          {
            url: "/",
            log: events.filter((ev) => ev.seq <= comment.seq),
            events,
          },
        );
      }),
    { directory: true },
  );

  yield* Effect.scoped(
    Effect.gen(function* () {
      const preview = yield* startPageServer({
        mode: "preview",
        snapshot: snapshot.sourceInput,
        host: "127.0.0.1",
        port: 0,
      });
      yield* browser
        .renderPicture({
          url: preview.url,
          outPath,
          messageId: message,
          revision,
          viewport: drawing.viewport,
          colorScheme: drawing.scheme,
          anchorElement,
          contextPx: PICTURE_CONTEXT_PX,
        })
        .pipe(
          Effect.mapError((err) =>
            err.kind === "no-browser"
              ? new RefusedError({ reason: `no picture: ${err.message}` })
              : new RefusedError({ reason: `message ${message}: ${err.message}` }),
          ),
        );
    }),
  );

  return { file: outPath };
});
