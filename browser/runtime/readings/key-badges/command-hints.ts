/* The keys Leaf lends a text box's frame to wear at its corner, or hangs as a chip at a
 * control's corner, from the keyboard's reading (dom/keyboard/shown-keys.ts), so a key
 * says only what runs its command from where the user is.
 *
 * Two faces are lent today, both the corner key of a text box's frame
 * (records/field-frame.ts, `.lf-compose-key`): the key of `c` in the box `c`
 * enters while that box's words cover its placeholder (the anchored comment box's `commentBadge`),
 * and the key of `text.enter` in the frame the user stands on rather than in its words,
 * as a walk's stop at a kept comment leaves them. The frame draws the key it is lent,
 * by its scope (`lentFace`), and wears it unless something stands over it, when it is
 * withheld, transparent with its box kept, and a chip takes its place. A widget draws
 * its own keys in its view (dom/keyboard/shown-keys.ts, `ScopeKeys`' `badge`).
 *
 * The face stands out of flow, so filling it resizes nothing. A face its view leaves no
 * box (`display: none`) hands its key to a chip, while one it turns transparent stays
 * worn, so nothing stands in for it. A face labels a key and takes no pointer, as a chip
 * takes none, so a press where one stands lands on what the view drew it over.
 *
 * The chips are a view the chrome draws (`CommandChips`, document-root.js), whose
 * layer's one Mount measures for them (`PlaceChips`): it follows the routes, and
 * measures again once each draw of the document's tree has committed, so it sees the
 * fixed chrome and the faces where they stand. A measurement says what each frame is
 * lent, measures the faces and reads the chips the faces it can't wear need (`measure`),
 * and the Mount seats them once the draw that brings them has committed
 * (chip-seats.js). The draw a measurement causes commits too, and the measurement
 * after it reads what the last one read, so it writes nothing and draws nothing: the
 * readings it writes compare by value. */
import {
  Atom,
  AtomRegistry,
  Component,
  Context,
  Effect,
  Equal,
  Html,
  Mount,
  Renderer,
  Schema,
  Stream,
  UiAtom,
} from "/vendor/effect-ui.js";
import { advertisesKeys, spell } from "../../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../../dom/keyboard/key-sequence.js";
import { focused } from "../../dom/focus.js";
import { keyBadgePlacement } from "./key-badge-placement.js";
import { chipItem, chipSeats, homed } from "./chip-seats.js";
import { paintHomes } from "../target-paint-geometry.js";
import { renderedUnder } from "../../lib/shadow-tree.js";
import { elementFromPointAcross } from "../passages.js";
import { coverBoxes, layoutWindow } from "../../dom/geometry.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { scrolling, watchScrollEnds, watchScrolls } from "../../dom/arrivals.js";
import { objectIds } from "../../base/ids.js";
import type { Box } from "../../base/box.js";
import { createStateAtom, type AtomRead } from "../../base/state-atom.js";

type HintRoute = { control: Element; face: Element; binding: string };
/** Where `c` goes now and the seat of its key there, while the box's words cover its
 *  placeholder (annotations/composing/comment-destination.ts, `commentBadge`). */
type CommentBadge = (get: AtomRead) => { box: Element | null; seat: Element | null };

// The faces lent from where the user is: `c`'s in the box it enters, and `text.enter`'s
// in the frame the user stands on. Each key is the first that runs its command here.
function hintRoutes(get: AtomRead, commentBadge: CommentBadge): HintRoute[] {
  const reading = keyReading(get)?.reading;
  if (!reading) return [];
  const routes: HintRoute[] = [];
  const comment = reading.bindings.find(
    ({ to }) => to.scope === "page" && to.command === "comment.create",
  );
  const { box, seat } = commentBadge(get);
  if (comment && box && seat)
    routes.push({ control: box, face: seat, binding: comment.binding });
  // `text.enter` runs only on the frame's own element (`itself`), so its scope names the
  // frame the user is on.
  const enter = reading.bindings.find(({ to }) => to.command === "text.enter");
  const on = focused(get);
  const key = on?.querySelector(":scope > .lf-compose-key");
  if (enter && key && on?.getAttribute(KEY_SCOPE)?.split(" ").includes(enter.to.scope))
    routes.push({ control: on!, face: key, binding: enter.binding });
  return routes;
}
// The routes from where the user is, while the page shows keys: a touch screen gets the
// accessible shortcuts and no faces, since a key drawn where the user has no keyboard
// names a press they cannot make (`advertisesKeys`).
const routesFrom = (commentBadge: CommentBadge) =>
  Atom.make((get) => (advertisesKeys(get) ? hintRoutes(get, commentBadge) : [])).pipe(
    Atom.withEquality(Equal.equals),
  );

