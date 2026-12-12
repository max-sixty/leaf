/* A data delivery for Node runtime tests: runs `deliverData` (host/data.ts) on the
   document's atom registry, as the state application runs it, and settles once the
   delivery has marked its version or found newer data accepted. */
import { AtomRegistry, Effect } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { deliverData } from "/runtime/host/data.js";

/** Delivers the accepted data, and settles once its version is marked. */
export const notifyDataSubscribers = () =>
  Effect.runPromise(
    deliverData.pipe(
      Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
    ),
  );
