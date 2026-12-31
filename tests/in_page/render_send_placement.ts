/* What tests/e2e/browser/send-placement/ reads and runs inside the page: where comment surfaces stand (comment-placement.ts), and
   the placement of a floating box beside words (floating.ts, `floatingPlacement`). */
import { AtomRegistry, Effect, Scope } from "/vendor/effect-ui.js";
import {
  COMMENT_GAP,
  cardMinimum,
  commentBoundary,
  floatingPlacement,
  floatingUi,
  makeRoom,
  subjectGap,
} from "/runtime/annotations/annotation-overlay/check-api.js";
import { documentRuntime, seenRect } from "/runtime/check-api.js";

/** The room the page's comment boundary leaves a comment box in the window
 *  (comment-placement.ts, `commentBoundary`), and the gap the box keeps from its
 *  passage. */
export function commentRoom(): {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
  width: number;
  gap: number;
} {
  const { top, bottom, left, right, height, width } = commentBoundary();
  return { top, bottom, left, right, height, width, gap: COMMENT_GAP };
}

// The least width a thread card stands at (`--lf-thread-card-min`), in pixels.
export { cardMinimum };

type Rect = { top: number; bottom: number; left: number; right: number };
const rect = (box: Rect): Rect => ({
  top: box.top,
  bottom: box.bottom,
  left: box.left,
  right: box.right,
});

let motion: Animation | null = null;

/** Note the motion `card`'s face is making, which `expansion` compares with its own. */
export function noteExpansion(card: Element): void {
  motion = card.querySelector(".lf-margin-preview-card")?.getAnimations()[0] ?? null;
}

/** Where a sent comment's card and its face stand, the band of its messages the user
 *  sees (dom/geometry.ts, `seenRect`), the top of its first message's words, that
 *  message's opacity and translation, the face's motion (how many it runs, the first's
 *  duration and whether it is the one `noteExpansion` noted), and whether its
 *  transcript scrolls. */
export function expansion(card: Element): {
  card: Rect;
  face: Rect;
  seenList: Rect | null;
  bodyTop: number;
  opacity: number;
  translate: string;
  animCount: number;
  duration: number;
  sameAnim: boolean;
  overflows: boolean;
} {
  const part = (selector: string) => {
    const found = card.querySelector(selector);
    if (!found) throw new Error(`the card holds no ${selector}`);
    return found;
  };
  const face = part(".lf-margin-preview-card");
  const message = part(".lf-msg:first-child");
  const transcript = part(".lf-thread-transcript");
  const seen = seenRect(part(".lf-margin-preview-list"), new Map());
  const style = getComputedStyle(message);
  const motions = face.getAnimations();
  return {
    card: rect(card.getBoundingClientRect()),
    face: rect(face.getBoundingClientRect()),
    seenList: seen && rect(seen),
    bodyTop: part(".lf-msg:first-child .lf-msg-body").getBoundingClientRect().top,
    opacity: Number(style.opacity),
    translate: style.translate,
    animCount: motions.length,
    duration: Number(motions[0]?.effect?.getComputedTiming().duration) || 0,
    sameAnim: motions[0] === motion,
    overflows: transcript.scrollHeight > transcript.clientHeight,
  };
}

// A room a surface keeps about its subject, and a boundary standing in for the page's
// own: a partial `Boundary`, of which `makeRoom` reads only the edges where no region
// of the page frames the surface.
const ROOM = { left: 8, top: 8, right: 8, bottom: 8 };
type Boundary = Parameters<typeof makeRoom>[3];

/** Ask the scroller `id` for room for a surface six tenths its height under `target`,
 *  as a comment surface does (`makeRoom`): how far the surface overflowed the scroller
 *  before, whether the request moved anything, how far it overflows after, and whether
 *  `target` still shows whole in the scroller. */
export function roomUnder(
  target: Element,
  id: string,
): { moved: boolean; overflow: number; remaining: number; visible: boolean } {
  const scroller = document.getElementById(id);
  if (!scroller) throw new Error(`no scroller #${id}`);
  const boundary = scroller.getBoundingClientRect();
  const before = target.getBoundingClientRect();
  const height = boundary.height * 0.6;
  const gap = subjectGap(ROOM, "bottom");
  const overflow = before.bottom + gap + height - boundary.bottom;
  const moved = makeRoom(
    "bottom",
    { clear: before, extent: before, room: ROOM, element: target },
    height,
    boundary as Boundary,
    scroller,
  );
  const after = target.getBoundingClientRect();
  return {
    moved: Boolean(moved),
    overflow,
    remaining: after.bottom + gap + height - boundary.bottom,
    visible: after.top >= boundary.top && after.bottom <= boundary.bottom,
  };
}

type Owner = Effect.Success<ReturnType<typeof floatingPlacement>>;
type Reference = Parameters<Owner["position"]>[1];
const PLACEMENT = { placement: "right-start" as const, middleware: [] };

// A box a sheet fixes in the chrome, as Leaf's own surfaces stand before their placement
// writes where they do.
const fixed = new CSSStyleSheet();
fixed.replaceSync(".placed-box { position: fixed }");
const chromeBox = (size: string) => {
  if (!document.adoptedStyleSheets.includes(fixed))
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, fixed];
  const box = document.createElement("div");
  box.className = "placed-box";
  box.style.cssText = size;
  const chrome = document.querySelector(".lf-chrome");
  if (!chrome) throw new Error("the page has no chrome");
  chrome.append(box);
  return box;
};

const ownerOf = (floating: HTMLElement) =>
  Effect.runSync(
    floatingPlacement({ floating, update: () => {} }).pipe(
      Scope.provide(Scope.makeUnsafe()),
      Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
    ),
  );

