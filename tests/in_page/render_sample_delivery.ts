/* What tests/e2e/browser/render-sample-delivery.spec.ts and
   tests/journeys/test_render_sample_delivery.py run inside a live sample's page: the
   command its host sends it to show a thread (host/sample-child.ts,
   `registerSampleCommand`) over the sample's private port (base/sample-protocol.ts),
   the page's record of what the user did (transport/interaction-log.ts), and the state
   its server serves it. */
import {
  type ChildMessage,
  type ParentMessage,
  recordInteraction,
  registerSampleCommand,
} from "/runtime/check-api.js";
import type { BrowserCommand } from "../../browser/types/contract.js";
import { servedState } from "./served_state.js";

let waiting = false;

/** Have the sample hold the next command to show a thread, never answering it, as a
 *  page still opening the thread does. */
export function holdThreadCommand(): void {
  waiting = false;
  registerSampleCommand("thread", () => {
    waiting = true;
    return new Promise<never>(() => {});
  });
}

/** Whether a command to show a thread waits on the sample. */
export function threadCommandWaits(): boolean {
  return waiting;
}

/** Have the sample's next command to show a thread fail with a `RangeError` thrown by
 *  `rejectSampleCommand`, whose name the error's stack carries. */
export function failThreadCommand(): void {
  registerSampleCommand("thread", function rejectSampleCommand() {
    throw new RangeError("Sample command failed");
  });
}

/** Record a `test-checkpoint` interaction carrying `checkpoint`, which the page sends
 *  after every record before it. */
export function checkpoint(checkpoint: string): void {
  recordInteraction("test-checkpoint", { checkpoint });
}

let request: ChildMessage["id"] | null = null;
// Every id the sample has posted: it may answer in the task that brings the request,
// before this module's listener reads the request's id.
const posted = new Set<ChildMessage["id"]>();

/** Watch the sample's private port, which its bootstrap connected, for the host's next
 *  request to show a thread and the sample's answer to it, for `threadRequestIs`. */
export function watchThreadRequest(): void {
  const port = [...document.scripts].find(
    (script) => script.lfDocumentPort,
  )?.lfDocumentPort;
  if (!port) throw new Error("the document holds no sample port");
  request = null;
  posted.clear();
  port.addEventListener("message", ({ data }: MessageEvent<ParentMessage>) => {
    if (data.method === "thread") request = data.id;
  });
  const post = port.postMessage;
  port.postMessage = function (
    this: MessagePort,
    ...args: [ChildMessage, ...unknown[]]
  ) {
    Reflect.apply(post, this, args);
    posted.add(args[0].id);
  } as MessagePort["postMessage"];
}

/** Whether the request `watchThreadRequest` watches for has been `received`, or the
 *  sample has `answered` it. */
export function threadRequestIs(state: "received" | "answered"): boolean {
  return state === "received"
    ? request !== null
    : request !== null && posted.has(request);
}

/** Post a comment of `text` sent as attempt `attempt` straight to the sample's server. */
export async function postComment(text: string, attempt: string): Promise<void> {
  const comment: BrowserCommand = { kind: "comment", revision: 1, text, attempt };
  const response = await fetch("api/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(comment),
  });
  if (!response.ok) throw new Error(await response.text());
}

/** Whether the state the sample's server serves holds an event saying `text`. */
export async function servedHolds(text: string): Promise<boolean> {
  const state = await servedState("api/state");
  return state.events.some((event) => event.kind === "comment" && event.text === text);
}
