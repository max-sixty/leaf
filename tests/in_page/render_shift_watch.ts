/* What tests/browser/test_render_shift_watch.py and its journeys namesake run inside
   the page: the runtime's own work the shift watch judges, as a press or nothing at
   all sets it off. The watch itself (tests/shift_watch.js) is the harness's. */
import {
  floatingPlacement,
  floatingSelections,
  floatingUi,
} from "/runtime/annotations/annotation-overlay/check-api.js";
import {
  completeReadingReturn,
  observePreparations,
  readingReturn,
  shownRect,
} from "/runtime/check-api.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { finish, prepare, underWay } from "./widget_preparation.js";

// ---------- a reader's return to the page ----------

let visibility: DocumentVisibilityState = "visible";
const setVisibility = (to: DocumentVisibilityState) => {
  visibility = to;
  document.dispatchEvent(new Event("visibilitychange"));
};

/** Have the page go out of view and come back, as a reader switching tabs away and back
 *  does, which opens a return the runtime protects the resumed reading for, and in the
 *  same task grow `above` to `height` pixels. */
export function returnAndGrow(above: HTMLElement, height: number): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  setVisibility("hidden");
  setVisibility("visible");
  above.style.height = `${height}px`;
}

/** Complete the return the page has open (base/reading-continuity.ts), and with
 *  `leaveAgain` have the page go out of view and come back in the same task, before the
 *  completion's frames run. */
export function completeReturn(leaveAgain: boolean): void {
  completeReadingReturn(readingReturn());
  if (leaveAgain) {
    setVisibility("hidden");
    setVisibility("visible");
  }
}

// ---------- counted work and widget preparations ----------

/** Have `press`'s next click start counted rendering work (lib/frame-pass.ts,
 *  `nextFrame`) of four steps, each busy for `work` milliseconds and then growing the
 *  element `grown` by 20px. */
export function countedWorkOnPress(press: Element, grown: string, work: number): void {
  const above = byId(grown);
  press.addEventListener(
    "click",
    () => {
      let turn = 0;
      const move = () => {
        // Real work delays native paint; counted completion remains outstanding.
        const until = performance.now() + work;
        while (performance.now() < until) continue;
        above.style.height = `${++turn * 20}px`;
        if (turn < 4) nextFrame(move);
      };
      nextFrame(move);
    },
    { once: true },
  );
}

// The element inside `widget` a preparation is said from, so the work is the widget's.
const insideOf = (widget: Element) => {
  const inside = widget.querySelector(".lf-options-write");
  if (!inside) throw new Error(`#${widget.id} holds no .lf-options-write`);
  return inside;
};

/** Have the next click of the element `press` say from inside `widget` that the work
 *  `name` is under way (widget_preparation.ts, `prepare`), and with `retire` take the
 *  widget off the page in the same task. */
export function prepareOnPress(
  widget: Element,
  press: string,
  name: string,
  retire: boolean,
): void {
  byId(press).addEventListener(
    "click",
    () => {
      prepare(insideOf(widget), name);
      if (retire) widget.remove();
    },
    { once: true },
  );
}

/** Have the next click of the element `press` say from inside `widget` that two works
 *  are under way, `first` and `second`, the second's landing growing the widget to
 *  120px, as a widget whose second preparation draws more does. */
export function prepareSiblingsOnPress(widget: HTMLElement, press: string): void {
  byId(press).addEventListener(
    "click",
    () => {
      prepare(insideOf(widget), "first");
      const grows = underWay("second").then(() => void (widget.style.height = "120px"));
      insideOf(widget).dispatchEvent(new PendingTaskEvent(grows));
    },
    { once: true },
  );
}

let ended: Promise<void> | null = null;

/** Watch for the next widget preparation to begin from now on, and for its end, which a
 *  retirement with its owner brings as a landing does (base/rendering.ts,
 *  `observePreparations`), for `landThenMove`. */
export function watchPreparation(): void {
  let identity: object | null = null;
  ended = new Promise<void>((resolve) => {
    const stop = observePreparations((phase, preparation) => {
      if (phase === "begin") identity ??= preparation;
      else if (preparation === identity) {
        resolve();
        stop();
      }
    });
  });
}

