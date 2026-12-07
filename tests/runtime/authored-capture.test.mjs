import "/runtime/stage-integration.js";
/* Authored inputs are captured before widgets render; presentation may then move
   nodes without changing the document coordinates those inputs established. */
import assert from "node:assert/strict";
import test from "node:test";
import "../../packages/diff/widgets/lf-worktree.js";
import "../../packages/diff/widgets/lf-worktree-diffs.js";
import { authoredChildren } from "/runtime/effect-widget.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  rememberAuthoredParents,
  stageAuthoredStates,
} from "/runtime/records/projection/authored.js";
import {
  stageWidgetDescriptors,
  bindWidgetDescriptors,
  widgetDescriptor,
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
  rememberAuthoredParents(root);
  const states = stageAuthoredStates(root);
  const descriptors = stageWidgetDescriptors(root, { kind: "page", revision: 1 });
  outer.setAttribute("status", "drawing");
  document.getElementById("right").append(inner);
  bindWidgetDescriptors(descriptors.bindings);
  assert.equal(states.get("outer").state.set.value, "idle");
  assert.deepEqual(widgetDescriptor(inner).parent, { id: "left", tag: "lf-left" });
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
  rememberAuthoredParents(root);
  assert.equal(stageAuthoredStates(root).get("memo").state.edit.value, "");
});

test("an attribute record counts only Leaf elements among its members", () => {
  document.body.innerHTML =
    '<main><lf-options id="size"><lf-option id="small" selected>Small <select id="unit"><option id="unit-m" selected>m</option></select></lf-option><lf-option id="large">Large</lf-option></lf-options></main>';
  adoptRegistry({
    $layer: { generation: "native-selected" },
    "lf-options": {
      verbs: {
        choose: { unit: "widget", record: { kind: "attribute", attr: "selected" } },
      },
    },
    "lf-option": {},
  });
  const root = document.querySelector("main");
  rememberAuthoredParents(root);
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
  assert.deepEqual([...staged.descriptors.keys()], ["nested"]);
  assert.deepEqual(staged.descriptors.get("nested").ancestors, []);
});

test("an arriving source root keeps its declared parent and exhibit fence", () => {
  adoptRegistry({
    $layer: { generation: "initial-arrival" },
    "lf-quoted-parent": {
      exhibit: true,
    },
    "lf-arrival": {},
  });
  document.body.innerHTML =
    '<main><lf-quoted-parent id="quote"></lf-quoted-parent></main>';
  const parent = document.querySelector("lf-quoted-parent");
  const arriving = document.createElement("lf-arrival");
  arriving.id = "arrival";
  arriving.innerHTML = "<p>Source</p>";
  rememberAuthoredParents(arriving, parent);
  const before = stageWidgetDescriptors(arriving, { kind: "page", revision: 2 });
  assert.deepEqual(before.descriptors.get("arrival").parent, {
    id: "quote",
    tag: "lf-quoted-parent",
  });
  assert.equal(before.descriptors.get("arrival").quoted, true);
  arriving.append(document.createElement("button"));
  const after = stageWidgetDescriptors(arriving, { kind: "page", revision: 2 });
  assert.deepEqual(after.descriptors.get("arrival").parent, {
    id: "quote",
    tag: "lf-quoted-parent",
  });
  assert.equal(after.descriptors.get("arrival").quoted, true);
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
        move: { unit: "unit", record: { kind: "position", within: "lf-audit-zone" } },
      },
    },
    "lf-audit-zone": {
      verbs: {
        choose: { unit: "widget", record: { kind: "attribute", attr: "selected" } },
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
  assert.deepEqual(states.get("outer").state.move.value, { one: ["card"], two: [] });
  assert.deepEqual(states.get("one").state.choose.value, ["card"]);
  assert.deepEqual(states.get("inner-zone").state.choose.value, ["inner-card"]);
});

