/* What stands inside an element of Leaf's whose shadow root is closed, for the recorder
   (host/recorder.ts), which has to draw what the user saw there. Everything else reads
   such an element from outside, as the page does.

   `keepStage` names an element's root, and `tellStates` the custom states its styles read
   (`:state()`), which no attribute or event says, each time they change. */
type Stage = Readonly<{ root: ShadowRoot; states: ReadonlySet<string> }>;
const stages = new WeakMap<Node, Stage>();
const readers = new Set<(host: Element) => void>();

export const keepStage = (host: Element, stage: Stage) => {
  stages.set(host, stage);
};
export const closedStage = (host: Node): Stage | null => stages.get(host) ?? null;
export const tellStates = (host: Element) => {
  for (const read of readers) read(host);
};
/** Hears each element whose states changed, until the returned stop. */
export const hearStates = (read: (host: Element) => void) => {
  readers.add(read);
  return () => {
    readers.delete(read);
  };
};