/** Let the work `name` land, taking the widget `widget` off the page in the same task,
 *  first with `order` `remove-resolve` or after with `resolve-remove`, so the landing's
 *  promise reaction runs before the removal's mutation record arrives; and once the
 *  preparation `watchPreparation` watches has ended, push `control` 40px down in the
 *  continuation of its end, as a move no input asked for. */
export async function landThenMove(
  control: HTMLElement,
  widget: string,
  name: string,
  order: "click" | "remove-resolve" | "resolve-remove",
): Promise<void> {
  if (!ended) throw new Error("watch the preparation before it begins");
  if (order === "remove-resolve") byId(widget).remove();
  finish(name);
  if (order === "resolve-remove") byId(widget).remove();
  await ended;
  control.style.marginTop = "40px";
}

/** Have a request the page made before any press open the first file of `diff`, once
 *  the test answers `/held-answer`, and have the next click of the control `inputAt`
 *  names keep counted work running until that file opens: the press `#press` outside
 *  the diff (`outside`), the head of its second file (`same-widget`), or a prevented
 *  press on its first file's head that opens it by setting the attribute node
 *  (`same-disclosure-attr-node`). */
export function openLateWithWork(diff: Element, inputAt: string): void {
  const details = diff.querySelector("details");
  if (!details) throw new Error("the diff draws no file");
  const opens = () => {
    if (inputAt === "same-disclosure-attr-node")
      details.setAttributeNode(document.createAttribute("open"));
    else details.open = true;
  };
  void fetch("/held-answer").then(opens, opens);
  const press =
    inputAt === "outside"
      ? document.querySelector("#press")
      : diff.querySelectorAll(".lf-diff-head")[inputAt === "same-widget" ? 1 : 0];
  if (!press) throw new Error(`no control for ${inputAt}`);
  press.addEventListener(
    "click",
    (event) => {
      if (inputAt.startsWith("same-disclosure")) event.preventDefault();
      let after = 0;
      const work = () => {
        if (!details.open || ++after < 3) nextFrame(work);
      };
      nextFrame(work);
    },
    { once: true },
  );
}

/** Whether `field` is the element the window hits at its top-left corner, whether the
 *  runtime reads any of it as shown (dom/geometry.ts, `shownRect`), and whether the
 *  browser reads it as visible, opacity included. */
export function clipping(field: Element): {
  hit: boolean;
  shown: boolean;
  opacity: boolean;
} {
  const box = field.getBoundingClientRect();
  return {
    hit: document.elementFromPoint(box.x + 3, box.y + 3) === field,
    shown: Boolean(shownRect(field, new Map())),
    opacity: field.checkVisibility({ checkOpacity: true }),
  };
}

// ---------- floating boxes placed beside a subject (floating.ts) ----------

type Owner = ReturnType<typeof floatingPlacement>;
type Ui = Awaited<ReturnType<typeof floatingUi>>;
type Plane = "page" | "window";
type Middleware = Parameters<Owner["position"]>[2]["middleware"];
type Reference = Parameters<Owner["position"]>[1];

const byId = (id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no #${id}`);
  return element;
};
const selectionOf = (holder: HTMLElement) =>
  floatingSelections().find((selection) => selection.floating === holder);

// An owner standing `#holder` beside `#subject`, solved right of its start, which
// `place` solves again: in the plane `plane()` names, beside `reference()`, through
// `middleware`.
function standBeside(
  ui: Ui,
  plane: () => Plane,
  reference: () => Reference,
  middleware: Middleware = [],
) {
  const holder = byId("holder");
  const subject = byId("subject");
  const place = async () => {
    owner.begin();
    const answer = await owner.position(
      ui.computePosition,
      reference(),
      { placement: "right-start", middleware },
      plane,
      subject,
    );
    if (answer) owner.stand(answer);
    return answer;
  };
  const owner = floatingPlacement({ floating: holder, update: () => void place() });
  const watch = () =>
    owner.watch(subject, subject, ui.autoUpdate, ui.getOverflowAncestors);
  return { holder, subject, owner, place, watch };
}

