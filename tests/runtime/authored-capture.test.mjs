import "/runtime/stage-integration.js";
/* Authored inputs are captured before widgets render; presentation may then move
   nodes without changing the document coordinates those inputs established. */
import assert from "node:assert/strict";
import test from "node:test";
import "../../packages/diff/widgets/lf-diff.js";
import "../../packages/diff/widgets/lf-worktree.js";
import "../../packages/diff/widgets/lf-worktree-diffs.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import "./boot.mjs";
import { mountTree, walkSource } from "/runtime/readings/authored-tree.js";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { createDataProjection } from "/runtime/records/projection/data.js";
import { reviseSource } from "/runtime/records/leaf-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import {
  stageWidgetDescriptors,
  widgetDescriptorFor,
} from "/runtime/records/widget-descriptors.js";

test("capture keeps authored values and parentage when rendering moves members", () => {
  document.body.innerHTML =
    '<main><lf-outer id="outer" status="idle"><lf-left id="left"><lf-inner id="inner">Authored</lf-inner></lf-left><lf-right id="right"></lf-right></lf-outer></main>';
  adoptRegistry({
    $layer: { generation: "capture-before-render" },
    "lf-outer": {
      verbs: {
        set: {
          unit: "widget",
          record: { kind: "value", attr: "status", value: "status" },
        },
      },
    },
    "lf-left": {},
    "lf-right": {},
    "lf-inner": {},
  });
  const root = document.querySelector("main");
  const outer = document.getElementById("outer");
  const inner = document.getElementById("inner");
  const states = stageAuthoredStates(root);
  const descriptors = stageWidgetDescriptors(root, {
    kind: "page",
    revision: 1,
  });
  const prior = applicationState.peek().document;
  applicationState.captureDocument({
    ...prior,
    descriptors: new Map([...prior.descriptors, ...descriptors]),
  });
  outer.setAttribute("status", "drawing");
  document.getElementById("right").append(inner);
  assert.equal(states.get("outer").state.set.value, "idle");
  assert.deepEqual(widgetDescriptorFor({ id: inner.id, tag: inner.localName }).parent, {
    id: "left",
    tag: "lf-left",
  });
  assert.equal(inner.parentElement.localName, "lf-right");
});

test("a body record whose element holds no <pre> stages an empty body", () => {
  // Once a layer change gives a tag a body, markup admitted before it can hold that
  // tag without a <pre>. The server reads that body as empty (structure.py), and so
  // does staging, so the page still starts.
  document.body.innerHTML = '<main><lf-memo id="memo">Loose words.</lf-memo></main>';
  adoptRegistry({
    $layer: { generation: "body-without-pre" },
    "lf-memo": {
      content: "markdown",
      verbs: { edit: { unit: "widget", record: { kind: "body" } } },
    },
  });
  const root = document.querySelector("main");
  assert.equal(stageAuthoredStates(root).get("memo").state.edit.value, "");
});

test("an attribute record counts only Leaf elements among its members", () => {
  document.body.innerHTML =
    '<main><lf-options id="size"><lf-option id="small" selected>Small <select id="unit"><option id="unit-m" selected>m</option></select></lf-option><lf-option id="large">Large</lf-option></lf-options></main>';
  adoptRegistry({
    $layer: { generation: "native-selected" },
    "lf-options": {
      verbs: {
        choose: {
          unit: "widget",
          record: { kind: "attribute", attr: "selected" },
        },
      },
    },
    "lf-option": {},
  });
  const root = document.querySelector("main");
  const states = stageAuthoredStates(root, new Map());
  assert.deepEqual(states.get("size").state.choose.value, ["small"]);
});

test("native idioms never become widget descriptors or authored widget ancestors", () => {
  document.body.innerHTML =
    '<main><table id="native"><tbody><tr><td><lf-nested id="nested">Value</lf-nested></td></tr></tbody></table></main>';
  adoptRegistry({
    $layer: { generation: "native-idioms" },
    "lf-nested": {},
    table: {
      description: "A table idiom.",
      example: "<table></table>",
    },
    "lf-nested.selected": {
      description: "A selected widget idiom.",
      example: '<lf-nested class="selected"></lf-nested>',
    },
  });
  const staged = stageWidgetDescriptors(document.querySelector("main"), {
    kind: "page",
    revision: 2,
  });
  assert.deepEqual([...staged.keys()], ["nested"]);
  assert.deepEqual(staged.get("nested").ancestors, []);
});

