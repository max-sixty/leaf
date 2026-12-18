/* What tests/browser/margin/test_pins.py and its journeys namesake do inside the
   page. */
import { type Entry, stand } from "../../dev/leaf_dev/in_page/contributions.js";
import { ReadingRegion, shownParts } from "/runtime/check-api.js";
import { Effect, Mount } from "/vendor/effect-ui.js";

/** A row by contribution on each element `keys` names, keyed `seat-<key>`, holding
 *  `entries` actions; a key already holding a row redraws it with that many. */
export function seatRows(keys: readonly string[], entries: number): void {
  for (const key of keys) {
    const row: Entry[] = [];
    for (let i = 0; i < entries; i++)
      row.push({
        key: `go${i}`,
        glyph: String.fromCharCode(65 + i),
        label: `Go ${key} ${i}`,
      });
    stand(`seat-${key}`, key, { entries: row });
  }
}

type Edges = { left: number; top: number; right: number; bottom: number };
const edges = ({ left, top, right, bottom }: Edges): Edges => ({
  left,
  top,
  right,
  bottom,
});

/** The boxes of the parts the element `id` shows (dom/visual-parts.ts, `shownParts`),
 *  the visible entries of its row, and the row's own box, each by its edges in the
 *  window. */
export function pinParts(id: string): {
  parts: Edges[];
  entries: Edges[];
  carrier: Edges;
} {
  const target = document.getElementById(id);
  const row = document.querySelector(`[data-lf-margin-for="${id}"]`);
  if (!target || !row) throw new Error(`no row stands for #${id}`);
  return {
    parts: shownParts(target)
      .flatMap((part) => [...part.getClientRects()])
      .filter((box) => box.width && box.height)
      .map(edges),
    entries: [...row.querySelectorAll(".lf-margin-entry")]
      .filter((entry) => entry.checkVisibility())
      .map((entry) => edges(entry.getBoundingClientRect())),
    carrier: edges(row.getBoundingClientRect()),
  };
}

/** Make `#reader-host` a reader: a shadow tree whose scrolling box, a reading region
 *  named "reader" (`asReadingRegion`'s Mount), slots the host's children. Its
 *  `#ask-help` button, once pressed, says "Channel explanation". */
export function mountReader(): void {
  const host = document.getElementById("reader-host");
  if (!host) throw new Error("no #reader-host");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<section data-lf-scroll="reader" style="height:240px; overflow:auto">' +
    '<slot></slot><div style="height:400px"></div></section>';
  host.setAttribute("data-lf-scroll-host", "reader");
  // Leaf hears a shadow root whose host has said `lf-connect`.
  host.dispatchEvent(
    new CustomEvent("lf-connect", { bubbles: true, composed: true, cancelable: true }),
  );
  const box = root.firstElementChild;
  if (!box) throw new Error("the reader drew no box");
  Effect.runFork(
    Mount.run(ReadingRegion, {
      node: box,
      args: { name: "reader" },
      send: () => Effect.void,
    }).pipe(Effect.scoped),
  );
  document.getElementById("ask-help")?.addEventListener("click", (event) => {
    if (event.currentTarget instanceof HTMLElement)
      event.currentTarget.textContent = "Channel explanation";
  });
}
