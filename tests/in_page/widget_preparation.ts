/* Work a widget says it has under way (lib/pending-task.js, `PendingTaskEvent`), held
   and settled by a test, and the page's presentation and rendering that wait on it. */
import {
  readApplicationPresentation,
  renderingState,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
  widgetRegion,
} from "/runtime/check-api.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

type Held = { finish: () => void; fail: (error: Error) => void; settled: boolean };
const work = new Map<string, Held>();

const named = (name: string): Held => {
  const held = work.get(name);
  if (!held) throw new Error(`no work named ${name} is under way`);
  return held;
};

/** The work `name`, under way until `finish` or `fail` settles it, for a widget that
 *  says it has the work under way itself. */
export function underWay(name: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const held: Held = { finish: resolve, fail: reject, settled: false };
  const settle = () => {
    held.settled = true;
  };
  promise.then(settle, settle);
  work.set(name, held);
  return promise;
}

/** Say from `element`, inside a widget, that the work `name` is under way, as the
 *  widget says of its own preparation: the page holds its presentation on it until
 *  `finish` or `fail` settles it. */
export function prepare(element: Element, name: string): void {
  element.dispatchEvent(new PendingTaskEvent(underWay(name)));
}

/** Let the work `name` land. */
export function finish(name: string): void {
  named(name).finish();
}

/** Let the work `name` fail with `message`. */
export function fail(name: string, message: string): void {
  named(name).fail(new Error(message));
}

/** Whether the work `name` has landed or failed. */
export function settled(name: string): boolean {
  return named(name).settled;
}

/** The regions whose presentation the page still waits on. */
export function presentationPending(): string[] {
  return [...readApplicationPresentation().pending];
}

/** How many of the regions the page still waits on draw the widget `id`: its own and
 *  each drawing's under it. */
export function drawingsPending(id: string): number {
  const region = widgetRegion(id);
  return presentationPending().filter(
    (pending) => pending === region || pending.startsWith(`${region}:`),
  ).length;
}

/** Whether the page's rendering has settled: no update queued and no preparation
 *  waiting (base/rendering.ts, `renderingState`). */
export function renderingSettled(): boolean {
  const { updatesSettled, preparationsSettled } = renderingState();
  return updatesSettled && preparationsSettled;
}

// Whether the page has stood presented since each watch began, by the region watched,
// or null for every region.
const presented = new Map<string | null, boolean>();

/** Note when the page next stands presented: the region `region` painted, or every
 *  region it holds where null (`whenApplicationPresented`). `presentedSince` reads it. */
export function watchPresented(region: string | null): void {
  presented.set(region, false);
  void (
    region === null
      ? whenApplicationPresented()
      : whenApplicationRegionsPresented([region])
  ).then(() => presented.set(region, true));
}

/** Whether the page has stood presented as `watchPresented(region)` asked since it
 *  began. */
export function presentedSince(region: string | null): boolean {
  const since = presented.get(region);
  if (since === undefined) throw new Error(`nothing watches ${region ?? "the page"}`);
  return since;
}

// Whether the page stands presented now: its publication sealed and every region it
// holds painted.
export { applicationPresented } from "/runtime/check-api.js";

/** Whether no preparation is waiting, whatever updates are still queued: a reading
 *  that a held preparation keeps false while the updates around it settle. */
export function preparationsSettled(): boolean {
  return renderingState().preparationsSettled;
}

/** The work `name` as the preparation the test page's
 *  `lf-local` widget `id` says it has under way as it mounts (`PAGE_WIDGET`,
 *  tests/render_cases_widgets.py, reads `__heldLocalPresentations`). */
export function prepareOnMount(id: string, name: string): void {
  const held: unknown = Reflect.get(globalThis, "__heldLocalPresentations");
  const work: Map<string, Promise<void>> = held instanceof Map ? held : new Map();
  work.set(id, underWay(name));
  Object.assign(globalThis, { __heldLocalPresentations: work });
}

/** Whether the page has yet to present its region `region` and a drawing of each
 *  widget `ids` names. */
export function waitsOn(region: string, ids: string[]): boolean {
  return (
    presentationPending().includes(region) && ids.every((id) => drawingsPending(id) > 0)
  );
}