/** Stand `#holder` beside `#subject` in the page's plane, then: place it again while
 *  `#host` transforms it, then in the window's plane, then stop the placement and
 *  start it again. Whether the transformed placement stands nowhere and leaves the
 *  box where it stood, the box being natively in the host's frame; the plane the window
 *  placement stands in, whether it begins a new tenure for the same subject and anchor;
 *  and whether the stopped placement stands nowhere and the restarted one begins a new
 *  tenure for the same subject. */
export async function placeThroughTenures(): Promise<Record<string, boolean | string>> {
  const ui = await floatingUi();
  let plane: Plane = "page";
  const subject = byId("subject");
  const { holder, owner, place, watch } = standBeside(
    ui,
    () => plane,
    () => subject,
  );
  const host = byId("host");
  watch();
  await place();
  const first = selectionOf(holder);
  if (!first || first.plane !== "page")
    throw new Error("First placement was not supported page");
  const original = holder.getBoundingClientRect();
  host.style.transform = "translateX(0)";
  await place();
  const unsupported = selectionOf(holder);
  const nested = holder.getBoundingClientRect();
  const nativeNonwindow = holder.offsetParent === host;
  host.style.removeProperty("transform");
  plane = "window";
  await place();
  const second = selectionOf(holder);
  if (!second) throw new Error("Supported window placement missing");
  owner.stop();
  const stopped = selectionOf(holder);
  watch();
  await place();
  const third = selectionOf(holder);
  return {
    absentUnsupported: unsupported === undefined,
    unchanged:
      original.x === nested.x &&
      original.y === nested.y &&
      original.width === nested.width &&
      original.height === nested.height,
    nativeNonwindow,
    window: second.plane,
    newTenure: first.tenure !== second.tenure,
    sameSubject: first.subject === second.subject,
    sameAnchor: first.anchor === second.anchor,
    absentStopped: stopped === undefined,
    newStoppedTenure: second.tenure !== third?.tenure,
    sameStoppedSubject: second.subject === third?.subject,
  };
}

type PlaneReading = {
  plane: string;
  edge: string;
  sameSubject: boolean;
  sameAnchor: boolean;
  sameTenure: boolean;
  expected: { x: number; y: number };
};
let planes: { to: (plane: Plane) => Promise<void>; read: () => PlaneReading } | null =
  null;

const planeControl = () => {
  if (!planes) throw new Error("no box stands in a plane");
  return planes;
};

/** Stand `#holder`, hidden until it stands, beside `#subject` in the plane `initial`:
 *  the page's beside the subject itself, the window's beside a fixed box at (410, 150).
 *  Each later change of plane moves the box as `fault` names once it stands it
 *  (`injectFault`), or not at all with none. Where it stands (`planeReading`). */
export async function standInPlane(
  initial: Plane,
  fault: string,
): Promise<PlaneReading> {
  const ui = await floatingUi();
  let plane = initial;
  const subject = byId("subject");
  let answer: Awaited<ReturnType<Owner["position"]>> = null;
  const { holder, place, watch } = standBeside(
    ui,
    () => plane,
    () => ({
      contextElement: subject,
      getBoundingClientRect: () =>
        plane === "page"
          ? subject.getBoundingClientRect()
          : new DOMRect(410, 150, 80, 30),
    }),
  );
  const placeAndKeep = async () => {
    answer = (await place()) ?? answer;
  };
  watch();
  await placeAndKeep();
  holder.style.removeProperty("visibility");
  const original = selectionOf(holder);
  if (!original) throw new Error("the box stands nowhere");
  planes = {
    to: async (destination) => {
      plane = destination;
      await placeAndKeep();
      injectFault(fault);
    },
    read: () => {
      const current = selectionOf(holder);
      if (!current || !answer) throw new Error("the box stands nowhere");
      return {
        plane: current.plane,
        edge: current.edges.top,
        sameSubject: current.subject === original.subject,
        sameAnchor: current.anchor === original.anchor,
        sameTenure: current.tenure === original.tenure,
        expected: { x: answer.x, y: answer.y },
      };
    },
  };
  return planes.read();
}

