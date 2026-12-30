import {
  replayWidgets,
  shallowSigs,
  validationWidgetStates,
} from "/runtime/check-api.js";
import { at } from "./locate.js";

// The complete renderer must be idempotent. `replayStates` hands every widget its state
// again as an equal copy (`replayWidgets`), which Leaf may do (extending-leaf.md, "Verbs,
// `state`, questions, and bound data") and which a widget draws in full, since it
// compares a set object by identity. Once the page stands presented with what they drew
// (`replayDrawn`), `relativeReplays` compares both id-bearing structure and body records:
// text is absent from shallowSigs.
interface Replayed {
  widget: Element;
  read: (widget: Element) => unknown;
}

interface ReplayState {
  rendered: Replayed[];
  before: Map<string, string>;
  bodies: string[];
  drawn: boolean;
}

let replay: ReplayState | null = null;

export function replayStates(): null {
  const rendered = validationWidgetStates().flatMap(({ widget, read }) =>
    widget ? [{ widget, read }] : [],
  );
  const before = shallowSigs(document.body);
  const bodies = rendered.map((s) => JSON.stringify(s.read(s.widget)));
  const current: ReplayState = { rendered, before, bodies, drawn: false };
  replay = current;
  void replayWidgets().then(() => {
    current.drawn = true;
  });
  return null;
}

/** Whether what the last replay's copies drew stands in the page. */
export const replayDrawn = (): boolean => replay?.drawn ?? false;

export function relativeReplays() {
  if (!replay) throw new Error("relativeReplays reads a replay replayStates started");
  const { rendered, before, bodies } = replay;
  replay = null;
  const now = shallowSigs(document.body);
  const replayed = new Set(rendered.map((s) => s.widget));
  const groups = new Map<string, Set<string>>();
  const note = (key: string, what: string) => {
    const group = groups.get(key);
    if (group) group.add(what);
    else groups.set(key, new Set([what]));
  };
  for (const id of new Set([...before.keys(), ...now.keys()])) {
    if (before.get(id) === now.get(id)) continue;
    const element = document.getElementById(id);
    let widget = element;
    while (widget && !replayed.has(widget)) widget = widget.parentElement;
    // Outside every widget, the page's own script changed it.
    if (element && !widget) continue;
    note(widget ? at(widget) : `id=${id}`, id);
  }
  rendered.forEach((s, i) => {
    if (JSON.stringify(s.read(s.widget)) !== bodies[i]) note(at(s.widget), "body text");
  });
  return [...groups].map(([who, moved]) => ({
    code: "relative-render",
    at: who,
    changed: [...moved],
  }));
}
