/* Where a stored quote stands when the page doesn't show its words once
   (`resolveAnchor`): on its section, as a fallback, or nowhere where the anchor names
   none or names a section the page doesn't hold. An agent's quote of words the page's
   files don't hold once carries no context, so words its section shows twice stand on
   the section too, even where one copy fills a passage cell, which an empty side
   would confirm. */

import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";

import {
  anchorForRange,
  quoteRepeats,
  resolveAnchor,
} from "/runtime/readings/anchor-resolution.js";
import { registry } from "/runtime/state/registry.js";

useBoot();

/** @param {string} markup @param {string} identity */
const page = (markup, identity) => {
  Object.assign(registry, { $layer: { identity } });
  document.body.innerHTML = `<main>${markup}</main>`;
};

test("words their section no longer shows stand on the section", () => {
  page('<p id="s">The cutoff moved.</p>', "quote-fallback-gone");
  const section = document.getElementById("s");
  const placed = resolveAnchor({ element: "s", quote: "The retry budget" });
  assert.equal(placed?.kind, "element");
  assert.equal(placed.element, section);
  assert.equal(placed.exact, false);
  assert.equal(placed.status, "fallback");
  assert.equal(resolveAnchor({ element: null, quote: "The retry budget" }), null);
  assert.equal(resolveAnchor({ element: "gone", quote: "The retry budget" }), null);
});

test("a section the page doesn't hold places its words nowhere, though the page shows them", () => {
  page('<p id="s">The cutoff moved.</p>', "quote-fallback-missing");
  assert.equal(resolveAnchor({ element: "gone", quote: "cutoff" }), null);
  assert.equal(resolveAnchor({ element: null, quote: "cutoff" })?.kind, "passage");
});

test("words a section shows once stand on them, whatever the anchor left out", () => {
  page('<p id="s">The cutoff moved.</p>', "quote-fallback-once");
  const placed = resolveAnchor({ element: "s", quote: "cutoff" });
  assert.equal(placed?.kind, "passage");
  assert.equal(placed.exact, true);
});

test("an agent's quote of words its section shows twice names neither copy", () => {
  page(
    '<div id="s"><span contenteditable="true">MARK</span> then MARK again</div>',
    "quote-fallback-twice",
  );
  const agents = resolveAnchor({ element: "s", quote: "MARK" });
  assert.equal(agents?.kind, "element");
  assert.equal(agents.status, "fallback");
  assert.equal(quoteRepeats({ element: "s", quote: "MARK" }), true);
  assert.equal(quoteRepeats({ element: "s", quote: "then" }), false);
  assert.equal(quoteRepeats({ element: "s", quote: "absent" }), false);
  // A selection's empty sides say the copy fills its cell, which only the first does.
  const selected = resolveAnchor({
    element: "s",
    quote: "MARK",
    prefix: "",
    suffix: "",
  });
  assert.equal(selected?.kind, "passage");
  assert.equal(selected.segments[0]?.node.parentElement?.localName, "span");
});

test("a passage among padded emoji confirms its neighbors", () => {
  const markers = "🔴🟢🟡🔵🟣🟤🟠🟥🟩🟦🔴🟢🟡🔵🟣🟤";
  const pad = "   ";
  assert.ok(
    [...markers].every((c) => (c.codePointAt(0) ?? 0) > 0xffff),
    "BMP markers will not reproduce UTF-16 vs code-point context drift",
  );
  assert.ok(pad.length === 3 || pad.length === 4);
  const run = [...markers].map((m) => `${m}${pad}`).join("");
  const phrase = "TARGET PHRASE";
  page(
    `<section id="astral">` +
      `<p>Ordinary prose ahead of the first copy here. ${phrase} and a tail.</p>` +
      `<p>A divider paragraph between the copies.</p>` +
      `<p>${run}${phrase} and a tail.</p>` +
      `</section>`,
    "quote-fallback-astral",
  );
  const copy = /** @type {Text} */ (
    document.querySelectorAll("#astral p")[2]?.firstChild
  );
  const at = copy.data.indexOf(phrase);
  const range = document.createRange();
  range.setStart(copy, at);
  range.setEnd(copy, at + phrase.length);
  const anchor = anchorForRange(range);
  assert.ok(anchor);
  const resolved = resolveAnchor(anchor);
  assert.equal(resolved?.kind, "passage");
  assert.equal(resolved.segments[0]?.node, copy);
  assert.equal(resolved.segments[0]?.start, at);
});

test("a repeated passage at a section edge or document tail anchors where it was picked", () => {
  const phrase = "the run is retried until it lands.";
  const edge =
    '<section id="edge">' +
    "<p>First pass: when the deploy fails again in the night, the run is retried until it lands. Nothing else moves.</p>" +
    "<p>Second pass: when the deploy fails again in the night, the run is retried until it lands.</p>" +
    "</section>";
  const tail =
    '<section id="tail"><p>Rollout resumes once the queue drains completely.</p></section>';
  for (const [label, markup, emptySuffix] of [
    ["closes-its-section", `${edge}${tail}`, false],
    ["ends-the-document", edge, true],
  ]) {
    page(/** @type {string} */ (markup), `quote-fallback-${label}`);
    const closing = /** @type {Text} */ (
      document.querySelectorAll("#edge p")[1]?.firstChild
    );
    const at = closing.data.indexOf(phrase);
    const range = document.createRange();
    range.setStart(closing, at);
    range.setEnd(closing, at + phrase.length);
    const anchor = anchorForRange(range);
    assert.ok(anchor, String(label));
    if (emptySuffix) assert.equal(anchor.suffix, "", String(label));
    const resolved = resolveAnchor(anchor);
    assert.equal(resolved?.kind, "passage", String(label));
    assert.equal(resolved.segments[0]?.node, closing, String(label));
    assert.equal(resolved.segments[0]?.start, at, String(label));
  }
});

test("one neighbor is not enough to identify a revised comment", () => {
  const phrase = "The version stamp never lands";
  // No whitespace between <section id="thin"> and <p> so the opening copy stores an empty prefix.
  page(
    `<section id="thin"><p>${phrase}. Retries are capped at three.</p>` +
      `<p>An unrelated middle paragraph.</p>` +
      `<p>Queue drain runs first. ${phrase}. Retries are capped at three.</p>` +
      `</section>`,
    "quote-fallback-thin",
  );
  const first = /** @type {Text} */ (
    document.querySelectorAll("#thin p")[0]?.firstChild
  );
  const range = document.createRange();
  range.setStart(first, 0);
  range.setEnd(first, phrase.length);
  const anchor = anchorForRange(range);
  assert.ok(anchor);
  assert.equal(resolveAnchor(anchor)?.kind, "passage");
  // Rewrite only the commented copy's trailing neighbor; the untouched copy must not steal it.
  first.data = `${phrase}. Backoff is capped at three.`;
  const revised = resolveAnchor(anchor);
  assert.equal(revised?.kind, "element");
  assert.equal(revised.status, "fallback");
  assert.equal(revised.element, document.getElementById("thin"));
});
