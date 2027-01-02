/**
 * Picture a drawing comment as the user saw it: validates the comment and its
 * drawing, captures the revision snapshot frozen through `comment.seq`, serves
 * it over an ephemeral preview `PageServer`, and renders the cropped PNG in the host's
 * browser.
 */
import { Effect, type FileSystem, Path, type PlatformError, Predicate } from "effect";
import type { HttpServerError } from "effect/http";
import type { Presence } from "../agents/presence";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { launchBrowser } from "../platform/playwright";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import {
  type CapturePictureOptions,
  type CapturePictureResult,
  capturePicture,
} from "../render/picture";
import { type PageRouteServices, startPageServer } from "../serving/page-server";
import type { ServingRuntime } from "../serving/runtime";
import { loadRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import type { StateHome } from "../storage/state-home";
import { capturePageSnapshot } from "./snapshot";

type DrawPicture = (
  url: string,
  options: CapturePictureOptions,
) => Effect.Effect<
  CapturePictureResult,
  RefusedError,
  FileSystem.FileSystem | Path.Path | StateHome
>;

const drawPicture: DrawPicture = (url, options) =>
  launchBrowser({ engine: "chromium" }).pipe(
    Effect.mapError(
      (err) => new RefusedError({ reason: `no picture: ${err.message}` }),
    ),
    Effect.flatMap(({ browser }) => capturePicture(browser, url, options)),
    Effect.scoped,
  );

interface PictureResult {
  readonly file: string;
}

/**
 * Capture and render the drawing in comment `message` over its revision as it
 * stood at `comment.seq`, returning the output PNG path. A test passes its own `draw`.
 */
export const cmdPicture = Effect.fn("picture.cmdPicture")(function* (
  pageDir: string,
  message: string,
  draw: DrawPicture = drawPicture,
): Effect.fn.Return<
  PictureResult,
  | RefusedError
  | FileLockError
  | LockTimeoutError
  | HttpServerError.ServeError
  | PlatformError.PlatformError,
  PageRouteServices | ServingRuntime | Presence | StateHome
> {
  const pathService = yield* Path.Path;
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

  const revision = comment.revision;
  const drawing = comment.drawing;
  const anchorElement =
    comment.anchor !== undefined && Predicate.isString(comment.anchor.element)
      ? comment.anchor.element
      : "";

  const loaded = yield* loadRevision(canonicalDir, revision, events);
  const snapshot = yield* capturePageSnapshot(
    canonicalDir,
    loaded.reading.document,
    revision,
    {
      url: "/",
      log: events.filter((ev) => ev.seq <= comment.seq),
      events,
    },
  );

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const preview = yield* startPageServer({
        snapshot: snapshot.source,
        host: "127.0.0.1",
        port: 0,
      });
      const drawn = yield* draw(preview.url, {
        pageDir: canonicalDir,
        message,
        revision,
        anchorElement,
        viewport: drawing.viewport,
        scheme: drawing.scheme,
      });
      if (!drawn.ok)
        return yield* new RefusedError({
          reason: `message ${message}: ${drawn.error}`,
        });
      return { file: drawn.file };
    }),
  );
});
