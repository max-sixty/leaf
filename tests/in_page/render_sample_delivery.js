/* Compiled from render_sample_delivery.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_sample_delivery.py and its journeys namesake run
   inside a live sample's page: the command its host sends it to show a thread
   (host/sample-child.ts, `registerSampleCommand`) over the sample's private port
   (base/sample-protocol.ts), the page's record of what the user did
   (transport/interaction-log.ts), and the state its server serves it. */
import {


  recordInteraction,
  registerSampleCommand,
} from "/runtime/check-api.js";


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

let request                            = null;
let answered = false;

/** Watch the sample's private port, which its bootstrap connected, for the host's next
 *  request to show a thread and the sample's answer to it, for `threadRequestIs`. */
export function watchThreadRequest()       {
  const port = [...document.scripts].find(
    (script) => script.lfDocumentPort,
  )?.lfDocumentPort;
  if (!port) throw new Error("the document holds no sample port");
  request = null;
  answered = false;
  port.addEventListener("message", ({ data }                             ) => {
    if (data.method === "thread") request = data.id;
  });
  const post = port.postMessage;
  port.postMessage = function (

    ...args
  ) {
    Reflect.apply(post, this, args);
    if (request !== null && args[0].id === request) answered = true;
  }                              ;
}

/** Whether the request `watchThreadRequest` watches for has been `received`, or the
 *  sample has `answered` it. */
export function threadRequestIs(state                         )          {
  return state === "received" ? request !== null : answered;
}

// The page's state, as its server serves it.
const servedState = async () =>
  (await (await fetch("api/state")).json())               ;

/** Post a comment of `text` sent as attempt `attempt` straight to the sample's server,
 *  under the layer the server serves, as a page's send does. */
export async function postComment(text        , attempt        )                {
  const state = await servedState();
  const comment                 = { kind: "comment", revision: 1, text, attempt };
  const response = await fetch("api/event", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Leaf-Layer": state.layer.generation,
    },
    body: JSON.stringify(comment),
  });
  if (!response.ok) throw new Error(await response.text());
}

/** Whether the state the sample's server serves holds an event saying `text`. */
export async function servedHolds(text        )                   {
  const state = await servedState();
  return state.events.some((event) => event.kind === "comment" && event.text === text);
}
