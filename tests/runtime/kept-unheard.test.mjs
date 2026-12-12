import "/runtime/stage-integration.js";
/* Some of what a reading of the page reads is not what the page's reading hears: a
   datum's source and identity, or a role that makes a picture's holder a press. A
   change to one reaches a reading kept from it (state/kept.js) through its announcement,
   the document presented (`presentDocument`) or a widget's layout changing
   (`lf-layout`), which its reader follows. */
import assert from "node:assert/strict";
import test from "node:test";

import {
  datumLabel,
  resolveAnchor,
  unclaimedVisualGesture,
} from "/runtime/readings/anchor-resolution.js";
import { DATUM } from "/runtime/readings/passages.js";
import { kept } from "/runtime/state/kept.js";
import { registry } from "/runtime/state/registry.js";
import { presentDocument } from "/runtime/state/semantic-state.js";

// `<lf-w>`'s tag declares bound data, so the data it draws are its own.
Object.assign(registry, {
  "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
});

test("a kept datum's place follows its source's revision once the document is presented", async () => {
  Object.assign(registry, { $layer: { generation: "kept-unheard-datum" } });
  document.body.innerHTML =
    '<main><lf-w id="w"><div id="row" data-lf-projection ' +
    'data-lf-datum="row" data-lf-source="feed" data-lf-identity="i1" ' +
    'data-lf-source-revision="r1">Row words</div></lf-w></main>';
  const anchor = {
    section: "w",
    datum: "row",
    identity: "i1",
    source: "feed",
    source_revision: "r1",
  };
  const where = (/** @type {ReturnType<typeof resolveAnchor>} */ found) => [
    found?.kind,
    found?.status,
  ];
  const placed = kept(() => where(resolveAnchor(anchor)));
  assert.deepEqual(placed(), where(resolveAnchor(anchor)));
  for (const at of document.querySelectorAll("[data-lf-source-revision]"))
    at.setAttribute("data-lf-source-revision", "r2");
  document.querySelector("#row")?.setAttribute("data-lf-identity", "i2");
  await presentDocument();
  assert.deepEqual(placed(), where(resolveAnchor(anchor)));
  document.body.replaceChildren();
});

// How many times `read` searches an element for a widget's data.
/** @param {() => void} read */
const datumSearches = (read) => {
  const native = Element.prototype.querySelectorAll;
  let searches = 0;
  Element.prototype.querySelectorAll = function (/** @type {string} */ selector) {
    if (selector === DATUM) searches += 1;
    return native.call(this, selector);
  };
  try {
    read();
  } finally {
    Element.prototype.querySelectorAll = native;
  }
  return searches;
};

// A presentation places every thread on a widget's data and names each in several
// views, so on a page of many such threads those reads share one search of the widget,
// made again once the document is presented.
test("placing and naming threads on a widget's data searches it once per presentation", async () => {
  Object.assign(registry, { $layer: { generation: "kept-unheard-datum-index" } });
  const rows = ["a", "b", "c", "d"];
  document.body.innerHTML =
    '<main><lf-w id="w">' +
    rows
      .map(
        (row) =>
          `<div data-lf-projection data-lf-datum="${row}" ` +
          `data-lf-datum-label="Row ${row}">Row ${row} words</div>`,
      )
      .join("") +
    "</lf-w></main>";
  const anchors = rows.map((row) => ({ section: "w", datum: row }));
  const read = () => {
    for (const anchor of anchors)
      for (let view = 0; view < 3; view += 1) {
        assert.equal(resolveAnchor(anchor)?.status, "exact");
        assert.equal(datumLabel(anchor), `Row ${anchor.datum}`);
      }
  };
  await presentDocument();
  assert.equal(datumSearches(read), 1);
  assert.equal(datumSearches(read), 0);
  document
    .querySelector('[data-lf-datum="b"]')
    ?.setAttribute("data-lf-datum-label", "Row b2");
  await presentDocument();
  assert.equal(
    datumSearches(() => assert.equal(datumLabel(anchors[1]), "Row b2")),
    1,
  );
  document.body.replaceChildren();
});

test("whether a picture's holder is a press follows a widget's layout changing", () => {
  document.body.innerHTML = '<main><div id="holder"><img id="pic" alt=""></div></main>';
  const picture = /** @type {Element} */ (document.querySelector("#pic"));
  const holder = /** @type {Element} */ (document.querySelector("#holder"));
  const unclaimed = kept(() => unclaimedVisualGesture(picture));
  assert.equal(unclaimed(), true);
  holder.setAttribute("role", "button");
  holder.dispatchEvent(new CustomEvent("lf-layout", { bubbles: true, composed: true }));
  assert.equal(unclaimed(), unclaimedVisualGesture(picture));
  assert.equal(unclaimed(), false);
  document.body.replaceChildren();
});
