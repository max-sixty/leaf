/* Compiled from leaf_commands.ts by build/typescript.mjs; edit that file. */ /* Leaf's Commands (host/leaf-services.ts), issued on the page's body as a widget's
   component issues them. */
import { leafServices } from "/runtime/check-api.js";
import { Navigate } from "/runtime/effect-widget.js";
import { ThreadAction } from "/runtime/threads.js";
import { Effect } from "/vendor/effect-ui.js";

/** A Command a test issues, by name, with its arguments. */




const run = (request         )                   => {
  const provided = leafServices(document.body);
  switch (request.service) {
    case "Navigate":
      return Effect.runPromise(provided(Navigate.make(request.args).effect));
    case "ThreadAction":
      return Effect.runPromise(provided(ThreadAction.make(request.args).effect));
    default: {
      // Python names the service, so a name this module doesn't know arrives here.
      const unknown        = request;
      throw new Error(`no Command ${JSON.stringify(unknown)}`);
    }
  }
};

/** Issue `request` and return what it succeeded with: a delivery's word, or null for a
 *  Command that says nothing. */
export async function issue(request         )                         {
  const word = await run(request);
  return typeof word === "string" ? word : null;
}

let issued                                = null;

/** Issue `request` from `control`'s next click, as a widget issues a Command from the
 *  press that asks for it; `issuedOnPress` returns what it succeeded with. */
export function issueOnPress(control         , request         )       {
  issued = new Promise((resolve, reject) =>
    control.addEventListener("click", () => void issue(request).then(resolve, reject), {
      once: true,
    }),
  );
}

/** What the Command `issueOnPress` armed succeeded with, once its press has run it. */
export function issuedOnPress()                         {
  if (!issued) throw new Error("no Command waits on a press");
  return issued;
}
