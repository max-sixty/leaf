/* The file tree's update as stories (`Story`, effect/ui/testing): what opening a file
   asks of Leaf and which closed folders the Model holds for the tab, with no page or
   Trees behind it; and, on an element, which folds the tab keeps across a new file
   list, a departure and a return, plus search-Enter and closed-search navigation
   dispatch. Trees' rows, search and folds on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect, Layer } from "/vendor/effect-ui.js";
import { Navigate } from "/runtime/effect-widget.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { PageNavigation } from "/runtime/records/app-services.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import "./boot.mjs";
import { settled as task } from "./timing.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "./chrome-root.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  FileTree,
  FileTreeKept,
  FileTreeMessage,
} from "../../packages/file-tree/widgets/lf-file-tree.js";

const files = [{ path: "README.md" }, { path: "src/main.py", key: "main" }];
const props = {
  id: "files",
  attrs: { label: "Files", for: "patch" },
  value: { value: { files }, origin: null },
};

/** @param {Record<string, unknown>} given @param {(s: any) => void} body @param {readonly string[]} [closed] */
const story = (given, body, closed = []) =>
  Effect.gen(function* () {
    const s = yield* Story.make(FileTree, { ...props, ...given });
    s.shared(FileTreeKept, closed);
    body(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("opening a keyed file in a linked tree reveals its datum", () => {
  story({}, (s) => {
    s.send(FileTreeMessage.OpenedFile({ path: "src/main.py" }))
      .expectExact(
        Navigate.make({
          to: {
            reference: "for",
            item: "main",
            success: "Opened src/main.py.",
            missing: "src/main.py is no longer available.",
          },
        }),
      )
      .resolve(Navigate, Component.noop);
  });
});

test("opening a file asks nothing of Leaf without a key or a reference", () => {
  story({}, (s) => s.send(FileTreeMessage.OpenedFile({ path: "README.md" })));
  story({ attrs: { label: "Files" } }, (s) =>
    s.send(FileTreeMessage.OpenedFile({ path: "src/main.py" })),
  );
});

// The tab keeps `closed` via `FileTreeKept`.
test("the folders the reader closed are kept for the tab, and none closed keeps nothing", () => {
  /** @param {string[]} closed */
  const keep = (closed) => FileTreeKept.set(props, closed);
  story({}, (s) => {
    s.send(
      FileTreeMessage.ChangedFolds({ listed: ["src/", "docs/"], closed: ["src/"] }),
    )
      .expectExact(keep(["src/"]))
      .resolve(keep(["src/"]), Component.noop);
    s.shared(FileTreeKept, ["src/"]);
    // A folder a later list leaves out stays as it was, and folds that change nothing
    // keep nothing again.
    s.send(FileTreeMessage.ChangedFolds({ listed: ["docs/"], closed: ["docs/"] }))
      .expectExact(keep(["docs/", "src/"]))
      .resolve(keep(["docs/", "src/"]), Component.noop);
    s.shared(FileTreeKept, ["docs/", "src/"]);
    s.send(FileTreeMessage.ChangedFolds({ listed: ["src/"], closed: ["src/"] }));
    s.send(FileTreeMessage.ChangedFolds({ listed: ["src/", "docs/"], closed: [] }))
      .expectExact(keep([]))
      .resolve(keep([]), Component.noop);
  });
  // What the tab holds that fails schema decoding reads as no closed folders.
  const staleKey = JSON.stringify(["invalid-files", "kept", "closed"]);
  try {
    sessionStorage.setItem(staleKey, JSON.stringify("src/"));
    documentRuntime.registry.refresh(FileTreeKept.family({ id: "invalid-files" }));
    assert.deepEqual(readAtom(FileTreeKept.family({ id: "invalid-files" })), []);
  } finally {
    sessionStorage.removeItem(staleKey);
  }
});

const settle = async () => {
  await afterDraw(() => {});
  for (let turn = 0; turn < 5; turn++) await task();
  await afterDraw(() => {});
};
let dataSeq = 0;
const adoptFileTree = () =>
  adoptRegistry({
    "lf-file-tree": {
      inputs: {
        document: { contract: "file-list", source: "source", property: "value" },
      },
    },
    $modules: { "lf-file-tree": true },
    $data: { contracts: { "file-list": {} } },
  });
const setFiles = async (value) => {
  acceptData(
    {
      version: `file-tree-${++dataSeq}`,
      sources: {
        "tree-files": {
          contract: "file-list",
          revision: `rev-${dataSeq}`,
          value,
        },
      },
    },
    dataSeq,
  );
  await notifyDataSubscribers();
};
/** @param {string} [id] @param {string} [attrs] */
const mountTreeWidget = (id = "returning-files", attrs = "") => {
  const host = document.createElement("div");
  document.body.append(host);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-file-tree id="${id}" source="tree-files"${attrs}></lf-file-tree>`;
  const tree = mountTree(host, walkSource(tpl.content));
  return {
    host,
    tree,
    element: () => /** @type {HTMLElement} */ (host.querySelector("lf-file-tree")),
  };
};
/** @param {Element | ShadowRoot} root @param {string} selector @returns {HTMLElement[]} */
const deepAll = (root, selector) =>
  [...root.querySelectorAll("*")].flatMap((node) => [
    ...(node.matches(selector) ? [/** @type {HTMLElement} */ (node)] : []),
    ...(node.shadowRoot ? deepAll(node.shadowRoot, selector) : []),
  ]);

test("the tab keeps only the folders the reader closed, through new file lists and a return", async () => {
  adoptFileTree();
  /** @param {string[]} paths */
  const listing = (...paths) => ({ files: paths.map((path) => ({ path })) });
  const all = listing("src/a/x.py", "src/b/z.py", "docs/guide.md", "README.md");
  await setFiles(all);
  let mounted = mountTreeWidget();
  const kept = () =>
    [...readAtom(FileTreeKept.family({ id: "returning-files" }))].sort();
  /** @param {string} name */
  const row = (name) =>
    deepAll(mounted.element(), '[role="treeitem"]').find(
      (item) => item.getAttribute("aria-label") === name,
    );
  /** @param {string} name */
  const fold = async (name) => {
    row(name)?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true, detail: 1 }),
    );
    await settle();
  };
  try {
    await settle();
    // Folders a new file list leaves out are no folds of the reader's.
    await setFiles(listing("src/a/x.py", "README.md"));
    await settle();
    await setFiles(all);
    await settle();
    assert.deepEqual(kept(), []);
    // A folder closed inside another closed one stays kept through a new file list.
    await fold("a");
    await fold("src");
    assert.deepEqual(kept(), ["src/", "src/a/"]);
    await setFiles(
      listing("src/a/x.py", "src/b/z.py", "docs/guide.md", "README.md", "a.md"),
    );
    await settle();
    assert.deepEqual(kept(), ["src/", "src/a/"]);
    // A closed folder a list leaves out comes back closed with the list that returns it.
    await fold("docs");
    await setFiles(listing("src/a/x.py", "README.md"));
    await settle();
    await setFiles(all);
    await settle();
    assert.equal(row("docs")?.getAttribute("aria-expanded"), "false");
    assert.deepEqual(kept(), ["docs/", "src/", "src/a/"]);
    // A folder the reader opens as a new list arrives, before the tree has kept the
    // fold, stays open.
    row("docs")?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true, detail: 1 }),
    );
    await setFiles(listing("src/a/x.py", "src/b/z.py", "docs/guide.md"));
    await settle();
    assert.equal(row("docs")?.getAttribute("aria-expanded"), "true");
    assert.deepEqual(kept(), ["src/", "src/a/"]);
    // A thread view that closes takes the element away; one that opens again, in a
    // later task, mounts the tree back, and its tree is built anew.
    mounted.tree.close();
    mounted.host.remove();
    await task();
    mounted = mountTreeWidget();
    await settle();
    assert.equal(row("docs")?.getAttribute("aria-expanded"), "true");
    assert.equal(row("src")?.getAttribute("aria-expanded"), "false");
    await fold("src");
    assert.equal(row("a")?.getAttribute("aria-expanded"), "false");
    assert.deepEqual(kept(), ["src/a/"]);
  } finally {
    mounted.tree.close();
    mounted.host.remove();
  }
});

test("search Enter skips a keyed directory and guarded presses, and closed-search Enter opens once", async (t) => {
  /** @type {string[]} */
  const opened = [];
  t.after(
    provideDocumentLayer(
      document,
      Layer.succeed(
        PageNavigation,
        /** @type {any} */ ({
          navigateToDatum: (_who, _ref, datum) => {
            opened.push(datum);
            return Promise.resolve(true);
          },
        }),
      ),
    ),
  );
  adoptFileTree();
  await setFiles({
    files: [
      { path: "src/", key: "src-dir" },
      { path: "src/alpha.py", key: "src/alpha.py" },
      { path: "tests/alpha.py", key: "tests/alpha.py" },
      { path: "docs/beta.py", key: "docs/beta.py" },
    ],
  });
  const mounted = mountTreeWidget("enter-files", ' for="viewer"');
  t.after(() => {
    mounted.tree.close();
    mounted.host.remove();
  });
  await settle();
  const input = /** @type {HTMLInputElement} */ (
    deepAll(mounted.element(), "input")[0]
  );
  const type = async (value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await settle();
  };
  const key = async (target, name, init = {}) => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        composed: true,
        cancelable: true,
        ...init,
      }),
    );
    await settle();
  };

  input.focus();
  await type("alpha");
  assert.equal(input.getAttribute("placeholder"), "Find…");
  await key(input, "Enter");
  await key(input, "Enter", { repeat: true });
  await key(input, "Enter", { metaKey: true });
  await key(input, "Enter", { isComposing: true });
  assert.equal(input.value, "alpha");
  assert.deepEqual(opened, ["src/alpha.py"]);

  // Stepping down in the filtered list and pressing Enter opens the next matching file.
  await key(input, "ArrowDown");
  await key(input, "Enter");
  assert.deepEqual(opened, ["src/alpha.py", "tests/alpha.py"]);

  // Matching a directory starts active-descendant on the first file inside it; an empty
  // match ignores Enter; stepping onto the directory selects it without opening it.
  await type("src");
  assert.match(input.getAttribute("aria-activedescendant") ?? "", /src%2Falpha\.py$/);
  await type("no-such-file");
  assert.equal(deepAll(mounted.element(), '[role="treeitem"]').length, 0);
  await key(input, "Enter");
  assert.deepEqual(opened, ["src/alpha.py", "tests/alpha.py"]);

  await type("src");
  await key(input, "ArrowDown");
  assert.match(input.getAttribute("aria-activedescendant") ?? "", /src%2F$/);
  await key(input, "Enter");
  assert.equal(
    deepAll(mounted.element(), '[data-item-path="src/"]')[0]?.getAttribute(
      "aria-selected",
    ),
    "true",
  );
  assert.deepEqual(opened, ["src/alpha.py", "tests/alpha.py"]);

  await key(input, "Escape");
  assert.equal(input.value, "");
  const target = /** @type {HTMLElement} */ (
    deepAll(mounted.element(), '[role="treeitem"]').find(
      (item) => item.getAttribute("aria-label") === "beta.py",
    )
  );
  target.focus();
  await settle();
  assert.equal(target.getAttribute("tabindex"), "0");
  await key(target, "Enter");
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  await settle();
  assert.deepEqual(opened, ["src/alpha.py", "tests/alpha.py", "docs/beta.py"]);
});
