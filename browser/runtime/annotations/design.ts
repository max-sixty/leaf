/* This module owns Design mode and legend geometry. Anchor resolution owns the
 * target reading shared by its direct presses, pointer promise, and keyboard picker. */
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { shownBox, watchCovers } from "../dom/geometry.js";
import { keepsText, layoutPx } from "../lib/keeps.js";
import { paintSet, paintStand } from "../readings/target-paint-geometry.js";
import { labelAim } from "../readings/target-paint.js";
import { choosingTarget } from "./composing/select-mode.js";
import { el } from "../lib/elements.js";
import { tabEntry } from "../state/storage.js";
import {
  isAddressable,
  ADDRESSABLE,
  aimTargetAt,
  aimTargets,
  designPressAt,
} from "../readings/anchor-resolution.js";
import { leafSurface } from "../readings/passages.js";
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
import type { createResponseSurface } from "./composing/surface.js";
import type { AimOptions, AimTarget } from "../readings/anchor-resolution.js";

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
// The name of what the aim marks while Design mode stands, which the aim writes at each
// refresh (composing/aim.js, `refreshAim`): the aim's edge until the aim is a view.
// `placed` counts the aim's placements, so the label stands again at the aim's corner
// when the aim moves under an unchanged name.
export const inspected = createStateAtom<{
  readonly name: string;
  readonly placed: number;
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

// The legend's painting, in `root`, the box the chrome draws while Design mode stands
// (`DesignLegend`), for as long as that box stands.
function legendPainter(root: HTMLElement, pageShifted: () => unknown) {
  // The legend: what is on the page, shown while the mode stands rather than found by
  // hovering. One box per addressable element in the chrome's layer (the stylesheet's
  // .lf-legend-box says what it looks like and why), and on every addressable but a
  // widget's parts the element's name — the words a design comment on it will carry
  // (designName). The parts
  // keep the hairline alone: a board's cards each have an id and each is a target, but a
  // tag on every card names nothing a user can't see and hides what they can.
  //
  // Painted whole from the page on every ask that can move it, like the aim's box,
  // because a legend is a reading of the page and a box kept from a previous reading is a
  // claim about a page that has since moved. What moves it: a replay (paintAnchors), a
  // resize, the page's markup changing under it (legendMoves — a diagram finishing its
  // draw, a details opening, a card dragged), and a size changing with no mutation to
  // say so (legendSizes — an image landing inside an element, a font swapping in). The
  // shell observer in page-geometry hears the body's own size and margin motion and sends
  // them through pageShifted too. Coalesced to a frame off those doors; the draw that
  // enters the mode paints the legend as it mounts, so the two land together.
  //
  // A scroll is none of these. Each box stands in the frames of the boxes that clip
  // what it names, anchored to what it names (readings/target-paint-geometry.js, `paintSet`), so
  // the browser carries it through every scroll, a pane's or a board's sideways one
  // included, and through a sticky offset, a transform or layout that moves its element
  // as well. Only a box whose element is within a screen of where it would show is in
  // the document, so a legend of a few hundred boxes holds a screenful of anchors, not
  // one for each, the layout cost that took the margin's rows off anchors of their own.
  // A scroll changes only which tags stand inside their box (`legendScrolled`).
  //
  // Reads before writes: a box's geometry is a DOM write, and an element's rect read
  // after one is a layout forced per element — the thrash a legend of a few hundred
  // boxes cannot afford. So the box set is settled first, every box is measured and
  // placed (`place` reads them all before it writes), and only the tags are left.
  type LegendCut = { holder: Element | null; from: number };
  type LegendEntry = {
    addressable: Element;
    box: HTMLDivElement;
    tag: HTMLSpanElement | null;
    radius?: string;
    cuts: LegendCut[];
    tagW?: number;
  };
  const legendBoxes = new Map<Element, LegendEntry>(); // addressable → { box, radius, tagW, cuts }
  // The addressables in document order, as the last pass found them.
  let legendOrder: LegendEntry[] = [];
  const legendSizes = sizeObserver(() => pageShifted());
  const legend = paintSet(root, { onNear: () => placeTags() });
  // The legend's own writes are mutations too, inside the chrome, and so is the runtime's
  // paint on page elements: a mark rewrites its classes, in the runtime's namespace, on
  // every repaint, which a shift starts, and the aim, the trace, the rings and the
  // cursor's paint stand in attributes of their own (base/page-paint.js). A repaint that heard
  // either would never stop,
  // and on a page with reactions it didn't, at thousands of mutations a second. Naming
  // the start of a scroller's words (`data-lf-content-start`) or the elements holding
  // marked words moves nothing either.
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
    !unmoving.has(r.attributeName ?? "") &&
    !(
      r.attributeName === "class" &&
      r.target instanceof Element &&
      authoredClasses(r.oldValue) === authoredClasses(r.target.getAttribute("class"))
    );
  const legendMoves = new MutationObserver((records) => {
    if (records.some(movesPage)) pageShifted();
  });
  let legendFrame = 0;
  // One tag's height, measured once: where a box's top is nearer the window's head than this,
  // the tag sits inside.
  let legendTagH = 0;
  function queueLegend() {
    if (legendFrame) return;
    legendFrame = nextRender(() => {
      legendFrame = 0;
      paintLegend();
    });
  }
  function paintLegend() {
    legendMoves.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      characterData: true,
    });
    const addressables = [...document.querySelectorAll(ADDRESSABLE)].filter(
      isAddressable,
    );
    // The set: a box for every addressable, in document order so a part's box paints over
    // its widget's, and no box for an element the page no longer holds.
    const present = new Set(addressables);
    for (const addressable of legendBoxes.keys())
      if (!present.has(addressable)) {
        legendBoxes.delete(addressable);
        legendSizes.unobserve(addressable);
      }
    // A widget's part is what its declaration says it is — a tag declaring
    // `owners` has a compound owner, and is what the owner is made of — rather
    // than what stands inside a widget: a tab holds a whole page, and every heading and
    // paragraph of that page is the author's, and named.
    const parts = new Set(tagsDeclaring((e) => e.owners));
    const entries: LegendEntry[] = [];
    for (const addressable of addressables) {
      let entry = legendBoxes.get(addressable);
      if (!entry) {
        const box = el("div", "lf-legend-box lf-page-paint");
        box.dataset.lfFor = addressable.id;
        const tag = parts.has(addressable.tagName.toLowerCase())
          ? null
          : el("span", "lf-legend-tag", designName(addressable));
        if (tag) box.append(tag);
        entry = { addressable, box, tag, cuts: [] };
        legendBoxes.set(addressable, entry);
        legendSizes.observe(addressable);
      }
      entries.push(entry);
    }
    // Hidden targets retain their frames until scrolling brings them back. A box takes
    // its element's corners, read once the element shows: Chromium answers a style read
    // inside a closed tab by styling everything the tab holds, which can take tens of
    // seconds on a page of large text documents in closed tabs.
    const shown = entries
      .filter(({ addressable }) => addressable.checkVisibility())
      .map((entry) => ({
        entry,
        radius: (entry.radius ??= getComputedStyle(entry.addressable).borderRadius),
      }));
    const placed = legend
      .place(
        shown.map(({ entry: { addressable, box } }) => ({
          node: box,
          target: addressable,
          rect: ({ rect }) => ({
            left: rect.left - 1,
            top: rect.top - 1,
            right: rect.right + 1,
            bottom: rect.bottom + 1,
          }),
        })),
      )
      .values();
    for (const { entry, radius } of shown) {
      if (entry.box.style.borderRadius !== radius)
        entry.box.style.borderRadius = radius;
      const placement = placed.next().value;
      entry.cuts = (placement?.levels ?? [])
        .filter(({ axes }) => axes.y)
        .map(({ holder, from }) => ({ holder, from: from.top }));
    }
    legendOrder = entries;
    placeTags();
  }
  // Names that would land on one spot step apart: a suggestion and the block it wraps
  // share a top-left corner, and two tags written there garble both — the longer peeking
  // out past the shorter as fragments of a word nobody wrote. The later tag (document
  // order, so the part's over its widget's) steps away from the corner by tag heights
  // until it stands clear. A tag stands above its box, or inside its corner where the
  // window or a frame cutting the box leaves no room above. Read where the elements and
  // the cuts stand now, on every scroll, since a sticky or fixed element's tag and the
  // tags the page carries past it move apart; a tag is written only where its step or
  // its side changed.
  function placeTags(scrolled = false) {
    const roomTop = 0;
    const holders = new Map<Element, number>();
    const tags = [];
    for (const entry of legendOrder) {
      const { addressable, tag } = entry;
      if (!tag || !legend.stands(entry.box) || !legend.near(addressable)) continue;
      legendTagH ||= tag.getBoundingClientRect().height;
      const width =
        !scrolled || entry.tagW === undefined ? tag.offsetWidth : entry.tagW;
      entry.tagW = width;
      const rect = shownBox(addressable);
      const room = Math.max(
        roomTop,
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
      tags.push({ entry, tag, rect, width, inward: rect.top - 1 - legendTagH < room });
    }
    const said: { left: number; top: number; width: number }[] = []; // tag boxes already placed, in viewport coordinates
    for (const { entry, tag, rect, width, inward } of tags) {
      const { box } = entry;
      box.classList.toggle("lf-in", inward);
      const left = rect.left - 1;
      const step = inward ? legendTagH : -legendTagH;
      let top = inward ? rect.top - 1 : rect.top - 1 - legendTagH;
      let shift = 0;
      while (
        said.some(
          (t) =>
            left < t.left + t.width &&
            t.left < left + width &&
            top < t.top + legendTagH &&
            t.top < top + legendTagH,
        )
      ) {
        top += step;
        shift += step;
      }
      const transform = shift ? `translateY(${layoutPx(shift)})` : "";
      if (tag.style.transform !== transform) tag.style.transform = transform;
      said.push({ left, top, width });
    }
  }
  const legendScrolled = () => {
    if (legendBoxes.size) placeTags(true);
  };
  paintLegend();
  return {
    queue: queueLegend,
    scrolled: legendScrolled,
    destroy() {
      if (legendFrame) cancelRender(legendFrame);
      legendFrame = 0;
      legendSizes.disconnect();
      legendMoves.disconnect();
      legend.clear();
      legendBoxes.clear();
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

// What moves the legend and what scrolls its tags, which the page's geometry says
// (panel/page-geometry.js, `queueLegend`, `legendScrolled`) and the standing legend
// follows; with no legend standing, nothing follows them and they cost nothing.
const legendMoved = invalidation();
const legendScrollEnded = invalidation();
export const queueLegend = () => invalidate(legendMoved);
export const legendScrolled = () => invalidate(legendScrollEnded);

// The legend paints in the box it stands on, from the first draw, and follows what moves
// it until the box goes with the mode. The aim reads what the pointer is over as the
// legend comes and as it goes, once the draw that brings or takes it has committed, so
// the name it shows is read from the page that draw left, not from a view the same act
// is putting away, as a menu row that turns the mode on is. Under full motion the
// panel's card that held the row still covers the point as that draw commits, so the
// aim reads it again each time the chrome's cover moves (dom/geometry.js, `watchCovers`,
// which the panel's motion announces as it starts and ends), and a pointer left where
// the row was names what it stands over once the card has gone.
const PaintLegend = Mount.make("Design.legend", {}, (root: HTMLElement) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const { shifted, aim } = yield* LegendShifts;
    const painter = legendPainter(root, shifted);
    const stop = [
      registry.subscribe(legendMoved, () => painter.queue()),
      registry.subscribe(legendScrollEnded, () => painter.scrolled()),
      watchCovers(() => aim()),
    ];
    aim();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const end of stop) end();
        painter.destroy();
        aim();
      }),
    );
    return Component.noop;
  }),
);
// The design name under the pointer stands at the aim box's corner, in the aim's
// planes (readings/target-paint.js, `labelAim`), in a stand of its own in the box it
// stands on, for as long as that box stands. Paint about the page, like the legend.
const LabelAim = Mount.make(
  "Design.inspect",
  { args: { name: Schema.NullOr(Schema.String), placed: Schema.Number } },
  (host: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const stand = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const made = paintStand();
          host.append(made.root);
          return made;
        }),
        (made) => Effect.sync(() => made.root.remove()),
      );
      const label = el("div", "lf-ui lf-inspect");
      stand.carrier.append(label);
      const show = ({ name }: { readonly name: string | null }) =>
        Effect.sync(() => {
          label.classList.toggle("lf-shown", name !== null);
          if (name === null) return;
          keepsText(label, name);
          labelAim(stand, label);
        });
      // `changes` starts with the args the view drew first.
      yield* Stream.runForEach(changes, show).pipe(Effect.forkScoped);
      return Component.noop;
    }),
);
const Choosing = UiAtom.share(
  Atom.make((get) => choosingTarget(get)),
  { name: "ChoosingTarget" },
);
/** Design mode's legend: a box for every addressable element near the window while the
 *  mode stands, in the chrome's layer. Paint about the page, so it says nothing to a
 *  screen reader; the mode's announcement and the names under the pointer are the
 *  spoken copy. While Select mode stands, its keys name the boxes' corners, so the
 *  tags step aside (chrome.css, `.lf-picking`). */
export const DesignLegend = Html.component({
  name: "DesignLegend",
  model: Schema.Null,
  message: Schema.Never,
  reads: { on: DesignMode, picking: Choosing, inspected: Inspected },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(
      h,
      h.reads.on
        ? [
            h.div
              .class("lf-ui lf-legend")
              .class(h.reads.picking && "lf-picking")
              .attr("aria-hidden", "true")
              .onMount(PaintLegend({})),
            h.div
              .class("lf-ui")
              .attr("aria-hidden", "true")
              .onMount(
                LabelAim({
                  name: h.reads.inspected?.name ?? null,
                  placed: h.reads.inspected?.placed ?? 0,
                }),
              ),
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
