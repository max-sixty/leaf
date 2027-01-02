/* What Design mode (design-mode.js) draws: its keys, its legend and the aim's label, with
 * the geometry of both. */
import { invalidate } from "../base/state-atom.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { drawnMarkBox, inkedBox, watchCovers } from "../dom/geometry.js";
import { layoutPx } from "../lib/dom-diff.js";
import {
  drawStands,
  pageLaidOut,
  paintHomes,
  placement,
  type SetPaint,
} from "../readings/target-paint-geometry.js";
import { Aim } from "./composing/aim.js";
import { choosingTarget } from "./composing/select-mode.js";
import { enterDesignMode, isDesignModeActive } from "./design-mode.js";
import { pageMoved, pageShifted } from "./page-geometry.js";
import { ADDRESSABLE, isAddressable } from "../readings/anchor-resolution.js";
import { movesOnlyLeaf } from "../readings/passages.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { tagsDeclaring } from "../state/registry.js";
import { designName } from "../base/design-readings.js";
import { reportedKeys } from "../dom/keyboard/key-scopes.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import { KeyScope, runsIf } from "../dom/keyboard/key-reading.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Notifications } from "../transport/notifications.js";
import { contents, objectSchema } from "../lib/effect-helpers.js";
import { shifted } from "../lib/rect.js";
import { overlaps } from "../shared/rect.js";
import type { Box } from "../base/box.js";
import { inChrome } from "../base/ui-marks.js";
import { builtIn } from "../shared/shadow-tree.js";
import { objectIds } from "../base/ids.js";
import { PageModes } from "../dom/page-modes.js";
import type { AimPlacement } from "../readings/target-paint.js";

