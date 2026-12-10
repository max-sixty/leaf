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
  Schema,
  Scope,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { chromeRoot } from "./base/chrome.js";
import { documentRuntime } from "./base/effect-runtime.js";
import { contents } from "./lib/effect-helpers.js";
import { drawNodes, seatFocusSubscription } from "./readings/authored-tree.js";
import { Adopt, mountRoot } from "./readings/effect-root.js";
import { reloadAt } from "./records/history.js";
import { pageBodyAttributesAtom, pageSourceAtom } from "./state/page-source.js";
import { annotationsHiddenAtom } from "./annotations/annotation-layer.js";
import { AboutView, aboutOpening } from "./panel/page-about.js";

const PageSource = UiAtom.share(pageSourceAtom, { name: "PageSource" });
const BodyAttributes = UiAtom.share(pageBodyAttributesAtom, {
  name: "BodyAttributes",
});
const AnnotationsHidden = UiAtom.share(annotationsHiddenAtom, {
  name: "AnnotationsHidden",
});
const AboutOpening = UiAtom.share(aboutOpening, { name: "AboutOpening" });

const ChromeMessage = UiSchema.TaggedEnum({
  AboutFailed: { error: Schema.Unknown },
});

const ReportAboutFailure = Command.make(
  "Chrome.aboutFailed",
  { args: { error: Schema.Unknown } },
  ({ error }) =>
    Effect.sync(() => {
      documentRuntime.registry.set(aboutOpening, null);
      reportError(error);
      return Component.noop;
    }),
);

const ChromeRoot = Html.component({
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
    AboutFailed: ($, { error }) => $.run(ReportAboutFailure.make({ error })),
  },
  view: (h) =>
    h.div
      .key("chrome")
      .class("lf-chrome")
      .attr("data-lf-annotations-hidden", h.reads.hidden ? "" : undefined)
      .onMount(Adopt({ nodes: [chromeRoot] }))
      .children(
        h.reads.about
          ? AboutView(h, {
              key: String(h.reads.about.key),
              props: h.reads.about.props,
              onFailure: (failure) =>
                ChromeMessage.AboutFailed({ error: Cause.squash(failure.cause) }),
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
      h
        .el("body")
        .key("body")
        .attrs(h.reads.body)
        .children(drawNodes(h, h.reads.nodes)),
      ChromeRoot(h, {}),
    ]),
});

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
