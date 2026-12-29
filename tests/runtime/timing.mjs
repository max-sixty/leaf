/* Side-effect-free timing helpers for runtime tests under `tests/runtime/`. */

/** The script running now ends, and what it queued runs. */
export const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Wait while the tasks queued now, and those they queue, run. */
export const turns = async (count = 10) => {
  for (let turn = 0; turn < count; turn++)
    await new Promise((resolve) => globalThis.setImmediate(resolve));
};