test("a widget nested inside an exhibit stages its declared parent and exhibit fence", () => {
  adoptRegistry({
    $layer: { generation: "initial-arrival" },
    "lf-quoted-parent": {
      exhibit: true,
    },
    "lf-arrival": {},
  });
  document.body.innerHTML =
    '<main><lf-quoted-parent id="quote"><lf-arrival id="arrival"><p>Source</p></lf-arrival></lf-quoted-parent></main>';
  const main = document.querySelector("main");
  const before = stageWidgetDescriptors(main, {
    kind: "page",
    revision: 2,
  });
  assert.deepEqual(before.get("arrival").parent, {
    id: "quote",
    tag: "lf-quoted-parent",
  });
  assert.equal(before.get("arrival").quoted, true);
});

test("member state owns each physical slot independently across a hierarchy", () => {
  const root = document.createElement("main");
  root.innerHTML = `<lf-audit-board id="outer">
    <lf-audit-zone id="one"><lf-audit-card id="card" selected phase="idle">
      <lf-audit-board id="inner"><lf-audit-zone id="inner-zone">
        <lf-audit-card id="inner-card" selected phase="idle">Inner</lf-audit-card>
      </lf-audit-zone></lf-audit-board>
    </lf-audit-card></lf-audit-zone><lf-audit-zone id="two"></lf-audit-zone>
  </lf-audit-board>`;
  const declarations = {
    $layer: { generation: "independent-member-records" },
    "lf-audit-board": {
      verbs: {
        move: {
          unit: "unit",
          record: { kind: "position", within: "lf-audit-zone" },
        },
      },
    },
    "lf-audit-zone": {
      verbs: {
        choose: {
          unit: "widget",
          record: { kind: "attribute", attr: "selected" },
        },
      },
    },
    "lf-audit-card": {
      verbs: {
        phase: { unit: "widget", record: { kind: "value", attr: "phase" } },
      },
    },
  };
  adoptRegistry(declarations);
  const states = stageAuthoredStates(root);
  assert.deepEqual(states.get("outer").state.move.value, {
    one: ["card"],
    two: [],
  });
  assert.deepEqual(states.get("one").state.choose.value, ["card"]);
  assert.deepEqual(states.get("inner-zone").state.choose.value, ["inner-card"]);
});

test("worktree presentation keeps native disclosure and authored evidence while totals change", async () => {
  adoptRegistry({
    $layer: { generation: "worktree-presentation" },
    $modules: {
      "lf-worktree": "widgets/lf-worktree.js",
      "lf-worktree-diffs": "widgets/lf-worktree-diffs.js",
    },
    "lf-worktree": {},
    "lf-worktree-diffs": {},
  });
  const parse = (files, additions) => {
    const template = document.createElement("template");
    template.innerHTML =
      `<lf-worktree-diffs id="diffs">` +
      `<lf-worktree id="tree" label="Changes" path="/repo" status="changed" ` +
      `files="${files}" additions="${additions}" deletions="2">` +
      `<p>Kept evidence</p>` +
      `</lf-worktree></lf-worktree-diffs>`;
    return walkSource(template.content);
  };
  document.body.innerHTML = "<main></main>";
  const main = document.querySelector("main");
  const initial = parse(1, 4);
  const tree = mountTree(main, initial);
  try {
    await new Promise((resolve) => setTimeout(resolve));
    await afterDraw(() => {});
    const collection = /** @type {HTMLElement} */ (
      main.querySelector("lf-worktree-diffs")
    );
    const host = /** @type {HTMLElement} */ (main.querySelector("lf-worktree"));
    const evidence = /** @type {HTMLElement} */ (host.querySelector("p"));
    const overview = /** @type {Element} */ (
      collection.querySelector(".lf-worktree-overview")
    );
    const disclosure = /** @type {HTMLDetailsElement} */ (
      host.querySelector("details")
    );
    const summary = /** @type {HTMLElement} */ (host.querySelector("summary"));
    disclosure.open = true;
    summary.focus();
    const revised = reviseSource(initial, parse(2, 7), {
      held: null,
      arriving: null,
    });
    tree.revise(revised);
    await afterDraw(() => {});
    assert.equal(host.querySelector("details"), disclosure);
    assert.equal(disclosure.open, true);
    assert.equal(document.activeElement, summary);
    // The evidence is the author's, held in the disclosure's body.
    assert.equal(host.querySelector("p"), evidence);
    assert.equal(evidence.textContent, "Kept evidence");
    assert.equal(evidence.closest(".lf-worktree-body")?.parentElement, disclosure);
    assert.ok(evidence.closest("[data-lf-authored]"));
    assert.match(host.querySelector(".lf-worktree-stats").textContent, /2 files/);
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /\+7/);
    assert.ok(
      overview.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.equal(collection.shadowRoot, null);
  } finally {
    tree.close();
    document.body.replaceChildren();
  }
});

