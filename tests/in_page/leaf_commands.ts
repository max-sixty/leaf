/* Leaf's Commands (host/leaf-services.ts), issued on the page's body as a widget's
   component issues them, one function for each thing a test asks of them. */
import {
  leafServicesContext,
  leafServicesLayer,
  PAGE_OUTPUT_SCOPE,
} from "/runtime/check-api.js";
import { Navigate, ThreadAction } from "/runtime/leaf.js";
import { Effect, Layer } from "/vendor/effect-ui.js";
import type { Anchor } from "../../browser/types/domain.js";

/** What became of a recorded gesture, in the words `ThreadAction` answers with. */
type Delivery = "admitted" | "refused" | "unrecorded";

type ThreadRequest = Parameters<typeof ThreadAction.make>[0]["action"];

const bodyServices = () =>
  leafServicesLayer(
    Object.freeze({
      id: document.body.id,
      tag: document.body.localName,
      scope: PAGE_OUTPUT_SCOPE,
    }),
  ).pipe(Layer.provide(Layer.succeedContext(leafServicesContext())));

const issue = (action: ThreadRequest): Promise<Delivery> =>
  Effect.runPromise(
    ThreadAction.withAdmission({ action }).effect.pipe(Effect.provide(bodyServices())),
  );

/** Take the user to the work item `work` (`Navigate`), as a widget's link to it does. */
export async function goToWork(work: string): Promise<void> {
  await Effect.runPromise(
    Navigate.make({ to: { work } }).effect.pipe(Effect.provide(bodyServices())),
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

/** Start a thread of `text` on `anchor`, or about the whole page. */
export function startThread(
  text: string,
  anchor: Anchor | null = null,
): Promise<Delivery> {
  return issue({
    kind: "start",
    text,
    anchor: anchor ?? undefined,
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
