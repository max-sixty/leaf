/* Compiled from document-root.ts by build/typescript.mjs; edit that file. */ /* The document's one Effect UI root, mounted over `<html>` for the authored page and
   Leaf's chrome.

   It draws two siblings after the `<head>` it leaves alone (`head: false`): the authored
   `<body>`, wearing the attributes the author wrote on it and holding the page's
   `AuthoredTree` contents, and Leaf's chrome root `div.lf-chrome`, which stands after
   `body` so it stacks over every box the page writes (elements.css,
   `:root > .lf-chrome`). The body this root draws replaces the one the document
   parsed, which goes as the root mounts.

   The chrome's imperative owners still append to `chromeRoot` (base/chrome.ts), which
   rides inside the drawn chrome as one node the view doesn't draw (`Adopt`), as a
   third-party library's element rides in a Mount. Each chrome surface ported to Effect
   UI draws here as a child component, after it. */
import { Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import { chromeRoot } from "./base/chrome.js";
import { contents } from "./lib/effect-helpers.js";
import { drawNodes, seatFocusSubscription } from "./readings/authored-tree.js";
import { Adopt, mountScopedRoot } from "./readings/effect-root.js";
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

const LeafDocument = Html.component({
  name: "leaf/Document",
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    nodes: PageSource,
    body: BodyAttributes,
    hidden: AnnotationsHidden,
    about: AboutOpening,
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
                fallback: () => contents(h, []),
              })
            : null,
        ),
    ]),
});

/** Mounts the document's root over `<html>`, removing the body the document parsed;
 *  `failed` hears a root that fails. */
export function mountDocument(failed                          ) {
  const parsed = document.body;
  mountScopedRoot(LeafDocument, {}, document.documentElement, {
    key: "document",
    failed,
  });
  parsed?.remove();
}