test("worktree derives omitted counts from child lf-diff, defaults clean to 0, ignores unavailable, and honors explicit overrides", async () => {
  const { resolveWorktreeCounts } =
    await import("../../packages/diff/widgets/lf-worktree.js");
  createDataProjection({ invalidateDom: () => {} });
  adoptRegistry({
    $layer: { generation: "worktree-derived-counts" },
    $modules: {
      "lf-diff": "widgets/lf-diff.js",
      "lf-worktree": "widgets/lf-worktree.js",
      "lf-worktree-diffs": "widgets/lf-worktree-diffs.js",
    },
    "lf-diff": {
      content: "data",
      inputs: {
        document: {
          contract: "unified-diff",
          source: "source",
          property: "value",
        },
      },
    },
    "lf-worktree": {},
    "lf-worktree-diffs": {},
  });

  const patch =
    "diff --git a/a.js b/a.js\n--- a/a.js\n+++ a/a.js\n@@ -1,2 +1,3 @@\n keep\n-old\n+new1\n+new2\n" +
    "diff --git a/img.png b/img.png\nnew file mode 100644\nBinary files /dev/null and b/img.png differ\n";
  const overridePatch =
    "diff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-x\n+y\n";
  acceptData(
    {
      version: "1",
      sources: {
        "derived-patch": { contract: "unified-diff", revision: 1, value: patch },
        "override-patch": {
          contract: "unified-diff",
          revision: 1,
          value: overridePatch,
        },
      },
    },
    1,
  );
  await notifyDataSubscribers();

  document.body.innerHTML = "<main></main>";
  const main = document.querySelector("main");
  const tpl = document.createElement("template");
  tpl.innerHTML = `
    <lf-worktree-diffs id="derived-trees">
      <lf-worktree id="derived-changed" label="Derived" path="/repo/derived" status="changed">
        <lf-diff id="derived-diff" source="derived-patch"></lf-diff>
      </lf-worktree>
      <lf-worktree id="overridden-changed" label="Override" path="/repo/override" status="changed" files="9">
        <lf-diff id="override-diff" source="override-patch"></lf-diff>
      </lf-worktree>
      <lf-worktree id="derived-clean" label="Clean" path="/repo/clean" status="clean"></lf-worktree>
      <lf-worktree id="derived-unavailable" label="Unavailable" path="/repo/missing" status="unavailable" files="99"></lf-worktree>
    </lf-worktree-diffs>`;
  const tree = mountTree(main, walkSource(tpl.content));
  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    await afterDraw(() => {});

    const collection = main.querySelector("#derived-trees");
    const changed = main.querySelector("#derived-changed");
    const overridden = main.querySelector("#overridden-changed");
    const clean = main.querySelector("#derived-clean");
    const unavailable = main.querySelector("#derived-unavailable");

    assert.match(changed.querySelector(".lf-worktree-stats").textContent, /2 files/);
    assert.match(changed.querySelector(".lf-worktree-stats").textContent, /\+2/);
    assert.match(changed.querySelector(".lf-worktree-stats").textContent, /−1/);
    assert.match(changed.querySelector(".lf-worktree-stats").textContent, /1 binary/);

    // Explicit `files="9"` wins over child diff's 1 file, while omitted additions/deletions still derive.
    assert.match(overridden.querySelector(".lf-worktree-stats").textContent, /9 files/);
    assert.match(overridden.querySelector(".lf-worktree-stats").textContent, /\+1/);
    assert.match(overridden.querySelector(".lf-worktree-stats").textContent, /−1/);

    // Clean defaults omitted counts to 0; unavailable renders no stats and is excluded from totals.
    assert.match(clean.querySelector(".lf-worktree-stats").textContent, /0 files/);
    assert.equal(unavailable.querySelector(".lf-worktree-stats").textContent, "");

    const overview = collection.querySelector(".lf-worktree-overview");
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /11 files/);
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /\+3/);
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /−2/);
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /1 binary/);
    assert.match(
      overview.querySelector(".lf-worktree-unavailable").textContent,
      /1 unavailable/,
    );
  } finally {
    tree.close();
    document.body.replaceChildren();
  }

  // Changed worktree with neither explicit count attrs nor child `<lf-diff>` returns null
  // from `resolveWorktreeCounts` and fails on `<lf-worktree>`.
  assert.equal(resolveWorktreeCounts({ status: "changed" }, 0, []), null);
  /** @type {unknown[]} */
  const bareErrors = [];
  const onBareError = (event) => bareErrors.push(event.error);
  document.body.addEventListener("error", onBareError);
  document.body.innerHTML = "<main></main>";
  const bareMain = document.querySelector("main");
  const bareTpl = document.createElement("template");
  bareTpl.innerHTML =
    '<lf-worktree id="bare-changed" label="Bare" path="/repo/bare" status="changed"></lf-worktree>';
  const bareTree = mountTree(bareMain, walkSource(bareTpl.content));
  try {
    await afterDraw(() => {});
    assert.ok(
      bareErrors.some((err) =>
        /changed worktree without an <lf-diff>/.test(String(err)),
      ),
    );
  } finally {
    document.body.removeEventListener("error", onBareError);
    bareTree.close();
    document.body.replaceChildren();
  }
});

