/* Compiled from delivered.ts by build/typescript.mjs; edit that file. */ /* Whether the agent has the answer that stands on a question, and the mark that says so on
   the control that gave it.

   A widget names each answer in the rows of its keys and puts the answer's control in the
   view with `keys.control` (effect-widget.ts, `withKeys`). A row says when the user has
   given its answer (`chosen`). So Leaf knows the control that holds the answer that stands,
   and marks it `data-lf-delivered` once the agent has it, which the sheets draw as two
   ticks. A widget that draws an answer some other way asks `keys.delivered`. The margin then leaves its own Queued or Delivered mark out
   (features/annotation-inventory.ts), and an answer no control holds keeps it. */
import { Atom, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import { readThreads } from "../thread/placement.js";
import { readWork } from "../work/place.js";

// Whether a turn of the agent's took in the answer that stands and didn't give it back.
// A page task can still speak for an older update (`workflow`), and a thread's task for
// messages too, so an answer in a thread is read from its own workflow.
const deliveredAtom = Atom.family((question        ) =>
  Atom.make((get)          => {
    const { byId } = readWork(get);
    const { answered, answer, thread } = byId.get(question) ?? {};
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
const Delivered = UiAtom.family(deliveredAtom, { name: "Answer.delivered" });

/** `delivered` is whether the agent has the answer `command` gave to `question`, one of
 *  those the user has `given`. */
export const AnswerMarks = Html.component({
  name: "AnswerMarks",
  props: Schema.Struct({
    question: Schema.String,
    given: Schema.Array(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    delivered: {
      provider: Delivered,
      select: (_model, { question }) => question,
    },
  },
}).make({
  init: () => null,
  update: {},
  parts: (p) => ({
    delivered: (command        ) =>
      p.reads.delivered && p.props.given.includes(command),
  }),
});
