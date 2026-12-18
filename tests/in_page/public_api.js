/* Compiled from public_api.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_public_api.py and its journeys namesake do inside the page,
   through the public API a package reads (widget-api.ts) and the diagnostic entry. */
import { reveal as revealElement } from "/runtime/check-api.js";
import { readAtom, retainUserIntent, says } from "/runtime/widget-api.js";

// The write watch hands the page `lfUnwatched` (tests/write_watch.js), a window global
// because the watch is an init script: what a synchronous reading inside it writes is
// the reader's, not the page's.
const unwatched =    (read         )    => {
  const watch          = Reflect.get(window, "lfUnwatched");
  if (typeof watch !== "function") throw new Error("the write watch is not installed");
  return watch(read);
};

/** For each case, the markup by its name: the lines `says` reads from it in the lines
 *  format, and the words the browser shows for it (`innerText`) without Leaf's own
 *  chrome, each with its runs of line breaks taken as one, since the lines keep
 *  boundaries and not the browser's paragraph spacing. */
export function formattedLines(
  cases                        ,
)                                                   {
  const normalize = (text        ) => text.replace(/\n{2,}/g, "\n");
  return unwatched(() =>
    Object.fromEntries(
      Object.entries(cases).map(([name, html]) => {
        const root = document.createElement("section");
        root.innerHTML = html;
        document.body.append(root);
        const lines = says(readAtom, root, { format: "lines" });
        for (const chrome of root.querySelectorAll(".lf-ui")) chrome.remove();
        const shown = root.innerText;
        root.remove();
        return [name, { lines: normalize(lines), shown: normalize(shown) }];
      }),
    ),
  );
}

/** Reveal `target`, opening whatever conceals it as Leaf's travel does, and wait for
 *  what the reveal started to be presented. */
export async function reveal(target         )                {
  await revealElement(target, retainUserIntent()).ready;
}
