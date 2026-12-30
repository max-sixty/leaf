/* A picture's "Respond to…" proxies: the controls a screen reader reaches a drawing and
 * each part it declares by.
 *
 * Each seat a picture stands at (`seatOf`) holds one group, which stands on the details
 * shelf, and the seat names it as its details (features/aria-details-host.js,
 * `relatedNote`). A keyboard reaches the drawing and each declared part through the
 * Select mode (`s`); a proxy's press comments on the part it stands for.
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
import { sameFields } from "../base/snapshot.js";
import { sectionLabelWith } from "../readings/addressable-names.js";
import { inlineText } from "../lib/inline.js";
import { relatedNote } from "../features/aria-details-host.js";
import { weakFamily } from "../base/state-atom.js";
import {
  anchoringIsReady,
  resolveAnchor,
  unclaimedVisualGesture,
  visualCandidates,
  visualOwner,
} from "../readings/anchor-resolution.js";
import { visualParts } from "../state/visual-parts.js";
import {
  elementByIdWith,
  followDrawn,
  followFiling,
  followLayout,
  followLayoutAt,
  readingElements,
} from "../readings/passages.js";
import { upFrom } from "../lib/composed-tree.js";
import { shadowHost } from "../shared/shadow-host.js";
import { isElement } from "../shared/shadow-tree.js";
import { targetElement, targetParts } from "../readings/resolved-target.js";
import { buttonAttributes } from "../lib/controls.js";
import type { Anchor } from "../../types/domain.js";

// What a proxy stands for: the anchor its button carries, its press sends and its
// command comments on.
const TargetAnchor = Schema.Struct({
  element: Schema.String,
  part: Schema.optionalKey(Schema.String),
});
type TargetAnchor = typeof TargetAnchor.Type;
type Target = Readonly<{ key: string; anchor: TargetAnchor; label: string }>;
const targetFor = (element: string, part: string | null, label: string): Target => {
  const anchor = part === null ? { element } : { element, part };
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
// The id a picture a proxy stands for is addressed by, or null for an element that isn't
// one: a drawing no control round it claims (`visualOwner`). Read again as the page
// moves it, and as a widget says an element round it moved (`followLayoutAt`), as one
// that gives such an element `role="button"`, taking the pictures in it as the
// control's own rendering, says there.
const pictureId = weakFamily((candidate: Element) =>
  Atom.make((get) => {
    followDrawn(get, candidate);
    for (let at: Element | null = candidate; at; at = upFrom(at))
      followLayoutAt(get, at);
    const owner = visualOwner(candidate);
    return owner?.element === candidate ? owner.id : null;
  }),
);

// The elements the page's reading finds that may be pictures, read again as the page's
// filings change (`followFiling`). The walk tells of a filing change when an element
// that bears an id or a name, or a heading, comes or goes, as when a widget's own
// drawing replaces its loading view, and when it starts reading a widget's shadow stage.
// A widget's `lf-layout`, its word that what it holds moved, has only the pictures in and
// around the element it is said at read again (`pictureId`, `pictureAt`), since widgets
// say it several times each as a page loads and every reading of the page's pictures
// reads all of them. So a picture the walk files nothing for, as a drawing with no id or
// name that a widget draws after the page loads, or an image in what Leaf draws from data
// (`data-lf-projection`), as a Markdown preview's is, joins a group at the page's next
// filing change. A proxy mints an anchor, so the pictures are read once anchoring is
// ready (`anchoringIsReady`). One value while the same pictures stand in the same order,
// so a filing change that moves no picture reads no seat again.
const NONE: readonly Element[] = [];
const candidatesAtom = Atom.make((get) => {
  if (!anchoringIsReady(get)) return NONE;
  followFiling(get);
  return readingElements(visualCandidates());
}).pipe(Atom.withEquality(sameFields));

// A picture in its seat, and whether its group holds its whole-picture target: only the
// first picture in page order addressed by an id does, so pictures sharing one section's
// id give it one proxy, at the first.
type Seated = Readonly<{ picture: Element; whole: boolean }>;
type Seat = Readonly<{ seat: Element; pictures: readonly Seated[] }>;
// The seats the pictures stand at, in page order, by the key each group takes: its
// disclosure's id where it has one, else the target it opens with, so a seat a widget
// draws anew keeps its group, and the user on one of its proxies. A key two seats would
// share is told apart by its count.
const seatsAtom = Atom.make((get): ReadonlyMap<string, Seat> => {
  const claimed = new Set<string>();
  const bySeat = new Map<Element, { first: string; pictures: Seated[] }>();
  for (const picture of get(candidatesAtom)) {
    const id = get(pictureId(picture));
    if (id === null) continue;
    const whole = !claimed.has(id);
    claimed.add(id);
    const seat = seatOf(picture);
    const held = bySeat.get(seat);
    if (held) held.pictures.push({ picture, whole });
    else bySeat.set(seat, { first: id, pictures: [{ picture, whole }] });
  }
  const told = new Map<string, number>();
  return new Map(
    [...bySeat].map(([seat, { first, pictures }]) => {
      const key = seat.id ? `seat:${seat.id}` : targetFor(first, null, "").key;
      const count = told.get(key) ?? 0;
      told.set(key, count + 1);
      return [count ? `${key}#${count}` : key, { seat, pictures }];
    }),
  );
});
// The element each group's seat is, by the group's key.
const seatElements = Atom.make(
  (get) => new Map([...get(seatsAtom)].map(([key, { seat }]) => [key, seat])),
);

// A picture's targets: the picture's own, named as the page names its section, and each
// of its parts that takes a comment. Read again as what the picture draws changes, and
// as its widget says the parts it holds moved, as one that keeps its parts' labels in
// properties does.
const pictureAt = weakFamily((picture: Element) =>
  Atom.make((get) => {
    followDrawn(get, picture);
    followLayout(get, picture);
    const id = get(pictureId(picture));
    if (id === null) return null;
    const label = inlineText(sectionLabelWith(get, elementByIdWith(get, id))) || id;
    return {
      whole: targetFor(id, null, label),
      parts: visualParts(picture)
        .filter((part) => unclaimedVisualGesture(part.element))
        .map((part) => targetFor(id, part.id, part.label)),
    };
  }),
);

// A seat's group: its pictures' targets in turn, each target once.
const groupAt = Atom.family((key: string) =>
  Atom.make((get): readonly Target[] => {
    const claimed = new Set<string>();
    return (get(seatsAtom).get(key)?.pictures ?? []).flatMap(({ picture, whole }) => {
      const read = get(pictureAt(picture));
      if (!read) return [];
      return [...(whole ? [read.whole] : []), ...read.parts].filter((target) => {
        if (claimed.has(target.key)) return false;
        claimed.add(target.key);
        return true;
      });
    });
  }),
);
const GroupShare = UiAtom.family(groupAt, { name: "VisualGroup" });
// Whether a seat's group holds a target, which a seat whose pictures another seat already
// answers for doesn't, so it stands no group.
const holdsTargets = Atom.family((key: string) =>
  Atom.make((get) => get(groupAt(key)).length > 0),
);
// The groups the shelf stands, by key, in page order.
const SeatsShare = UiAtom.share(
  Atom.make((get) =>
    [...get(seatsAtom).keys()].filter((key) => get(holdsTargets(key))),
  ),
  { name: "VisualActions" },
);

// A proxy carries the target it stands for (`lfAnchor`), as the view draws it.
type Proxy = Element & { lfAnchor?: Anchor };
export const anchorOf = (control: Element) => (control as Proxy).lfAnchor ?? null;

// What a node in a group stands for: the part its proxy responds to, or the picture.
function standsFor(node: Element) {
  const control = node.closest(".lf-visual-action");
  const anchor = control && anchorOf(control);
  if (!anchor) return null;
  const current = resolveAnchor(anchor);
  return targetParts(current)[0] ?? targetElement(current);
}

/** The proxy standing for `anchor`, which a comment on a drawing's part returns to where
 *  the part can't take focus (composing/box.js, `returnPlaces`). */
export const visualActionAnchor = (anchor: Anchor | null | undefined) =>
  [...document.querySelectorAll(".lf-visual-action")].find((control) =>
    sameAnchor(anchorOf(control), anchor),
  ) ?? null;

/** The seat names its group as its details, for as long as the group stands. */
const NameGroup = relatedNote("VisualActions.name", seatElements, { standsFor });

/** Comment on what a proxy stands for, which the application provides
 *  (`visualActionsLayer`). */
class RespondTo extends Command.Service<RespondTo>()("VisualActions.respond", {
  args: { anchor: TargetAnchor },
}) {}
export const visualActionsLayer = (open: (target: { anchor: Anchor }) => void) =>
  RespondTo.toLayer(({ anchor }) => Effect.sync(() => open({ anchor })));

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
            .attrs({ ...buttonAttributes("proxy", "lf-visual-action"), tabindex: "-1" })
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
      .attrs({ class: "lf-aria-details-host" })
      .children(
        h.reads.seats.map((seat) => VisualGroup(h, { key: seat, props: { seat } })),
      ),
});