const DesignMode = UiAtom.share(Atom.make(isDesignModeActive), { name: "DesignMode" });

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
const designScopes = Atom.make((get): readonly KeyScope[] => {
  const on = isDesignModeActive(get);
  const door: KeyScope = {
    scope: "page",
    stands: "page",
    title: null,
    rows: [
      {
        command: "design.mode.enter",
        title: "design mode",
        description: "Comment on how the page looks",
        keys: ["l"],
        touch: { words: "Design mode" },
        does: runsIf(!on),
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
}).pipe(Atom.withEquality(Equal.equals));

// A press of Design mode's way in or out: the mode set `on`, and said.
class SetDesignMode extends Command.Service<SetDesignMode>()("leaf/SetDesignMode", {
  args: { on: Schema.Boolean },
}) {}
/** The renderings are the eye's copy; a press of the mode's key says the change, or it is
 *  silent to exactly the user who can't see them. The words say what the mode does, and
 *  the reading the keys that leave it. */
export const designModeLayer = SetDesignMode.toLayer(
  Effect.gen(function* () {
    const notifications = yield* Notifications;
    const modes = yield* PageModes;
    return ({ on }) =>
      Effect.sync(() => {
        if (on) enterDesignMode(modes);
        else modes.leave("design");
        notifications.announce(
          on
            ? (get) => `Design mode. ${sayKeys(get, [DESIGN_EXIT])}`
            : "Design mode off",
        );
      });
  }),
);
/** Design mode's keys, reported while the chrome draws them (document-root.js). */
export const DesignKeys = reportedKeys("DesignKeys", designScopes, ({ command }) =>
  SetDesignMode.make({ on: command === "design.mode.enter" }),
);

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
// moved. What moves it (page-geometry.js, `pageLaidOut`): a replay (paintAnchors), a
// resize, the page's markup changing under it (a diagram finishing its draw, a details
// opening, a card dragged), and a size changing with no mutation to say so (an image
// landing inside an element, a font swapping in), which the set's Mount hears
// (readings/target-paint-geometry.js, `paintHomes`). The shell observer in page-geometry
// hears of the body's own size and margin motion.
//
// A scroll is none of these. Each box stands in the frames of the boxes that clip what
// it names, anchored to what it names (readings/target-paint-geometry.js, `paintHomes`),
// so the browser carries it through every scroll, a pane's or a board's sideways one
// included, and through a sticky offset, a transform or layout that moves its element
// as well. Only a box whose element is within a screen of where it would show stands,
// so a legend of a few hundred boxes holds a screenful of anchors, not one for each, the
// layout cost that took the margin's rows off anchors of their own. A scroll changes
// only which tags stand inside their box (`pageMoved`).

const legendIds = objectIds();
// What an addressable's box says of it: its key, its id, and its name unless it is a
// widget's part, read once for each element.
const legendFace = Atom.family((target: Element) =>
  Atom.make(() => ({
    key: `@${legendIds(target)}`,
    for: builtIn(target, "id"),
    name: tagsDeclaring((e) => e.owners).includes(target.tagName.toLowerCase())
      ? null
      : designName(target),
  })),
);
// The addressables the legend names while the mode stands, in document order so a
// part's box paints over its widget's, each with its face.
const legendAtom = Atom.make((get) => {
  if (!isDesignModeActive(get)) return [];
  get(pageLaidOut);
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

// A box one pixel outside each element that shows, taking its corners. An element in a
// closed tab gives none: Chromium answers a style read inside one by styling everything
// the tab holds, which can take tens of seconds on a page of large text documents in
// closed tabs.
const legendPaint = Atom.make((get): SetPaint => {
  const shown = get(legendAtom);
  return {
    items: () =>
      shown
        .filter(({ target }) => target.checkVisibility())
        .map(({ target, face }) => ({
          node: face.key,
          target,
          // Its tag hangs off its corner.
          overhangs: true,
          rect: ({ rect }) => ({
            left: rect.left - 1,
            top: rect.top - 1,
            right: rect.right + 1,
            bottom: rect.bottom + 1,
          }),
          style: { borderRadius: getComputedStyle(target).borderRadius },
        })),
    watches: shown.map(({ target }) => target),
  };
});

// Whether a mutation can move what the legend names. The legend's own writes are
// mutations too, inside the chrome, and so is the runtime's paint on page elements: a
// mark rewrites its classes, in the runtime's namespace, on every repaint, which a shift
// starts, and the aim, the trace, the rings and the cursor's paint stand in attributes of
// their own (base/page-paint.js). A repaint that heard either would never stop, and on a
// page with reactions it didn't, at thousands of mutations a second. Naming the start of
// a scroller's words (`data-lf-content-start`) or the elements holding marked words moves
// nothing either, and nor do Leaf's own nodes coming and going in `body`, the chrome and
// the probes that measure there (dom/element-frame.js, dom/css-anchors.js), which take no
// room in the page.
const UNMOVING = new Set<string>([
  RUNTIME_PAINT_ATTRIBUTE.contentStart,
  RUNTIME_PAINT_ATTRIBUTE.aimed,
  RUNTIME_PAINT_ATTRIBUTE.traced,
  RUNTIME_PAINT_ATTRIBUTE.proxied,
  RUNTIME_PAINT_ATTRIBUTE.focusFace,
  RUNTIME_PAINT_ATTRIBUTE.overMark,
  RUNTIME_PAINT_ATTRIBUTE.overItem,
  RUNTIME_PAINT_ATTRIBUTE.crosshair,
  RUNTIME_PAINT_ATTRIBUTE.markedWords,
  RUNTIME_PAINT_ATTRIBUTE.markedDrawing,
  RUNTIME_PAINT_ATTRIBUTE.searchWords,
  // A title while the pointer is on it, and what says it then (readings/title-tips.js).
  "title",
  "aria-label",
  "aria-description",
]);
const authoredClasses = (value: string | null) =>
  (value ?? "")
    .split(/\s+/)
    .filter((name) => name && !name.startsWith("lf-"))
    .sort()
    .join(" ");
const movesPage = (r: MutationRecord) =>
  !inChrome(r.target) &&
  !(r.target === document.body && movesOnlyLeaf(r)) &&
  !UNMOVING.has(r.attributeName ?? "") &&
  !(
    r.attributeName === "class" &&
    r.target instanceof Element &&
    authoredClasses(r.oldValue) === authoredClasses(r.target.getAttribute("class"))
  );

// Names that would land on one spot step apart: a suggestion and the block it wraps
// share a top-left corner, and two tags written there garble both — the longer peeking
// out past the shorter as fragments of a word nobody wrote. The later tag (document
// order, so the part's over its widget's) steps away from the corner by tag heights
// until it stands clear. A tag stands above its box, or inside its corner, unbordered,
// where the window or a frame cutting the box leaves no room above. Read where the
// elements and the cuts stand now, on every scroll, since a sticky or fixed element's
// tag and the tags the page carries past it move apart. Every tag is measured before any
// is written, since an element's rect read after a write is a layout forced per element.
// A tag above its box is `tagH` tall.
function placeTags(
  named: readonly { target: Element; face: { key: string } }[],
  tagH: number,
) {
  const clips = new Map();
  const standing = named.flatMap(({ target, face }) => {
    const tag = legend
      .node(face.key)
      ?.querySelector<HTMLElement>(":scope > .lf-legend-tag");
    if (!tag) return [];
    const { rect, levels } = placement(target, false, clips);
    const room = Math.max(
      0,
      ...levels.filter(({ axes }) => axes.y).map(({ band }) => band.top),
    );
    return [{ tag, rect, room, width: tag.offsetWidth }];
  });
  const said: Box[] = [];
  for (const { tag, rect, room, width } of standing) {
    const inward = rect.top - 1 - tagH < room;
    const left = rect.left - 1;
    const step = inward ? tagH : -tagH;
    const top = inward ? rect.top - 1 : rect.top - 1 - tagH;
    let shift = 0;
    let box: Box = { left, top, right: left + width, bottom: top + tagH };
    while (said.some((other) => overlaps(box, other))) {
      box = shifted(box, 0, step);
      shift += step;
    }
    Object.assign(tag.style, {
      transform: shift ? `translateY(${layoutPx(shift)})` : "",
      top: inward ? "0" : "",
      bottom: inward ? "auto" : "",
      borderWidth: inward ? "0" : "",
    });
    said.push(box);
  }
}

// What stands beside the boxes while the mode does. It hears the page's mutations, and
// places the tags in a rendering pass as the page moves and as a draw brings one, its
// args being the boxes and names the view drew. The aim reads what the pointer is over as
// the legend comes and as it goes, once the draw that brings or takes it has committed,
// so the name it shows is read from the page that draw left, not from a view the same act
// is putting away, as a menu row that turns the mode on is. Under full motion the panel's
// card that held the row still covers the point as that draw commits, so the aim reads it
// again each time the chrome's cover moves (dom/geometry.js, `watchCovers`, which the
// panel's motion announces as it starts and ends), and a pointer left where the row was
// names what it stands over once the card has gone. The aim and the tags also follow the
// legend's boxes, since an element changing size can move others without a word.
const readAim = () => invalidate(pageMoved);
const NameLegend = Mount.make(
  "Design.names",
  { args: { homes: Schema.Any, faces: Schema.Array(LegendFace) } },
  (root: HTMLElement, _first, drawn) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      let frame = 0;
      // Measured before any tag stands inside its box, which takes its border off.
      let tagH = 0;
      const queueTags = () => {
        frame ||= nextRender(() => {
          frame = 0;
          tagH ||=
            root.querySelector(".lf-legend-tag")?.getBoundingClientRect().height ?? 0;
          placeTags(registry.get(legendAtom), tagH);
        });
      };
      const mutations = new MutationObserver((records) => {
        if (records.some(movesPage)) pageShifted();
      });
      mutations.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeOldValue: true,
        characterData: true,
      });
      const stop = [
        registry.subscribe(pageMoved, queueTags),
        registry.subscribe(legendPaint, readAim),
        watchCovers(readAim),
      ];
      readAim();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const end of stop) end();
          mutations.disconnect();
          cancelRender(frame);
          readAim();
        }),
      );
      yield* drawn.pipe(
        Stream.runForEach(() => Effect.sync(queueTags)),
        Effect.forkScoped,
      );
      return Component.noop;
    }),
);
// The design name under the pointer, at the aim's top-left corner, in a paint set of its
// own (readings/target-paint-geometry.js, `paintHomes`), which `AimLabel` draws while
// Design mode stands and the aim marks something. Paint about the page, like the
// legend. The view draws the label in the home its last placement stood it in,
// or else unseen at the window's corner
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

