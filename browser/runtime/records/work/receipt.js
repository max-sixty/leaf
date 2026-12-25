/* Compiled from receipt.ts by build/typescript.mjs; edit that file. */ /* Whether the agent has the answer that stands on a widget declaring `awaits.receipt`,
 * which its seat paints on it (`data-lf-receipt`) for the sheets to draw. */
import { Atom } from "/vendor/effect-ui.js";
import { readThreads } from "../thread/placement.js";
import { readWork } from "./place.js";

// Whether a turn of the agent's took in the answer that stands and didn't give it back.
// A page task can still speak for an older update (`workflow`), and a thread's task for
// messages too, so an answer in a thread is read from its own workflow.
export const receiptAtom = Atom.family((id        ) =>
  Atom.make((get)          => {
    const { byId } = readWork(get);
    const { answered, answer, thread } = byId.get(`widget:${id}`) ?? {};
    const event = answered && answer?.event;
    if (!event) return false;
    const sent = thread
      ? readThreads(get)
          .threads.find((each) => each.id === thread)
          ?.workflows.find(({ input }) => input === event.id)
      : byId.get(event.id);
    if (!sent) return true; // The agent is done with it, so Leaf keeps no work for it.
    if ("workflow" in sent && sent.workflow !== sent.id) return false;
    return "taken_in" in sent && !!sent.taken_in && sent.reason !== "handed_back";
  }),
);
