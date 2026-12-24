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
import type { Inference } from "../agents/inference/index";
import type { Presence } from "../agents/presence";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { launchBrowser } from "../platform/playwright";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import { capturePicture } from "../render/picture";
import { startPageServer } from "../serving/page-server";
import type { ServingRuntime } from "../serving/runtime";
import type { PageServices } from "../serving/service-record";
import type { WakeNotifier } from "../serving/services";
import { type RevisionCache, loadRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import {
  StateHome,
  pageKeyOfCanonical,
  stateHomeRoot,
} from "../storage/state-home";
import { capturePageSnapshot } from "./snapshot";

export class PictureBrowserError extends Data.TaggedError("PictureBrowserError")<{
  readonly kind: "no-browser" | "failed";
  readonly message: string;
}> {}

export interface PictureRenderRequest {
  readonly pageDir: string;
  readonly url: string;
  readonly outPath: string;
  readonly messageId: string;
  readonly revision: number;
  readonly viewport: readonly [width: number, height: number];
  readonly colorScheme: "light" | "dark";
  readonly anchorElement: string | undefined;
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
  /**
   * Live Playwright implementation launching a host browser lazily only when
   * `renderPicture` is invoked and delegating ink capture to `server/render/picture.ts`.
   */
  static readonly liveLayer: Layer.Layer<
    PictureBrowser,
    never,
    FileSystem.FileSystem | Path.Path | StateHome
  > = Layer.effect(
    PictureBrowser,
    Effect.gen(function* () {
      const deps = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | StateHome
      >();
      const provideDeps = Effect.provideContext(deps);

      return PictureBrowser.of({
        renderPicture: (request) =>
          Effect.scoped(
            Effect.gen(function* () {
              const { browser } = yield* launchBrowser({ engine: "chromium" }).pipe(
                Effect.mapError(
                  (err) =>
                    new PictureBrowserError({
                      kind: "no-browser",
                      message: err.message,
                    }),
                ),
              );
              const result = yield* capturePicture(browser, request.url, {
                pageDir: request.pageDir,
                message: request.messageId,
                revision: request.revision,
                anchorElement: request.anchorElement ?? "",
                viewport: request.viewport,
                scheme: request.colorScheme,
              });
              if (!result.ok) {
                return yield* new PictureBrowserError({
                  kind: "failed",
                  message: result.error,
                });
              }
            }),
          ).pipe(provideDeps),
      });
    }),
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
  | Presence
  | WakeNotifier
  | Inference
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
  if (comment === undefined || pathService.basename(message) !== message) {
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
          pageDir: canonicalDir,
          url: preview.url,
          outPath,
          messageId: message,
          revision,
          viewport: drawing.viewport,
          colorScheme: drawing.scheme,
          anchorElement,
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
