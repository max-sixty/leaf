/* Compiled from controls_theme_and_device.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/controls/theme-and-device.spec.ts and its journeys namesake do
   inside the page. */
import { offerActionElement, offerAttributes } from "/runtime/lib/controls.js";
import { backgroundFlash, dressCode } from "/runtime/widget-api.js";

function leafButton(role                   , words        )                    {
  const button = offerActionElement(document.createElement("button"), role);
  button.textContent = words;
  return button;
}

/** Add a word press and a field Leaf builds by role, as a widget builds them
 *  (`offerActionElement`, `offerAttributes`), to the page's `#controls`: Leaf's own controls,
 *  which wear their faces with a theme or without one. */
export function addLeafControls()       {
  const holder = document.getElementById("controls");
  if (!holder) throw new Error("no #controls on the page");
  const press = leafButton("word", "Recompute");
  press.id = "press";
  const field = document.createElement("input");
  field.type = "text";
  for (const [name, value] of Object.entries(
    offerAttributes("input", "", { type: "text" }),
  ))
    field.setAttribute(name, value);
  field.id = "field";
  field.setAttribute("aria-label", "Volume");
  holder.append(press, " ", field);
}

/** Add two commit presses Leaf builds by role to the page's `#controls`: `#commit`,
 *  and `#done`, which stands pressed. */
export function addLeafCommits()       {
  const holder = document.getElementById("controls");
  if (!holder) throw new Error("no #controls on the page");
  const commit = leafButton("commit", "Commit");
  commit.id = "commit";
  const done = leafButton("commit", "Done");
  done.id = "done";
  done.setAttribute("aria-pressed", "true");
  holder.append(commit, done);
}

/** How long, in milliseconds, the background flash Leaf plays on `subject` runs
 *  (dom/motion.ts, `backgroundFlash`), ending it at once; null where it plays none. */
export function flashDuration(subject         )                {
  const flash = backgroundFlash(subject);
  if (!flash) return null;
  const { duration } = flash.effect?.getTiming() ?? {};
  flash.finish();
  return typeof duration === "number" ? duration : null;
}

/** Add a two-line block after `neighbour`, select from the first line into the
 *  second, and dress the block as Leaf dresses code (readings/code-dressing.ts,
 *  `dressCode`): what the selection says before and after, and how many lines the
 *  dressed block boxes. */
export async function dressSelectedBlock(
  neighbour         ,
)                                                            {
  const block = document.createElement("pre");
  block.textContent = "first line\nsecond line\n";
  neighbour.after(block);
  const text = block.firstChild;
  const selection = getSelection();
  if (!text || !selection) throw new Error("nothing to select in the block");
  selection.setBaseAndExtent(text, 6, text, 17);
  const before = selection.toString();
  await dressCode(block);
  return {
    before,
    after: selection.toString(),
    lines: block.querySelectorAll("[data-lf-pre-line]").length,
  };
}
