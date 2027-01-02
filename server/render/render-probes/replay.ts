import {
  replayWidgets,
  shallowSigs,
  validationWidgetStates,
} from "/runtime/check-api.js";
import { at } from "./locate.js";

// The complete renderer must be idempotent. `replayStates` hands every widget its state
// again as an equal copy (`replayWidgets`), which Leaf may do (extending-verbs.md) and
// which a widget draws in full, since it compares a set object by identity. It compares
// both id-bearing structure and body records, since text is absent from shallowSigs, as
// soon as the page stands presented with what they drew. A replay draws in one task
// unless a widget waits for something, so no timer or frame of the page's own scripts
// runs between the two readings, and what differs is the replay's doing.
type Finding = { code: string; at: string; changed: string[] };

let replay: { found: Finding[] | null } | null = null;

export function replayStates(): null {
  const current: { found: Finding[] | null } = { found: null };
  replay = current;
  const rendered = validationWidgetStates().flatMap(({ widget, read }) =>
    widget ? [{ widget, read }] : [],
  );
  const before = shallowSigs(document.body);
  const bodies = rendered.map((s) => JSON.stringify(s.read(s.widget)));
  void replayWidgets().then(() => {
    const now = shallowSigs(document.body);
    const replayed = new Set<Element>(rendered.map((s) => s.widget));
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
      if (JSON.stringify(s.read(s.widget)) !== bodies[i])
        note(at(s.widget), "body text");
    });
    current.found = [...groups].map(([who, moved]) => ({
      code: "relative-render",
      at: who,
      changed: [...moved],
    }));
  });
  return null;
}

/** Whether what the last replay's copies drew stands in the page. */
export const replayDrawn = (): boolean => replay?.found != null;

export function relativeReplays(): Finding[] {
  if (!replay?.found) throw new Error("relativeReplays reads a replay that has drawn");
  return replay.found;
}
