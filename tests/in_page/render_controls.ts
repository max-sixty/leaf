/* What tests/e2e/browser/render-controls.spec.ts and
   tests/e2e/journeys/sample-practice.spec.ts do inside the page. */
import { stand } from "../../dev/leaf_dev/in_page/contributions.js";
import { newStop, seenStop } from "../../dev/leaf_dev/in_page/focus_rings.js";
import { closeNativeLayer, showNativeLayer } from "/runtime/check-api.js";
import {
  focusDestination,
  mountSample,
  mountSampleEffect,
  scrollIntoView,
} from "/runtime/widget-api.js";
import { Effect, Scope } from "/vendor/effect-ui.js";

/** Both readings of a Tab's landing in one round trip: whether the stop is new, and for
 *  a new one, what it shows of where the keyboard is. */
export function walkedStop(): [
  ReturnType<typeof newStop>,
  ReturnType<typeof seenStop>,
] {
  const stop = newStop();
  return [stop, stop === "new" ? seenStop() : null];
}

/** Stand a control with a count of two on `#custom`, keyed `counted-custom`: a batch
 *  of work a contributor counts in the margin. */
export function contributeCountedBatch(): void {
  stand("counted-custom", "custom", {
    entries: [{ key: "batch", glyph: "B", label: "Batch", count: 2 }],
  });
}

/** Bring `sample`'s foot clear of the chrome at the window's foot, as a landing of
 *  Leaf's does (`scrollIntoView`). */
export function landFoot(sample: Element): void {
  scrollIntoView(sample, { block: "end" });
}

/** Mount the sample template `first-source` in a new frame at the start of `main`
 *  through a widget's Mount (`mountSampleEffect`), and wait until it is ready. */
export async function mountSampleByEffect(): Promise<void> {
  const frame = document.createElement("iframe");
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  main.prepend(frame);
  const host = await Effect.runPromise(
    mountSampleEffect(frame, { template: "first-source" }).pipe(
      Scope.provide(Scope.makeUnsafe()),
    ),
  );
  await host.ready;
}

type SampleHost = Awaited<ReturnType<typeof mountSample>>;

/** A sample this module mounted, by its number: its frame and host, the lifetime it
 *  was mounted under, how its first readiness comes out (`ready`, or the name of the
 *  error it fails with), and what `resetTwice` and `destroySamples` started. */
type Hosted = {
  frame: HTMLIFrameElement;
  host: SampleHost;
  lifetime: AbortController;
  outcome: Promise<string>;
  former: Window | null;
  resets: Promise<PromiseSettledResult<unknown>[]> | null;
  destroying: Promise<unknown> | null;
};
const hosted: Hosted[] = [];

const sample = (index: number) => {
  const one = hosted[index];
  if (!one) throw new Error(`no sample ${index} was mounted`);
  return one;
};

/** Mount the sample template `first-source` (`mountSample`) under a lifetime of its
 *  own, in a new frame at the end of the body, or with `into` in the frame of that
 *  sample; answer its number. Its readiness is followed, not waited on. */
export async function mountSampleFrame(into: number | null = null): Promise<number> {
  const frame = into === null ? document.createElement("iframe") : sample(into).frame;
  if (into === null) document.body.append(frame);
  const lifetime = new AbortController();
  const host = await mountSample(frame, {
    template: "first-source",
    signal: lifetime.signal,
  });
  return (
    hosted.push({
      frame,
      host,
      lifetime,
      outcome: host.ready.then(
        () => "ready",
        (error: Error) => error.name,
      ),
      former: null,
      resets: null,
      destroying: null,
    }) - 1
  );
}

/** Mount `count` samples at once, as `mountSampleFrame` does each. */
export async function mountSampleFrames(count: number): Promise<number[]> {
  return Promise.all(Array.from({ length: count }, () => mountSampleFrame()));
}

/** Wait until each of `indices` is ready. */
export async function samplesReady(indices: readonly number[]): Promise<void> {
  await Promise.all(indices.map((index) => sample(index).host.ready));
}

/** How the first readiness of each of `indices` comes out, once it has: `ready`, or
 *  the name of the error it failed with. */
export function sampleOutcomes(indices: readonly number[]): Promise<string[]> {
  return Promise.all(indices.map((index) => sample(index).outcome));
}

/** Reset sample `index` twice at once, answering whether the two resets are one. */
export function resetTwice(index: number): boolean {
  const one = sample(index);
  one.former = one.frame.contentWindow;
  const first = one.host.reset();
  const second = one.host.reset();
  one.resets = Promise.allSettled([first, second]);
  return first === second;
}

/** Whether the window sample `index` showed before `resetTwice` has closed. */
export function formerWindowClosed(index: number): boolean {
  return sample(index).former?.closed ?? false;
}

/** The name of the error each reset `resetTwice` started failed with, once both have
 *  settled; null for one that didn't fail. */
