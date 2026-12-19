/* This module owns Design mode and the geometry of its legend and of the aim's label.
 * Anchor resolution owns the target reading shared by its direct presses, pointer
 * promise, and keyboard picker. */
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { drawnMarkBox, inkedBox, shownBox, watchCovers } from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { drawStands, paintHomes } from "../readings/target-paint-geometry.js";
import { choosingTarget } from "./composing/select-mode.js";
import { tabEntry } from "../state/storage.js";
import {
  isAddressable,
  ADDRESSABLE,
  aimTargetAt,
  aimTargets,
  designPressAt,
} from "../readings/anchor-resolution.js";
import { leafSurface, movesOnlyLeaf } from "../readings/passages.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { tagsDeclaring } from "../state/registry.js";
import { designName, DESIGN_MODE_KEY } from "../base/design-readings.js";
import { enterPageMode, leavePageMode, pageModeStands } from "../dom/page-modes.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import { KeyScope } from "../dom/keyboard/key-reading.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { repaint } from "../dom/repaint.js";
import {
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  stateOf,
  type AtomRead,
} from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { contents } from "../lib/effect-helpers.js";
import { inChrome } from "../base/ui-marks.js";
import { objectIds } from "../base/ids.js";
import type { Box } from "../base/box.js";
import type { createResponseSurface } from "./composing/surface.js";
import type { AimOptions, AimTarget } from "../readings/anchor-resolution.js";
import type { AimPlacement } from "../readings/target-paint.js";

/* The user marking presentation or interaction intent: what a widget looks like or
 * does, a control on the page. A mode rather than a sequence, because it is entered for
 * a batch of remarks and changes what a press on the page means: a press comments on
 * what it lands on and does nothing else, so a card can be pointed at without moving it
 * and a pick mark without picking. The mode is about what the agent made: the page, a
 * margin entry, which stands for a page item or is a widget's own action, and a widget
 * the agent sent in a reply. Leaf's own chrome — the floating panel, its menu and its
 * views — works as it does outside the mode, as it does for the target
 * picker: a remark on it has no reader who can act on it, and a mode that took it
 * would take the way out of whatever the mode's own send opened. Prose keeps the
 * browser's selection — words are still the way to point at words — and a plain click on
 * prose comments on the block it is in. Whether it stands is the page's modes' to say
 * (dom/page-modes.js), which the one setter enters and leaves; the mode's keys, its
 * legend and the name under the pointer are views the chrome draws from that reading
 * (document-root.js), and every comment opened while it stands
 * carries `about: "design"`, which is how the agent tells design intent from a remark
 * about the page's words. The mode supplies `active` to every renderer or command
 * outside the tree that needs the reading. */

// Whether the user is in Design mode, which the page's modes say (dom/page-modes.js); the
// mode's keys, its legend and the aim read it through `get`, so they follow it.
const designOn = (get: AtomRead) => pageModeStands(get, "design");
// Whether this tab was in Design mode, kept for the page until the tab closes, so a reload
// returns to it (`restore`).
const designModeKept = tabEntry({
  key: DESIGN_MODE_KEY,
  schema: Schema.Boolean,
  defaultValue: () => false,
});
const DesignMode = UiAtom.share(Atom.make(designOn), { name: "DesignMode" });
// What the aim marks while Design mode stands: its name and where the aim stands
// (readings/target-paint.js, `paintAim`), which the aim writes at each refresh
// (composing/aim.js, `refreshAim`): the aim's edge until the aim is a view. The label
// stands from that placement (`AimLabel`), so it moves with the aim to another box under
// the same name.
export const inspected = createStateAtom<{
  readonly name: string;
  readonly placed: AimPlacement;
} | null>(null);
const Inspected = UiAtom.share(inspected.atom, { name: "Inspected" });

