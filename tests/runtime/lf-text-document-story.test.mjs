/* A text document's update as stories (`Story`, effect/ui/testing): what the press
   under its readings does, what the measures its drawing reports change, and what a
   double-click in the preview of an editor's file asks of Leaf, with no page behind
   it; and, as a scene, what its view names and the rows it draws while a new value is
   still drawing. The browser's work on the drawing, its colour and measures, is the
   browser suite's (tests/browser/widgets/test_code_and_documents.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Component, Effect, Mount, Stream } from "/vendor/effect-ui.js";
import { Navigate, ShowFailure } from "/runtime/effect-widget.js";
import { InKeyScope } from "/runtime/dom/keyboard/key-location.js";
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
    "data-lf-bound": "start",
  },
};
const rest = {
  drawn: undefined,
  listing: { runs: [], made: 0 },
  previewFile: null,
  previewNodes: null,
  loadedFrame: null,
  lineLength: null,
  settled: undefined,
  failed: null,
  all: false,
  overflows: false,
  previewBlock: null,
};

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(TextDocument, props));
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
            datum: "readme:3",
            success: "",
            missing: "README.md is no longer available.",
            focus: true,
          },
        }),
      )
      .resolve(Navigate, Component.noop);
    assert.deepEqual(s.model, rest);
  }));

// The args the view hands its readings for `value`, while it names `drawn`.
const readings = (/** @type {object} */ value, /** @type {unknown} */ drawn) =>
  ReadingsMount({
    value,
    drawn,
    language: "markdown",
  });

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
    s.shared(InKeyScope, false);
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
        ReadingRegion({ name: "", bound: "start" }),
      );
    s.expect(Locator.tag("pre")).toHaveAttribute("data-lf-scroll", "");
    const named = (/** @type {object} */ file, /** @type {string} */ count) =>
      s
        .expect(Locator.tag("figcaption"))
        .toHaveText(/** @type {any} */ (file).name)
        .expect(Locator.tag("pre"))
        .toHaveAttribute("data-lf-identity", `source:${/** @type {any} */ (file).key}`)
        .expect(Locator.attr("data-lf-datum", "preview"))
        .toHaveAttribute("data-lf-identity", `preview:${/** @type {any} */ (file).key}`)
        .expect(Locator.className("lf-text-document-more"))
        .toHaveText(`Show all ${count} lines`)
        // The rows, as a scene reads text, its white space collapsed.
        .expect(Locator.tag("code"))
        .toHaveText(/** @type {any} */ (file).text.replace(/\s+/g, " ").trim());
    s.expectMount(readings(readmeReading, undefined));
    s.expectMount(Listing);
    s.mounted(ReadingsMount, TextDocumentMessage.Drew({ value: readmeReading }));
    s.expectMount(readings(readmeReading, readmeReading));
    s.expectMount(PreviewEdit);
    s.expectMount(Listing);
    named(readme, "3");
    // The editor opens another file: the readings start drawing it, and until its rows
    // stand, what the view says is of the file on screen.
    s.props({ ...props, value: configReading });
    s.expectMount(readings(configReading, readmeReading));
    named(readme, "3");
    s.mounted(ReadingsMount, TextDocumentMessage.Drew({ value: configReading }));
    s.expectMount(readings(configReading, configReading));
    s.expectMount(PreviewEdit);
    s.expectMount(Listing);
    named(config, "4");
    // A drawing that fails shows why, unless its file has given way to another.
    const failures = () =>
      Scene.children(s.view, ShowFailure).map(({ props }) => props);
    const reason = new Error("a row broke");
    s.mounted(
      ReadingsMount,
      TextDocumentMessage.Failed({ value: readmeReading, reason }),
    );
    assert.deepEqual(failures(), []);
    s.mounted(
      ReadingsMount,
      TextDocumentMessage.Failed({ value: configReading, reason }),
    );
    assert.deepEqual(failures(), [{ reason, source: config.text }]);
  }).pipe(Effect.scoped, Effect.runSync));
