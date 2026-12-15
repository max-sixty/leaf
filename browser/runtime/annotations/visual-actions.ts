/* A picture's "Respond to…" proxies: the controls a screen reader reaches a drawing and
 * each part it declares by.
 *
 * Each seat a picture stands at (`seatOf`) holds one group, which stands on the details
 * shelf, and the seat names it as its details (features/details-shelf.js,
 * `relatedNote`). A keyboard reaches the drawing and each declared part through the
 * target picker (`s`); a proxy's press comments on the part it stands for.
 *
 * What the groups hold is a reading through `get`, each picture's on its own: the seats
 * the pictures the page's reading finds stand at, read again as the page finds other
 * pictures (`seatsAtom`), and each picture's targets, read again as that picture draws
 * (`pictureAt`), so a picture that draws costs a reading of that picture and a draw of
 * its group alone. `VisualActions`, which the chrome draws (document-root.js), draws a
 * `VisualGroup` per seat, keyed by its disclosure's id, or else by the target it opens
 * with, and each proxy keyed by the target it stands for (`anchorKey`), so a target
 * whose label changes, or whose seat a widget draws anew, keeps its button, and a user
 * on it.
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

// What a proxy stands for: the anchor its button carries, its press sends and its
// command comments on.
const TargetAnchor = Schema.Struct({
  section: Schema.String,
  visual: Schema.optionalKey(Schema.String),
});
type TargetAnchor = typeof TargetAnchor.Type;
type Target = Readonly<{ key: string; anchor: TargetAnchor; label: string }>;
const targetFor = (section: string, visual: string | null, label: string): Target => {
  const anchor = visual === null ? { section } : { section, visual };
  return { key: anchorKey(anchor), anchor, label };
};

// A group stands at the outer disclosure that controls its drawing's visibility, so a
// screen reader meets it while the drawing is folded away. Shadow renderers share their
// host so sibling groups keep their order.
function seatOf(candidate: Element) {
  let seat = shadowHost(candidate.getRootNode()) ?? candidate;
  for (let at: Node | null = seat; at; at = upFrom(at))
    if (isElement(at) && at.matches("details")) seat = at;
  return seat;
}
const isPicture = (candidate: Element) => visualAt(candidate)?.element === candidate;

// The elements the page's reading finds that may be pictures, as its filings stand and
// as a widget says what it holds moved (`followLayout`), as one that stages pictures in
// its shadow tree does. A proxy mints an anchor, so they are read once anchoring is
// ready (`anchoringIsReady`).
const NONE: readonly Element[] = [];
const candidatesAtom = Atom.make((get) => {
  if (!anchoringIsReady(get)) return NONE;
  followFiling(get);
  followLayout(get, document);
  return readingElements(visualTags());
});

type Seat = Readonly<{ seat: Element; pictures: readonly Element[] }>;
// The seats the pictures stand at, in page order, by the key each group takes: its
// disclosure's id where it has one, else the target it opens with, the first picture's
// own, so a seat a widget draws anew keeps its group, and the user on one of its proxies.
const seatsAtom = Atom.make((get): ReadonlyMap<string, Seat> => {
  const bySeat = Map.groupBy(get(candidatesAtom).filter(isPicture), seatOf);
  return new Map(
    [...bySeat].map(([seat, pictures]) => {
      const first = visualAt(pictures[0] as Element)?.id ?? "";
      const key = seat.id ? `seat:${seat.id}` : targetFor(first, null, "").key;
      return [key, { seat, pictures }];
    }),
  );
});
const SeatsShare = UiAtom.share(
  Atom.make((get) => [...get(seatsAtom).keys()]),
  { name: "VisualActions" },
);
// The element each group's seat is, by the group's key.
const seatElements = Atom.make(
  (get) => new Map([...get(seatsAtom)].map(([key, { seat }]) => [key, seat])),
);

// A picture's targets: the picture's own, named as the page names its section, then each
// of its parts that takes a comment. Read again as what the picture draws changes, and
// as its widget says the parts it holds moved, as one that keeps its parts' labels in
// properties does.
const pictureAt = Atom.family((picture: Element) =>
  Atom.make((get): readonly Target[] => {
    followDrawn(get, picture);
    followLayout(get, picture);
    const found = visualAt(picture);
    if (!found || found.element !== picture) return [];
    const label = sectionLabelWith(get, elementByIdWith(get, found.id)) || found.id;
    return [
      targetFor(found.id, null, label),
      ...visualParts(picture)
        .filter((part) => unclaimedVisualGesture(part.element))
        .map((part) => targetFor(found.id, part.id, part.label)),
    ];
  }),
);

// A seat's group: its pictures' targets in turn, each target once.
const groupAt = Atom.family((key: string) =>
  Atom.make((get): readonly Target[] => {
    const claimed = new Set<string>();
    return (get(seatsAtom).get(key)?.pictures ?? []).flatMap((picture) =>
      get(pictureAt(picture)).filter((target) => {
        if (claimed.has(target.key)) return false;
        claimed.add(target.key);
        return true;
      }),
    );
  }),
);
const GroupShare = UiAtom.family(groupAt, { name: "VisualGroup" });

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

/** The seat names its group as its details, for as long as the group stands. */
const NameGroup = relatedNote("VisualActions.name", seatElements, standsFor);

/** Comment on what a proxy stands for, which the application provides
 *  (`visualActionsLayer`). */
export class RespondTo extends Command.Service<RespondTo>()("VisualActions.respond", {
  args: { anchor: TargetAnchor },
}) {}
export const visualActionsLayer = (
  commentOnTarget: (target: { anchor: Anchor }) => void,
) => RespondTo.toLayer(({ anchor }) => Effect.sync(() => commentOnTarget({ anchor })));

const GroupMessage = UiSchema.TaggedEnum({ Pressed: { anchor: TargetAnchor } });

/** One seat's group of proxies, which `VisualActions` draws for as long as the seat
 *  stands. */
const VisualGroup = Html.component({
  name: "leaf/VisualGroup",
  props: Schema.Struct({ seat: Schema.String }),
  model: Schema.Null,
  message: GroupMessage,
  reads: { targets: { provider: GroupShare, select: (_model, { seat }) => seat } },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { anchor }) => $.run(RespondTo.make({ anchor })),
  },
  view: (h) =>
    h.div
      .attrs({
        class: "lf-visual-actions",
        role: "group",
        "aria-label": `Responses to ${h.reads.targets[0]?.label ?? ""}`,
      })
      .onMount(NameGroup({ key: h.props.seat }))
      .children(
        h.reads.targets.map((target) =>
          h.button
            .key(target.key)
            .attrs({ ...pressAttributes("proxy", "lf-visual-action"), tabindex: "-1" })
            .prop("lfAnchor", target.anchor)
            .on("click", GroupMessage.Pressed({ anchor: target.anchor }))
            .children(`Respond to ${target.label}`),
        ),
      ),
});

/** The page's picture proxies, which the chrome draws for as long as it stands
 *  (document-root.js). */
export const VisualActions = Html.component({
  name: "leaf/VisualActions",
  model: Schema.Null,
  message: Schema.Never,
  reads: { seats: SeatsShare },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .attrs({ class: "lf-details-shelf" })
      .children(
        h.reads.seats.map((seat) => VisualGroup(h, { key: seat, props: { seat } })),
      ),
});