// A page mode the user is in for a batch of design remarks. The press the mode is made
// of is not a key at all, so that row binds nothing and says nothing on the line, the
// way the ⌥ aim's row does. A mode spans the whole page rather than standing on
// part of it, so it stands at its place beside the page
// (key-reading.ts, `PLACES`): everything the user puts up while it holds is put up
// inside it and Escape takes it off last, before the page itself. An anchored comment box opened in
// the mode closes first, its own scope being nearer, then a panel the mode's own send
// opened, then the mode. The way in is the page's; the mode's own scope takes the
// letter back out, nearer than the page.
const DESIGN_EXIT = { scope: "design-mode", command: "design.mode.exit" } as const;
const designScopes = (on: boolean): readonly KeyScope[] => {
  const door: KeyScope = {
    scope: "page",
    stands: "page",
    title: null,
    rows: [
      {
        command: "design.mode.enter",
        title: "design mode",
        description: "Comment on how the page looks and works",
        keys: ["l"],
        touch: { words: "Design mode", group: "annotate" },
        does: on ? "unavailable" : "runs",
      },
    ],
  };
  if (!on) return [door];
  return [
    door,
    {
      scope: DESIGN_EXIT.scope,
      stands: "page",
      title: "In Design mode",
      mode: { says: "Design", exit: DESIGN_EXIT.command },
      rows: [
        {
          command: "design.mode.comment",
          title: "Comment on appearance",
          description:
            "Click a widget, control or picture. Text still selects as usual",
          keys: [],
          label: "click",
          does: "browser",
        },
        {
          command: DESIGN_EXIT.command,
          title: "exit Design mode",
          keys: ["l", "Escape"],
          does: "runs",
        },
      ],
    },
  ];
};

/** A press of Design mode's way in or out: the mode set `on`, and said. */
class SetDesignMode extends Command.Service<SetDesignMode>()("leaf/SetDesignMode", {
  args: { on: Schema.Boolean },
}) {}
const DesignKeysMessage = UiSchema.TaggedEnum({ Pressed: { on: Schema.Boolean } });
/** Design mode's keys, reported while the chrome draws them (document-root.js). */
export const DesignKeys = Html.component({
  name: "DesignKeys",
  model: Schema.Null,
  message: DesignKeysMessage,
  reads: { on: DesignMode },
}).make({
  init: () => null,
  update: { Pressed: ($, { on }) => $.run(SetDesignMode.make({ on })) },
  view: (h) =>
    contents(
      h,
      designScopes(h.reads.on).map((scope) =>
        KeyScopeRows(h, {
          key: scope.scope,
          props: { scope },
          onEmit: {
            Pressed: ({ command }) =>
              DesignKeysMessage.Pressed({ on: command === "design.mode.enter" }),
          },
        }),
      ),
    ),
});

// The legend: what is on the page, shown while the mode stands rather than found by
// hovering. One box per addressable element in the chrome's layer (the stylesheet's
// .lf-legend-box says what it looks like and why), and on every addressable but a
// widget's parts the element's name — the words a design comment on it will carry
// (designName). The parts keep the hairline alone: a board's cards each have an id and
// each is a target, but a tag on every card names nothing a user can't see and hides
// what they can. A widget's part is what its declaration says it is — a tag declaring
// `owners` has a compound owner, and is what the owner is made of — rather than what
// stands inside a widget: a tab holds a whole page, and every heading and paragraph of
// that page is the author's, and named.
//
// The legend is a reading of the page, read whole again on every ask that can move it,
// because a box kept from a previous reading is a claim about a page that has since
// moved. What moves it (`legendMoved`): a replay (paintAnchors), a resize, the page's
// markup changing under it (a diagram finishing its draw, a details opening, a card
// dragged), and a size changing with no mutation to say so (an image landing inside an
// element, a font swapping in), which the legend's own observers hear (`PlaceLegend`),
// and the shell observer in page-geometry hears of the body's own size and margin
// motion, all through pageShifted.
//
// A scroll is none of these. Each box stands in the frames of the boxes that clip what
// it names, anchored to what it names (readings/target-paint-geometry.js, `paintHomes`),
// so the browser carries it through every scroll, a pane's or a board's sideways one
// included, and through a sticky offset, a transform or layout that moves its element
// as well. Only a box whose element is within a screen of where it would show stands,
// so a legend of a few hundred boxes holds a screenful of anchors, not one for each, the
// layout cost that took the margin's rows off anchors of their own. A scroll changes
// only which tags stand inside their box (`legendScrolled`).
const legendMoved = invalidation();
const legendScrollEnded = invalidation();
export const queueLegend = () => invalidate(legendMoved);
export const legendScrolled = () => invalidate(legendScrollEnded);

