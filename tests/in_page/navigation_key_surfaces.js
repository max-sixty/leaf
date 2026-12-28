/* Compiled from navigation_key_surfaces.ts by build/typescript.mjs; edit that file. */ /* The key tests/e2e/browser/navigation/key-surfaces.spec.ts gives an element of its own
   (keyboard.ts, `giveKeys`), and how often it has run, and the words a page script says
   in the live region (lib/widget-events.ts, `ANNOUNCE`). */
import { ANNOUNCE } from "/runtime/lib/widget-events.js";
import { giveKeys } from "./keyboard.js";

let runs = 0;

/** Give `owner` F2 for a command that runs before the browser answers the same press
 *  (`native`). */
export function giveNativeCompanion(owner             )       {
  giveKeys(owner, {
    title: "A native companion",
    rows: [
      {
        command: "test.native-companion",
        keys: ["F2"],
        title: "Run before the browser",
        native: true,
        run: () => {
          runs += 1;
        },
      },
    ],
  });
}

/** How many times the native companion's command has run. */
export function companionRuns()         {
  return runs;
}

let live                                                                     = null;

/** Note the page's live region and where the focus stands, and hear each arrival of
 *  words in the region from here on. */
export function hearLiveRegion()       {
  const region = document.querySelector(".lf-live");
  if (!region) throw new Error("the page has no live region");
  const heard           = [];
  live = { region, focus: document.activeElement, heard };
  new MutationObserver(() => {
    if (region.textContent) heard.push(region.textContent);
  }).observe(region, { childList: true, characterData: true, subtree: true });
}

/** Say `words` in the page's live region `times` times in one task, as a page's own
 *  script does. */
export function announce(words        , times        )       {
  for (let time = 0; time < times; time += 1) {
    const said                                  = new CustomEvent(ANNOUNCE, {
      detail: words,
    });
    window.dispatchEvent(said);
  }
}

const heard = () => {
  if (!live) throw new Error("nothing hears the live region");
  return live;
};

/** Whether `words` have arrived in the live region `times` times since
 *  `hearLiveRegion`, each differing from the one before it, as a listener needs. */
export function arrived(words        , times        )          {
  const said = heard().heard.filter((text) => text.trim() === words);
  return said.length === times && said.every((text, at) => text !== said[at - 1]);
}

/** Whether the live region is still the element `hearLiveRegion` noted, and the focus
 *  still where it stood. */
export function regionAndFocusKept()          {
  const { region, focus } = heard();
  return (
    document.querySelector(".lf-live") === region && document.activeElement === focus
  );
}