/** What the chips' layer asks of the page's application, which provides it from the
 *  chrome it makes (application.js): where `c` goes and the seat of its key there
 *  (`commentBadge`), and the control the user sees for a route's control, the margin's
 *  copy of one it presents (`presentedControl`). */
export class CommandHintsHost extends Context.Service<
  CommandHintsHost,
  Readonly<{
    commentBadge: CommentBadge;
    presentedControl: (control: Element) => Element;
  }>
>()("leaf/CommandHintsHost") {}

// A chip the last measurement asks for, by the control it stands for (`key`): the keys
// it says, the control the user sees for its route (the margin's copy of one it
// presents), and the corner box it hangs off.
type Chip = { key: string; binding: string; owner: Element; corner: Box };
// What the last measurement read for the chips' placement: the chips, the worn faces'
// boxes, which the chips keep clear of, each with the control it labels, whether a box
// on the page is moving, and the chrome's covers and the window the placement reads, so
// a change in any of them places the chips again. Whether any route stands says whether
// a scroll or a layout pass measures again.
type Reading = Readonly<{
  routed: boolean;
  chips: readonly Chip[];
  worn: readonly { box: Box; owner: Element }[];
  moving: boolean;
  covers: readonly Box[];
  window: Box;
}>;
const NONE: Reading = {
  routed: false,
  chips: [],
  worn: [],
  moving: false,
  covers: [],
  window: { left: 0, top: 0, right: 0, bottom: 0 },
};
// Compared by value, as the frames' keys below are, so a measurement that finds what
// the last one found draws nothing.
const reading = createStateAtom<Reading>(NONE, { equals: Equal.equals });
const plain = ({ left, top, right, bottom }: Box): Box => ({
  left,
  top,
  right,
  bottom,
});

// The key each frame is lent, by the frame's scope, and the frames whose face something
// stands over.
const lentKeys = createStateAtom<ReadonlyMap<string, string>>(new Map(), {
  equals: Equal.equals,
});
const withheldFaces = createStateAtom<ReadonlySet<string>>(new Set(), {
  equals: Equal.equals,
});
/** The key the frame of scope `frame` wears at its corner, and whether it is withheld,
 *  transparent while a chip takes its place, or null where it is lent none. */
export const lentFace = Atom.family((frame: string) =>
  Atom.make((get) => {
    const key = get(lentKeys.atom).get(frame);
    return key === undefined
      ? null
      : { key, withheld: get(withheldFaces.atom).has(frame) };
  }).pipe(Atom.withEquality(Equal.equals)),
);

// A chip's seat is keyed by the control it stands for.
const controlKey = objectIds();
const chipKey = (control: Element) => String(controlKey(control));

