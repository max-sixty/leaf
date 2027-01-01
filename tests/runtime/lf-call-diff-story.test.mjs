/* The call diff's update as stories (`Story`, effect/ui/testing): what a press asks of
   Leaf, with no page behind it; and, on an element, how Expand all and Collapse all
   read the roots' folds, and that the tab keeps each fold across a departure, a spell
   without data and a bulk fold. The drawing and the travel on a page are the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import diffRegistry from "../../packages/diff/registry.json" with { type: "json" };
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Announce, Navigate } from "/runtime/leaf.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { useBoot } from "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  CallDiff,
  CallDiffClosed,
  CallDiffMessage,
} from "../../packages/diff/widgets/lf-call-diff.js";

const { mountTree } = useBoot();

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
const storyProps = {
  id: "calls",
  attrs: { diff: "patch" },
  value: { value, origin: null },
};
/** @param {(s: any) => void} body */
const story = (body) =>
  Effect.gen(function* () {
    const s = yield* Story.make(CallDiff, storyProps);
    s.shared(CallDiffClosed, []);
    body(s);
  }).pipe(Effect.scoped, Effect.runSync);

let dataSeq = 0;
const adoptCallDiff = () =>
  adoptRegistry({
    "lf-call-diff": diffRegistry["lf-call-diff"],
    $modules: { "lf-call-diff": "widgets/lf-call-diff.js" },
    $data: { contracts: { calldiff: {} } },
  });

/** @param {string} source @param {unknown} data */
const setCallData = async (source, data) => {
  acceptData(
    {
      version: `call-diff-${++dataSeq}`,
      sources:
        data === null
          ? {}
          : {
              [source]: {
                contract: "calldiff",
                revision: `rev-${dataSeq}`,
                value: data,
              },
            },
    },
    dataSeq,
  );
  await notifyDataSubscribers();
};

