/* Effect UI's inspector (`@effect/ui-devtools`): a frame over the page that lists what
   the document's root does and what caused it. The user turns it on and off in About
   this page (panel/page-about.ts), and a page starts with it off. Its bundle loads as it
   is turned on, and it knows only what has happened since, so it can outline or pick a
   component, or draw it as it was, only once that component has done something.

   On `leaf-dev preview --devtools`, a `<meta>` names the preview's DevTools server. The
   inspector is then on from before the first draw, and About this page offers no press. */
import {
  Atom,
  AtomRegistry,
  BrowserHost,
  Context,
  Effect,
  FiberHandle,
  Layer,
  MessageLog,
  Stream,
} from "/vendor/effect-ui.js";
import { inSample } from "../base/sample-port.js";
import { DocumentConfig } from "../state/context.js";
import { Errors } from "../transport/errors.js";

/** Whether the inspector is on, or null where the page can't turn it on: in an export and
 *  on leaf.page, which hold no copy of its bundle, and in a live sample, whose frame
 *  can't reach into a frame of its own. */
export const inspectorAtom = Atom.make<boolean | null>(null).pipe(Atom.keepAlive);

/** The log the document's root records to, which hears nothing until the inspector is on. */
export const inspectorLayer = Layer.effectContext(
  Effect.gen(function* () {
    const { delivery, runtimeResource } = yield* DocumentConfig;
    // Only a page's own server names the runtime it serves.
    if (!delivery.runtime || inSample) return Context.empty();

    // Opens the inspector's frame for as long as the Scope stands. The address is
    // computed, so no export embeds the bundle.
    const address = runtimeResource("/vendor/effect-ui-devtools.js");
    const open = Effect.promise(
      (): Promise<typeof import("/vendor/effect-ui-devtools.js")> => import(address),
    ).pipe(Effect.flatMap(({ devToolsLayer }) => Layer.build(devToolsLayer)));
    if (document.querySelector('meta[name="effect-ui-devtools"]')) return yield* open;

    let root: BrowserHost.Controllable | undefined;
    let heard: MessageLog | undefined;
    const inspect = Effect.gen(function* () {
      const context = yield* open;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          heard = Context.get(context, MessageLog);
          return root && Context.get(context, BrowserHost.Controllables).register(root);
        }),
        (unregister) =>
          Effect.sync(() => {
            heard = undefined;
            unregister?.();
          }),
      );
      return yield* Effect.never;
    }).pipe(Effect.scoped);

    const errors = yield* Errors;
    const registry = yield* AtomRegistry.AtomRegistry;
    registry.set(inspectorAtom, false);
    const running = yield* FiberHandle.make();
    yield* Atom.toStream(inspectorAtom).pipe(
      Stream.runForEach((on) =>
        on
          ? FiberHandle.run(
              running,
              inspect.pipe(
                Effect.ignoreCause({ log: "Unhandled", message: "inspector" }),
                Effect.andThen(
                  Effect.sync(() => {
                    registry.set(inspectorAtom, false);
                    errors.raiseError("Inspector not loaded");
                  }),
                ),
              ),
            )
          : FiberHandle.clear(running),
      ),
      Effect.forkScoped,
    );

    // Works around Effect: a mounted root takes no log.
    //   The inspector has to hear a page that has already drawn. Effect UI takes a root's
    //   log as the root mounts, and records to it only if its `enabled` is true then. It
    //   reads `enabled` again before it builds each entry. So this log answers yes to
    //   the first reading, and from then on says whether the inspector is on. Removed by
    //   Effect UI taking a log after a root has mounted (not filed).
    let mounting = true;
    return Context.make(MessageLog, {
      get enabled() {
        if (!mounting) return heard !== undefined;
        mounting = false;
        return true;
      },
      record: (entry) => heard?.record(entry),
    }).pipe(
      Context.add(BrowserHost.Controllables, {
        register: (mounted) => {
          root = mounted;
          return () => {
            root = undefined;
          };
        },
      }),
    );
  }),
);
