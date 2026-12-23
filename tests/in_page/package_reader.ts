/* The shipped package reader's registration, held where a test's calls reach it
   (`package_workspace` with `control_reader`, tests/render_cases_interaction.py), and
   what Leaf tells a reader each thread holds. The reader's module and a test's calls
   import this module from one URL, so they share it within a document. */
import {
  getService,
  heldThreadsAtom,
  provideDocumentLayer,
  readAtom,
  ThreadActions,
} from "/runtime/check-api.js";
import { type Context, Layer } from "/vendor/effect-ui.js";

type Register = Context.Service.Shape<
  typeof ThreadActions
>["registerThreadPresentation"];
type Spec = Parameters<Register>[1];

// The spec the registration opens threads through, so replacing its `reveal` steers it.
let spec: Spec | null = null;

const exposed = () => {
  if (!spec) throw new Error("no package reader has registered a presentation");
  return spec;
};

/** Hold the spec each reader registers on this document, for the calls below: the
 *  registration opens threads through its `reveal`, so a test that replaces it steers
 *  the reader. The reader's module calls this before it defines its widget. */
export function exposeReader(): void {
  const previous = getService(ThreadActions);
  provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, {
      ...previous,
      registerThreadPresentation: (owner, registered) => {
        const held: Spec = { ...registered };
        spec = held;
        return previous.registerThreadPresentation(owner, {
          ...registered,
          reveal: (...args) => held.reveal(...args),
        });
      },
    }),
  );
}

let reveal: { asked: boolean; go: PromiseWithResolvers<void> } | null = null;

/** Hold the reader's next reveal of a thread until `releaseReveal`; `revealAsked` says
 *  whether Leaf has asked for it. */
export function holdNextReveal(): void {
  const held = exposed();
  const present = held.reveal;
  const holding = { asked: false, go: Promise.withResolvers<void>() };
  reveal = holding;
  held.reveal = (...args) => {
    held.reveal = present;
    holding.asked = true;
    return holding.go.promise.then(() => present(...args));
  };
}

/** Whether Leaf has asked the reader for the reveal `holdNextReveal` holds. */
export function revealAsked(): boolean {
  if (!reveal) throw new Error("no reveal is held");
  return reveal.asked;
}

/** Let the held reveal go on. */
export function releaseReveal(): void {
  if (!reveal) throw new Error("no reveal is held");
  reveal.go.resolve();
}

/** Whether Leaf tells the reader the widget `reader` names by its id that the thread
 *  `thread` holds the message `message`, as the reader shows the thread
 *  (records/thread/primary-reader.js, `heldThreadsAtom`). */
export function toldOf(reader: string, thread: string, message: string): boolean {
  return (
    readAtom(heldThreadsAtom(reader))
      .threads.find(({ id }) => id === thread)
      ?.msgs.some(({ id }) => id === message) ?? false
  );
}