const legendIds = objectIds();
// What an addressable's box says of it: its key, its id, and its name unless it is a
// widget's part, read once for each element.
const legendFace = Atom.family((target: Element) =>
  Atom.make(() => ({
    key: `@${legendIds(target)}`,
    for: target.id,
    name: tagsDeclaring((e) => e.owners).includes(target.tagName.toLowerCase())
      ? null
      : designName(target),
  })),
);
// The addressables the legend names while the mode stands, in document order so a
// part's box paints over its widget's, each with its face.
const legendAtom = Atom.make((get) => {
  if (!designOn(get)) return [];
  get(legendMoved);
  return [...document.querySelectorAll(ADDRESSABLE)]
    .filter(isAddressable)
    .map((target) => ({ target, face: get(legendFace(target)) }));
});
const LegendFace = Schema.Struct({
  key: Schema.String,
  for: Schema.String,
  name: Schema.NullOr(Schema.String),
});
const LegendFaces = UiAtom.share(
  Atom.make((get) => get(legendAtom).map(({ face }) => face)).pipe(
    Atom.withEquality(Equal.equals),
  ),
  { name: "Design.legendFaces" },
);

// The legend's stands and boxes (readings/target-paint-geometry.js, `paintHomes`).
const legend = paintHomes("Design.legend");
const LegendHomes = UiAtom.share(legend.atom, { name: "Design.legendHomes" });
// The tag each standing box draws, by its box's key (`StandTag`), which the legend
// places once the draw that brings it has committed.
const tags = new Map<string, HTMLElement>();
let queueTags = () => {};
const StandTag = Mount.make(
  "Design.tag",
  { args: { key: Schema.String } },
  (tag: HTMLElement, { key }) => {
    tags.set(key, tag);
    queueTags();
    return Effect.never.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (tags.get(key) === tag) tags.delete(key);
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);

// The legend's placement, in `root`, the box the chrome draws while Design mode stands,
// for as long as that box stands. Reads before writes: a box's geometry is a DOM write,
// and an element's rect read after one is a layout forced per element — the thrash a
// legend of a few hundred boxes cannot afford. So every box is measured and placed
// (`place` reads them all before it writes), and only the tags are left, once their boxes
// stand.
//
// The legend's own writes are mutations too, inside the chrome, and so is the runtime's
// paint on page elements: a mark rewrites its classes, in the runtime's namespace, on
// every repaint, which a shift starts, and the aim, the trace, the rings and the
// cursor's paint stand in attributes of their own (base/page-paint.js). A repaint that
// heard either would never stop, and on a page with reactions it didn't, at thousands of
// mutations a second. Naming the start of a scroller's words (`data-lf-content-start`)
// or the elements holding marked words moves nothing either, and nor do Leaf's own
// nodes coming and going in `body`, the chrome and the probes that measure there
// (dom/element-frame.js, dom/css-anchors.js), which take no room in the page.
function legendPlacement(root: HTMLElement, pageShifted: () => unknown) {
  type Entry = {
    key: string;
    target: Element;
    cuts: { holder: Element | null; from: number }[];
  };
  const radii = new WeakMap<Element, string>();
  const widths = new WeakMap<HTMLElement, number>();
  let entries: Entry[] = [];
  let shown: readonly { target: Element; face: { key: string } }[] = [];
  const legendSizes = sizeObserver(() => pageShifted());
  let sized = new Set<Element>();
  const authoredClasses = (value: string | null) =>
    (value ?? "")
      .split(/\s+/)
      .filter((name) => name && !name.startsWith("lf-"))
      .sort()
      .join(" ");
  const {
    contentStart,
    aimed,
    traced,
    proxied,
    focusFace,
    overMark,
    overItem,
    crosshair,
    markedWords,
    searchWords,
  } = RUNTIME_PAINT_ATTRIBUTE;
  const unmoving = new Set<string>([
    contentStart,
    aimed,
    traced,
    proxied,
    focusFace,
    overMark,
    overItem,
    crosshair,
    markedWords,
    searchWords,
  ]);
  const movesPage = (r: MutationRecord) =>
    !inChrome(r.target) &&
    !(r.target === document.body && movesOnlyLeaf(r)) &&
    !unmoving.has(r.attributeName ?? "") &&
    !(
      r.attributeName === "class" &&
      r.target instanceof Element &&
      authoredClasses(r.oldValue) === authoredClasses(r.target.getAttribute("class"))
    );
  const legendMoves = new MutationObserver((records) => {
    if (records.some(movesPage)) pageShifted();
  });
  legendMoves.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    characterData: true,
  });
  let frame = 0;
  let tagFrame = 0;
  // One tag's height, measured once: where a box's top is nearer the window's head than
  // this, the tag sits inside.
  let tagH = 0;

  // Hidden targets retain their frames until scrolling brings them back. A box takes
  // its element's corners, read once the element shows: Chromium answers a style read
  // inside a closed tab by styling everything the tab holds, which can take tens of
  // seconds on a page of large text documents in closed tabs.
  function place() {
    frame = 0;
    const standing = shown.filter(({ target }) => target.checkVisibility());
    const placed = legend
      .place(
        root,
        standing.map(({ target, face }) => {
          let radius = radii.get(target);
          if (radius === undefined) {
            radius = getComputedStyle(target).borderRadius;
            radii.set(target, radius);
          }
          return {
            node: face.key,
            target,
            rect: ({ rect }: { rect: Box }) => ({
              left: rect.left - 1,
              top: rect.top - 1,
              right: rect.right + 1,
              bottom: rect.bottom + 1,
            }),
            style: { borderRadius: radius },
          };
        }),
      )
      .values();
    entries = standing.map(({ target, face }) => ({
      key: face.key,
      target,
      cuts: (placed.next().value?.levels ?? [])
        .filter(({ axes }) => axes.y)
        .map(({ holder, from }) => ({ holder, from: from.top })),
    }));
    const watched = new Set(shown.map(({ target }) => target));
    for (const target of sized) if (!watched.has(target)) legendSizes.unobserve(target);
    for (const target of watched) if (!sized.has(target)) legendSizes.observe(target);
    sized = watched;
    queueTags();
  }

  // Names that would land on one spot step apart: a suggestion and the block it wraps
  // share a top-left corner, and two tags written there garble both — the longer peeking
  // out past the shorter as fragments of a word nobody wrote. The later tag (document
  // order, so the part's over its widget's) steps away from the corner by tag heights
  // until it stands clear. A tag stands above its box, or inside its corner, unbordered,
  // where the window or a frame cutting the box leaves no room above. Read where the
  // elements and the cuts stand now, on every scroll, since a sticky or fixed element's
  // tag and the tags the page carries past it move apart; a tag is written only where its
  // step or its side changed.
  function placeTags(scrolled = false) {
    tagFrame = 0;
    const holders = new Map<Element, number>();
    const standing = [];
    for (const entry of entries) {
      const tag = tags.get(entry.key);
      if (!tag?.isConnected) continue;
      tagH ||= tag.getBoundingClientRect().height;
      let width = widths.get(tag);
      if (!scrolled || width === undefined) {
        width = tag.offsetWidth;
        widths.set(tag, width);
      }
      const rect = shownBox(entry.target);
      const room = Math.max(
        0,
        ...entry.cuts.map(({ holder, from }) => {
          if (!holder) return from;
          let top = holders.get(holder);
          if (top === undefined) {
            top = holder.getBoundingClientRect().top;
            holders.set(holder, top);
          }
          return top + from;
        }),
      );
      standing.push({ tag, rect, width, inward: rect.top - 1 - tagH < room });
    }
    const said: { left: number; top: number; width: number }[] = [];
    for (const { tag, rect, width, inward } of standing) {
      const left = rect.left - 1;
      const step = inward ? tagH : -tagH;
      let top = inward ? rect.top - 1 : rect.top - 1 - tagH;
      let shift = 0;
      while (
        said.some(
          (t) =>
            left < t.left + t.width &&
            t.left < left + width &&
            top < t.top + tagH &&
            t.top < top + tagH,
        )
      ) {
        top += step;
        shift += step;
      }
      Object.assign(tag.style, {
        transform: shift ? `translateY(${layoutPx(shift)})` : "",
        top: inward ? "0" : "",
        bottom: inward ? "auto" : "",
        borderWidth: inward ? "0" : "",
      });
      said.push({ left, top, width });
    }
  }

  return {
    follow(next: typeof shown) {
      shown = next;
      if (!frame) frame = nextRender(place);
    },
    queueTags() {
      if (!tagFrame) tagFrame = nextRender(() => placeTags());
    },
    scrolled: () => placeTags(true),
    destroy() {
      cancelRender(frame);
      cancelRender(tagFrame);
      legendSizes.disconnect();
      legendMoves.disconnect();
    },
  };
}