// Stand the box `owner` places where the solver puts it.
const place = (owner: Owner, ...solve: Parameters<Owner["position"]>) =>
  Effect.runPromise(
    Effect.map(owner.position(...solve), (answer) => owner.stand(answer)),
  );

let placed: { box: HTMLElement; owner: Owner; range: Range } | null = null;
let solve: {
  release: () => void;
  done: Promise<void>;
  entered: boolean;
  read: boolean;
} | null = null;

/** Place a box beside the first words of the fifth line of `quote`, a scroller, while a
 *  wheel the test sends scrolls `source` (`inner`, the quote, or the `document`) at the
 *  point `read` of the solve: `before-discovery`, a scroll the script makes in the
 *  turn that starts the placement; `before-scroll`, while the solve waits after reading
 *  where the words stand; or `after-scroll`, while it waits before reading them. With
 *  `existing` the box already stands placed beside the words. The solve waits until
 *  `releaseSolve`; `solveIs` says how far it has come. The box from the case before is
 *  reused, its placement stopped. */
export async function placeDuringWheel(
  quote: Element,
  read: "before-discovery" | "before-scroll" | "after-scroll",
  source: "inner" | "document",
  existing: boolean,
): Promise<void> {
  const ui = floatingUi;
  // The case before leaves the box placed; stopping its owner clears what that
  // placement wrote on it.
  placed?.owner.stop();
  quote.scrollTop = 0;
  scrollTo(0, 0);
  const node = quote.childNodes[4];
  if (!node) throw new Error("the quote has no fifth line");
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, 12);
  const box = placed?.box ?? chromeBox("width:100px;height:60px;background:white");
  const captured = range.getBoundingClientRect();
  const reference: Reference = {
    contextNode: node,
    contextElement: quote,
    // Presenters can hand the owner a solved passage snapshot or a live virtual
    // reference; both share its scroll/anchor measurement boundary.
    getBoundingClientRect: () =>
      source === "document" || read === "before-discovery"
        ? captured
        : range.getBoundingClientRect(),
  };
  const owner = ownerOf(box);
  placed = { box, owner, range };
  if (existing) {
    await place(owner, ui.computePosition, reference, PLACEMENT, () => "page", quote);
  }
  const gate = Promise.withResolvers<void>();
  const solving = {
    release: gate.resolve,
    done: Promise.resolve(),
    entered: false,
    read: false,
  };
  solve = solving;
  solving.done = place(
    owner,
    async (...args) => {
      solving.entered = true;
      if (read !== "before-scroll") await gate.promise;
      const answer = await ui.computePosition(...args);
      solving.read = true;
      if (read === "before-scroll") await gate.promise;
      return answer;
    },
    reference,
    PLACEMENT,
    () => "page",
    quote,
  );
  // A script may scroll in the turn that starts placement, before its dependency
  // continuation discovers the native overflow sources.
  if (read === "before-discovery") {
    if (source === "inner") quote.scrollTop = 20;
    else scrollTo(0, 20);
  }
}

/** Whether the solve `placeDuringWheel` started has `entered` the solver, or `read`
 *  where the words stand. */
export function solveIs(point: "entered" | "read"): boolean {
  if (!solve) throw new Error("no placement is solving");
  return solve[point];
}

/** Let the solve `placeDuringWheel` holds go on, and wait for it to stand the box. */
export async function releaseSolve(): Promise<void> {
  if (!solve) throw new Error("no placement is solving");
  solve.release();
  await solve.done;
}

/** Where the words `placeDuringWheel` placed beside stand, by their right and top,
 *  where its box stands, and the plane the box stands in. */
export function attached(): {
  quote: { right: number; top: number };
  box: { x: number; y: number };
  plane: string | null;
} {
  if (!placed) throw new Error("no box is placed");
  const { right, top } = placed.range.getBoundingClientRect();
  const { x, y } = placed.box.getBoundingClientRect();
  return {
    quote: { right, top },
    box: { x, y },
    plane: placed.box.dataset.lfPlane ?? null,
  };
}

let shadowWords: { box: HTMLElement; words: Range } | null = null;

/** Draw a scroller in `host`'s shadow tree holding six lines of words alone, and stand a
 *  box beside its first word, as a floating surface stands beside a passage. */
export async function standBesideShadowWords(host: Element): Promise<void> {
  const ui = floatingUi;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<pre id="s" style="height:60px;overflow:auto;margin:0">' +
    "first words\nsecond\nthird\nfourth\nfifth\nsixth</pre>";
  const scroller = root.getElementById("s");
  const text = scroller?.firstChild;
  if (!scroller || !text) throw new Error("the shadow tree holds no words");
  const words = document.createRange();
  words.setStart(text, 0);
  words.setEnd(text, 5);
  const box = chromeBox("width:40px;height:20px");
  const owner = ownerOf(box);
  const reference: Reference = {
    contextNode: text,
    contextElement: scroller,
    getBoundingClientRect: () => words.getBoundingClientRect(),
  };
  await place(owner, ui.computePosition, reference, PLACEMENT, () => "page", scroller);
  shadowWords = { box, words };
}

/** How far the box `standBesideShadowWords` stood stands below its words, and the plane
 *  it stands in. */
export function shadowWordsOffset(): { offset: number; plane: string | null } {
  if (!shadowWords) throw new Error("no box stands beside shadow words");
  const { box, words } = shadowWords;
  return {
    offset: box.getBoundingClientRect().top - words.getBoundingClientRect().top,
    plane: box.dataset.lfPlane ?? null,
  };
}
