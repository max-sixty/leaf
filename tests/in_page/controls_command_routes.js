/* Compiled from controls_command_routes.ts by build/typescript.mjs; edit that file. */ /* The keys tests/e2e/browser/controls/command-routes.spec.ts gives the scope around its
   probe widget (keyboard.ts, `giveKeys`), and how often they have run; and the native
   controls a page's script offers there. */
import { giveKeys } from "./keyboard.js";
import { offerAttributes } from "/runtime/lib/controls.js";

let runs = 0;

/** Give `element`, which stands around the probe widget, a command of its own by `1`,
 *  as the widget's own answers take. */
export function giveOuterDigit(element             )       {
  giveKeys(element, {
    title: "Outside the widget",
    rows: [
      {
        command: "probe.outer",
        keys: ["1"],
        title: "Apply the outer action",
        run: () => {
          runs += 1;
        },
      },
    ],
  });
}

/** How many times the outer command has run. */
export function outerRuns()         {
  return runs;
}

/** A `tag` with id `id` reading `words`, marked as Leaf marks the controls it builds
 *  (`offerAttributes`), as a widget's own script builds one after load. */
function offered                           (
  tag   ,
  id        ,
  words        ,
)                           {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(offerAttributes(tag)))
    node.setAttribute(name, value);
  node.id = id;
  node.textContent = words;
  return node;
}

/** Open `details` with an offered summary (`offered`). */
export function offerSummary(details             , id        , words        )       {
  details.prepend(offered("summary", id, words));
}

/** End `element` with an offered link to `href` (`offered`). */
export function offerLink(
  element             ,
  id        ,
  words        ,
  href        ,
)       {
  const link = offered("a", id, words);
  link.href = href;
  element.append(link);
}
