/* A text document's update as stories (`Story`, effect/ui/testing): what the press
   under its readings does, what the measures its drawing reports change, and what a
   double-click in the preview of an editor's file asks of Leaf, with no page behind
   it; and, as a scene, what its view names and the rows it draws while a new value is
   still drawing. The browser's work on the drawing, its colour and measures, is the
   browser suite's (tests/e2e/browser/widgets/code-and-documents.spec.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Component, Effect, Mount, Stream } from "/vendor/effect-ui.js";
import { Navigate, Tell } from "/runtime/effect-widget.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";
import { TabViews } from "../../packages/default/widgets/lf-tabs.js";
import {
  BoundFileBase,
  ReadingsMount,
  ShowWhole,
  TextDocument,
  TextDocumentMessage,
} from "../../packages/default/widgets/lf-text-document.js";

const readme = { key: "readme", name: "README.md", text: "# Title\n\nWords.\n" };
const config = {
  key: "config",
  name: "config.toml",
  text: "a = 1\nb = 2\nc = 3\nd = 4\n",
};
// Each file as the reading Leaf hands the view, which it compares as itself.
const readmeReading = Object.freeze({ value: readme, origin: null });
const configReading = Object.freeze({ value: config, origin: null });
const props = {
  value: readmeReading,
  id: "readme-view",
  attrs: {
    for: "editor",
    preview: "markdown",
    class: "language-markdown",
    "data-lf-scrollable": "start",
  },
};
const rest = {
  turn: null,
  drawn: undefined,
  listing: { runs: [], made: 0 },
  previewNodes: null,
  loadedFrame: null,
  lineLength: null,
  all: false,
  overflows: false,
  previewBlock: null,
};

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    const s = yield* Story.make(TextDocument, props);
    s.keepPending("grammar");
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("the press shows the whole document and takes the reader to the text", () =>
  story((s) => {
    s.send(TextDocumentMessage.Overflowed({ overflows: true }));
    s.send(TextDocumentMessage.PressedMore())
      .expectExact(ShowWhole.make())
      .resolve(ShowWhole, Component.noop);
    assert.deepEqual(s.model, { ...rest, overflows: true, all: true });
  }));

test("the measures the drawing reports are what the view draws", () =>
  story((s) => {
    s.send(TextDocumentMessage.HeldSource({ block: "212.5px" }));
    s.send(TextDocumentMessage.Overflowed({ overflows: true }));
    s.send(TextDocumentMessage.MeasuredLines({ columns: 80, tab: 2 }));
    const measured = { previewBlock: "212.5px", lineLength: { columns: 80, tab: 2 } };
    assert.deepEqual(s.model, { ...rest, ...measured, overflows: true });
    s.send(TextDocumentMessage.Overflowed({ overflows: false }));
    assert.deepEqual(s.model, { ...rest, ...measured });
  }));

test("a double-click in an editor's preview puts the editor's caret on its line", () =>
  story((s) => {
    s.send(
      TextDocumentMessage.EditedAtLine({ key: "readme", line: 3, name: "README.md" }),
    )
      .expectExact(
        Navigate.make({
          to: {
            reference: "for",
            item: "readme:3",
            success: "",
            missing: "README.md is no longer available.",
            focus: true,
          },
        }),
      )
      .resolve(Navigate, Component.noop);
    assert.deepEqual(s.model, rest);
  }));

test("a new file still drawing leaves the caption, count and marks on the words shown", () =>
  Effect.gen(function* () {
    const Listing = Mount.makeStream("Listing", { args: {} }, () => Stream.empty);
    const PreviewEdit = Mount.makeStream(
      "PreviewEdit",
      { args: {} },
      () => Stream.empty,
    );
    // The listing's Copy, which copies the words its rows show.
    const PresentCopy = Mount.make("PresentCopy", { args: {} }, () =>
      Effect.succeed(Component.noop),
    );
    const s = yield* Scene.make(TextDocument, props);
    s.shared(BoundFileBase, null);
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    // The preview/source switcher delegates to the shared TabViews component.
    assert.deepEqual(
      Scene.children(s.view, TabViews).map(({ props: p }) =>
        p.facts.panels.map(({ id, label }) => ({ id, label })),
      ),
      [
        [
          { id: "readme-view--preview", label: "Preview" },
          { id: "readme-view--source", label: "Source" },
        ],
      ],
    );
    s.expectMount(PresentCopy);
    // Each tab's panel scrolls within the document's bound, and the listing scrolls.
    for (const tab of ["Preview", "Source"])
      s.expectMount(
        Locator.attr("aria-label", tab),
        ReadingRegion({ name: "", scrollable: "start" }),
      );
    s.expect(Locator.tag("pre")).toHaveAttribute("data-lf-scroll", "");
    const named = (/** @type {object} */ file, /** @type {string} */ count) =>
      s
        .expect(Locator.tag("figcaption"))
        .toHaveText(/** @type {any} */ (file).name)
        .expect(Locator.tag("pre"))
        .toHaveAttribute("data-lf-identity", `source:${/** @type {any} */ (file).key}`)
        .expect(Locator.attr("data-lf-item", "preview"))
        .toHaveAttribute("data-lf-identity", `preview:${/** @type {any} */ (file).key}`)
        .expect(Locator.className("lf-text-document-more"))
        .toHaveText(`Show all ${count} lines`)
        // The rows, as a scene reads text, its white space collapsed.
        .expect(Locator.tag("code"))
        .toHaveText(/** @type {any} */ (file).text.replace(/\s+/g, " ").trim());
    // The grammar has loaded and the page shows the document, so it draws.
    s.loaded("grammar", true);
    s.expectMount(
      ReadingsMount({ value: readmeReading, drawn: undefined, ready: true }),
    );
    s.expectMount(Listing);
    s.mounted(ReadingsMount, TextDocumentMessage.Revised({ turn: "now" }));
    s.expectMount(
      ReadingsMount({ value: readmeReading, drawn: readmeReading, ready: true }),
    );
    s.expectMount(PreviewEdit);
    s.expectMount(Listing);
    named(readme, "3");
    // The editor opens another file, in a language of its own: until its grammar has
    // loaded, what the view says is of the file on screen.
    const toml = { ...props, value: configReading, attrs: { ...props.attrs } };
    toml.attrs.class = "language-toml";
    s.props(toml);
    named(readme, "3");
    s.loaded("grammar", true);
    s.mounted(ReadingsMount, TextDocumentMessage.Revised({ turn: "now" }));
    named(config, "4");
    // A grammar that doesn't load leaves the file on screen, and says nothing where only
    // the language is new. It shows why once there is a text it keeps from drawing.
    const failures = () =>
      Scene.children(s.view, Tell)
        .map(({ props }) => props.failure)
        .filter(Boolean);
    const python = { ...toml, attrs: { ...props.attrs, class: "language-python" } };
    s.props(python);
    const reason = new Error("no grammar");
    s.loadFailed("grammar", reason);
    assert.deepEqual(failures(), []);
    named(config, "4");
    s.props({ ...python, value: readmeReading });
    assert.deepEqual(failures(), [{ reason, source: readme.text }]);
    named(config, "4");
  }).pipe(Effect.scoped, Effect.runSync));

