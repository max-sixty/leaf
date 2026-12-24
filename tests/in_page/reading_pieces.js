/* Compiled from reading_pieces.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/reading-pieces.spec.ts runs inside the page: the page's
   words as the walk keeps them (readings/passages.ts), and a search over them
   (readings/passage-search.ts, `pageMatches`). */
import { pageMatches, pageText, registry } from "/runtime/check-api.js";
import { shadowStage } from "/runtime/widget-api.js";

const datum = (id        , inner        ) =>
  `<div id="${id}" data-lf-projection="w" data-lf-datum="${id}">${inner}</div>`;

const outro = () => {
  const outro = document.querySelector("#outro");
  if (!outro) throw new Error("the page has no #outro");
  return outro;
};

let layers = 0;
// A new layer identity, which every kept reading answers to, with `lf-staged`
// declared as a widget drawing a shadow tree.
const fresh = () => {
  registry["lf-staged"] = { shadow: true };
  registry.$layer = { ...registry.$layer, identity: `pieces-${(layers += 1)}` };
};

/** Stage a declared tree of two parts before the outro, the first's paragraph holding
 *  `first` after its words, the second a slot; give the host a child; read the page;
 *  then with `change` `add` put a slot in the first part's paragraph, or with `remove`
 *  take the one there out. The words after the title as the kept reading has them
 *  then, and as a fresh reading has them. */
export function slotMove(
  first        ,
  change                  ,
)                                  {
  fresh();
  const host = document.createElement("lf-staged");
  outro().before(host);
  const template = document.createElement("template");
  template.innerHTML =
    datum("ps", `<p id="sp">Staged ${first}</p>`) + datum("pt", "<p><slot></slot></p>");
  shadowStage(host, [...template.content.childNodes]);
  host.innerHTML = "<i>Other</i>";
  pageText(document.body);
  const staged = host.shadowRoot?.getElementById("sp");
  if (!staged) throw new Error("the stage holds no #sp");
  if (change === "add") staged.append(document.createElement("slot"));
  else {
    const slot = staged.querySelector("slot");
    if (!slot) throw new Error("the first part holds no slot to take out");
    slot.remove();
  }
  const words = () => pageText(document.body).raw.replaceAll("\u0000", "|");
  const kept = words();
  fresh();
  return { kept, fresh: words() };
}

/** Put prose and two parts before the outro, each saying `needle`, and take the text
 *  node each match a search for it finds starts in, in order. */
export function needles()           {
  const box = document.createElement("section");
  box.innerHTML =
    "<p>needle in the intro</p>" +
    datum("a", "<p>a needle in a</p>") +
    "<p>needle between</p>" +
    datum("b", "<p>b needle in b</p><p>needle again in b</p>") +
    "<p>last needle</p>";
  outro().before(box);
  return [...pageMatches("needle")].flatMap((match) => match?.[0]?.node.data ?? []);
}

/** The words each search in `queries` finds in `markup`, put before the outro. */
export function finds(markup        , queries          )             {
  const box = document.createElement("section");
  box.innerHTML = markup;
  outro().before(box);
  return queries.map((query) =>
    [...pageMatches(query)].flatMap((match) =>
      match
        ? [match.map(({ node, start, end }) => node.data.slice(start, end)).join("|")]
        : [],
    ),
  );
}
