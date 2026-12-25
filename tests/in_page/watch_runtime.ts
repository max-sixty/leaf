/* The health watches, each handed what it reads of the runtime: the readings and
   observers the runtime's entry script publishes (browser/types/runtime-globals.ts,
   `HTMLScriptElement`), the events it says, its check API once the page presents, and
   the runtime's own geometry, tree and control rules, which a watch applies to a page
   before any module of it runs, so this carries a copy of them.

   The watches are JavaScript the type check leaves alone, but each takes what it reads
   by name, as one destructured parameter, so `tsc` refuses a call below that leaves
   out a name the watch takes, and eslint a name the watch uses without taking it.

   The browser fixture installs this before the page loads, bundled with what it
   imports into one script, after input_work_watch.js, whose carrier it hands the
   runtime's queued work and private ports (render_harness.watches_source). */
import type * as Checks from "/runtime/check-api.js";
import { CARET_KEYS, PRESSES, WORKS } from "/runtime/dom/control-selectors.js";
import { elementAxes, scrollAxes } from "/runtime/dom/element-axes.js";
import { carriedBy, clippingAxes } from "/runtime/lib/rect.js";
import { builtIn, renderedParent, skipped } from "/runtime/lib/shadow-tree.js";
import { watchShifts } from "../shift_watch.js";
import { watchSwaps } from "../swap_watch.js";
import { watchWords } from "../words_watch.js";

// Whether the test surveys shifts (render_harness.watches_shifts), which the harness
// defines as it bundles.
declare const SURVEY_SHIFTS: boolean;

const entry = () => {
  const script = document.querySelector("script[data-lf-entry]");
  return script instanceof HTMLScriptElement ? script : null;
};