test("worktree stays unavailable while a child lf-diff is pending or refused rather than reporting zero", async () => {
  const { resolveWorktreeCounts } =
    await import("../../packages/diff/widgets/lf-worktree.js");
  createDataProjection({ invalidateDom: () => {} });
  adoptRegistry({
    $layer: { generation: "worktree-pending-refused" },
    $modules: {
      "lf-diff": "widgets/lf-diff.js",
      "lf-worktree": "widgets/lf-worktree.js",
      "lf-worktree-diffs": "widgets/lf-worktree-diffs.js",
    },
    "lf-diff": {
      content: "data",
      inputs: {
        document: {
          contract: "unified-diff",
          source: "source",
          property: "value",
        },
      },
    },
    "lf-worktree": {},
    "lf-worktree-diffs": {},
  });

  acceptData({ version: "pending-1", sources: {} }, 2);
  await notifyDataSubscribers();

  document.body.innerHTML = "<main></main>";
  const main = document.querySelector("main");
  const tpl = document.createElement("template");
  tpl.innerHTML = `
    <lf-worktree-diffs id="pending-refused-trees">
      <lf-worktree id="pending-row" label="Pending" path="/repo/pending" status="changed">
        <lf-diff id="pending-diff" source="pending-patch"></lf-diff>
      </lf-worktree>
      <lf-worktree id="refused-row" label="Refused" path="/repo/refused" status="changed">
        <lf-diff id="refused-diff"><pre>diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1 +1 @@
-a
+b
diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1 +1 @@
-b
+c
</pre></lf-diff>
      </lf-worktree>
      <lf-worktree id="clean-row" label="Clean" path="/repo/clean" status="clean"></lf-worktree>
    </lf-worktree-diffs>`;

  /** @type {unknown[]} */
  const rowErrors = [];
  const onError = (event) => {
    const id = event.target?.id;
    if (id === "pending-row" || id === "refused-row") rowErrors.push(event.error);
  };
  document.body.addEventListener("error", onError);
  const tree = mountTree(main, walkSource(tpl.content));

  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    await afterDraw(() => {});

    assert.equal(
      resolveWorktreeCounts({ status: "changed" }, 1, [{ summary: null }]),
      null,
    );
    assert.deepEqual(resolveWorktreeCounts({ status: "clean" }, 0, []), {
      files: 0,
      additions: 0,
      deletions: 0,
      binaryFiles: 0,
    });

    const collection = main.querySelector("#pending-refused-trees");
    const pendingRow = main.querySelector("#pending-row");
    const refusedRow = main.querySelector("#refused-row");
    const cleanRow = main.querySelector("#clean-row");
    assert.equal(pendingRow.querySelector(".lf-worktree-stats").textContent, "");
    assert.equal(refusedRow.querySelector(".lf-worktree-stats").textContent, "");
    assert.match(cleanRow.querySelector(".lf-worktree-stats").textContent, /0 files/);
    const overview = collection.querySelector(".lf-worktree-overview");
    assert.match(
      overview.querySelector(".lf-worktree-unavailable").textContent,
      /2 unavailable/,
    );
    assert.deepEqual(rowErrors, []);

    // Once the bound diff arrives, the pending row transitions to known with real totals.
    acceptData(
      {
        version: "pending-2",
        sources: {
          "pending-patch": {
            contract: "unified-diff",
            revision: 2,
            value:
              "diff --git a/p.js b/p.js\n--- a/p.js\n+++ b/p.js\n@@ -1 +1,2 @@\n-x\n+y\n+z\n",
          },
        },
      },
      3,
    );
    await notifyDataSubscribers();
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    await afterDraw(() => {});

    assert.match(pendingRow.querySelector(".lf-worktree-stats").textContent, /1 file/);
    assert.match(
      overview.querySelector(".lf-worktree-unavailable").textContent,
      /1 unavailable/,
    );
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /1 file/);
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /\+2/);
  } finally {
    document.body.removeEventListener("error", onError);
    tree.close();
    document.body.replaceChildren();
  }
});
