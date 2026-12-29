/* An owner of the user's acts made alone, over a stand-in for every owner it may ask. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { DocumentConfig } from "/runtime/state/context.js";
import {
  AnchorTravel,
  PageNavigation,
  Sending,
  ThreadDestinations,
  Undo,
  WritingResume,
} from "/runtime/records/app-services.js";
import { PageModes } from "/runtime/dom/page-modes.js";
import { CommentBox } from "/runtime/annotations/composing/box.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { ThreadWalk } from "/runtime/panel/thread-walk.js";
import { Walks } from "/runtime/records/walks.js";

/** Every such service, answering with `answers`. */
export const acts = (/** @type {any} */ answers) =>
  Layer.mergeAll(
    DocumentConfig.layer,
    documentRuntime.layer,
    .../** @type {any} */ ([
      AnchorTravel,
      CommentBox,
      PageModes,
      PageNavigation,
      Sending,
      ThreadActions,
      ThreadDestinations,
      ThreadWalk,
      Undo,
      Walks,
      WritingResume,
    ]).map((service) => Layer.succeed(service, answers)),
  );
/** What `make` makes over `acts`. */
export const answering = (/** @type {any} */ make, /** @type {any} */ answers = {}) =>
  Effect.runSync(make.pipe(Effect.provide(acts(answers))));