// Move the box or its field by 80px as the plane changes, on the axis `fault` names:
// the holder (`holder_x`, `holder_y`), the field it holds (`child_x`, `child_y`), or
// the holder's inset on its block edge (`inset_y`).
function injectFault(fault: string) {
  const holder = byId("holder");
  if (fault === "holder_x") holder.style.transform = "translateX(80px)";
  if (fault === "holder_y") holder.style.transform = "translateY(80px)";
  if (fault === "child_x") byId("field").style.transform = "translateX(80px)";
  if (fault === "child_y") byId("field").style.transform = "translateY(80px)";
  if (fault === "inset_y") {
    const edge = planeControl().read().edge;
    if (edge === "top" || edge === "bottom")
      holder.style[edge] =
        `calc(${edge === "top" ? 80 : -80}px + ${holder.style[edge]})`;
  }
}

/** Stand the box `standInPlane` stood in the plane `destination`. */
export async function moveToPlane(destination: Plane): Promise<void> {
  await planeControl().to(destination);
}

/** Stand the box in the plane `destination` as `field`'s next typing begins, as an
 *  editor following the user's typing moves. */
export function moveToPlaneOnTyping(field: Element, destination: Plane): void {
  field.addEventListener("beforeinput", () => void planeControl().to(destination), {
    once: true,
  });
}

/** Where the box `standInPlane` stood stands: its plane, the block edge that holds it,
 *  whether it keeps its first placement's subject, anchor and tenure, and where its
 *  last answer stood it. */
export function planeReading(): PlaneReading {
  return planeControl().read();
}

/** Whether the box `standInPlane` stood stands in the plane `plane`. */
export function planeIs(plane: Plane): boolean {
  return planeControl().read().plane === plane;
}

// The limiter `cameraRun` sets: an offset it adds to where the camera stands, or a top
// it holds the camera at or above.
const limits: { offset: number; clampTop: number | null } = {
  offset: 0,
  clampTop: null,
};
let placeCamera: (() => Promise<unknown>) | null = null;
const frames = (count: number) =>
  new Promise<void>((done) => {
    const next = () => (--count ? requestAnimationFrame(next) : done());
    requestAnimationFrame(next);
  });

/** Stand `#holder`, hidden until it stands, beside `#subject` in the page's plane, as a
 *  camera that follows the subject, through a limiter `cameraRun` sets. */
export async function standCamera(): Promise<void> {
  const ui = await floatingUi();
  const subject = byId("subject");
  limits.offset = 0;
  limits.clampTop = null;
  const clamp = {
    name: "clamp",
    fn: ({ x, y }: { x: number; y: number }) => ({
      x,
      y: limits.clampTop !== null ? Math.min(y, limits.clampTop) : y + limits.offset,
    }),
  };
  const { holder, place, watch } = standBeside(
    ui,
    () => "page",
    () => subject,
    [clamp],
  );
  placeCamera = place;
  watch();
  await place();
  holder.style.removeProperty("visibility");
}

/** Run the step of the camera `standCamera` stood that `step` names, and wait for its
 *  frames: a 20px scroll and, frames later, a limiter offsetting the camera by 8px
 *  (`drift`), or one set in the scrolling task (`early_limiter`), or one frame later
 *  (`late_limiter`), as the camera grows in that frame (`growing_limiter`); a limiter
 *  holding the camera still while a second scroll reverses (`limiter_return`); or a
 *  0.9px offset and a 0.9px shift of the field with no scroll (`zero_travel`). */
export async function cameraRun(step: string): Promise<void> {
  const place = placeCamera;
  if (!place) throw new Error("no camera stands");
  const holder = byId("holder");
  if (step === "drift") {
    scrollBy(0, 20);
    await frames(2);
    limits.offset = 8;
    await place();
    await frames(1);
  } else if (step === "early_limiter") {
    limits.offset = 8;
    scrollBy(0, 20);
    await place();
    await frames(2);
  } else if (step === "late_limiter" || step === "growing_limiter") {
    scrollBy(0, 20);
    if (step === "growing_limiter") holder.style.height = "96px";
    await frames(1);
    limits.offset = 8;
    await place();
    await frames(1);
  } else if (step === "limiter_return") {
    const targetTop = holder.getBoundingClientRect().top - 20;
    scrollBy(0, 20);
    await frames(2);
    limits.clampTop = targetTop;
    scrollBy(0, -10);
    await place();
    await frames(1);
    scrollBy(0, -5);
    await place();
    await frames(2);
  } else {
    limits.offset = 0.9;
    await place();
    byId("field").style.marginTop = "0.9px";
  }
}
