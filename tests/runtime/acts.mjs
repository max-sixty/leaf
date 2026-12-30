/* An owner of the user's acts made alone, over a stand-in for every owner it may ask. */
import { Context, Effect, Layer, Option } from "/vendor/effect-ui.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { DocumentConfig } from "/runtime/state/context.js";
import { ServerClock } from "/runtime/state/clock.js";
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
import { PanelBox } from "/runtime/panel/box-motion.js";
import { PanelActs } from "/runtime/panel/panel-events.js";
import { PanelNav } from "/runtime/panel/panel-nav.js";
import { PanelStore } from "/runtime/panel/panel-state.js";
import { ThreadWalk } from "/runtime/panel/thread-walk.js";
import { Walks } from "/runtime/records/walks.js";
import { Errors } from "/runtime/transport/errors.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { Versions } from "/runtime/features/version.js";

const DOC_SERVICES = /** @type {const} */ ([
  Errors,
  Notifications,
  PanelActs,
  PanelBox,
  PanelNav,
  PanelStore,
  ServerClock,
  Versions,
]);

/** Every such service, forwarding document-scoped ones from `boot.mjs` when present and
 *  answering the rest with `answers`. */
export const acts = (/** @type {any} */ answers) => {
  const docContext = documentContextFor(document);
  return Layer.mergeAll(
    DocumentConfig.layer,
    documentRuntime.layer,
    .../** @type {any} */ (DOC_SERVICES).map((service) => {
      const provided = Context.getOption(docContext, service);
      return Layer.succeed(service, Option.isSome(provided) ? provided.value : answers);
    }),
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
};
/** What `make` makes over `acts`. */
export const answering = (/** @type {any} */ make, /** @type {any} */ answers = {}) =>
  Effect.runSync(make.pipe(Effect.provide(acts(answers))));