export async function resetFailures(index: number): Promise<(string | null)[]> {
  const resets = sample(index).resets;
  if (!resets) throw new Error(`sample ${index} was not reset`);
  return (await resets).map((reset) =>
    reset.status === "rejected" && reset.reason instanceof Error
      ? reset.reason.name
      : null,
  );
}

/** Reset sample `index`, and wait until its new page is ready. */
export async function resetSample(index: number): Promise<void> {
  await sample(index).host.reset();
}

/** Destroy each of `indices`, without waiting for it; `destroyed` waits. */
export function destroySamples(indices: readonly number[]): void {
  for (const index of indices) {
    const one = sample(index);
    one.destroying = one.host.destroy();
  }
}

/** Wait until each destruction `destroySamples` started for `indices` has finished. */
export async function samplesDestroyed(indices: readonly number[]): Promise<void> {
  await Promise.all(indices.map((index) => sample(index).destroying));
}

/** End the lifetime sample `index` was mounted under. */
export function endSampleLifetime(index: number): void {
  sample(index).lifetime.abort();
}

/** The message sample `index` fails to start with, following its readiness through
 *  each reload it starts (`loading`), as a widget does. */
export function startupFailure(index: number): Promise<string> {
  const { host } = sample(index);
  const failure = (): Promise<string> =>
    host.ready.then(
      () =>
        new Promise<void>((resolve) => {
          const stop = host.on("loading", () => {
            stop();
            resolve();
          });
        }).then(failure),
      (error: Error) => error.message,
    );
  return failure();
}

// What a sample's own script does with Leaf's moves in
// tests/e2e/journeys/sample-practice.spec.ts, run in the sample's page. The page's script logs each focus it sees as
// `iconFocusEvents`.
const byId = (id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no #${id} in the sample's page`);
  return element;
};
const inputOf = (layer: Element) => {
  const input = layer.querySelector("input");
  if (!input) throw new Error(`#${layer.id} holds no field`);
  return input;
};
const focusLog = (): string[] => {
  const log: unknown = Reflect.get(window, "iconFocusEvents");
  if (!Array.isArray(log)) throw new Error("the sample's page logs no focus");
  return log;
};

/** Move the user onto `element`, as a page's own script may with no input from the
 *  user (`focusDestination`). */
export function moveOnto(element: Element): void {
  focusDestination(element, "move");
}

/** In the sample's page, move to and reveal its controls, then open and close its
 *  dialog and its popover, as its own script may with no input from the user. */
export function moveWithoutInput(): void {
  focusDestination(byId("child-control"), "move");
  scrollIntoView(byId("deep-control"));
  focusDestination(byId("deep-control"), "move");
  focusDestination(byId("svg-control"), "move");
  const dialog = byId("practice-modal");
  showNativeLayer(dialog);
  closeNativeLayer(dialog);
  const popover = byId("practice-popover");
  showNativeLayer(popover);
  closeNativeLayer(popover);
}

/** In the sample's page, answer the page around it: `attempt-child-focus` makes the
 *  moves `moveWithoutInput` makes, after a press of the page's own and opening the
 *  dialog both modal and not, and answers whether
 *  the sample's page then holds input, has been activated, and what focus it saw;
 *  `close-child-modal` closes both modals and answers whether it holds input. */
export function answerFocusAttempts(): void {
  window.addEventListener("message", (event) => {
    if (event.data === "close-child-modal") {
      closeNativeLayer(byId("practice-inner-modal"));
      closeNativeLayer(byId("practice-modal"));
      parent.postMessage(
        { type: "closed-child-modal", focused: document.hasFocus() },
        "*",
      );
      return;
    }
    if (event.data !== "attempt-child-focus") return;
    focusLog().length = 0;
    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    scrollIntoView(byId("deep-control"));
    focusDestination(byId("deep-control"), "move");
    focusDestination(byId("svg-control"), "move");
    const dialog = byId("practice-modal");
    for (const modal of [true, false]) {
      showNativeLayer(dialog, { modal });
      closeNativeLayer(dialog);
    }
    const popover = byId("practice-popover");
    showNativeLayer(popover);
    closeNativeLayer(popover);
    parent.postMessage(
      {
        type: "attempted-child-focus",
        focused: document.hasFocus(),
        activated: navigator.userActivation.hasBeenActive,
        focusEvents: focusLog(),
      },
      "*",
    );
  });
}

/** In the sample's page, open both modals, one inside the other, putting the user in
 *  each one's field. */
export function openNestedModals(): void {
  for (const id of ["practice-modal", "practice-inner-modal"]) {
    const dialog = byId(id);
    showNativeLayer(dialog);
    focusDestination(inputOf(dialog), "move");
  }
}

/** In the sample's page, open the popover, put the user in its field and close it;
 *  with `fromNowhere`, first put the user nowhere. */
export function closeOwnPopover(fromNowhere: boolean): void {
  if (fromNowhere) {
    focusDestination(document.body, "move");
    document.body.blur();
  }
  const popover = byId("practice-popover");
  showNativeLayer(popover);
  focusDestination(inputOf(popover), "move");
  closeNativeLayer(popover);
}
