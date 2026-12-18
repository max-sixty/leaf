/* The contributions tests/browser/margin/test_clusters.py stands beside a widget's own
   entries and a thread's marker, and the changes it makes to them
   (contributions.ts, `stand`). */
import {
  type Entry,
  type Registration,
  stand,
  standAt,
  update,
  withdraw,
} from "../../dev/leaf_dev/in_page/contributions.js";

const byId = (id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no element #${id}`);
  return element;
};

/** A disclosure on `#sug-refill`, ranked with the row's readings. */
export function offerDetails(): void {
  stand("extra", "sug-refill", {
    entries: [
      {
        key: "details",
        icon: "comment",
        label: "Details",
        behavior: "disclosure",
        rank: "reading",
      },
    ],
  });
}

let again = false;

/** The primary action on `#spot`; a second call withdraws it and registers it again,
 *  in the same task. */
export function offerAgain(): void {
  if (again) withdraw("again");
  again = true;
  stand("again", "spot", {
    entries: [{ key: "act", icon: "check", label: "Act on it", rank: "primary" }],
  });
}

type Proxied = "act" | "backup" | "locked" | "details";
let hidden: readonly Proxied[] = [];
let proxy: Registration | null = null;
let handOn: string | null = null;

/** On `#how-cap`, a primary action beside its secondary peers: an action, a disabled
 *  one and an open disclosure, without those `hidden` names. A press of one is
 *  recorded under "fixture", and one `pressHandingOn` makes hands the user on with the
 *  update it publishes, as a contributor does (features/contributions.ts, `update`). */
const standProxies = () => {
  proxy = standAt(
    "fixture",
    { target: byId("how-cap") },
    {
      entries: [
        {
          key: "act",
          glyph: "A",
          label: "Act",
          behavior: "action",
          visible: !hidden.includes("act"),
        },
        {
          key: "backup",
          glyph: "B",
          label: "Backup",
          behavior: "action",
          rank: "secondary",
          visible: !hidden.includes("backup"),
        },
        {
          key: "locked",
          glyph: "L",
          label: "Locked",
          behavior: "action",
          rank: "secondary",
          disabled: true,
          visible: !hidden.includes("locked"),
        },
        {
          key: "details",
          glyph: "D",
          label: "Details",
          behavior: "disclosure",
          rank: "reading",
          visible: !hidden.includes("details"),
          relation: { kind: "element", id: "how-cap", expanded: true },
        },
      ],
    },
    () => {
      if (handOn) update("fixture", handOn);
    },
  );
};

/** Stand the proxies, each shown. */
export function offerProxies(): void {
  hidden = [];
  standProxies();
}

/** Hide the proxies `keys` names, as well as any hidden already. */
export function hideProxies(keys: readonly Proxied[]): void {
  hidden = [...hidden, ...keys];
  standProxies();
}

/** With the user on nothing, press the proxy `key` from its contributor, as a widget's
 *  own control would, handing the user on to it with the update the press publishes. */
export function pressHandingOn(key: Proxied): void {
  if (!proxy) throw new Error("no proxies stand");
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  handOn = key;
  proxy.activate(key);
  handOn = null;
}

let engaged = true;
let saving: NonNullable<Entry["state"]> = "engaged";
let busyOn: string | null = null;

/** On each of `#first` and `#second`, two contributions: an ordinary one, a primary
 *  action and five secondary details, which records the last detail pressed on its
 *  element as `data-last-action`, and an editor's escape and completion. `#second`
 *  lists its entries and stands its contributions in the reverse order. While engaged,
 *  every detail shows; at rest, only the first. `only` names the elements whose
 *  contributions change. */
const standDense = (only: readonly string[] = ["first", "second"]) => {
  for (const [index, id] of ["first", "second"].entries()) {
    if (!only.includes(id)) continue;
    const target = byId(id);
    const ordered = (entries: Entry[]) => (index ? entries.reverse() : entries);
    const ordinary = () =>
      standAt(
        `ordinary-${id}`,
        { target },
        {
          entries: ordered([
            { key: "act", icon: "check", label: `Act ${id}`, rank: "primary" },
            ...Array.from({ length: 5 }, (_, n): Entry => ({
              key: `detail-${n + 1}`,
              icon: "dot",
              label: `Detail ${n + 1} ${id}`,
              rank: "secondary",
              visible: engaged || n === 0,
            })),
          ]),
        },
        (activation) => {
          if (activation.startsWith("detail-"))
            target.dataset["lastAction"] = activation.slice("detail-".length);
        },
      );
    const editor = () =>
      standAt(
        `editor-${id}`,
        { target },
        {
          entries: ordered([
            {
              key: "cancel",
              icon: "cross",
              label: `Cancel ${id}`,
              rank: "escape",
              state: "engaged",
              visible: engaged,
            },
            {
              key: "save",
              icon: "check",
              label: `Save ${id} with a longer explanation that must remain inside its tooltip`,
              rank: "complete",
              tone: "positive",
              state: busyOn === id ? "busy" : saving,
              visible: engaged,
            },
          ]),
          state: engaged ? "engaged" : "idle",
        },
      );
    for (const offer of index ? [editor, ordinary] : [ordinary, editor]) offer();
  }
};

/** Stand the dense rows, engaged. */
export function offerDense(): void {
  engaged = true;
  saving = "engaged";
  busyOn = null;
  standDense();
}

/** End the editing on every element, leaving each its first detail: one change to
 *  every contribution, which the margin paints once. */
export function restDense(): void {
  engaged = false;
  standDense();
}

/** Mark the completion of the editor on `#id` busy. */
export function saveBusy(id: string): void {
  busyOn = id;
  standDense([id]);
}

/** Two secondary peers on `#how-cap`, which stand after the widget's own entries. */
export function offerPeersAfter(): void {
  stand("reading-actions", "how-cap", {
    entries: Array.from({ length: 2 }, (_, index): Entry => ({
      key: `peer-${index}`,
      icon: "dot",
      label: `Peer ${index}`,
      rank: "secondary",
    })),
    side: "after",
  });
}
