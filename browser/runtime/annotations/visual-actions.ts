/* A picture's "Respond to…" proxies: the controls a screen reader reaches a drawing and
 * each part it declares by.
 *
 * Each seat a picture stands at (`seatOf`) holds one group, which stands on the details
 * shelf, and the seat names it as its details (features/details-shelf.js,
 * `relatedNote`). A keyboard reaches the drawing and each declared part through the
 * target picker (`s`); a proxy's press comments on the part it stands for.
 *
 * What the groups hold is a reading through `get`: the pictures the page's reading
 * finds and what names each, read again as the page's filings change (`picturesAtom`),
 * and each picture's parts, read again as what the picture draws changes
 * (`partsAtom`). `VisualActions`, which the chrome draws (document-root.js), draws them,
 * each group keyed by its disclosure's id, or else by the target it opens with, and
 * each proxy by the target it stands for (`anchorKey`), so a target whose label
 * changes, or whose seat a widget draws anew, keeps its button, and a user on it.
 */
import {
  Atom,
  Command,
  Effect,
  Html,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { anchorKey, sameAnchor } from "../base/anchor-coordinate.js";
import { sectionLabelWith } from "../readings/addressable-names.js";
import { relatedNote } from "../features/details-shelf.js";
import {
  anchoringIsReady,
  resolveAnchor,
  unclaimedVisualGesture,
  visualAt,
  visualParts,
  visualTags,
} from "../readings/anchor-resolution.js";
import {
  elementByIdWith,
  followDrawn,
  followFiling,
  followLayout,
  readingElements,
} from "../readings/passages.js";
import { isElement, shadowHost, upFrom } from "../lib/shadow-tree.js";
import { targetElement, targetParts } from "../readings/resolved-target.js";
import { pressAttributes } from "../lib/controls.js";
import type { Anchor } from "../../types/domain.js";

type Target = Readonly<{
  key: string;
  section: string;
  visual: string | null;
  anchor: Anchor;
  label: string;
}>;
type Group = Readonly<{
  key: string;
  seat: Element;
  label: string;
  targets: readonly Target[];
}>;

// A group stands at the outer disclosure that controls its drawing's visibility, so a
// screen reader meets it while the drawing is folded away. Shadow renderers share their
// host so sibling groups keep their order.
function seatOf(candidate: Element) {
  let seat = shadowHost(candidate.getRootNode()) ?? candidate;
  for (let at: Node | null = seat; at; at = upFrom(at))
    if (isElement(at) && at.matches("details")) seat = at;
  return seat;
}

// The pictures the page's reading finds, each with the id it is addressed by, where its
// group stands and what names it, as the page's filings stand and as a widget says what
// it holds moved (`followLayout`), as one that stages pictures in its shadow tree does.
// A proxy mints an anchor, so they are read once anchoring is ready (`anchoringIsReady`).
const picturesAtom = Atom.make((get) => {
  if (!anchoringIsReady(get)) return [];
  followFiling(get);
  followLayout(get, document);
  return readingElements(visualTags()).flatMap((candidate) => {
    const found = visualAt(candidate);
    if (!found || found.element !== candidate) return [];
    return [
      {
        element: candidate,
        id: found.id,
        seat: seatOf(candidate),
        label: sectionLabelWith(get, elementByIdWith(get, found.id)) || found.id,
      },
    ];
  });
});

// A picture's parts that take a comment, read again as what the picture draws changes,
// and as its widget says the parts it holds moved, as one that keeps its parts' labels
// in properties does.
const partsAtom = Atom.family((picture: Element) =>
  Atom.make((get) => {
    followDrawn(get, picture);
    followLayout(get, picture);
    return visualParts(picture)
      .filter((part) => unclaimedVisualGesture(part.element))
      .map((part) => ({ id: part.id, label: part.label }));
  }),
);

// The anchor a proxy stands for, which its button carries and its press comments on.
const anchorFor = (section: string, visual: string | null): Anchor =>
  visual === null ? { section } : { section, visual };

// Each seat's group: the picture's own target, then each of its parts, each target once.
const groupsAtom = Atom.make((get): readonly Group[] => {
  const bySeat = new Map<Element, Target[]>();
  const claimed = new Set<string>();
  for (const picture of get(picturesAtom)) {
    const targets = bySeat.get(picture.seat) ?? [];
    bySeat.set(picture.seat, targets);
    for (const { visual, label } of [
      { visual: null, label: picture.label },
      ...get(partsAtom(picture.element)).map((part) => ({
        visual: part.id,
        label: part.label,
      })),
    ]) {
      const anchor = anchorFor(picture.id, visual);
      const key = anchorKey(anchor);
      if (claimed.has(key)) continue;
      claimed.add(key);
      targets.push({ key, section: picture.id, visual, anchor, label });
    }
  }
  // A group is keyed by its disclosure's id where it has one, else by the target it
  // opens with, so a seat a widget draws anew keeps its group, and the user on one of its
  // proxies.
  return [...bySeat].flatMap(([seat, targets]) => {
    const first = targets[0];
    if (!first) return [];
    return [
      {
        key: seat.id ? `seat:${seat.id}` : first.key,
        seat,
        label: first.label,
        targets,
      },
    ];
  });
});
const GroupsShare = UiAtom.share(groupsAtom, { name: "VisualActions" });

// A proxy carries the target it stands for (`lfAnchor`), as the view draws it.
type Proxy = Element & { lfAnchor?: Anchor };
const anchorOf = (control: Element) => (control as Proxy).lfAnchor ?? null;

// What a node in a group stands for: the part its proxy responds to, or the picture.
function standsFor(node: Element) {
  const control = node.closest(".lf-visual-action");
  const anchor = control && anchorOf(control);
  if (!anchor) return null;
  const current = resolveAnchor(anchor);
  return targetParts(current)[0] ?? targetElement(current);
}

/** The proxy standing for `anchor`, which a comment on a drawing's part returns to where
 *  the part can't take focus (composing/surface.js, `returnPlaces`). */
export const visualActionAnchor = (anchor: Anchor | null | undefined) =>
  [...document.querySelectorAll(".lf-visual-action")].find((control) =>
    sameAnchor(anchorOf(control), anchor),
  ) ?? null;

// The seat each group stands at, by the group's key.
const seatsByKey = Atom.make(
  (get) => new Map(get(groupsAtom).map((group) => [group.key, group.seat])),
);
const groupSeat = Atom.family((key: string) =>
  Atom.make((get) => get(seatsByKey).get(key) ?? null),
);
/** The seat names its group as its details, for as long as the group stands. */
const NameGroup = relatedNote("VisualActions.name", groupSeat, standsFor);

/** Comment on what a proxy stands for, which the application provides
 *  (`visualActionsLayer`). */
export class RespondTo extends Command.Service<RespondTo>()("VisualActions.respond", {
  args: { section: Schema.String, visual: Schema.NullOr(Schema.String) },
}) {}
export const visualActionsLayer = (
  commentOnTarget: (target: { anchor: Anchor }) => void,
) =>
  RespondTo.toLayer(({ section, visual }) =>
    Effect.sync(() => commentOnTarget({ anchor: anchorFor(section, visual) })),
  );

const ActionsMessage = UiSchema.TaggedEnum({
  Pressed: { section: Schema.String, visual: Schema.NullOr(Schema.String) },
});

/** The page's picture proxies, which the chrome draws for as long as it stands
 *  (document-root.js). */
export const VisualActions = Html.component({
  name: "leaf/VisualActions",
  model: Schema.Null,
  message: ActionsMessage,
  reads: { groups: GroupsShare },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { section, visual }) => $.run(RespondTo.make({ section, visual })),
  },
  view: (h) =>
    h.div.attrs({ class: "lf-details-shelf" }).children(
      h.reads.groups.map((group) =>
        h.div
          .key(group.key)
          .attrs({
            class: "lf-visual-actions",
            role: "group",
            "aria-label": `Responses to ${group.label}`,
          })
          .onMount(NameGroup({ key: group.key }))
          .children(
            group.targets.map((target) =>
              h.button
                .key(target.key)
                .attrs({
                  ...pressAttributes("proxy", "lf-visual-action"),
                  tabindex: "-1",
                })
                .prop("lfAnchor", target.anchor)
                .on(
                  "click",
                  ActionsMessage.Pressed({
                    section: target.section,
                    visual: target.visual,
                  }),
                )
                .children(`Respond to ${target.label}`),
            ),
          ),
      ),
    ),
});
