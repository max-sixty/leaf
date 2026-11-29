import { growthIsSeen } from "../dom/geometry.js";
import { PendingTaskEvent } from "../lib/pending-task.js";
import { deferredArrival, whenNear } from "../readings/presentation.js";

/** A block that would move what the reader sees starts in the showing's task.
 *  A window keeps its height and can wait for the browser's first near reading. */
export function whenSampleNear(
  frame: HTMLIFrameElement,
  window: boolean,
  start: () => void,
) {
  if (window || !growthIsSeen(frame)) return whenNear(frame, start);
  start();
}

// Render a declared template or a generated document as an isolated live Leaf page.
// The returned host owns readiness, the frame's height, Reset and disposal
// (live-samples.md). A block's frame the reader sees as it mounts is drawing under way
// (lib/pending-task.js), read here in the caller's stack: the page's presentation
// waits for it, or the gesture whose rendering showed the frame owns its fit. The host
// says when that drawing is in (host/sample.js, `landed`).
export async function mountSample(
  frame: Parameters<typeof import("./sample.js").mountSample>[0],
  options: Parameters<typeof import("./sample.js").mountSample>[1],
): Promise<ReturnType<typeof import("./sample.js").mountSample>> {
  const landing: PromiseWithResolvers<void> | null =
    !options.window && growthIsSeen(frame) ? Promise.withResolvers() : null;
  if (landing) frame.dispatchEvent(new PendingTaskEvent(landing.promise));
  try {
    // The page counts the sample's arrival from here; the host counts it once it starts.
    const owner = await deferredArrival(import("./sample.js"));
    return owner.mountSample(frame, options, landing && landing.resolve);
  } catch (error) {
    landing?.resolve();
    throw error;
  }
}