// TODO(#5194): a Tab pays this hit test at every face the window shows. Leaving what
// stands over a lent face to paint order would delete it: a thread card or a pin
// covers the control as well as its face, so only a face under the page's own content,
// such as a sticky bar, would go unseen instead of becoming a corner chip.
function exposedFace(face: Element, control: Element, visible: Box) {
  const whole = face.getBoundingClientRect();
  const edges: readonly ("left" | "right" | "top" | "bottom")[] = [
    "left",
    "right",
    "top",
    "bottom",
  ];
  if (edges.some((edge) => Math.abs(whole[edge] - visible[edge]) > 0.5)) return false;
  const x = (visible.left + visible.right) / 2;
  const y = (visible.top + visible.bottom) / 2;
  const inset = Math.min(
    3,
    (visible.right - visible.left) / 4,
    (visible.bottom - visible.top) / 4,
  );
  // A face takes no pointer (surfaces.css, `.lf-binding-seat`), so a hit test at its
  // place finds what stands there without it, the same whether the face is worn or
  // withheld. The face is exposed where that is the control it labels or something
  // inside it, whose state mark may share the seat, or a box that holds the face.
  // Anything else there may stand over the face, which this hit test can't tell from
  // standing under it, so the face is withheld and a chip takes its place. `reserve`
  // gives two faces that overlap to the earlier route.
  const points: [number, number][] = [
    [x, y],
    [x, visible.top + inset],
    [x, visible.bottom - inset],
    [visible.left + inset, y],
    [visible.right - inset, y],
  ];
  return points.every(([atX, atY]) => {
    const under = elementFromPointAcross(atX, atY);
    return (
      under !== null && (renderedUnder(under, control) || renderedUnder(face, under))
    );
  });
}

// The chips' stands and seats (readings/target-paint-geometry.js, `paintHomes`).
const homes = paintHomes("CommandHints");

/** One measurement of `routes`, the routes from where the user is, as the page stands:
 *  what each frame is lent and whether it wears it, and the chips the faces it can't
 *  wear need, which the chips' layer seats (`PlaceChips`). It answers true where it lent
 *  a frame a key the frame didn't wear: a face is read where its frame draws it, so the
 *  faces are measured once that draw has put the key on it.
 *
 *  The faces go in passes over every route: which controls the window shows, then each
 *  face read as it stands, then each worn or withheld. A measurement so forces one style
 *  and layout pass for its faces however many there are, where reading each face right
 *  after writing it forced two per face (root AGENTS.md, "Responsiveness").
 *
 *  Those rules are for a page at rest. A face whose control the window doesn't show,
 *  and every face while any box on the page scrolls, is worn unmeasured, unless its
 *  frame leaves it no box, whose chip stays: the browser carries it with its control
 *  and clips and stacks it as it does the control, so a scroll brings the key in with
 *  what it labels, a trackpad's momentum included, and the rules apply again once the
 *  scroll ends. So a box that scrolls apart from the control also swaps a chip
 *  standing in for a withheld face back to the face while it moves. Rejected:
 *  measuring again whenever a reading of the window changes during the scroll, which
 *  copied part of these rules into the reading, missed page content standing over a
 *  face and cost a measurement at each crossing. */
