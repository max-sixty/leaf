/* The file tree's update as stories (`Story`, @effect/ui/testing): what opening a file
   and closing folders ask of Leaf, with no page or Trees behind it; and, on an element,
   which folds the tab keeps across a new file list, a departure and a return. Trees'
   rows, search and folds on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { KeepInTab, NavigateToDatum } from "/runtime/widget-services.js";
import {
  FileTree,
  FileTreeMessage,
} from "../../packages/file-tree/widgets/lf-file-tree.js";

const files = [{ path: "README.md" }, { path: "src/main.py", key: "main" }];
const props = {
  value: { files },
  label: "Files",
  linked: true,
  id: "files",
  savedClosed: [],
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
        NavigateToDatum.make({
          reference: "for",
          key: "main",
          success: "Opened src/main.py.",
          missing: "src/main.py is no longer available.",
        }),
      )
      .resolve(NavigateToDatum, Component.noop);
  });
});

test("opening a file asks nothing of Leaf without a key or a reference", () => {
  story({}, (s) => s.send(FileTreeMessage.OpenedFile({ path: "README.md" })));
  story({ linked: false }, (s) =>
    s.send(FileTreeMessage.OpenedFile({ path: "src/main.py" })),
  );
});

test("the folders the reader closed are kept for the tab, and none closed keeps nothing", () => {
  story({}, (s) => {
    s.send(FileTreeMessage.ClosedFolders({ closed: ["src/"] }))
      .expectExact(
        KeepInTab.make({
          key: "file-tree-closed:files",
          value: JSON.stringify(["src/"]),
        }),
      )
      .resolve(KeepInTab, Component.noop);
    s.send(FileTreeMessage.ClosedFolders({ closed: [] }))
      .expectExact(KeepInTab.make({ key: "file-tree-closed:files", value: null }))
      .resolve(KeepInTab, Component.noop);
  });
});

test("the tab keeps only the folders the reader closed, through new file lists and a return", async () => {
  const task = () => new Promise((resolve) => setTimeout(resolve));
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) await task();
  };
  /** @param {string[]} paths */
  const listing = (...paths) => ({ files: paths.map((path) => ({ path })) });
  const all = listing("src/a/x.py", "src/b/z.py", "docs/guide.md", "README.md");
  const el = /** @type {HTMLElement & {value: unknown}} */ (
    document.createElement("lf-file-tree")
  );
  el.id = "returning-files";
  el.value = all;
  document.body.append(el);
  const kept = () => {
    const value = window.lfStorage.tabStore.get("file-tree-closed:returning-files");
    return value === null ? [] : JSON.parse(value).sort();
  };
  /** @param {Element | ShadowRoot} root @returns {HTMLElement[]} */
  const rows = (root) =>
    [...root.querySelectorAll("*")].flatMap((node) => [
      ...(node.matches('[role="treeitem"]') ? [/** @type {HTMLElement} */ (node)] : []),
      ...(node.shadowRoot ? rows(node.shadowRoot) : []),
    ]);
  /** @param {string} name */
  const row = (name) =>
    rows(/** @type {ShadowRoot} */ (el.shadowRoot)).find(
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
    el.value = listing("src/a/x.py", "README.md");
    await settle();
    el.value = all;
    await settle();
    assert.deepEqual(kept(), []);
    // A folder closed inside another closed one stays kept through a new file list.
    await fold("a");
    await fold("src");
    assert.deepEqual(kept(), ["src/", "src/a/"]);
    el.value = listing(
      "src/a/x.py",
      "src/b/z.py",
      "docs/guide.md",
      "README.md",
      "a.md",
    );
    await settle();
    assert.deepEqual(kept(), ["src/", "src/a/"]);
    // A closed folder a list leaves out comes back closed with the list that returns it.
    await fold("docs");
    el.value = listing("src/a/x.py", "README.md");
    await settle();
    el.value = all;
    await settle();
    assert.equal(row("docs")?.getAttribute("aria-expanded"), "false");
    assert.deepEqual(kept(), ["docs/", "src/", "src/a/"]);
    // A thread view that closes takes the element away; one that opens again, in a
    // later task, puts the same element back, and its tree is built anew.
    el.remove();
    await task();
    document.body.append(el);
    await settle();
    assert.equal(row("docs")?.getAttribute("aria-expanded"), "false");
    assert.equal(row("src")?.getAttribute("aria-expanded"), "false");
    await fold("src");
    assert.equal(row("a")?.getAttribute("aria-expanded"), "false");
    assert.deepEqual(kept(), ["docs/", "src/a/"]);
  } finally {
    el.remove();
  }
});