const AimPlaced = objectSchema<AimPlacement>();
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
const AimLabelMsg = UiSchema.TaggedEnum({
  Aimed: { name: Schema.String, placed: Schema.NullOr(AimPlaced) },
});
// The name of what the aim marks, and where the aim stands.
const watchAimed = Subscription.make("Design.aimed", null, () =>
  Stream.unwrap(
    Effect.gen(function* () {
      const aim = yield* Aim;
      const registry = yield* AtomRegistry.AtomRegistry;
      const aimedAtom = Atom.make((get) => {
        const { target, placed } = get(aim.pointed);
        const name = target ? designName(target.element) : "";
        return {
          name: target?.anchor.name ? `${target.anchor.name} · ${name}` : name,
          placed,
        };
      });
      return Atom.toStream(aimedAtom).pipe(
        Stream.map((aimed) => AimLabelMsg.Aimed(aimed)),
        Stream.provideService(AtomRegistry.AtomRegistry, registry),
      );
    }),
  ),
);
const AimLabel = Html.component({
  name: "Design.aimLabel",
  model: Schema.Struct({
    name: Schema.String,
    placed: Schema.NullOr(AimPlaced),
  }),
  message: AimLabelMsg,
  reads: { homes: AimLabelHomes },
}).make({
  init: () => ({ name: "", placed: null }),
  update: {
    Aimed: ($, { name, placed }) => $.set({ name, placed }),
  },
  subscriptions: () => [watchAimed],
  view: (h, { name, placed }) => {
    const label = () =>
      h.div
        .key(LABEL)
        .class("lf-ui lf-inspect-tag")
        .onMount(aimLabel.Stand({ key: LABEL }))
        .children(name);
    return h.div
      .class("lf-ui")
      .attr("aria-hidden", "true")
      .onMount(PlaceAimLabel({ placed }))
      .children(
        placed === null
          ? null
          : h.reads.homes.length
            ? drawStands(h, h.reads.homes, label, aimLabel.Stand)
            : h.div.key("unplaced").class("lf-paint-unplaced").children(label()),
      );
  },
});
const Choosing = UiAtom.share(
  Atom.make((get) => choosingTarget(get)),
  { name: "ChoosingTarget" },
);
// The legend's layer: each stand the last pass placed, its boxes in it, each with its
// element's name where it has one.
const LegendLayer = Html.component({
  name: "Design.legendLayer",
  props: Schema.Struct({ faces: Schema.Array(LegendFace), picking: Schema.Boolean }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { homes: LegendHomes },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const faces = new Map(h.props.faces.map((face) => [face.key, face]));
    const box = (key: string) => {
      const face = faces.get(key);
      return (
        face &&
        h.div
          .key(key)
          .attrs({ class: "lf-legend-box lf-page-paint", "data-lf-for": face.for })
          .onMount(legend.Stand({ key }))
          .children(
            face.name === null
              ? null
              : h.span.class("lf-legend-tag").children(face.name),
          )
      );
    };
    return h.div
      .class("lf-ui")
      .attr("aria-hidden", "true")
      .onMount(NameLegend({ homes: h.reads.homes, faces: h.props.faces }))
      .children(
        h.div
          .class("lf-ui lf-legend")
          .class(h.props.picking && "lf-picking")
          .onMount(legend.Place({ paint: legendPaint }))
          .children(
            drawStands(h, h.reads.homes, (key) => box(key) ?? null, legend.Stand),
          ),
      );
  },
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
