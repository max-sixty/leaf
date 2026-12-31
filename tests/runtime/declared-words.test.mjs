/* What Leaf sets on an element from its declaration alone, so a widget that draws
   nothing needs no module: a reading role's ARIA role and name, and a pane's region. */
import assert from "node:assert/strict";
import test from "node:test";
import { coreServicesLayer } from "/runtime/document-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "./chrome-root.mjs";
import { reviseSource } from "/runtime/records/source-revision.js";

// Page documents paint from the same table (declared-marks.test.mjs).
test("a message's element in a reading role says its ARIA role and its label", async () => {
  adoptRegistry({
    $layer: { identity: "reading-role-aria" },
    "lf-zone": { "reading-role": "pane" },
    "lf-set": { "reading-role": "group" },
  });
  const message = document.createElement("template");
  message.innerHTML =
    '<lf-zone id="queue" label="Queue"><div></div></lf-zone>' +
    '<lf-zone id="log" label="Log" role="log"><div></div></lf-zone>' +
    '<lf-set id="kit" label="Kit" aria-label="Field kit"></lf-set>' +
    '<lf-set id="headed"><h3>Cache choice</h3><p>Redis.</p></lf-set>' +
    '<lf-set id="bare"><p>No heading.</p></lf-set>';
  const nodes = walkSource(message.content, {
    scope: { kind: "message", thread: "t1", message: "m1" },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, nodes, { layer: coreServicesLayer });
  try {
    await afterDraw(() => {});
    const said = (id) => {
      const element = host.querySelector(`#${id}`);
      return ["data-lf-reading-role", "role", "aria-label"].map((name) =>
        element.getAttribute(name),
      );
    };
    assert.deepEqual(said("queue"), ["pane", "region", "Queue"]);
    // The role and the name an author writes are the element's.
    assert.deepEqual(said("log"), ["pane", "log", "Log"]);
    assert.deepEqual(said("kit"), ["group", "group", "Field kit"]);
    // A group without `label` derives `aria-label` from its opening heading, else omits it.
    assert.deepEqual(said("headed"), ["group", "group", "Cache choice"]);
    assert.deepEqual(said("bare"), ["group", "group", null]);
  } finally {
    tree.close();
    host.remove();
  }
});

test("a pane's body is its reading region, and so is a body a revision brings in", async () => {
  adoptRegistry({
    $layer: { identity: "pane-regions" },
    "lf-zone": { "reading-role": "pane" },
  });
  const parse = (html) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return walkSource(template.content);
  };
  const initial = parse(
    '<lf-zone id="queue" label="Queue"><header>Queue</header><div id="first"></div>' +
      "<footer></footer></lf-zone>",
  );
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, initial, { layer: coreServicesLayer });
  try {
    await afterDraw(() => {});
    const pane = host.querySelector("#queue");
    const region = () =>
      [pane, ...pane.children].map((element) => [
        element.localName,
        element.getAttribute("data-lf-scroll-host"),
        element.getAttribute("data-lf-scroll"),
      ]);
    assert.deepEqual(region(), [
      ["lf-zone", "body", null],
      ["header", null, null],
      ["div", null, "body"],
      ["footer", null, null],
    ]);
    const next = parse(
      '<lf-zone id="queue" label="Queue"><header>Queue</header><section></section>' +
        "<footer></footer></lf-zone>",
    );
    tree.revise(reviseSource(initial, next, { held: null, arriving: null }));
    await afterDraw(() => {});
    const body = pane.querySelector("section");
    assert.equal(body.getAttribute("data-lf-scroll"), "body");
  } finally {
    tree.close();
    host.remove();
  }
});