test("worktree presentation keeps native disclosure and authored evidence while totals change", async () => {
  document.body.innerHTML = "<main></main>";
  const collection = document.createElement("lf-worktree-diffs");
  const host = document.createElement("lf-worktree");
  const written = document.createElement("p");
  written.textContent = "Kept evidence";
  const attributes = {
    id: "tree",
    label: "Changes",
    path: "/repo",
    status: "changed",
    files: "1",
    additions: "4",
    deletions: "2",
  };
  for (const [name, value] of Object.entries(attributes))
    host.setAttribute(name, value);
  host.append(written);
  collection.append(host);
  document.querySelector("main").append(collection);
  // A widget that places the author's children and that no tree draws draws them, in
  // a tree of its own, from what the author wrote, as its seat stands.
  await new Promise((resolve) => setTimeout(resolve));
  const evidence = /** @type {HTMLElement} */ (host.querySelector("p"));
  // The collection draws its overview before its members.
  const overview = /** @type {Element} */ (collection.firstElementChild);
  const disclosure = /** @type {HTMLDetailsElement} */ (host.querySelector("details"));
  const summary = /** @type {HTMLElement} */ (host.querySelector("summary"));
  disclosure.open = true;
  summary.focus();
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  document.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  host.setAttribute("files", "2");
  host.setAttribute("additions", "7");
  // A descendant connecting is what redraws a kept widget in place, once the draw that
  // connected it has committed.
  evidence.dispatchEvent(new Event("lf-connect", { bubbles: true, composed: true }));
  await Promise.resolve();
  await Promise.all(pending);
  assert.equal(host.querySelector("details"), disclosure);
  assert.equal(disclosure.open, true);
  assert.equal(document.activeElement, summary);
  // The evidence is the author's, held in the disclosure's body.
  assert.equal(evidence.textContent, "Kept evidence");
  assert.deepEqual(authoredChildren(host), [evidence]);
  assert.equal(evidence.closest(".lf-worktree-body")?.parentElement, disclosure);
  assert.match(host.querySelector(".lf-worktree-stats").textContent, /2 files/);
  assert.match(overview.querySelector(".lf-worktree-stats").textContent, /\+7/);
  assert.equal(overview.nextElementSibling, host);
  assert.equal(collection.shadowRoot, null);
});

test("worktree derives omitted counts from child lf-diff, defaults clean to 0, ignores unavailable, and honors explicit overrides", async () => {
  await import("../../packages/diff/widgets/lf-diff.js");
  document.body.innerHTML = "<main></main>";
  const collection = document.createElement("lf-worktree-diffs");
  collection.id = "derived-trees";
  const changed = document.createElement("lf-worktree");
  changed.id = "derived-changed";
  changed.setAttribute("label", "Derived");
  changed.setAttribute("path", "/repo/derived");
  changed.setAttribute("status", "changed");
  const diff = /** @type {HTMLElement & { value?: string; summary?: unknown }} */ (
    document.createElement("lf-diff")
  );
  diff.id = "derived-diff";
  changed.append(diff);

  const overridden = document.createElement("lf-worktree");
  overridden.id = "overridden-changed";
  overridden.setAttribute("label", "Override");
  overridden.setAttribute("path", "/repo/override");
  overridden.setAttribute("status", "changed");
  overridden.setAttribute("files", "9");
  const overrideDiff = /** @type {HTMLElement & { value?: string }} */ (
    document.createElement("lf-diff")
  );
  overrideDiff.id = "override-diff";
  overridden.append(overrideDiff);

  const clean = document.createElement("lf-worktree");
  clean.id = "derived-clean";
  clean.setAttribute("label", "Clean");
  clean.setAttribute("path", "/repo/clean");
  clean.setAttribute("status", "clean");

  const unavailable = document.createElement("lf-worktree");
  unavailable.id = "derived-unavailable";
  unavailable.setAttribute("label", "Unavailable");
  unavailable.setAttribute("path", "/repo/missing");
  unavailable.setAttribute("status", "unavailable");
  unavailable.setAttribute("files", "99");

  collection.append(changed, overridden, clean, unavailable);
  document.querySelector("main").append(collection);

  const patch =
    "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,3 @@\n keep\n-old\n+new1\n+new2\n" +
    "diff --git a/img.png b/img.png\nnew file mode 100644\nBinary files /dev/null and b/img.png differ\n";
  diff.value = patch;
  overrideDiff.value =
    "diff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-x\n+y\n";
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(diff.summary, {
    files: 2,
    additions: 2,
    deletions: 1,
    binaryFiles: 1,
  });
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

  const overview = collection.firstElementChild;
  assert.match(overview.querySelector(".lf-worktree-stats").textContent, /11 files/);
  assert.match(overview.querySelector(".lf-worktree-stats").textContent, /\+3/);
  assert.match(overview.querySelector(".lf-worktree-stats").textContent, /−2/);
  assert.match(overview.querySelector(".lf-worktree-stats").textContent, /1 binary/);
  assert.match(
    overview.querySelector(".lf-worktree-unavailable").textContent,
    /1 unavailable/,
  );

  // Changed worktree with neither explicit count attrs nor child `<lf-diff>` returns null
  // from `worktreeCounts` (so the collection keeps other rows) and fails on `<lf-worktree>`.
  const { worktreeCounts } = await import("../../packages/diff/widgets/lf-worktree.js");
  const bareChanged = document.createElement("lf-worktree");
  bareChanged.id = "bare-changed";
  bareChanged.setAttribute("label", "Bare");
  bareChanged.setAttribute("path", "/repo/bare");
  bareChanged.setAttribute("status", "changed");
  assert.equal(worktreeCounts(bareChanged), null);
  /** @type {unknown[]} */
  const bareErrors = [];
  bareChanged.addEventListener("error", (event) =>
    bareErrors.push(/** @type {any} */ (event).error),
  );
  document.body.append(bareChanged);
  try {
    await new Promise((resolve) => setTimeout(resolve));
    assert.ok(
      bareErrors.some((err) =>
        /changed worktree without an <lf-diff>/.test(String(err)),
      ),
    );
  } finally {
    bareChanged.remove();
  }
});