test("a Markdown preview rewrites relative srcset URLs while preserving comma CDN URLs, data URLs, and parenthesized descriptors", () => {
  const doc = Object.freeze({
    value: {
      key: "gallery",
      name: "gallery.md",
      text: [
        '<img src="hero.png" srcset="/img/w_400,q_80/a.webp 400w, local/w_800,q_80/a.webp 800w, thumb.png (note, x) 1x, data:image/png;base64,iVBORw0KGgo= 2x">',
        '<img src="second.png" srcset="first.png, data:image/png;base64,iVBORw0KGgo=, relative.png 2x">',
      ].join("\n\n"),
    },
    origin: null,
  });
  const s = Scene.start(TextDocument, { ...props, value: doc });
  s.shared(BoundFileBase, "/files/gallery/");
  s.shared(ScopeBindings, {});
  s.shared(AdvertisesKeys, true);
  s.loaded("grammar", true);
  s.mounted(ReadingsMount, TextDocumentMessage.Revised({ turn: "now" }));
  s.expect(Locator.attr("src", "/files/gallery/hero.png")).toHaveAttribute(
    "srcset",
    [
      "/img/w_400,q_80/a.webp 400w",
      "/files/gallery/local%2Fw_800%2Cq_80%2Fa.webp 800w",
      "/files/gallery/thumb.png (note, x) 1x",
      "data:image/png;base64,iVBORw0KGgo= 2x",
    ].join(", "),
  );
  s.expect(Locator.attr("src", "/files/gallery/second.png")).toHaveAttribute(
    "srcset",
    "/files/gallery/first.png, data:image/png;base64,iVBORw0KGgo=, /files/gallery/relative.png 2x",
  );
});
