/* The in-page halves of the inputs that bring a tab to one of `leaf-dev stills`' states
   (`dev/ts/lib/states/`, `State.drive`). */
import { documentRuntime } from "/runtime/check-api.js";
import { Draft } from "/runtime/effect-widget.js";
import { failureBox, reportFailure } from "/runtime/lib/failure.js";
import { layoutChanged } from "./layout_passes.js";
import { quoteRange } from "./quotes.js";

/** A full-width exhibit, prepended to the document's `main`, that failed to render its
 *  source. */
export function failExhibit(): void {
  const host = document.createElement("div");
  host.id = "failed-exhibit";
  host.dataset["lfSpace"] = "available";
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  main.prepend(host);
  const error = new Error("The exhibit could not render its source.");
  host.append(
    failureBox("div", error, "source row: " + "unbroken_source_value_".repeat(12)),
  );
  reportFailure(host, error);
}

/** The user's unsent edit of `#ed-opening`: a long paragraph and a short line. */
export function saveOpeningEdit(): void {
  documentRuntime.registry.set(
    Draft.family({ id: "ed-opening", verb: "edit" }),
    "Last quarter our CI cache hit rate held steady at 94%, yet median build " +
      "time climbed from 2m 50s to 4m 36s, because hit rate only counts whether " +
      "a runner found an archive, not what moving that archive cost.\n\n" +
      "Split the archive before the next release.",
  );
}

/** The boxes of the first `words` the page's `main` holds, one for each line they lie
 *  on, with the element their first word is in scrolled to the window's middle. */
export function wordLines(words: string) {
  const main = document.querySelector("main");
  const range = main && quoteRange(main, words);
  if (!range) throw new Error(`“${words}” is not in the page's main`);
  range.startContainer.parentElement?.scrollIntoView({
    block: "center",
    behavior: "instant",
  });
  return [...range.getClientRects()].map((box) => box.toJSON());
}

/** The middle of the character at `at` in the first run of `words` under `el`. */
export function charMiddle(el: Element, words: string, at: number): [number, number] {
  const range = quoteRange(el, words);
  if (!range) throw new Error(`“${words}” is not in ${el.localName}`);
  range.setStart(range.startContainer, range.startOffset + at);
  range.setEnd(range.startContainer, range.startOffset + 1);
  const box = range.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Move each of `widget`'s thread outlets out to the end of the document's `main`, and
 *  say the widget's layout changed, as a widget that moves them says it. */
export function moveOutlets(widget: Element): void {
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  for (const outlet of widget.querySelectorAll(".lf-diff-thread-outlet"))
    main.append(outlet);
  layoutChanged(widget);
}