// Hand what the runtime publishes on its entry script, under `key`, to `take` as it
// publishes it, before any module of its own reads it.
const published = <K extends keyof HTMLScriptElement>(
  key: K,
  take: (value: NonNullable<HTMLScriptElement[K]>) => void,
) =>
  Object.defineProperty(HTMLScriptElement.prototype, key, {
    configurable: true,
    set(value: NonNullable<HTMLScriptElement[K]>) {
      Object.defineProperty(this, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      take(value);
    },
  });

// The input watch's carrier (input_work_watch.js), which the fixture installs first.
const carrier = (): {
  captureScope: () => () => () => void;
  observeDocumentPort: (port: MessagePort) => void;
} => {
  const work: unknown = Reflect.get(window, "lfInputWork");
  const captureScope: unknown =
    work instanceof Object && Reflect.get(work, "captureScope");
  const observeDocumentPort: unknown =
    work instanceof Object && Reflect.get(work, "observeDocumentPort");
  if (typeof captureScope !== "function" || typeof observeDocumentPort !== "function")
    throw new Error("watch_runtime runs after input_work_watch.js");
  return {
    captureScope: () => Reflect.apply(captureScope, work, []),
    observeDocumentPort: (port) =>
      void Reflect.apply(observeDocumentPort, work, [port]),
  };
};
const work = carrier();

// What a job's earlier phase left for a later one; a job's observers follow it from its
// queueing through its retirement (lib/queued-work.ts).
const kept = <T>(found: T | undefined): T => {
  if (found === undefined)
    throw new Error("a job ran that its observer never saw queued");
  return found;
};

// Each job the runtime's generic scheduler runs runs as the input that queued it.
published("lfObserveQueuedWork", (observe) => {
  const captured = new WeakMap<object, () => () => void>();
  const entered = new WeakMap<object, () => void>();
  observe((phase, job) => {
    switch (phase) {
      case "enqueue":
        captured.set(job, work.captureScope());
        return;
      case "run":
        entered.set(job, kept(captured.get(job))());
        return;
      case "finish":
        kept(entered.get(job))();
        entered.delete(job);
        captured.delete(job);
        return;
      case "cancel":
        captured.delete(job);
        return;
      default:
        phase satisfies never;
    }
  });
});

// A private channel between documents is enrolled where each end sets it on its entry
// script, before its first message (input_work_watch.js).
const PORT = "lfDocumentPort" satisfies keyof HTMLScriptElement;
const ports = new WeakMap<HTMLScriptElement, MessagePort>();
Object.defineProperty(HTMLScriptElement.prototype, PORT, {
  configurable: true,
  get(this: HTMLScriptElement) {
    return ports.get(this);
  },
  set(this: HTMLScriptElement, port: NonNullable<HTMLScriptElement[typeof PORT]>) {
    ports.set(this, port);
    work.observeDocumentPort(port);
  },
});

// The watch platform's `listen` (watch_platform.js), which keeps a listener through a
// document's replacement; it takes the event whose name it is given.
type Listen = (
  target: EventTarget,
  type: string,
  callback: (event: never) => void,
  capture?: boolean,
) => void;

// The page's check API. A script a page runs before its modules resolves a rooted path
// against its own address in WebKit (`web-inspector://…`), so it imports the module by
// its address beside the page's runtime entry, which the page's import map answers with
// its own instance. A served page's entry shares the page's origin; an export's is
// `leaf:/leaf.js`, whose import map holds only what the page itself loads, so there it
// answers null.
const checkApi = async (): Promise<typeof Checks | null> => {
  const { href, protocol } = new URL(
    "/runtime/check-api.js",
    new URL(entry()?.dataset.lfEntry ?? "", location.href),
  );
  return protocol === "leaf:" ? null : import(href);
};

// Each name this spells is held to the runtime's own, whose owners it would carry into
// the page by importing them.
const COMMAND_RAN: typeof Checks.COMMAND_INVOKED = "lf-command-invoked";
const BEFORE_EDIT: typeof Checks.BEFORE_EDIT = "lf-before-edit";

let checks: typeof Checks | null = null;

const readings = {
  /** Whether the page holds `words` as a draft it has yet to send its server. */
  draftWaits: (words: string) => checks?.draftsWaiting().includes(words) ?? false,
  /** Whether the runtime's rendering has no update queued; true without a runtime. */
  updatesSettled: () => entry()?.lfRenderingState?.().updatesSettled ?? true,
  /** Where each box the runtime floats stands, by the owner's last-written placement
   *  (annotation-overlay/floating.ts, `floatingSelections`). */
  floatingSelections: () =>
    (entry()?.lfFloatingSelections?.() ?? []).map(
      ({ floating, subject, anchor, frame, plane, tenure, edges, point, size }) => ({
        floating,
        subject,
        anchor,
        frame,
        plane,
        tenure,
        edges: { left: edges.left, top: edges.top },
        point: { left: point.left, top: point.top },
        size: { width: size.width, height: size.height },
      }),
    ),
  /** Where the runtime measures `frame` to place a surface anchored to it, which in
   *  Firefox leaves out the frame's transforms as `anchor()` does
   *  (dom/css-anchors.ts, `anchorBox`); the box it draws where nothing publishes one. */
  anchorBox: (frame: Element) => {
    const { left, top } =
      entry()?.lfAnchorBox?.(frame) ?? frame.getBoundingClientRect();
    return { left, top };
  },
  /** The root of the native modal layer open last, which owns the current reading,
   *  or null. */
  modalRoot: () =>
    entry()
      ?.lfNativeLayers?.()
      .findLast(({ kind }) => kind === "modal")?.root ?? null,
  /** Call `begin(preparation)` as each widget preparation begins and
   *  `end(preparation, landed)` as it lands or is cancelled, from the runtime's
   *  publication on (base/rendering.ts, `observePreparations`). */
  onPreparations(
    begin: (preparation: object) => void,
    end: (preparation: object, landed: boolean) => void,
  ) {
    published("lfObserveWidgetPreparations", (observe) =>
      observe((phase, preparation) => {
        switch (phase) {
          case "begin":
            return begin(preparation);
          case "settle":
            return end(preparation, true);
          case "cancel":
            return end(preparation, false);
          default:
            phase satisfies never;
        }
      }),
    );
  },
  /** Call `ran(travels)` through `listen` as each command's run ends, with whether
   *  the command takes the user somewhere (dom/keyboard/key-scopes.ts, `sayRan`). */
  onCommandRan(listen: Listen, ran: (travels: boolean) => void) {
    listen(document, COMMAND_RAN, (event: DocumentEventMap[typeof COMMAND_RAN]) =>
      ran(event.detail.travels),
    );
  },
  /** Call `editing()` through `listen`, in the capture phase on the window, as a
   *  text field takes an edit of its own (annotations/composing/text-field.ts). */
  onBeforeEdit(listen: Listen, editing: () => void) {
    listen(window, BEFORE_EDIT, editing, true);
  },
  /** Once the page presents its runtime, follow whether the reader has seen its
   *  layout throughout: `update(false)` now if not, and `update` at each change
   *  (base/reading-continuity.ts). Resolves to the runtime's test of whether a node
   *  takes typed text, or to null in an export or where a navigation cut the import
   *  off, which the harness reports from the failed load (render_harness.py,
   *  `_MODULE_LOAD_FAILED`); anything else that fails rejects. */
  async followReading(
    update: Parameters<typeof Checks.watchReadingContinuity>[0],
  ): Promise<typeof Checks.typesText | null> {
    checks = await checkApi().catch(() => null);
    if (!checks) return null;
    if (!checks.readingIsContinuous()) update(false);
    checks.watchReadingContinuity(update);
    return checks.typesText;
  },
};

// What the shift watch reads of an axis rule's answer, by field.
type Axes<Value> = Record<"x" | "y", Value>;

watchWords(readings);
watchSwaps({ ...readings, builtIn });
if (SURVEY_SHIFTS)
  watchShifts({
    ...readings,
    interactive: WORKS,
    pressControls: PRESSES,
    caretKeys: CARET_KEYS,
    carriedBy,
    clippingAxes: clippingAxes satisfies (style: CSSStyleDeclaration) => Axes<boolean>,
    elementAxes: elementAxes satisfies (source: Element) => Axes<Axes<number>>,
    scrollAxes: scrollAxes satisfies (source: Element) => Axes<Axes<number>>,
    renderedParent,
    skipped,
  });
