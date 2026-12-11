/* Compiled from document-root.ts by build/typescript.mjs; edit that file. */ /* The document's one Effect UI root, mounted over `<html>` for the authored page and
   Leaf's chrome.

   `LeafDocument` leaves `<head>` alone (`head: false`) and draws two siblings: the
   authored `<body>`, wearing the author's attributes and holding `drawNodes` contents, and
   `ChromeRoot`, which draws `div.lf-chrome` after `body` so it stacks over every box the
   page writes (elements.css, `:root > .lf-chrome`). Drawing `<body>` in `LeafDocument`'s
   own view keeps a page-tree failure firing the root's `fallback` reload, while placing
   chrome atoms inside `ChromeRoot` keeps chrome updates (opening About, toggling
   annotations) from walking `drawNodes`. The body this root draws replaces the one the
   document parsed, which goes as the root mounts. DevTools Time travel hides `<html>`
   before calling `container.after(copy)`, which throws `HierarchyRequestError` on
   `<html>` and leaves pausing unavailable with the page hidden until reload.

   The chrome's imperative owners still append to `chromeRoot` (base/chrome.ts), which
   rides inside the drawn chrome as one node the view doesn't draw (`Adopt`), as a
   third-party library's element rides in a Mount. Each chrome surface ported to Effect
   UI draws here as a child of `ChromeRoot`. */
