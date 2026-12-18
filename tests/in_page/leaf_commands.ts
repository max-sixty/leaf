/* Leaf's Commands (host/leaf-services.ts), issued on the page's body as a widget's
   component issues them, one function for each thing a test asks of them. */
import { leafServices } from "/runtime/check-api.js";
import { Navigate } from "/runtime/effect-widget.js";
import { ThreadAction } from "/runtime/threads.js";
import { Effect } from "/vendor/effect-ui.js";
import type { Anchor } from "../../browser/types/domain.js";

/** What became of a recorded gesture, in the words `ThreadAction` answers with. */
type Delivery = "admitted" | "refused" | "unrecorded";

type ThreadRequest = Parameters<typeof ThreadAction.make>[0]["action"];

const issue = (action: ThreadRequest): Promise<Delivery> =>
  Effect.runPromise(leafServices(document.body)(ThreadAction.make({ action }).effect));

/** Take the user to the work item `work` (`Navigate`), as a widget's link to it does. */
export async function goToWork(work: string): Promise<void> {
  await Effect.runPromise(
    leafServices(document.body)(Navigate.make({ to: { work } }).effect),
  );
}

let pressed: Promise<void> | null = null;

/** Take the user to `work` from `control`'s next click, as a widget issues a Command
 *  from the press that asks for it, so what the trip draws follows that input, as the
 *  health watches judge it. `pressRan` waits for the trip. */
export function goToWorkOnPress(control: Element, work: string): void {
  pressed = new Promise((resolve, reject) =>
    control.addEventListener("click", () => void goToWork(work).then(resolve, reject), {
      once: true,
    }),
  );
}

/** Wait for the trip `goToWorkOnPress` armed, once its press has started it. */
export function pressRan(): Promise<void> {
  if (!pressed) throw new Error("no Command waits on a press");
  return pressed;
}

/** Start a thread of `text` about the element `about`, or about the whole page. */
export function startThread(
  text: string,
  about: string | null = null,
): Promise<Delivery> {
  return issue({
    kind: "start",
    text,
    anchor: about === null ? undefined : ({ element: about } satisfies Anchor),
  });
}

/** Reply `text` to `thread`, as the words of the draft generation `attempt` where
 *  given. */
export function reply(
  thread: string,
  text: string,
  attempt: string | null = null,
): Promise<Delivery> {
  return issue({
    kind: "reply",
    thread,
    text,
    attempt: attempt ?? undefined,
  });
}

/** Rewrite `message` of `thread` to `text`, over the version `base` of its words
 *  (`content_version`). */
export function editMessage(
  thread: string,
  message: string,
  text: string,
  base: string,
): Promise<Delivery> {
  return issue({ kind: "edit", thread, message, text, base });
}

/** Resolve `thread`, or with `resolved` false reopen it. */
export function resolveThread(thread: string, resolved: boolean): Promise<Delivery> {
  return issue({ kind: "resolve", thread, resolved });
}

/** React to `message` of `thread` with `emoji`, or with `on` false take it back. */
export function react(
  thread: string,
  message: string,
  emoji: string,
  on: boolean,
): Promise<Delivery> {
  return issue({ kind: "react", thread, message, emoji, on });
}