function measure(
  routes: readonly HintRoute[],
  presentedControl: (control: Element) => Element,
) {
  // One face belongs to one action; a face two routes claim is lent to neither, and
  // each takes a chip.
  const claims = new Map<Element, number>();
  for (const { face } of routes) claims.set(face, (claims.get(face) ?? 0) + 1);
  const lent = routes.flatMap((route) => {
    const frame = route.face.parentElement?.getAttribute(KEY_SCOPE);
    return frame && route.face.isConnected && claims.get(route.face) === 1
      ? [{ ...route, frame }]
      : [];
  });
  if (lentKeys.set(new Map(lent.map(({ frame, binding }) => [frame, spell(binding)]))))
    return true;
  if (!routes.length) {
    withheldFaces.set(new Set());
    reading.set(NONE);
    return false;
  }
  const moving = scrolling();
  // What a surface standing over the page hides is shownRect's to say, which the
  // placement below reads.
  const placement = keyBadgePlacement();
  // One that is not exposed keeps its key and its box but turns transparent, so it is
  // read where it stands on the next measurement. The chip takes the face's own place,
  // the frame owning where its key goes: hung off the control's corner instead, a
  // field's chip covered its first words. Where what hides the face covers that place
  // too, as an open thread card does, the chip yields to it as the face did.
  const faces = lent
    .map((route) => ({
      ...route,
      measured: !moving && Boolean(placement.visibleBounds(route.control)),
    }))
    .map((route) => {
      const { control, face, measured } = route;
      if (!measured)
        return { ...route, exposed: face.checkVisibility(), box: null, worn: null };
      const box = face.checkVisibility() && placement.badgeBox(face);
      const exposed = Boolean(
        box && exposedFace(face, control, box) && placement.reserve(box, control),
      );
      return {
        ...route,
        exposed,
        box: box && !exposed ? plain(face.getBoundingClientRect()) : null,
        worn: box && exposed ? { box: plain(box), owner: control } : null,
      };
    });
  withheldFaces.set(
    new Set(faces.flatMap(({ exposed, frame }) => (exposed ? [] : [frame]))),
  );
  const worn = new Set(faces.flatMap(({ exposed, face }) => (exposed ? [face] : [])));
  const faceBoxes = new Map(
    faces.flatMap(({ face, box }) => (box ? [[face, box]] : [])),
  );
  // The chips read where each goes, then the placement seats them.
  const chips = new Map<string, Chip>();
  for (const { face, control, binding } of routes) {
    if (worn.has(face)) continue;
    const owner = presentedControl(control);
    // A control its own surface hides, as a comment box not yet placed, takes no
    // chip: the chip stands in another layer and would show where the control can't.
    if (!owner.checkVisibility({ visibilityProperty: true })) continue;
    const box = faceBoxes.get(face);
    const corner = box
      ? {
          left: (box.left + box.right) / 2,
          top: (box.top + box.bottom) / 2,
          right: (box.left + box.right) / 2,
          bottom: (box.top + box.bottom) / 2,
        }
      : placement.badgeBox(owner);
    const key = chipKey(owner);
    // During a scroll only chips already seated update; a new one waits for the
    // placement once the scroll settles, so it cannot flash at an unmeasured place.
    if (!corner || chips.has(key) || (moving && !homed(homes.node(key)))) continue;
    chips.set(key, { key, binding: spell(binding), owner, corner: plain(corner) });
  }
  reading.set({
    routed: true,
    chips: [...chips.values()],
    worn: faces.flatMap(({ worn }) => (worn ? [worn] : [])),
    moving,
    covers: coverBoxes().map(plain),
    window: layoutWindow(),
  });
  return false;
}

// Where the chips of `read` stand, measured where the view drew them, in `layer`: each
// chip keeps clear of the worn faces, the chrome, other controls and the chips placed
// before it (key-badge-placement.js, `paint`). A scroll holds the seats: each chip rides
// its control, and one whose command left reach or whose face is worn again goes with
// its seat (`CommandChips`).
function seat(layer: HTMLElement, { chips, worn, moving }: Reading) {
  if (!chips.length) return homes.place(layer, []);
  if (moving) return;
  const placement = keyBadgePlacement();
  for (const { box, owner } of worn) placement.reserve(box, owner);
  const drawn = chips.flatMap((chip) => {
    const seat = homes.node(chip.key);
    return seat instanceof HTMLElement ? [{ ...chip, seat }] : [];
  });
  homes.place(layer, placement.paint(drawn).map(chipItem));
}