// What the standing legend tells the rest of the page: that its own observers saw the
// page move, so everything over it follows (`shifted`, panel/page-geometry.js,
// `pageShifted`), and that the mode came or went, so the aim reads what the pointer is
// over (`aim`, composing/aim.js, `refreshAim`).
class LegendShifts extends Context.Service<
  LegendShifts,
  Readonly<{ shifted: () => unknown; aim: () => unknown }>
>()("leaf/LegendShifts") {}

// The legend stands on the box the chrome draws while the mode stands, from the first
// draw, and follows what moves it until the box goes with the mode. The aim reads what
// the pointer is over as the legend comes and as it goes, once the draw that brings or
// takes it has committed, so the name it shows is read from the page that draw left, not
// from a view the same act is putting away, as a menu row that turns the mode on is.
// Under full motion the panel's card that held the row still covers the point as that
// draw commits, so the aim reads it again each time the chrome's cover moves
// (dom/geometry.js, `watchCovers`, which the panel's motion announces as it starts and
// ends), and a pointer left where the row was names what it stands over once the card
// has gone.
const PlaceLegend = Mount.make("Design.legend", {}, (root: HTMLElement) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const { shifted, aim } = yield* LegendShifts;
    const placement = legendPlacement(root, shifted);
    queueTags = placement.queueTags;
    const stop = [
      registry.subscribe(legendScrollEnded, () => placement.scrolled()),
      watchCovers(() => aim()),
    ];
    aim();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const end of stop) end();
        placement.destroy();
        queueTags = () => {};
        legend.place(root, []);
        aim();
      }),
    );
    yield* Atom.toStream(legendAtom).pipe(
      Stream.runForEach((next) => Effect.sync(() => placement.follow(next))),
      Effect.forkScoped,
    );
    return Component.noop;
  }),
);
// The design name under the pointer, at the aim's top-left corner, in a paint set of its
// own (readings/target-paint-geometry.js, `paintHomes`), which `AimLabel` draws while
// Design mode stands and the aim marks something. Paint about the page, like the
// legend. The view draws the label in the home its last placement stood it in, bound
// once so it keeps its node from stand to stand, or else unseen at the window's corner
// (`.lf-paint-unplaced`), where a label the aim has just brought waits to be measured.
// The layer's one Mount places it from each placement of the aim the view draws, once
// that draw has committed, measured where the view drew it, writing only its styles.
const LABEL = "label";
const aimLabel = paintHomes("Design.aimLabel");
const AimLabelHomes = UiAtom.share(aimLabel.atom, { name: "Design.aimLabelHomes" });

