/* Compiled from scrolling.ts by build/typescript.mjs; edit that file. */ /* A scroll gesture a test drives frame by frame, so a slow host draws as many
   frames as a fast one. The browser ends a scroll sequence at each instant write's
   `scrollend`, where a wheel or a finger moving a box over the same frames ends it once,
   when the gesture stops (dom/arrivals.js, `watchScrollEnds`). So the gesture keeps
   every write's `scrollend` but its last from the page, and the page hears one
   sequence. */

/** How far the box had scrolled on a frame, beside what the gesture's sample read
 *  there. */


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
export async function scrollGesture      (
  box         ,
  by        ,
  frames        ,
  sample                      = null,
)                                 {
  const start = box.scrollTop;
  const samples                        = [];
  let frame = 0;
  // The window hears an event's capture first. The root scroller's `scrollend` is the
  // document's.
  const ends = box === document.scrollingElement ? document : box;
  const hold = (event       ) => {
    if (event.target === ends && frame < frames) event.stopImmediatePropagation();
  };
  addEventListener("scrollend", hold, { capture: true });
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
  removeEventListener("scrollend", hold, { capture: true });
  await new Promise(requestAnimationFrame);
  await rendered();
  return samples;
}