// The measuring and placement of the layer's chips, for as long as the layer stands.
// It measures what the routes from where the user is need, in the frame's pass, the
// asks before it runs taken as one: as the routes change, and once each draw of the
// document's tree has committed, since a draw can move a control or a face or bring
// chrome over one. It seats each reading it gives once the draw that shows it has
// committed. A draw this measuring causes, of the chips or of a frame's face, is
// measured again too, which finds what it found and writes nothing (the header).
//
// A scroll's first event measures again with every face worn; its end measures the
// faces and seats the chips again. Any scroll may move what the faces and chips stand
// by, whether it carries a control or a script places one by what the scroll moved, as
// the margin's pins follow the page from a fixed layer. So does each pass of the
// margin's layout, which says so as it ends (annotation-overlay/margin-layout.js,
// `writeLayout`), as a pin that opens its options as a walk reaches it moves its
// controls. A scroll's end and a layout pass seat the chips again as well as
// measuring, since a control that moved under a chip changes nothing the measurement
// reads. A resize and a change of the page's layout move the controls too, and
// measuring places the chips where they moved.
const PlaceChips = Mount.make(
  "CommandHints.place",
  { args: { reading: Schema.declare((u: unknown): u is Reading => u !== null) } },
  (layer: HTMLElement, _first, changes) =>
    Effect.gen(function* () {
      const { commentBadge, presentedControl } = yield* CommandHintsHost;
      const registry = yield* AtomRegistry.AtomRegistry;
      const routes = routesFrom(commentBadge);
      let painted = NONE;
      let measuring = 0;
      let seating = 0;
      const measureSoon = () => {
        measuring ||= nextRender(() => {
          measuring = 0;
          if (measure(registry.get(routes), presentedControl)) measureSoon();
        });
      };
      // Whether the page shows chips or routes to measure, so a draw that moves nothing
      // they stand by measures nothing where none stands.
      const routed = () => painted.routed || registry.get(routes).length > 0;
      const moved = () => {
        if (routed()) measureSoon();
      };
      const again = () => {
        if (!painted.routed) return;
        measureSoon();
        seating ||= nextRender(() => {
          seating = 0;
          seat(layer, painted);
        });
      };
      const stop = [
        watchScrolls(() => {
          if (painted.routed && !painted.moving) measureSoon();
        }),
        watchScrollEnds(again),
      ];
      // The margin's pass (annotation-overlay/margin-layout.ts, `MARGIN_LAYOUT`), whose
      // module loads the overlay's renderer, so its name is held to its declaration here.
      const marginLaidOut = "lf-margin-layout" satisfies keyof DocumentEventMap;
      document.addEventListener(marginLaidOut, again);
      document.addEventListener(LAYOUT, moved);
      window.addEventListener("resize", moved, { passive: true });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const end of stop) end();
          document.removeEventListener(marginLaidOut, again);
          document.removeEventListener(LAYOUT, moved);
          window.removeEventListener("resize", moved);
          cancelRender(measuring);
          cancelRender(seating);
          homes.place(layer, []);
        }),
      );
      yield* Renderer.onFlush({ after: moved });
      // The routes start with those from where the user is as the layer stands.
      yield* Stream.runForEach(Atom.toStream(routes), () =>
        Effect.sync(measureSoon),
      ).pipe(Effect.forkScoped);
      // `changes` starts with the args the view drew first.
      yield* Stream.runForEach(changes, ({ reading: next }) =>
        Effect.sync(() => {
          painted = next;
          seat(layer, next);
        }),
      ).pipe(Effect.forkScoped);
      return Component.noop;
    }),
);

// A corner chip: the binding's keys, as every key is drawn, which no listener hears,
// since the layer is hidden from them and the control's `aria-keyshortcuts` says them.
const CommandFace = Schema.Struct({ key: Schema.String, binding: Schema.String });
const Seats = chipSeats("CommandHints", homes, CommandFace, (h, { binding }) =>
  KeySequence(h, keySequenceModel(neutralSteps([binding]))).class(
    "lf-command-binding-badge",
  ),
);
const Read = UiAtom.share(reading.atom, { name: "CommandHints.reading" });

/** The corner chips of the keys the faces of the routes from where the user is can't
 *  wear, a view the chrome draws (document-root.js): a chip rides each scroll with its
 *  control and is seated again once the scroll settles. Paint chrome, so it says
 *  nothing to a screen reader. */
export const CommandChips = Html.component({
  name: "leaf/CommandChips",
  model: Schema.Null,
  message: Schema.Never,
  reads: { reading: Read },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .class("lf-ui lf-key-chips lf-command-binding-badges")
      .attr("aria-hidden", "true")
      .onMount(PlaceChips({ reading: h.reads.reading }))
      .children(
        Seats(h, {
          key: "seats",
          props: {
            faces: h.reads.reading.chips.map(({ key, binding }) => ({ key, binding })),
          },
        }),
      ),
});