test("worktree stays unavailable while a child lf-diff is pending or refused rather than reporting zero", async () => {
  await import("../../packages/diff/widgets/lf-diff.js");
  const { worktreeCounts } = await import("../../packages/diff/widgets/lf-worktree.js");
  document.body.innerHTML = "<main></main>";
  const collection = document.createElement("lf-worktree-diffs");
  collection.id = "pending-refused-trees";

  const pendingRow = document.createElement("lf-worktree");
  pendingRow.id = "pending-row";
  pendingRow.setAttribute("label", "Pending");
  pendingRow.setAttribute("path", "/repo/pending");
  pendingRow.setAttribute("status", "changed");
  const pendingDiff =
    /** @type {HTMLElement & { value?: string | null; summary?: unknown }} */ (
      document.createElement("lf-diff")
    );
  pendingDiff.id = "pending-diff";
  pendingDiff.setAttribute("source", "pending-patch");
  pendingRow.append(pendingDiff);

  const refusedRow = document.createElement("lf-worktree");
  refusedRow.id = "refused-row";
  refusedRow.setAttribute("label", "Refused");
  refusedRow.setAttribute("path", "/repo/refused");
  refusedRow.setAttribute("status", "changed");
  const refusedDiff =
    /** @type {HTMLElement & { value?: string; summary?: unknown }} */ (
      document.createElement("lf-diff")
    );
  refusedDiff.id = "refused-diff";
  refusedDiff.innerHTML = `<pre>diff --git a/a.js b/a.js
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
</pre>`;
  refusedRow.append(refusedDiff);

  const cleanRow = document.createElement("lf-worktree");
  cleanRow.id = "clean-row";
  cleanRow.setAttribute("label", "Clean");
  cleanRow.setAttribute("path", "/repo/clean");
  cleanRow.setAttribute("status", "clean");

  /** @type {unknown[]} */
  const rowErrors = [];
  const onError = (event) => {
    if (event.target === pendingRow || event.target === refusedRow)
      rowErrors.push(event.error);
  };
  collection.addEventListener("error", onError);
  collection.append(pendingRow, refusedRow, cleanRow);
  document.querySelector("main").append(collection);
  await new Promise((resolve) => setTimeout(resolve, 20));

  try {
    assert.equal(pendingDiff.summary, null);
    assert.equal(refusedDiff.summary, null);
    assert.equal(worktreeCounts(pendingRow), null);
    assert.equal(worktreeCounts(refusedRow), null);
    assert.deepEqual(worktreeCounts(cleanRow), {
      files: 0,
      additions: 0,
      deletions: 0,
      binaryFiles: 0,
    });
    assert.equal(pendingRow.querySelector(".lf-worktree-stats").textContent, "");
    assert.equal(refusedRow.querySelector(".lf-worktree-stats").textContent, "");
    assert.match(cleanRow.querySelector(".lf-worktree-stats").textContent, /0 files/);
    const overview = collection.firstElementChild;
    assert.match(
      overview.querySelector(".lf-worktree-unavailable").textContent,
      /2 unavailable/,
    );
    assert.deepEqual(rowErrors, []);

    // Once the bound diff arrives, the pending row transitions to known with real totals.
    pendingDiff.value =
      "diff --git a/p.js b/p.js\n--- a/p.js\n+++ b/p.js\n@@ -1 +1,2 @@\n-x\n+y\n+z\n";
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(worktreeCounts(pendingRow), {
      files: 1,
      additions: 2,
      deletions: 1,
      binaryFiles: 0,
    });
    assert.match(pendingRow.querySelector(".lf-worktree-stats").textContent, /1 file/);
    assert.match(
      overview.querySelector(".lf-worktree-unavailable").textContent,
      /1 unavailable/,
    );
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /1 file/);
    assert.match(overview.querySelector(".lf-worktree-stats").textContent, /\+2/);
  } finally {
    collection.removeEventListener("error", onError);
  }
});
