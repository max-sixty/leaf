/* Reads the page after every frame it draws, for a reader that judges how the page
 * changes from one frame to the next: `leaf-dev probe --frames` and the floating-box
 * motion journey (tests/motion_frames.js).
 *
 * `lfFrames.begin(read)` calls `read()` in a task each frame posts once its frame
 * callbacks have run, so the reading shows what that frame drew. A read inside a frame
 * callback of the reader's own runs before the runtime's rendering pass for that frame
 * (browser/runtime/lib/frame-pass.js) and sees the frame before. An input the browser
 * handles between the frame and that task, as Firefox handles one ahead of other
 * tasks, changes a layout no frame has drawn yet, so that reading is dropped.
 *
 * Each reading is `{at, inputs, read}`: the frame's time in ms after the first frame,
 * how many inputs the page had handled, and what `read` returned.
 * `lfFrames.count()` says how many readings stand, `lfFrames.inputs()` how many inputs
 * the page has handled, which a reader takes before each of its own so a frame belongs
 * to the input whose events it has seen, and `lfFrames.end()` stops and returns the
 * readings. `lfFrames.each(read)` calls a reader that keeps its own, beside that one.
 */
(() => {
  let inputs = 0;
  for (const type of [
    "keydown",
    "keyup",
    "beforeinput",
    "input",
    "pointerdown",
    "pointerup",
  ])
    addEventListener(type, () => inputs++, { capture: true, passive: true });
  /** Calls `read(at, inputs)` after each frame, until the function it returns is called.
   * @param {(at: number, inputs: number) => void} read */
  const each = (read) => {
    let on = true;
    const channel = new MessageChannel();
    /** @type {number | null} */
    let first = null;
    channel.port1.onmessage = ({ data: [at, seen] }) => {
      if (on && seen === inputs) read(at, seen);
    };
    /** @param {number} time */
    const frame = (time) => {
      if (!on) return;
      first ??= time;
      channel.port2.postMessage([Math.round(time - first), inputs]);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return () => {
      on = false;
    };
  };
  /** @type {{frames: object[], stop: () => void} | null} */
  let recording = null;
  window.lfFrames = {
    each,
    /** @param {() => unknown} read */
    begin(read) {
      recording?.stop();
      /** @type {object[]} */
      const frames = [];
      const stop = each((at, seen) => frames.push({ at, inputs: seen, read: read() }));
      recording = { frames, stop };
    },
    count: () => recording?.frames.length ?? 0,
    inputs: () => inputs,
    end() {
      const frames = recording?.frames ?? [];
      recording?.stop();
      recording = null;
      return frames;
    },
  };
})();
