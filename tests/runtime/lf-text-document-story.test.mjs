/* A text document's update as stories (`Story`, @effect/ui/testing): what the press
   under its readings does, what the measures its drawing reports change, and what a
   double-click in the preview of an editor's file asks of Leaf, with no page behind
   it. The drawing itself, its rows, colour and measures, is the browser suite's
   (tests/browser/widgets/test_code_and_documents.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { NavigateToDatum } from "/runtime/widget-services.js";
import {
  ShowWhole,
  TextDocument,
  TextDocumentMessage,
} from "../../packages/default/widgets/lf-text-document.js";

const props = {
  value: { key: "readme", name: "README.md", text: "# Title\n\nWords.\n" },
  id: "readme-view",
  label: null,
  source: null,
  reference: "editor",
  preview: "markdown",
  language: "markdown",
  bound: "start",
};
const rest = { all: false, overflows: false, previewBlock: null };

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
    assert.deepEqual(s.model, { ...rest, overflows: true, previewBlock: "212.5px" });
    s.send(TextDocumentMessage.Overflowed({ overflows: false }));
    assert.deepEqual(s.model, { ...rest, previewBlock: "212.5px" });
  }));

test("a double-click in an editor's preview puts the editor's caret on its line", () =>
  story((s) => {
    s.send(
      TextDocumentMessage.EditedAtLine({ key: "readme", line: 3, name: "README.md" }),
    )
      .expectExact(
        NavigateToDatum.make({
          reference: "for",
          key: "readme:3",
          success: "",
          missing: "README.md is no longer available.",
          focus: true,
        }),
      )
      .resolve(NavigateToDatum, Component.noop);
    assert.deepEqual(s.model, rest);
  }));
