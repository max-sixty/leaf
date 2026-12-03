/* The call diff's update as stories (`Story`, effect/ui/testing): what a press asks of
   Leaf, with no page behind it; and, on an element, how Expand all and Collapse all
   read the roots' folds, and that the tab keeps each fold across a departure, a spell
   without data and a bulk fold. The drawing and the travel on a page are the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Announce, Navigate } from "/runtime/effect-widget.js";
import { watchNativeContent } from "/runtime/records/declared-words.js";
import { CallDiff, CallDiffMessage } from "../../packages/diff/widgets/lf-call-diff.js";

/** @param {string} label @param {number} line */
const root = (label, line) => ({
  entry: label,
  tree: { key: label, label, status: "same", file: "app.py", line, children: [] },
});
const value = {
  mode: "diff",
  from: "main",
  to: "feature",
  trees: [root("first()", 1), root("second()", 2)],
};
/** @param {(s: any) => void} body */
const story = (body) =>
  Effect.gen(function* () {
    body(yield* Story.make(CallDiff, { value, diff: "patch" }));
  }).pipe(Effect.scoped, Effect.runSync);

test("the fold Expand all or Collapse all made is announced", () => {
  story((s) => {
    s.send(CallDiffMessage.Folded({ open: false }))
      .expectExact(Announce.make({ words: "Collapsed all call trees" }))
      .resolve(Announce, Component.noop);
    s.send(CallDiffMessage.Folded({ open: true }))
      .expectExact(Announce.make({ words: "Expanded all call trees" }))
      .resolve(Announce, Component.noop);
  });
});

test("a location's press travels to its line in the linked diff, taking focus there", () => {
  story((s) => {
    const key = JSON.stringify(["app.py", "source", "new", 2]);
    s.send(CallDiffMessage.ClickedLocation({ key, text: "app.py:2" }))
      .expectExact(
        Navigate.make({
          to: {
            reference: "diff",
            datum: key,
            success: "Opened app.py:2 in the exact patch",
            missing: "app.py:2 is not present in the exact patch",
            focus: true,
          },
        }),
      )
      .resolve(Navigate, Component.noop);
  });
});

test("Expand all and Collapse all read the roots' folds as pressed, and say the fold they make next", async () => {
  const el = /** @type {HTMLElement & {value: unknown}} */ (
    document.createElement("lf-call-diff")
  );
  el.id = "bulk-calls";
  el.setAttribute("diff", "patch");
  el.value = value;
  document.body.append(el);
  const task = () => new Promise((resolve) => setTimeout(resolve));
  await task();
  const control = () =>
    /** @type {HTMLButtonElement} */ (el.querySelector(".lf-call-toggle"));
  const roots = () =>
    /** @type {HTMLDetailsElement[]} */ ([
      ...el.querySelectorAll("details.lf-call-group"),
    ]);
  try {
    assert.equal(control().getAttribute("aria-label"), "Collapse all 2 call trees");
    // The reader folds one root, and presses before the browser's `toggle` arrives.
    roots()[0].open = false;
    control().click();
    await task();
    assert.deepEqual(
      roots().map((root) => root.open),
      [true, true],
    );
    assert.equal(control().getAttribute("aria-label"), "Collapse all 2 call trees");
    control().click();
    await task();
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, false],
    );
    assert.equal(control().getAttribute("aria-label"), "Expand all 2 call trees");
  } finally {
    el.remove();
  }
});

test("a root the reader closed stays closed when the element leaves and comes back", async () => {
  // Leaf keeps a keyed fold from the arrival watch its runtime starts.
  watchNativeContent();
  const el = /** @type {HTMLElement & {value: unknown}} */ (
    document.createElement("lf-call-diff")
  );
  el.id = "returning-calls";
  el.setAttribute("diff", "patch");
  el.value = value;
  document.body.append(el);
  const task = () => new Promise((resolve) => setTimeout(resolve));
  await task();
  const roots = () =>
    /** @type {HTMLDetailsElement[]} */ ([
      ...el.querySelectorAll("details.lf-call-group"),
    ]);
  try {
    const [first] = roots();
    first.open = false;
    await task();
    // A thread view that closes takes the element away; one that opens again, in a
    // later task, puts the same element back, and its root draws anew.
    el.remove();
    await task();
    document.body.append(el);
    await task();
    assert.notEqual(roots()[0], first);
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, true],
    );
    // A spell without data, as while the source has none, keeps the fold too.
    el.value = null;
    await task();
    el.value = value;
    await task();
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, true],
    );
    // Expand all, then Collapse all, closes every root, and each comes back closed.
    const control = /** @type {HTMLButtonElement} */ (
      el.querySelector(".lf-call-toggle")
    );
    control.click();
    await task();
    control.click();
    await task();
    el.remove();
    await task();
    document.body.append(el);
    await task();
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, false],
    );
  } finally {
    el.remove();
  }
});

test("nested call-tree datum labels use raw node labels without tree-drawing pipes", async () => {
  const el = /** @type {HTMLElement & {value: unknown}} */ (
    document.createElement("lf-call-diff")
  );
  el.id = "nested-calls";
  el.setAttribute("diff", "patch");
  el.value = {
    mode: "diff",
    from: "main",
    to: "feature",
    trees: [
      {
        entry: "build()",
        tree: {
          key: "build",
          label: "build()",
          status: "same",
          file: "app.py",
          line: 1,
          children: [
            {
              key: "compile",
              label: "compile()",
              status: "same",
              file: "app.py",
              line: 2,
              children: [
                {
                  key: "lex",
                  label: "lex()",
                  status: "added",
                  file: "app.py",
                  line: 3,
                  children: [],
                },
                {
                  key: "parse",
                  label: "parse()",
                  status: "removed",
                  file: "app.py",
                  line: 4,
                  children: [],
                },
              ],
            },
            {
              key: "link",
              label: "link()",
              status: "same",
              file: "app.py",
              line: 5,
              children: [],
            },
          ],
        },
      },
    ],
  };
  document.body.append(el);
  await new Promise((resolve) => setTimeout(resolve));
  try {
    assert.equal(
      el.querySelector(".lf-call-summary")?.textContent,
      "1 changed root · 1 added · 1 removed · 5 items",
    );
    assert.deepEqual(
      [...el.querySelectorAll("[data-lf-datum-label]")].map((row) =>
        row.getAttribute("data-lf-datum-label"),
      ),
      [
        "Call diff: main → feature",
        "unchanged call build() at app.py:1",
        "unchanged call compile() at app.py:2",
        "added call lex() at app.py:3",
        "removed call parse() at app.py:4",
        "unchanged call link() at app.py:5",
      ],
    );
  } finally {
    el.remove();
  }
});