// Where a label `height` tall stands for the aim placed at `placed`: at the box's
// top-left corner, above it and clear of the ring the aim draws there (dom/geometry.js,
// `drawnMarkBox`), from the start of what the box draws (`inkedBox`), over a list marker
// beside it, where the window and the frames cutting the box leave room, and inside it
// otherwise. Where an edge cuts the corner, the label stands inside the corner of what
// shows: over what that edge's scroller holds (`held`), so the frames as far as that edge
// cut it and a scroll inside the scroller leaves it at the edge, or, where the window's
// cut does (a header stuck over the page, or a surface covering an item in the chrome),
// where the window holds it. Otherwise it stands over the box, so a scroll anywhere
// carries it with what it names. It stacks with what it names: over the chrome's
// surfaces where the aimed item stands in one, as a widget in a reply does.
function labelItem({ rect, shown, levels, surface }: AimPlacement, height: number) {
  const room = Math.max(0, rect.top - (drawnMarkBox(surface) ?? rect).top);
  const reach = Math.max(0, rect.left - (inkedBox(surface) ?? rect).left);
  const above = shown.top - height - room;
  // The frames cut the label too, so the room above is what every band leaves.
  const clear = Math.max(
    0,
    ...levels.filter(({ axes }) => axes.y).map(({ band }) => band.top),
  );
  const cutTop = shown.top > rect.top;
  const at = {
    left: Math.max(2, shown.left > rect.left ? shown.left : shown.left - reach),
    top: !cutTop && above >= clear ? above : shown.top + 2,
  };
  // The level whose band is the edge that cut the corner, the top's before the left's.
  const cut = cutTop
    ? levels.findLast(({ axes, band }) => axes.y && band.top === shown.top)
    : shown.left > rect.left
      ? levels.findLast(({ axes, band }) => axes.x && band.left === shown.left)
      : undefined;
  const plane = inChrome(surface) ? "chrome" : "page";
  if (!cut) return { node: LABEL, target: surface, rect: at, plane };
  if (!cut.holder) return { node: LABEL, rect: at, plane };
  return { node: LABEL, target: cut.holder, held: true, rect: at, plane };
}

