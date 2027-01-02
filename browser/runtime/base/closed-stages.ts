/* What stands inside an element of Leaf's whose shadow root is closed, for the recorder
   (host/recorder.ts), which has to draw what the user saw there: the root, and the custom
   states its styles read (`:state()`), which no attribute says. Everything else reads such
   an element from outside, as the page does. */
type Stage = Readonly<{ root: ShadowRoot; states: ReadonlySet<string> }>;
const stages = new WeakMap<Node, Stage>();

export const keepStage = (host: Element, stage: Stage) => {
  stages.set(host, stage);
};
export const closedStage = (host: Node) => stages.get(host) ?? null;
