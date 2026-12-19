/* Compiled from words_survey.ts by build/typescript.mjs; edit that file. */ /* What `leaf-dev words` reads in the page after each press (commands/words.py): what
   the panel's seat says, what the live region said since the last press, the walk's
   position, and where focus stands. */
import { readAtom, walkPosition } from "/runtime/check-api.js";
import { shadowHost } from "/runtime/lib/shadow-tree.js";
import { panelSays } from "./panel_seat.js";

// What the live region has said since the last reading, once `listen` has begun.
let heard                  = null;

/** Begin recording what the live region says, once a document. */
export function listen()       {
  if (heard) return;
  const said           = [];
  const live = document.querySelector(".lf-live");
  if (!live) throw new Error("the page has no live region");
  new MutationObserver(() => {
    const words = live.textContent.trim();
    if (words && words !== said.at(-1)) said.push(words);
  }).observe(live, { childList: true, characterData: true, subtree: true });
  heard = said;
}

/** The element focus stands on, through open shadow roots, named by its tag, its widget
 *  (the nearest custom element holding it, across shadow roots), and a few of its
 *  words. */
export function focus()                                                 {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  if (!node || node === document.body)
    return { kind: "body", name: "the page", panel: false };
  let widget = null;
  for (
    let at                 = node;
    at;
    at = at.parentElement ?? shadowHost(at.getRootNode())
  )
    if (at.localName.includes("-") && at.localName !== "leaf-text") {
      widget = at.localName;
      break;
    }
  const host = shadowHost(node.getRootNode());
  const panel = Boolean(
    node.closest(".lf-floating-panel") ?? host?.closest(".lf-floating-panel"),
  );
  const words = (
    node.getAttribute("aria-label") ??
    (node instanceof HTMLElement ? node.innerText : null) ??
    node.textContent
  )
    .replace(/\s+/g, " ")
    .trim();
  const kind = widget ?? node.getAttribute("role") ?? node.localName;
  return { kind, panel, name: `${kind}${words ? ` “${words.slice(0, 40)}”` : ""}` };
}

/** What the page says and where it stands now, and what the live region said since the
 *  last reading. */
export function read() {
  if (!heard) throw new Error("listen before reading");
  const box = document.querySelector(".lf-fp-field")?.querySelector("leaf-text");
  const press = document.querySelector(".lf-fp-field .lf-compose-press");
  return {
    seat: panelSays(),
    says: box?.getAttribute("data-lf-says") ?? null,
    press: press?.checkVisibility()
      ? [
          press.querySelector(".lf-compose-press-word")?.textContent,
          press.querySelector("kbd")?.textContent,
        ]
          .filter(Boolean)
          .join(" ")
      : null,
    walk: walkPosition(readAtom)?.text ?? null,
    typed: box?.value ?? "",
    heard: heard.splice(0),
    focus: focus().name,
    view:
      document.querySelector(".lf-floating-panel")?.getAttribute("data-lf-open") ??
      null,
    scroll: Math.round(scrollY),
  };
}
