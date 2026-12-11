/* The file tree's update as stories (`Story`, effect/ui/testing): what opening a file
   asks of Leaf and which closed folders the Model holds for the tab, with no page or
   Trees behind it; and, on an element, which folds the tab keeps across a new file
   list, a departure and a return. Trees' rows, search and folds on a page are the
   browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Kept, Navigate } from "/runtime/effect-widget.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { readKeptMembers } from "/runtime/state/tab-store.js";
import {
  FileTree,
  FileTreeMessage,
} from "../../packages/file-tree/widgets/lf-file-tree.js";

const files = [{ path: "README.md" }, { path: "src/main.py", key: "main" }];
const props = {
  id: "files",
  attrs: { "aria-label": "Files", for: "patch" },
  value: { files },
};

/** @param {Record<string, unknown>} given @param {(s: any) => void} body */
const story = (given, body) =>
  Effect.gen(function* () {
    body(yield* Story.make(FileTree, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

test("opening a keyed file in a linked tree reveals its datum", () => {
  story({}, (s) => {
    s.send(FileTreeMessage.OpenedFile({ path: "src/main.py" }))
      .expectExact(
        Navigate.make({
          to: {
            reference: "for",
            datum: "main",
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
  story({ attrs: { "aria-label": "Files" } }, (s) =>
    s.send(FileTreeMessage.OpenedFile({ path: "src/main.py" })),
  );
});

// The tab keeps `closed` via `Kept.set`.
test("the folders the reader closed are kept for the tab, and none closed keeps nothing", () => {
  story({}, (s) => {
    assert.deepEqual(s.model.closed, []);
    const keepClosed = Kept.set(
      { id: "files", name: "closed", tag: "lf-file-tree", scope: undefined },
      ["src/"],
    );
    s.send(FileTreeMessage.ClosedFolders({ closed: ["src/"] }))
      .expectExact(keepClosed)
      .resolve(keepClosed, Component.noop);
    assert.deepEqual(s.model.closed, ["src/"]);
    const keepOpen = Kept.set(
      { id: "files", name: "closed", tag: "lf-file-tree", scope: undefined },
      [],
    );
    s.send(FileTreeMessage.ClosedFolders({ closed: [] }))
      .expectExact(keepOpen)
      .resolve(keepOpen, Component.noop);
    assert.deepEqual(s.model.closed, []);
  });
  // The tree starts from the folders the tab kept, and from none where it kept
  // something else.
  story({ kept: { closed: ["src/"] } }, (s) =>
    assert.deepEqual(s.model.closed, ["src/"]),
  );
  story({ kept: { closed: "src/" } }, (s) => assert.deepEqual(s.model.closed, []));
});

test("the tab keeps only the folders the reader closed, through new file lists and a return", async () => {
  const task = () => new Promise((resolve) => setTimeout(resolve));
  const settle = async () => {
    await afterDraw(() => {});
    for (let turn = 0; turn < 5; turn++) await task();
    await afterDraw(() => {});
  };
  let dataSeq = 0;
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
  const mountTreeWidget = () => {
    const host = document.createElement("div");
    document.body.append(host);
    const tpl = document.createElement("template");
    tpl.innerHTML =
      '<lf-file-tree id="returning-files" source="tree-files"></lf-file-tree>';
    const tree = mountTree(host, walkSource(tpl.content));
    return {
      host,
      tree,
      element: () => /** @type {HTMLElement} */ (host.querySelector("lf-file-tree")),
    };
  };
  /** @param {string[]} paths */
  const listing = (...paths) => ({ files: paths.map((path) => ({ path })) });
  const all = listing("src/a/x.py", "src/b/z.py", "docs/guide.md", "README.md");
  await setFiles(all);
  let mounted = mountTreeWidget();
  const kept = () =>
    [
      .../** @type {string[]} */ (
        readKeptMembers(readAtom, "lf-file-tree", "returning-files", ["closed"])
          .closed ?? []
      ),
    ].sort();
  /** @param {Element | ShadowRoot} root @returns {HTMLElement[]} */
  const rows = (root) =>
    [...root.querySelectorAll("*")].flatMap((node) => [
      ...(node.matches('[role="treeitem"]') ? [/** @type {HTMLElement} */ (node)] : []),
      ...(node.shadowRoot ? rows(node.shadowRoot) : []),
    ]);
  /** @param {string} name */
  const row = (name) =>
    rows(mounted.element()).find((item) => item.getAttribute("aria-label") === name);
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
    // A thread view that closes takes the element away; one that opens again, in a
    // later task, mounts the tree back, and its tree is built anew.
    mounted.tree.close();
    mounted.host.remove();
    await task();
    mounted = mountTreeWidget();
    await settle();
    assert.equal(row("docs")?.getAttribute("aria-expanded"), "false");
    assert.equal(row("src")?.getAttribute("aria-expanded"), "false");
    await fold("src");
    assert.equal(row("a")?.getAttribute("aria-expanded"), "false");
    assert.deepEqual(kept(), ["docs/", "src/a/"]);
  } finally {
    mounted.tree.close();
    mounted.host.remove();
  }
});
