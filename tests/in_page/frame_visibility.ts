/* Whether a framed Leaf document reads as shown on screen (base/frame-visibility.ts):
   a live sample's, from its host, or a page an ordinary iframe embeds, from the frames
   around it. */
import {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
} from "/runtime/check-api.js";
import { renderingSettled } from "./widget_preparation.js";

/** Whether the document reads as `visible` (false for hidden), where it reads as
 *  framed at all. */
export function visibleIs(visible: boolean): boolean {
  return frameVisibility()?.visible === visible;
}

let heard: boolean | null = null;

/** Record each change of the document's visibility from now on, for `lastHeardIs`. */
export function hear(): void {
  heard = null;
  onFrameVisibility((visibility) => void (heard = visibility?.visible ?? null));
}

/** Whether the last change `hear` recorded made the document `visible`. */
export function lastHeardIs(visible: boolean): boolean {
  return heard === visible;
}

/** A live sample's current reading from its host, asked for now: whether it shows,
 *  and where it does, the edges of the band of it that shows, in the sample's own
 *  coordinates. */
export async function sampleReading(): Promise<
  | { visible: false }
  | { visible: true; left: number; top: number; right: number; bottom: number }
> {
  const reading = await readSampleVisibility();
  if (!reading) throw new Error("the document is no live sample");
  if (!reading.visible) return { visible: false };
  const { left, top, right, bottom } = reading;
  return { visible: true, left, top, right, bottom };
}

/** Whether the document reads its rendering as settled in the task a resize asks it
 *  for an update in, as a hidden document does, owing no paint. */
export function settledThroughResize(): boolean {
  dispatchEvent(new Event("resize"));
  return renderingSettled();
}