/** @param {string} id @param {string} source */
const mountCallDiff = (id, source) => {
  const host = document.createElement("div");
  document.body.append(host);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-call-diff id="${id}" source="${source}" for="patch"></lf-call-diff>`;
  const tree = mountTree(host, walkSource(tpl.content));
  return {
    host,
    tree,
    element: () => /** @type {HTMLElement} */ (host.querySelector("lf-call-diff")),
  };
};

test("the fold Expand all or Collapse all made is announced and kept", () => {
  story((s) => {
    const roots = s.model.capture.groups.map(({ root }) => root.key);
    const allClosed = CallDiffClosed.set(storyProps, roots);
    const allOpen = CallDiffClosed.set(storyProps, []);
    s.send(CallDiffMessage.ClickedToggleAll())
      .expectExact(Announce.make({ words: "Collapsed all call trees" }), allClosed)
      .resolve(Announce, Component.noop)
      .resolve(allClosed, Component.noop);
    s.shared(CallDiffClosed, roots);
    s.send(CallDiffMessage.ClickedToggleAll())
      .expectExact(Announce.make({ words: "Expanded all call trees" }), allOpen)
      .resolve(Announce, Component.noop)
      .resolve(allOpen, Component.noop);
  });
});

test("a location's press travels to its line in the linked diff, taking focus there", () => {
  story((s) => {
    const key = JSON.stringify(["app.py", "source", "new", 2]);
    s.send(CallDiffMessage.ClickedLocation({ key, text: "app.py:2" }))
      .expectExact(
        Navigate.make({
          to: {
            reference: "for",
            item: key,
            success: "Opened app.py:2.",
            missing: "app.py:2 is not in the patch.",
            focus: true,
          },
        }),
      )
      .resolve(Navigate, Component.noop);
  });
});

test("Expand all and Collapse all read the roots' folds as pressed, and say the fold they make next", async () => {
  adoptCallDiff();
  await setCallData("bulk-source", value);
  const mounted = mountCallDiff("bulk-calls", "bulk-source");
  await drawSettled();
  const control = () =>
    /** @type {HTMLButtonElement} */ (
      mounted.element().querySelector(".lf-call-toggle")
    );
  const roots = () =>
    /** @type {HTMLDetailsElement[]} */ ([
      ...mounted.element().querySelectorAll("details.lf-call-group"),
    ]);
  try {
    assert.equal(control().getAttribute("aria-label"), "Collapse all 2 call trees");
    roots()[0].open = false;
    roots()[0].dispatchEvent(new Event("toggle"));
    await drawSettled();
    assert.equal(control().getAttribute("aria-label"), "Expand all 2 call trees");
    control().click();
    await drawSettled();
    assert.deepEqual(
      roots().map((root) => root.open),
      [true, true],
    );
    assert.equal(control().getAttribute("aria-label"), "Collapse all 2 call trees");
    control().click();
    await drawSettled();
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, false],
    );
    assert.equal(control().getAttribute("aria-label"), "Expand all 2 call trees");
  } finally {
    mounted.tree.close();
    mounted.host.remove();
    sessionStorage.clear();
  }
});

test("a root the reader closed stays closed when the element leaves and comes back", async () => {
  adoptCallDiff();
  await setCallData("returning-source", value);
  let mounted = mountCallDiff("returning-calls", "returning-source");
  await drawSettled();
  const roots = () =>
    /** @type {HTMLDetailsElement[]} */ ([
      ...mounted.element().querySelectorAll("details.lf-call-group"),
    ]);
  try {
    const [first] = roots();
    first.open = false;
    first.dispatchEvent(new Event("toggle"));
    await drawSettled();
    // A thread view that closes takes the element away; one that opens again, in a
    // later task, mounts the widget back, and its root draws anew.
    mounted.tree.close();
    mounted.host.remove();
    await drawSettled();
    mounted = mountCallDiff("returning-calls", "returning-source");
    await drawSettled();
    assert.notEqual(roots()[0], first);
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, true],
    );
    // A spell without data, as while the source has none, keeps the fold too.
    await setCallData("returning-source", null);
    await drawSettled();
    await setCallData("returning-source", value);
    await drawSettled();
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, true],
    );
    // Expand all, then Collapse all, closes every root, and each comes back closed.
    const control = /** @type {HTMLButtonElement} */ (
      mounted.element().querySelector(".lf-call-toggle")
    );
    control.click();
    await drawSettled();
    control.click();
    await drawSettled();
    mounted.tree.close();
    mounted.host.remove();
    await drawSettled();
    mounted = mountCallDiff("returning-calls", "returning-source");
    await drawSettled();
    assert.deepEqual(
      roots().map((root) => root.open),
      [false, false],
    );
  } finally {
    mounted.tree.close();
    mounted.host.remove();
    sessionStorage.clear();
  }
});

test("nested call-tree datum labels use raw node labels without tree-drawing pipes", async () => {
  adoptCallDiff();
  await setCallData("nested-source", {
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
  });
  const mounted = mountCallDiff("nested-calls", "nested-source");
  await drawSettled();
  try {
    assert.equal(
      mounted.element().querySelector(".lf-call-summary")?.textContent,
      "1 call tree +1 −1",
    );
    assert.deepEqual(
      [...mounted.element().querySelectorAll("[data-lf-item-label]")].map((row) =>
        row.getAttribute("data-lf-item-label"),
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
    assert.equal(
      mounted.element().querySelector(".lf-call-group-count")?.textContent,
      "+1 −1",
    );
    assert.equal(
      mounted
        .element()
        .querySelector("[data-lf-meta] .lf-call-body")
        ?.getAttribute("title"),
      null,
    );
  } finally {
    mounted.tree.close();
    mounted.host.remove();
  }
});

test("full commit SHAs shorten in meta display while keeping full SHAs in title and datum label, and synthetic/empty states omit empty wrappers", async () => {
  adoptCallDiff();
  const fromSha = "d4de46b111111111111111111111111111111111";
  const toSha = "9ca8f78222222222222222222222222222222222";
  await setCallData("sha-source", {
    mode: "diff",
    from: fromSha,
    to: toSha,
    trees: [
      {
        entry: "synthetic()",
        tree: {
          key: "synthetic",
          label: "synthetic()",
          status: "same",
          file: null,
          line: null,
          children: [],
        },
      },
    ],
  });
  const mounted = mountCallDiff("sha-calls", "sha-source");
  await drawSettled();
  try {
    const meta = mounted.element().querySelector("[data-lf-meta]");
    const metaBody = meta?.querySelector(".lf-call-body");
    assert.equal(metaBody?.textContent, "Call diff: d4de46b → 9ca8f78");
    assert.equal(metaBody?.getAttribute("title"), `${fromSha} → ${toSha}`);
    assert.equal(
      meta?.getAttribute("data-lf-item-label"),
      `Call diff: ${fromSha} → ${toSha}`,
    );
    assert.equal(meta?.querySelector(".lf-call-marker"), null);
    assert.equal(mounted.element().querySelector(".lf-call-root-location"), null);
    assert.equal(
      mounted.element().querySelector(".lf-call-group-count")?.textContent,
      "1 unchanged",
    );

    await setCallData("sha-source", {
      mode: "diff",
      from: fromSha,
      to: toSha,
      trees: [],
      message: "No call changes.",
    });
    await drawSettled();
    assert.equal(mounted.element().querySelector(".lf-call-toggle"), null);
    assert.equal(
      mounted.element().querySelector("[data-lf-meta] .lf-call-body")?.textContent,
      "No call changes.",
    );

    await setCallData("sha-source", null);
    await drawSettled();
    const missing = mounted.element().querySelector(".lf-call-missing");
    assert.equal(missing?.textContent, "No data yet.");
    assert.equal(missing?.getAttribute("data-lf-item-label"), "No data yet");
  } finally {
    mounted.tree.close();
    mounted.host.remove();
  }
});
