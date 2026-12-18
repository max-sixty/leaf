/* A scroll gesture a test drives frame by frame, so a slow host draws as many frames as
   a fast one. The runtime ends a scroll at each write's own `scrollend`, so the gesture
   holds its box as the runtime's own glide does (dom/arrivals.ts, `holdScroll`) and
   lets its scroll end once, after the last frame. */
import { holdScroll, watchScrollEnds } from "/runtime/check-api.js";

/** How far the box had scrolled on a frame, beside what the gesture's sample read
 *  there. */
type Sample<Read> = { scrolled: number; read: Read };

/** A task posted from a frame callback runs once that frame has rendered. */
const rendered = () =>
  new Promise((then) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = then;
    port2.postMessage(null);
  });

/** Scroll `box` by `by` over `frames` frames, each moving it an equal share, while the
 *  write watch numbers each DOM write by its frame (`lfWrites`, tests/write_watch.js),
 *  and return how far it had gone on each frame, with what `sample` read there once
 *  the frame had rendered. A test's own module passes `sample`. */
export async function scrollGesture<Read>(
  box: Element,
  by: number,
  frames: number,
  sample: (() => Read) | null = null,
): Promise<Sample<Read | null>[]> {
  const start = box.scrollTop;
  const samples: Sample<Read | null>[] = [];
  let frame = 0;
  const release = holdScroll(box);
  Object.assign(window, { lfWrites: [], lfWriteStep: frame });
  while (frame < frames) {
    await new Promise(requestAnimationFrame);
    Object.assign(window, { lfWriteStep: ++frame });
    box.scrollTo({
      top: start + Math.round((by * frame) / frames),
      behavior: "instant",
    });
    await rendered();
    samples.push({ scrolled: box.scrollTop, read: sample ? sample() : null });
  }
  const settled = new Promise<void>((then) => {
    const stop = watchScrollEnds((ended) => {
      if (ended !== box) return;
      stop();
      then();
    });
  });
  release();
  await settled;
  await new Promise(requestAnimationFrame);
  await rendered();
  return samples;
}
