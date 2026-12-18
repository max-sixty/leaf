/* Compiled from render_anchors.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_anchors.py does inside the page. */
import { getService, ThreadActions } from "/runtime/check-api.js";
import { threadRow } from "./thread_reading.js";

/** Open the thread `id` in the panel by its route, with no trip to its passage, so
 *  nothing on the page moves or is revealed. */
export async function openWithoutTravel(id        )                {
  const row = threadRow(id);
  if (!row) throw new Error(`the page holds no thread ${id}`);
  await getService(ThreadActions).threadActions.open(row.key, {
    part: "thread",
    travel: false,
  });
}
