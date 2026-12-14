/* A picture's "Respond to…" proxies: the controls a screen reader reaches a drawing and
 * each part it declares by.
 *
 * Each seat a picture stands at (`seatOf`) holds one group, which stands on the details
 * shelf, and the seat names it as its details (features/details-shelf.js,
 * `relateNote`). A keyboard reaches the drawing and each declared part through the
 * target picker (`s`); a proxy's press comments on the part it stands for.
 *
 * What the groups hold is a reading through `get`: the pictures the page's reading
 * finds and what names each, read again as the page's filings change (`picturesAtom`),
 * and each picture's parts, read again as what the picture draws changes
 * (`partsAtom`). `VisualActions`, which the chrome draws (document-root.js), draws them,
 * each group keyed by the target it opens with and each proxy by the target it stands
 * for, so a target whose label changes, or whose seat a widget draws anew, keeps its
 * button, and a user on it.
 */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { sameAnchor } from "../base/anchor-coordinate.js";
import { sectionLabelWith } from "../readings/addressable-names.js";
import { relateNote, unrelateNote } from "../features/details-shelf.js";
import {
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
  readingElements,
} from "../readings/passages.js";
import { isElement, shadowHost, upFrom } from "../lib/shadow-tree.js";
import { targetElement, targetParts } from "../readings/resolved-target.js";
import { pressAttributes } from "../lib/controls.js";
import { elementRef } from "../lib/effect-helpers.js";
import { eventInvalidation } from "../base/state-atom.js";
import { LAYOUT } from "../lib/widget-events.js";
import { pageUpgradedWith } from "../readings/presentation.js";
import type { Anchor } from "../../types/domain.js";

type Target = Readonly<{
  key: string;
  section: string;
  visual: string | null;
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
// it holds moved (`lf-layout`), as one that stages pictures in its shadow tree does. They
// are read once the page's widgets have settled (`pageUpgradedWith`), so no proxy stands
// for a picture whose parts are still being drawn, or for coordinates the settled page
// won't hold.
const pageLaidOut = eventInvalidation(document, LAYOUT);
const picturesAtom = Atom.make((get) => {
  if (!pageUpgradedWith(get)) return [];
  followFiling(get);
  get(pageLaidOut);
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
// and as its widget says the parts it holds moved (`lf-layout`), as one that keeps its
// parts' labels in properties does.
const laidOut = Atom.family((picture: Element) => eventInvalidation(picture, LAYOUT));
const partsAtom = Atom.family((picture: Element) =>
  Atom.make((get) => {
    followDrawn(get, picture);
    get(laidOut(picture));
    return visualParts(picture)
      .filter((part) => unclaimedVisualGesture(part.element))
      .map((part) => ({ id: part.id, label: part.label }));
  }),
);

const targetKey = (section: string, visual: string | null) =>
  JSON.stringify([section, visual]);

// Each seat's group: the picture's own target, then each of its parts, each target once.
const groupsAtom = Atom.make((get): readonly Group[] => {
  const bySeat = new Map<Element, Target[]>();
  const claimed = new Set<string>();
  for (const picture of get(picturesAtom)) {
    const targets = bySeat.get(picture.seat) ?? [];
    bySeat.set(picture.seat, targets);
    for (const target of [
      { section: picture.id, visual: null, label: picture.label },
      ...get(partsAtom(picture.element)).map((part) => ({
        section: picture.id,
        visual: part.id,
        label: part.label,
      })),
    ]) {
      const key = targetKey(target.section, target.visual);
      if (claimed.has(key)) continue;
      claimed.add(key);
      targets.push({ ...target, key });
    }
  }
  // A group is keyed by the target it opens with, so a seat a widget draws anew keeps
  // its group, and the user on one of its proxies.
  return [...bySeat].flatMap(([seat, targets]) => {
    const first = targets[0];
    return first ? [{ key: first.key, seat, label: first.label, targets }] : [];
  });
});
const GroupsShare = UiAtom.share(groupsAtom, { name: "VisualActions" });

// A proxy carries the target it stands for (`lfAnchor`), as the view draws it.
type Proxy = Element & { lfAnchor?: Anchor };
const anchorOf = (control: Element) => (control as Proxy).lfAnchor ?? null;
const anchorFor = ({ section, visual }: Target): Anchor =>
  visual === null ? { section } : { section, visual };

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
const NameGroup = Mount.make(
  "VisualActions.name",
  { args: { seat: elementRef() } },
  (
    group: HTMLElement,
    args: { seat: Element },
    changes: Stream.Stream<{ seat: Element }>,
  ) =>
    Effect.gen(function* () {
      let seat = args.seat;
      relateNote(seat, group, standsFor);
      yield* Effect.addFinalizer(() => Effect.sync(() => unrelateNote(seat, group)));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          seat = next.seat;
          relateNote(seat, group, standsFor);
        }),
      );
      return Component.noop;
    }),
);

/** Comment on what a proxy stands for, which the application provides
 *  (`visualActionsLayer`). */
export class RespondTo extends Command.Service<RespondTo>()("VisualActions.respond", {
  args: { section: Schema.String, visual: Schema.NullOr(Schema.String) },
}) {}
export const visualActionsLayer = (
  commentOnTarget: (target: { anchor: Anchor }) => void,
) =>
  RespondTo.toLayer(({ section, visual }) =>
    Effect.sync(() =>
      commentOnTarget({ anchor: visual === null ? { section } : { section, visual } }),
    ),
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
          .onMount(NameGroup({ seat: group.seat }))
          .children(
            group.targets.map((target) =>
              h.button
                .key(target.key)
                .attrs({
                  ...pressAttributes("proxy", "lf-visual-action"),
                  tabindex: "-1",
                })
                .prop("lfAnchor", anchorFor(target))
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
