/* Where a `refers` attribute resolves, for `navigateToDatum` and a widget's data input
   alike: in the referrer's own message before the page, never in another message. And
   `navigateToDatum` handed an attribute its entry doesn't declare is the caller's
   error. */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { indexSourceById, walkSource } from "/runtime/readings/authored-tree.js";
import { reviseSource } from "/runtime/records/leaf-root.js";
import { referencedElement, requireReference } from "/runtime/readings/references.js";
import { registry } from "/runtime/state/registry.js";
import {
  dropSourceIndex,
  PAGE_OUTPUT_SCOPE,
  setSourceIndex,
} from "/runtime/state/widget-output.js";

beforeEach(() => {
  for (const tag of Object.keys(registry)) delete registry[tag];
  Object.assign(registry, {
    "lf-driver": {
      refers: { for: {} },
    },
    "lf-target": {},
  });
});

const target = (id, parts) => {
  const element = document.createElement("lf-target");
  element.id = id;
  for (const part of parts) {
    const child = document.createElement("span");
    child.dataset.part = part;
    element.append(child);
  }
  return element;
};

const driver = (id, refers) => {
  const element = document.createElement("lf-driver");
  if (id) element.id = id;
  element.setAttribute("for", refers);
  return element;
};

// Which document a reference landed in, named rather than compared as elements: an
// element in a failing assertion's diff is inspected down its whole tree.
const home = (caller, from = null) =>
  referencedElement(caller, "for", from)?.parentElement.dataset.home ?? "nothing";

test("a reference resolves from Source in its own message before the page, and never in another message", () => {
  document.body.innerHTML =
    "<div class='lf-chrome'></div><header data-home='header'></header>" +
    "<main data-home='page'></main><footer data-home='footer'></footer>";
  const main = document.querySelector("main");
  const chrome = document.querySelector(".lf-chrome");
  main.append(target("code", ["a"]), target("page-only", ["a"]));
  document.querySelector("header").append(target("header-only", ["a"]));
  document.querySelector("footer").append(target("footer-only", ["a"]));
  const [mine, theirs] = ["mine", "theirs"].map((name) => {
    const body = document.createElement("div");
    body.className = "lf-msg-body";
    body.dataset.home = name;
    chrome.append(body);
    return body;
  });
  mine.append(target("code", ["b"]));
  theirs.append(target("elsewhere", ["c"]));

  const msgScope = { kind: "message", thread: "t1", message: "m1" };
  const inMessage = driver("d", "code");
  mine.append(inMessage);
  const onPage = driver("p", "code");
  main.append(onPage);

  const setFor = (scope, id, refers) =>
    setSourceIndex(
      scope,
      new Map([
        [id, { tag: "lf-driver", key: `id:${id}`, attrs: { id, for: refers } }],
      ]),
    );

  const msgCaller = { id: "d", tag: "lf-driver", scope: msgScope, key: "id:d" };
  const pageCaller = {
    id: "p",
    tag: "lf-driver",
    scope: PAGE_OUTPUT_SCOPE,
    key: "id:p",
  };
  let msgToken = setFor(msgScope, "d", "code");
  let pageToken = setFor(PAGE_OUTPUT_SCOPE, "p", "code");
  try {
    // Clearing live attributes proves resolution reads Source, not the DOM element.
    inMessage.removeAttribute("for");
    onPage.removeAttribute("for");

    assert.equal(home(msgCaller, inMessage), "mine");
    msgToken = setFor(msgScope, "d", "page-only");
    assert.equal(home(msgCaller, inMessage), "page");
    msgToken = setFor(msgScope, "d", "elsewhere");
    assert.equal(home(msgCaller, inMessage), "nothing");

    assert.equal(home(pageCaller), "page");
    for (const name of ["header", "footer"]) {
      pageToken = setFor(PAGE_OUTPUT_SCOPE, "p", `${name}-only`);
      assert.equal(home(pageCaller), name);
      msgToken = setFor(msgScope, "d", `${name}-only`);
      assert.equal(home(msgCaller, inMessage), name);
    }
    pageToken = setFor(PAGE_OUTPUT_SCOPE, "p", "elsewhere");
    assert.equal(home(pageCaller), "nothing");
  } finally {
    dropSourceIndex(msgScope, msgToken);
    dropSourceIndex(PAGE_OUTPUT_SCOPE, pageToken);
  }
});

test("an attribute the referrer's entry does not declare is the caller's error", () => {
  assert.throws(() => requireReference("lf-driver", "about"), TypeError);
  assert.doesNotThrow(() => requireReference("lf-driver", "for"));
});

test("referencedElement resolves id'd and un-id'd widgets from Source across revisions without reading the caller element", () => {
  document.body.innerHTML =
    "<main data-home='page'><lf-target id='first'></lf-target><lf-target id='second'></lf-target></main>";
  const wrap = (html) => {
    const box = document.createElement("div");
    box.innerHTML = html;
    return walkSource(box);
  };
  const nodes1 = wrap(
    '<lf-driver id="nav-driver" for="first"></lf-driver><lf-driver for="first"></lf-driver>',
  );
  const idCaller = {
    id: "nav-driver",
    tag: "lf-driver",
    scope: PAGE_OUTPUT_SCOPE,
    key: nodes1[0].key,
  };
  const keylessIdCaller = {
    id: "",
    tag: "lf-driver",
    scope: PAGE_OUTPUT_SCOPE,
    key: nodes1[1].key,
  };
  const token1 = setSourceIndex(PAGE_OUTPUT_SCOPE, indexSourceById(nodes1));
  try {
    assert.equal(referencedElement(idCaller, "for")?.id, "first");
    assert.equal(referencedElement(keylessIdCaller, "for")?.id, "first");
    // A keyed revision updates both Source nodes while keeping their Seat keys.
    const nodes2 = reviseSource(
      nodes1,
      wrap(
        '<lf-driver id="nav-driver" for="second"></lf-driver><lf-driver for="second"></lf-driver>',
      ),
      { held: "/r1", arriving: "/r2" },
    );
    assert.equal(nodes2[1].key, nodes1[1].key);
    const token2 = setSourceIndex(PAGE_OUTPUT_SCOPE, indexSourceById(nodes2));
    assert.equal(referencedElement(idCaller, "for")?.id, "second");
    assert.equal(referencedElement(keylessIdCaller, "for")?.id, "second");
    dropSourceIndex(PAGE_OUTPUT_SCOPE, token2);
  } finally {
    dropSourceIndex(PAGE_OUTPUT_SCOPE, token1);
  }
});
