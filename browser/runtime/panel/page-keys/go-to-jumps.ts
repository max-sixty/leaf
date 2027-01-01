/* The page's jumps to its top and bottom while Go-to stands. Each stands in its corner of
   what the window shows of the box its key would move (`pageSteps`), where that box is
   the page's own and has room for it, as a thread's own jumps stand in its box. A press
   on one does what its key does and keeps focus where it was. */
import { Atom, Equal, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { pageLaidOut } from "../../readings/target-paint-geometry.js";
import { inChrome } from "../../base/ui-marks.js";
import { watchScrollEnds } from "../../dom/arrivals.js";
import { focused } from "../../dom/focus.js";
import {
  coverBoxes,
  layoutWindow,
  shownWindow,
  watchCovers,
} from "../../dom/geometry.js";
import type { KeyRow } from "../../dom/keyboard/key-reading.js";
import { SayRan } from "../../dom/keyboard/key-scopes.js";
import { watchLayerChanges } from "../../dom/layer-stack.js";
import { actionPress } from "../../lib/controls.js";
import { keepsFocus } from "../../lib/effect-helpers.js";
import { actionName } from "../../shared/symbols.js";
import { layoutPx } from "../../lib/dom-diff.js";
import { readingStepAt, stepReading } from "../reading-steps.js";
import { goToAtom, PressGoTo } from "./go-to-state.js";

export const PAGE_EDGES = [
  { id: "navigation.page.top", binding: "g", amount: -Infinity, action: "top" },
  {
    id: "navigation.page.bottom",
    binding: "Shift+g",
    amount: Infinity,
    action: "bottom",
  },
] as const;
type PageEdge = (typeof PAGE_EDGES)[number];
export const pageEdge = (command: string | null) =>
  PAGE_EDGES.find(({ id }) => id === command);
/** Takes the step of the page edge `command` names, or answers false where it names none. */
export function stepToEdge(command: string | null) {
  const edge = pageEdge(command);
  if (edge) stepReading(edge.amount, "page");
  return Boolean(edge);
}

export const edgeRow = ({ id, binding, action }: PageEdge): KeyRow => ({
  command: id,
  title: actionName(action),
  keys: [binding],
  does: "runs",
  travels: true,
});

// What the user sees of the page changed with no layout: a scroll that came to rest,
// chrome covering other boxes, or a layer opening or closing.
const seenMoved = Atom.make((get) => {
  let moves = 0;
  const moved = () => get.setSelf(++moves);
  get.addFinalizer(watchScrollEnds(moved));
  get.addFinalizer(watchCovers(moved));
  get.addFinalizer(watchLayerChanges(moved));
  return moves;
});
/** The step each edge's key would take now, while Go-to stands. */
export const pageSteps = Atom.make((get) => {
  if (get(goToAtom) === null) return [];
  get(seenMoved);
  get(pageLaidOut);
  focused(get);
  return PAGE_EDGES.flatMap((edge) => {
    const step = readingStepAt(edge.amount);
    return step ? [{ edge, ...step }] : [];
  });
});

type Jump = Readonly<{ command: string; at: Record<string, string> }>;
/** The jumps standing now, each at its place in the window. */
export const jumpsAtom = Atom.make((get): readonly Jump[] => {
  const steps = get(pageSteps).filter(({ box }) => !inChrome(box));
  if (!steps.length) return [];
  const view = layoutWindow();
  const tokens = getComputedStyle(document.documentElement);
  const px = (token: string) => Number.parseFloat(tokens.getPropertyValue(token));
  const reach = px("--lf-mark-size") + 2 * px("--lf-sp-3");
  // The chrome's covers as they come to rest, since a view opening as `g` is pressed
  // is still growing.
  const covers = coverBoxes(null, { rest: true });
  return steps.flatMap(({ edge, shown }) => {
    const across = { left: shown.right - reach, right: shown.right };
    const room = shownWindow({ within: shown, across, covers });
    if (room.height < reach) return [];
    const right = layoutPx(view.right - room.right);
    const at: Record<string, string> =
      edge.amount < 0
        ? { right, top: `max(var(--lf-top-covered), ${layoutPx(room.top)})` }
        : {
            right,
            bottom: `max(var(--lf-safe-bottom), ${layoutPx(view.bottom - room.bottom)})`,
          };
    return [{ command: edge.id, at }];
  });
}).pipe(Atom.withEquality(Equal.equals));

const JumpsMessage = UiSchema.TaggedEnum({ Pressed: { command: Schema.String } });
/** The jumps, which the chrome draws before the chips that name them, so those anchor
 *  to them (document-root.ts). */
export const GoToJumps = Html.component({
  name: "GoToJumps",
  model: Schema.Null,
  message: JumpsMessage,
  reads: { jumps: UiAtom.share(jumpsAtom, { name: "GoToJumps.jumps" }) },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { command }) => {
      const edge = pageEdge(command);
      return edge
        ? $.run(SayRan.make({ row: edgeRow(edge), binding: null })).run(
            PressGoTo.make({ scope: "go-to", command, binding: null }),
          )
        : $.model;
    },
  },
  view: (h) =>
    h.div.class("lf-ui lf-go-to-jumps").children(
      PAGE_EDGES.map((edge) => {
        const jump = h.reads.jumps.find(({ command }) => command === edge.id);
        return (
          jump &&
          actionPress(
            h,
            "mark",
            "lf-page-jump",
            undefined,
            { action: edge.action, key: edge.id },
            (press) =>
              press
                .attr("data-lf-bar", "")
                .attr("data-lf-command", edge.id)
                .attr("data-lf-jump", edge.amount < 0 ? "start" : "end")
                .style(jump.at)
                .on("mousedown", () => undefined, keepsFocus)
                .on("click", JumpsMessage.Pressed({ command: edge.id })),
          )
        );
      }),
    ),
});
