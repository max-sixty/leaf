/* The isolated child's explicit interface to its containing page. Values cross the
 * port; documents, DOM nodes, functions and browser owners remain in this realm.
 * `ready` announces the usable, upgraded interface, independently of saved state.
 * Commands that need history wait at their owning child capability. */
import { canPlaceFocus } from "../dom/focus-targets.js";
import { onUserInput } from "../dom/user-inputs.js";
import { focusDestination, onCurrentLocation } from "../dom/focus.js";
import { exceptionRecord } from "../lib/exception.js";
import { pagePresented, pageUpgraded } from "../base/page-paint.js";
import { startNearWork, whenArrived } from "../readings/presentation.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import type {
  ChildStatus,
  SampleCommands,
  SampleHandlers,
  SampleMethod,
  SampleNotice,
} from "../base/sample-protocol.js";

const child = document.documentElement.lfSample;
const commands: SampleHandlers = {};
const observers: Set<() => unknown> = new Set();
export function onSampleNotice(_type: "cancel-view", callback: () => unknown) {
  observers.add(callback);
  return () => observers.delete(callback);
}
export function registerSampleCommand<K extends SampleMethod>(
  name: K,
  callback: NonNullable<SampleHandlers[K]>,
) {
  commands[name] = callback;
  return () => {
    delete commands[name];
  };
}
export function sampleNotice(notice: SampleNotice | ChildStatus) {
  child?.send(notice);
}
async function execute<K extends SampleMethod>({
  method,
  detail,
}: {
  method: K;
  detail: SampleCommands[K]["detail"];
}) {
  const command = commands[method];
  if (!command) throw new Error(`Unknown sample command: ${method}`);
  return await command(detail);
}
if (child)
  child.receive(async (message) => {
    if (message.type) {
      if (message.type === "cancel-view") for (const callback of observers) callback();
      return;
    }
    try {
      const result = await execute(message);
      child.send({ id: message.id, result });
    } catch (error) {
      child.send({ id: message.id, error: exceptionRecord(error) });
    }
  });

if (child) {
  let upgraded = false;
  let arriving = false;
  // A parent cannot inspect focus in this opaque document. Report whether it holds a
  // control to return the user to: the last one they were on, while it stays in the
  // document. A parent control borrowing focus leaves this document on its body, which
  // is no leaving of that control: reported as one, the parent's next press would read
  // a stale `false` until the return's report crossed the port, and keep focus. The
  // user's own click here that leaves them on nothing, as one on the page's blank area
  // does, is a leaving: the parent's hold moves focus into this frame before it asks
  // for the control back, so only a click tells the two apart. The click is read a
  // task later, once the readers have heard where it left the user: a leaving for
  // nowhere reaches them a task after the blur (dom/focus.js, `readDeparture`), and a
  // tap, or a click whose release beats that task, blurs in the click's own task.
  let currentLocation: Element | null = null;
  let onNothing = true;
  const report = () =>
    sampleNotice({
      type: "current-location",
      detail: { focused: Boolean(currentLocation?.isConnected) },
    });
  onCurrentLocation((node) => {
    onNothing = !node || node === document.body;
    if (!onNothing) currentLocation = node;
    report();
  });
  window.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      setTimeout(() => {
        if (!onNothing || !currentLocation) return;
        currentLocation = null;
        report();
      });
    },
    { passive: true },
  );
  // The reader's own input here goes to the containing page by its event type, for its
  // focus (dom/focus.js, `inputInFrame`) and for whether the frame is theirs to move
  // (sample.js, `claim`). The inputs are the document's one reading of them
  // (dom/user-inputs.js, `onUserInput`). A click is input of its own, since by pointer or by
  // Enter or Space it lands after the press that began it.
  const input = (event: Event) => {
    if (!event.isTrusted || event.type === "blur") return;
    sampleNotice({ type: "input", detail: { type: event.type } });
  };
  onUserInput(input);
  window.addEventListener("click", input, { capture: true, passive: true });
  registerSampleCommand("restore-current-location", () => {
    if (!currentLocation?.isConnected || !canPlaceFocus()) return false;
    focusDestination(currentLocation, "return");
    return document.hasFocus();
  });
  // The containing page's check asks for all near work (readings/presentation.js,
  // `startNearWork`); this document starts its own and answers at once, and the check
  // waits for each document's readiness itself (render_checks.py, `start_near_work`).
  registerSampleCommand("near-work", () => {
    startNearWork();
    return null;
  });
  // The containing page's image shows this part of the viewport where the frame stands.
  registerSampleCommand("image", async ({ x, y, width, height }) => {
    const { pageImage } = await import("./page-image.js");
    return pageImage({ x: scrollX + x, y: scrollY + y, width, height });
  });
  // A block's initial height travels with `ready` so the parent fits the frame in the
  // task that completes its showing. Measure later heights as the body resizes and
  // when the page arrives, since a frame off screen may get no resize delivery (sample.js).
  // A frame with no box, as in a shut tab, gives this document a viewport of no width,
  // where the body's height is no height the page would take: it reads as `null`, and
  // the frame keeps the height it has until the document lays out at its width.
  const bodyHeight = () =>
    document.documentElement.clientWidth === 0
      ? null
      : Math.ceil(document.body.getBoundingClientRect().height);
  let height: number | null = null;
  const measure = () => {
    const next = bodyHeight();
    if (next !== null && next !== height) {
      height = next;
      sampleNotice({ type: "height", detail: { height } });
    }
  };
  const inspect = () => {
    const error = document.documentElement.dataset.lfStartupError;
    if (error)
      sampleNotice({
        type: "error",
        detail: document.documentElement.lfStartupException ?? { message: error },
      });
    // Presentation is not this document's whole arrival: work it deferred, its own
    // samples' children included, lands later, and the containing page reads as
    // arriving until it has.
    if (upgraded && !arriving && pagePresented()) {
      arriving = true;
      void whenArrived().then(() => {
        measure();
        sampleNotice({ type: "arrived" });
      });
    }
    if (upgraded || !pageUpgraded()) return;
    upgraded = true;
    child.present();
    height = bodyHeight();
    registerSampleCommand("window", ({ window: asWindow }) => {
      child.settings.window = asWindow;
      setRuntimeRootAttribute(
        document.documentElement,
        "data-lf-sample-block",
        asWindow ? null : "",
      );
      measure();
      return { height };
    });
    sizeObserver(measure, { counted: false }).observe(document.body);
    sampleNotice({
      type: "ready",
      detail: {
        height,
        block: document.documentElement.hasAttribute("data-lf-sample-block"),
      },
    });
    inspect();
  };
  const observer = new MutationObserver(inspect);
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-lf-upgraded", "data-lf-presented", "data-lf-startup-error"],
  });
  inspect();
}