const AimPlaced = Schema.declare(
  (u: unknown): u is AimPlacement => typeof u === "object" && u !== null,
);
// The label's placement in `root`, the layer the view draws it in, for as long as the
// layer stands.
const PlaceAimLabel = Mount.make(
  "Design.aimLabel",
  { args: { placed: Schema.NullOr(AimPlaced) } },
  (root: HTMLElement, _first, changes) =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => aimLabel.place(root, [])));
      // `changes` starts with the args the view drew first.
      yield* Stream.runForEach(changes, ({ placed }) =>
        Effect.sync(() => {
          const label = aimLabel.node(LABEL);
          aimLabel.place(
            root,
            placed && label instanceof HTMLElement
              ? [labelItem(placed, label.offsetHeight)]
              : [],
          );
        }),
      ).pipe(Effect.forkScoped);
      return Component.noop;
    }),
);
const AimLabelBox = Html.component({
  name: "Design.aimLabelBox",
  model: Schema.Null,
  message: Schema.Never,
  reads: { inspected: Inspected },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .class("lf-ui lf-inspect")
      .onMount(aimLabel.Stand({ key: LABEL }))
      .children(h.reads.inspected?.name ?? ""),
});
const AimLabel = Html.component({
  name: "Design.aimLabel",
  model: Schema.Null,
  message: Schema.Never,
  reads: { inspected: Inspected, homes: AimLabelHomes },
  children: () => ({ label: Component.child(AimLabelBox) }),
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const placed = h.reads.inspected?.placed ?? null;
    return h.div
      .class("lf-ui")
      .attr("aria-hidden", "true")
      .onMount(PlaceAimLabel({ placed }))
      .children(
        placed === null
          ? null
          : h.reads.homes.length
            ? drawStands(h, h.reads.homes, () => h.children.label(), aimLabel.Stand)
            : h.div
                .key("unplaced")
                .class("lf-paint-unplaced")
                .children(h.children.label()),
      );
  },
});
const Choosing = UiAtom.share(
  Atom.make((get) => choosingTarget(get)),
  { name: "ChoosingTarget" },
);
// A box of the legend, with its element's name where it has one.
const LegendBox = Html.component({
  name: "Design.legendBox",
  props: LegendFace,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .attrs({ class: "lf-legend-box lf-page-paint", "data-lf-for": h.props.for })
      .onMount(legend.Stand({ key: h.props.key }))
      .children(
        h.props.name === null
          ? null
          : h.span
              .class("lf-legend-tag")
              .onMount(StandTag({ key: h.props.key }))
              .children(h.props.name),
      ),
});
// The legend's layer: each stand the last pass placed, its boxes bound once and placed
// in it.
const LegendLayer = Html.component({
  name: "Design.legendLayer",
  props: Schema.Struct({ faces: Schema.Array(LegendFace), picking: Schema.Boolean }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { homes: LegendHomes },
  children: ($) => {
    const faces = new Map($.props.faces.map((face) => [face.key, face]));
    return {
      boxes: Component.childMany(LegendBox, {
        keys: [...faces.keys()],
        props: (key) => faces.get(key)!,
      }),
    };
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .class("lf-ui lf-legend")
      .class(h.props.picking && "lf-picking")
      .attr("aria-hidden", "true")
      .onMount(PlaceLegend({}))
      .children(
        drawStands(h, h.reads.homes, (key) => h.children.boxes(key), legend.Stand),
      ),
});
/** Design mode's legend: a box for every addressable element near the window while the
 *  mode stands, in the chrome's layer. Paint about the page, so it says nothing to a
 *  screen reader; the mode's announcement and the names under the pointer are the
 *  spoken copy. While Select mode stands, its keys name the boxes' corners, so the
 *  tags step aside (chrome.css, `.lf-picking`). */
export const DesignLegend = Html.component({
  name: "DesignLegend",
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    on: DesignMode,
    picking: Choosing,
    faces: LegendFaces,
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(
      h,
      h.reads.on
        ? [
            LegendLayer(h, {
              key: "legend",
              props: { faces: h.reads.faces, picking: h.reads.picking },
            }),
            AimLabel(h, { key: "aim" }),
          ]
        : [],
    ),
});

export function createDesignMode({
  refreshAim,
  pageShifted,
  anchoredCommentBox,
  marginTargetAt,
}: {
  refreshAim: () => unknown;
  pageShifted: () => unknown;
  anchoredCommentBox: Pick<
    ReturnType<typeof createResponseSurface>,
    "showBox" | "openAnchoredCommentBox"
  >;
  marginTargetAt: NonNullable<AimOptions["marginTargetAt"]>;
}) {
  // Live activation belongs to this controller, which a reload restores from what the tab
  // kept (`restore`). Another page mode entering takes Design mode off through its exit
  // (dom/page-modes.js).
  const kept = stateOf(designModeKept);
  const active = (get: AtomRead = readAtom) => designOn(get);
  function setDesignMode(on: boolean) {
    if (on) enterPageMode("design", () => setDesignMode(false));
    else leavePageMode("design");
    kept.set(on);
    repaint();
  }

  const targetOptions = { design: true, marginTargetAt };
  const designTarget = (node: Node | null) => aimTargetAt(node, targetOptions);

  // Which presses the mode takes at the press, ahead of the page: everything on the page
  // but prose, and whatever in the chrome the agent made. A widget, a control, a picture —
  // none has words to select and each has something a press would otherwise do, and the
  // mode's promise is that it does none of it. Whether the press has a durable target decides only whether a
  // anchored comment box can open; it never gives the activation back to the page. Prose is left to the
  // browser, so a drag still selects, and the click that ends a plain press on it reaches
  // the handler in the entry module rather than being taken here.
  function designPress(target: Node | null) {
    const at = target instanceof Element ? target : target?.parentElement;
    if (!active() || !at) return false;
    return Boolean(leafSurface(at) ? designTarget(at) : designPressAt(at));
  }

  // The one way a design target becomes the anchored comment box's anchor: the element by id, and the
  // control's word where the press landed on one.
  function openOnDesign({ anchor }: AimTarget) {
    anchoredCommentBox.showBox(null);
    anchoredCommentBox.openAnchoredCommentBox(anchor, "");
  }

  return {
    active,
    // The tab's kept mode, restored without a word as the page starts.
    restore: () => {
      if (kept.peek()) setDesignMode(true);
    },
    // The renderings are the eye's copy; a press of the mode's key says the change, or it
    // is silent to exactly the user who can't see them. Another mode taking it off, or a
    // restore after a reload, changes nothing the user asked for here, so it says nothing.
    // The words say what the mode does, and the reading the keys that leave it.
    layer: Layer.merge(
      Layer.succeed(LegendShifts, { shifted: pageShifted, aim: refreshAim }),
      SetDesignMode.toLayer(
        Effect.gen(function* () {
          const notifications = yield* Notifications;
          return ({ on }) =>
            Effect.sync(() => {
              setDesignMode(on);
              notifications.announce(
                on
                  ? (get) =>
                      `Design mode: a click comments on what it lands on — a widget, a control, a picture. ${sayKeys(get, [DESIGN_EXIT])}`
                  : "Design mode off",
              );
            });
        }),
      ),
    ),
    target: designTarget,
    targets: () => aimTargets(targetOptions),
    press: designPress,
    open: openOnDesign,
  };
}
