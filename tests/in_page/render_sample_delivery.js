/* Compiled from render_sample_delivery.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_sample_delivery.py and its journeys namesake run
   inside a live sample's page: the command its host sends it to show a thread
   (host/sample-child.ts, `registerSampleCommand`), and the page's record of what the
   user did (transport/interaction-log.ts). */
import { recordInteraction, registerSampleCommand } from "/runtime/check-api.js";

let waiting = false;

/** Have the sample hold the next command to show a thread, never answering it, as a
 *  page still opening the thread does. */
export function holdThreadCommand()       {
  waiting = false;
  registerSampleCommand("thread", () => {
    waiting = true;
    return new Promise       (() => {});
  });
}

/** Whether a command to show a thread waits on the sample. */
export function threadCommandWaits()          {
  return waiting;
}

/** Have the sample's next command to show a thread fail with a `RangeError` thrown by
 *  `rejectSampleCommand`, whose name the error's stack carries. */
export function failThreadCommand()       {
  registerSampleCommand("thread", function rejectSampleCommand() {
    throw new RangeError("Sample command failed");
  });
}

/** Record a `test-checkpoint` interaction carrying `checkpoint`, which the page sends
 *  after every record before it. */
export function checkpoint(checkpoint        )       {
  recordInteraction("test-checkpoint", { checkpoint });
}
