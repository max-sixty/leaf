/* What a press on a mark of a drawing tells the agent (`aimTargetAt`): the element the
   comment is on, and beside it the name of the mark pressed inside it. */

import assert from "node:assert/strict";
import test from "node:test";

import {
  aimTargetAt,
  captured,
  resolveAnchor,
} from "/runtime/readings/anchor-resolution.js";

/** @param {string} markup */
const page = (markup) => {
  document.body.innerHTML = `<main>${markup}</main>`;
};
/** @param {string} selector */
const pressed = (selector) =>
  captured(aimTargetAt(document.querySelector(selector)))?.anchor;

test("a press on a mark with no id says which mark it was", () => {
  page(`
    <figure id="heat"><svg>
      <circle class="a"><title>2005: 22.3°</title></circle>
      <circle class="b"><title>2006: 24.0°</title></circle>
      <rect class="c"></rect><rect class="d"></rect>
      <g aria-label="Stage" class="e"></g>
      <text class="f">sold</text><text class="g">sold</text>
    </svg><figcaption>Heat</figcaption></figure>
    <p id="builds"><i class="h" data-i="4" data-tip="2 Dec, ci-02"></i><b class="i"></b><b class="j"></b></p>`);
  const names = Object.fromEntries(
    [..."abcdefghij"].map((mark) => [mark, pressed(`.${mark}`)?.name]),
  );
  assert.deepEqual(names, {
    a: "2005: 22.3°",
    b: "2006: 24.0°",
    c: "rect 1 of 2",
    d: "rect 2 of 2",
    e: "Stage",
    f: "sold · text 1 of 2",
    g: "sold · text 2 of 2",
    h: "4 · 2 Dec, ci-02",
    i: "b 1 of 2",
    j: "b 2 of 2",
  });
});

test("words, the element itself and the only mark of its kind take no name", () => {
  page(`
    <figure id="fig"><svg class="whole"><path class="only"></path><text>Heat</text></svg></figure>
    <section id="s"><p class="words">The cutoff <em>moved</em>.</p></section>
    <canvas id="plot"></canvas>`);
  assert.deepEqual(pressed(".only"), { element: "fig" });
  assert.deepEqual(pressed(".whole"), { element: "fig" });
  assert.deepEqual(pressed(".words"), { element: "s" });
  assert.deepEqual(pressed("em"), { element: "s" });
  assert.deepEqual(pressed("canvas"), { element: "plot" });
});

test("a part the author gave an id and a label is one target, and a bare group isn't", () => {
  page(`<figure id="fig"><svg>
    <g id="drawer" aria-label="The drawer"><rect class="front"></rect><rect></rect></g>
    <g id="dots"><circle class="dot"></circle><circle></circle></g>
  </svg></figure>`);
  assert.deepEqual(pressed(".front"), { element: "drawer" });
  assert.deepEqual(pressed(".dot"), { element: "dots", name: "circle 1 of 2" });
});

test("a comment on a mark stands on the whole element, however its marks change", () => {
  page('<figure id="heat"><svg><circle></circle><circle></circle></svg></figure>');
  const anchor = pressed("circle:last-of-type");
  assert.deepEqual(anchor, { element: "heat", name: "circle 2 of 2" });
  const stands = () => {
    const placed = resolveAnchor(/** @type {any} */ (anchor));
    assert.equal(placed?.element, document.getElementById("heat"));
    assert.equal(placed.status, "fallback");
  };
  stands();
  document.querySelector("circle")?.before(document.createElement("circle"));
  stands();
});

test("a press inside a widget's own drawing says what it was on", () => {
  page(
    `<lf-rota id="rota"></lf-rota><figure id="fig"><p class="prose">Told</p></figure>`,
  );
  const rota = /** @type {HTMLElement} */ (document.querySelector("lf-rota"));
  /** @type {any} */ (rota).lfDrawn = { widget: {} };
  rota.innerHTML = `<section class="gap"><p>Amara</p><p>Ben</p></section>
    <span><span class="tab">Alpha</span></span><button><b class="dev">Dev</b> <i>0 h</i></button>
    <button class="lf-ui fourth">Fourth</button>
    <button class="a">Drop here</button><button class="b">Drop here</button>
    <div class="day">Wed 6 Jan</div>
    <ul><li><h3 class="head">Mina</h3><p>${"Gets sick on hills. ".repeat(9)}</p></li></ul>
    <table><tbody><tr><td class="cell">12 June</td><td>Paid</td></tr></tbody></table>
    <button class="bin" title="Remove"><svg><path></path></svg></button>
    <b id="up">Up</b><button class="arrow" aria-labelledby="up"><svg></svg></button>
    <button class="kid"><img alt="Zara"></button>
    <button class="done" title="Delivered">Yes</button>
    <div class="typed" contenteditable="true">half a thought</div>
    <svg><g role="button" aria-label="1 Teas"><rect class="tea"></rect></g></svg>`;
  /** @param {string} label */
  const says = (label) => ({ element: "rota", shown: { label } });
  assert.deepEqual(pressed(".dev"), says("Dev 0 h"));
  assert.deepEqual(pressed(".gap"), { element: "rota" });
  assert.deepEqual(pressed(".tab"), says("Alpha"));
  assert.deepEqual(pressed(".fourth"), says("Fourth"));
  assert.deepEqual(pressed(".b"), says("Drop here · button 4 of 8"));
  assert.deepEqual(pressed(".day"), says("Wed 6 Jan"));
  for (const [at, label] of Object.entries({
    head: "Mina",
    cell: "12 June",
    "bin path": "Remove",
    arrow: "Up",
    "kid img": "Zara",
    done: "Yes",
  }))
    assert.deepEqual(pressed(`.${at}`), says(label));
  assert.deepEqual(pressed(".typed"), { element: "rota" });
  assert.deepEqual(pressed(".tea"), says("1 Teas"));
  assert.deepEqual(pressed(".prose"), { element: "fig" });
});
