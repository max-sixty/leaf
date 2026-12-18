/* Compiled from reading_pieces.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_reading_pieces.py runs inside the page: the page's reading
   kept in pieces (readings/passages.ts), and a search over it
   (readings/passage-search.ts, `pageMatches`). */
import { pageMatches, pageText, readingParts, registry } from "/runtime/check-api.js";
import { shadowStage } from "/runtime/widget-api.js";

const datum = (id        , inner        ) =>
  `<div id="${id}" data-lf-projection="w" data-lf-datum="${id}">${inner}</div>`;

const outro = () => {
  const outro = document.querySelector("#outro");
  if (!outro) throw new Error("the page has no #outro");
  return outro;
};

let generation = 0;
// A new layer generation, which every kept reading answers to, with `lf-staged`
// declared as a widget drawing a shadow tree.
const fresh = () => {
  registry["lf-staged"] = { shadow: true };
  registry.$layer = { ...registry.$layer, generation: `pieces-${(generation += 1)}` };
};

/** Stage a declared tree of two parts before the outro, the first's paragraph holding
 *  `first` after its words, the second a slot; give the host a child; read the page;
 *  then with `change` `add` put a slot in the first part's paragraph, or with `remove`
 *  take the one there out. The words after the title as the kept reading has them
 *  then, and as a fresh reading has them. */
export function slotMove(
  first        ,
  change                  ,
)                                      {
  fresh();
  const host = document.createElement("lf-staged");
  outro().before(host);
  const template = document.createElement("template");
  template.innerHTML =
    datum("ps", `<p id="sp">Staged ${first}</p>`) + datum("pt", "<p><slot></slot></p>");
  shadowStage(host, [...template.content.childNodes]);
  host.innerHTML = "<i>Other</i>";
  for (const root of readingParts()) pageText(root);
  const staged = host.shadowRoot?.getElementById("sp");
  if (!staged) throw new Error("the stage holds no #sp");
  if (change === "add") staged.append(document.createElement("slot"));
  else {
    const slot = staged.querySelector("slot");
    if (!slot) throw new Error("the first part holds no slot to take out");
    slot.remove();
  }
  const words = () =>
    readingParts().map((root) => pageText(root).raw.replaceAll("\u0000", "|"));
  const kept = words();
  fresh();
  return { kept, fresh: words() };
}

/** Put prose and two parts before the outro, each saying `needle`, and take every match
 *  a search for it finds, in order: the words of the text node it starts in, and
 *  whether the search had by then asked any element inside the second part where it
 *  stands. */
export function needles()                      {
  const box = document.createElement("section");
  box.innerHTML =
    "<p>needle in the intro</p>" +
    datum("a", "<p>a needle in a</p>") +
    "<p>needle between</p>" +
    datum("b", "<p>b needle in b</p><p>needle again in b</p>") +
    "<p>last needle</p>";
  outro().before(box);
  const second = box.querySelector("#b");
  if (!second) throw new Error("the section holds no #b");
  const { matches } = Element.prototype;
  let asked = 0;
  Element.prototype.matches = function (               selector        ) {
    if (this !== second && second.contains(this)) asked += 1;
    return matches.call(this, selector);
  }                  ;
  const taken                      = [];
  try {
    for (const match of pageMatches("needle"))
      if (match?.[0]) taken.push([match[0].node.data, asked > 0]);
    return taken;
  } finally {
    Element.prototype.matches = matches;
  }
}