import {
  Cause,
  Command,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Schema,
  Scope,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { chromeRoot } from "./base/chrome.js";
import { focusDestination } from "./dom/focus.js";
import { scrollBehavior } from "./dom/motion.js";
import { retainUserIntent } from "./dom/user-intent.js";
import { reveal } from "./dom/widget-elements.js";
import { callbackRef, contents, elementRef } from "./lib/effect-helpers.js";
import { describeFailure } from "./lib/exception.js";
import { drawNodes, seatFocusSubscription } from "./readings/authored-tree.js";
import { Adopt, mountRoot } from "./readings/effect-root.js";
import { scrollIntoView } from "./readings/landing-scroll.js";
import { reloadAt } from "./records/history.js";
import { runtime } from "./state/context.js";
import { pageBodyAttributesAtom, pageSourceAtom } from "./state/page-source.js";
import { annotationsHiddenAtom } from "./annotations/annotation-layer.js";
import { AboutView, aboutOpening } from "./panel/page-about.js";
import { raiseError } from "./transport/errors.js";
import { Gestures, RecordGesture, ServerReading } from "./host/gesture-reading.js";

const PageSource = UiAtom.share(pageSourceAtom, { name: "PageSource" });
const BodyAttributes = UiAtom.share(pageBodyAttributesAtom, {
  name: "BodyAttributes",
});
const AnnotationsHidden = UiAtom.share(annotationsHiddenAtom, {
  name: "AnnotationsHidden",
});
export const AboutOpening = UiAtom.share(aboutOpening, { name: "AboutOpening" });

const ElementRefSchema = elementRef();
const IntentSchema = callbackRef                                     ();

export const ChromeMessage = UiSchema.TaggedEnum({
  ClosedAbout: {},
  ShowRequested: {
    target: ElementRefSchema,
    revision: Schema.NullOr(Schema.Number),
    intent: IntentSchema,
  },
  AboutLoadFailed: { error: Schema.Unknown },
  AboutFailed: { error: Schema.Unknown },
});

export const ReportAboutError = Command.make(
  "Chrome.aboutError",
  { args: { error: Schema.Unknown, report: Schema.Boolean } },
  ({ error, report }) =>
    Effect.sync(() => {
      raiseError(
        `About this page could not open: ${describeFailure(error)}. Open the menu to retry.`,
      );
      if (report) reportError(error);
      return Component.noop;
    }),
);

export const ShowOnPage = Command.make(
  "Chrome.showOnPage",
  {
    args: {
      target: ElementRefSchema,
      revision: Schema.NullOr(Schema.Number),
      intent: IntentSchema,
    },
  },
  ({ target, revision, intent }) =>
    Effect.promise(async () => {
      const stands = () => target.isConnected && runtime.currentRevision === revision;
      if (!intent() || !stands()) return Component.noop;
      const exposure = reveal(target, intent);
      await exposure.ready;
      if (!intent() || !stands()) return Component.noop;
      focusDestination(target, "move");
      scrollIntoView(target, { block: "center", behavior: scrollBehavior() });
      return Component.noop;
    }),
);

const AboutLoadFailed = Mount.make("Chrome.aboutLoadFailed", {}, () => Effect.void);

export const ChromeRoot = Html.component({
  name: "leaf/Chrome",
  model: Schema.Null,
  message: ChromeMessage,
  reads: {
    hidden: AnnotationsHidden,
    about: AboutOpening,
  },
}).make({
  init: () => null,
  update: {
    ClosedAbout: ($) => $.run(AboutOpening.set(null)),
    ShowRequested: ($, { target, revision, intent }) =>
      $.run(AboutOpening.set(null)).run(ShowOnPage.make({ target, revision, intent })),
    AboutLoadFailed: ($, { error }) =>
      $.run(AboutOpening.set(null)).run(
        ReportAboutError.make({ error, report: false }),
      ),
    AboutFailed: ($, { error }) =>
      $.run(AboutOpening.set(null)).run(ReportAboutError.make({ error, report: true })),
  },
  view: (h) =>
    h.div
      .class("lf-chrome")
      .attr("data-lf-annotations-hidden", h.reads.hidden ? "" : undefined)
      .onMount(Adopt({ nodes: [chromeRoot] }))
      .children(
        h.reads.about
          ? AboutView(h, {
              key: String(h.reads.about.key),
              props: { intent: h.reads.about.intent },
              onEmit: {
                RequestedClose: () => ChromeMessage.ClosedAbout(),
                RequestedShow: ({ target, revision, intent }) =>
                  ChromeMessage.ShowRequested({ target, revision, intent }),
              },
              onFailure: (failure) =>
                ChromeMessage.AboutFailed({ error: Cause.squash(failure.cause) }),
              fallback: (result) =>
                result._tag === "Failure"
                  ? h.span.style({ display: "none" }).onMount(
                      AboutLoadFailed({}).pipe(
                        Mount.map(() =>
                          ChromeMessage.AboutLoadFailed({
                            error: Cause.squash(result.cause),
                          }),
                        ),
                      ),
                    )
                  : contents(h, []),
            })
          : null,
      ),
});

const LeafDocument = Html.component({
  name: "leaf/Document",
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    nodes: PageSource,
    body: BodyAttributes,
  },
}).make({
  init: () => null,
  update: {},
  subscriptions: () => [seatFocusSubscription(pageSourceAtom)],
  view: (h) =>
    contents(h, [
      h.el("body").attrs(h.reads.body).children(drawNodes(h, h.reads.nodes)),
      ChromeRoot(h, {}),
    ]),
}).pipe(
  // PROTOTYPE: the provider every widget's gesture goes through, hosted on the root so
  // a run outlives the widget that asked, over the server's reading as a stream query.
  Component.provide([Gestures]),
  Component.provide(RecordGesture.layer.pipe(Layer.provideMerge(ServerReading.layer))),
);

/** Mounts the document's root over `<html>`, removing the body the document parsed and
 *  reloading if the root itself fails. */
export function mountDocument() {
  const parsed = document.body;
  Effect.runSync(
    mountRoot(LeafDocument, {}, document.documentElement, {
      key: "document",
      fallback: (_failure, h) => {
        queueMicrotask(() => reloadAt(new URL(location.href)));
        return h.span;
      },
    }).pipe(Scope.provide(Scope.makeUnsafe())),
  );
  parsed?.remove();
}
