import {
  replayWidgets,
  shallowSigs,
  validationWidgetStates,
} from "/runtime/check-api.js";
import { at } from "./locate.js";

// The complete renderer must be idempotent. `replayStates` hands every widget its state
// again as an equal copy (`replayWidgets`), which Leaf may do (extending-verbs.md) and
// which a widget draws in full, since it compares a set object by identity. Once the
// page stands presented with what they drew (`replayDrawn`), `relativeReplays` compares
// both id-bearing structure and body records: text is absent from shallowSigs. What also
// changed in the frame before, when nothing was replayed (`replayControl`), is a page's
// script at work in a widget, such as an animation in an option, and is left out.
interface Replayed {
  widget: Element;
  read: (widget: Element) => unknown;
}

interface ReplayState {
  rendered: Replayed[];
  before: Map<string, string>;
  bodies: string[];
  /** The ids and the widgets whose reading a page's script was already changing. */
  scripted: ReadonlySet<unknown>;
  drawn: boolean;
}

let replay: ReplayState | null = null;
let control: { sigs: Map<string, string>; bodies: Map<Element, string> } | null = null;

const readStates = (): Replayed[] =>
  validationWidgetStates().flatMap(({ widget, read }) =>
    widget ? [{ widget, read }] : [],
  );
const bodyOf = ({ read, widget }: Replayed): string => JSON.stringify(read(widget));

/** Read what the next replay reads, a frame ahead of it. */
export function replayControl(): void {
  control = {
    sigs: shallowSigs(document.body),
    bodies: new Map(readStates().map((state) => [state.widget, bodyOf(state)])),
  };
}

export function replayStates(): null {
  const before = shallowSigs(document.body);
  const rendered = readStates();
  const bodies = rendered.map(bodyOf);
  const scripted = new Set<unknown>();
  if (control) {
    for (const id of new Set([...control.sigs.keys(), ...before.keys()]))
      if (control.sigs.get(id) !== before.get(id)) scripted.add(id);
    rendered.forEach(({ widget }, i) => {
      if (control?.bodies.get(widget) !== bodies[i]) scripted.add(widget);
    });
  }
  control = null;
  const current: ReplayState = { rendered, before, bodies, scripted, drawn: false };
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
  const { rendered, before, bodies, scripted } = replay;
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
    if (scripted.has(id) || before.get(id) === now.get(id)) continue;
    const element = document.getElementById(id);
    let widget = element;
    while (widget && !replayed.has(widget)) widget = widget.parentElement;
    // Outside every widget, the page's own script changed it.
    if (element && !widget) continue;
    note(widget ? at(widget) : `id=${id}`, id);
  }
  rendered.forEach((state, i) => {
    const { widget } = state;
    if (!scripted.has(widget) && bodyOf(state) !== bodies[i])
      note(at(widget), "body text");
  });
  return [...groups].map(([who, moved]) => ({
    code: "relative-render",
    at: who,
    changed: [...moved],
  }));
}
