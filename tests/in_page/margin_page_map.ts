/* What tests/e2e/browser/margin/page-map.spec.ts and its journeys namesake do inside the
   page: the contributions the Page Map lists beside the margin (contributions.ts,
   `stand`), and what Leaf's readers of where the user is hear. */
import {
  byId,
  details,
  type Entry,
  type Registration,
  stand,
  standAt,
} from "../../dev/in_page/contributions.js";
import { onLocationChange } from "/runtime/check-api.js";

type Cause = Parameters<Parameters<typeof onLocationChange>[0]>[1];
let heard: [Element | null, Cause][] | null = null;

/** Start recording every reading of where the user is, from here on (dom/focus.ts,
 *  `onLocationChange`), for `heardSince`. */
export function hear(): void {
  const readings: [Element | null, Cause][] = (heard = []);
  onLocationChange((node, cause) => void readings.push([node, cause]));
}

/** What the readers heard since the last call, each as the place the user was put and
 *  what put them there: the place by the first of `names` whose selector it matches,
 *  or else its tag, and null for nowhere. */
export function heardSince(
  names: Readonly<Record<string, string>>,
): [string | null, Cause][] {
  if (!heard) throw new Error("hear before reading what the readers heard");
  return heard
    .splice(0)
    .map(([node, cause]) => [
      node &&
        (Object.keys(names).find((name) => node.matches(names[name] ?? "")) ??
          node.localName),
      cause,
    ]);
}

/** On `#p1`, `count` details, each ranked below its row's direct entries, as more than
 *  its cluster has room for, so its options end in the route to the rest in the Page
 *  Map. Standing again changes the count. */
export function offerDetails(count: number): void {
  stand("details", "p1", { entries: details(count) });
}

/** On `#p2`, a primary act and `count` details ranked below it. */
export function offerActs(count: number): void {
  stand("acts", "p2", {
    entries: [
      { key: "first", symbol: "check", label: "First act", rank: "primary" },
      ...details(count),
    ],
  });
}

type Inspection = {
  behavior: NonNullable<Entry["behavior"]>;
  pressed: boolean | null;
  disabled: boolean;
};
let inspection: Inspection = {
  behavior: "disclosure",
  pressed: true,
  disabled: false,
};

const standInspector = (changes: Partial<Inspection>) => {
  inspection = { ...inspection, ...changes };
  const { behavior, pressed, disabled } = inspection;
  standAt(
    "fixture",
    { target: byId("how-cap") },
    {
      entries: [
        {
          key: "inspect",
          symbol: "inbox",
          label: "Inspect source",
          context: "Patch ready",
          behavior,
          tone: "negative",
          rank: "reading",
          disabled,
          pressed,
          activation: "inspect-source",
        },
      ],
    },
  );
};

/** On `#how-cap`, a pressed disclosure of the reading rank, whose activation
 *  is "inspect-source", standing under "fixture". */
export function offerInspector(): void {
  standInspector({});
}

/** The inspector pressed neither way. */
export function releaseInspector(): void {
  standInspector({ pressed: null });
}

/** The inspector disabled, or with `disabled` false enabled. */
export function disableInspector(disabled: boolean): void {
  standInspector({ disabled });
}

/** The inspector behaving as `behavior` says, enabled and pressed neither way. */
export function inspectorBehaves(behavior: Inspection["behavior"]): void {
  standInspector({ behavior, disabled: false, pressed: null });
}

const opaque = new Map<string, Registration>();

/** On `#how-cap`, two contributions whose owner and entry keys spell the same string
 *  joined at a colon, "a:b" holding "c" and "a" holding "b:c", and whether the margin
 *  draws a control for each once the task that stood them has ended. */
export async function offerOpaqueKeys(): Promise<{ first: boolean; second: boolean }> {
  const target = byId("how-cap");
  for (const [owner, key, label] of [
    ["a:b", "c", "First opaque action"],
    ["a", "b:c", "Second opaque action"],
  ] as const)
    opaque.set(
      owner,
      standAt(owner, { target }, { entries: [{ key, symbol: "dot", label }] }),
    );
  // The margin draws a registration on its presentation pass, at the task's end.
  await new Promise((resolve) => setTimeout(resolve));
  return {
    first: Boolean(opaque.get("a:b")?.control("c", "margin", true)),
    second: Boolean(opaque.get("a")?.control("b:c", "margin", true)),
  };
}

/** Have each contribution `offerOpaqueKeys` stood publish its reading again. */
export function republishOpaqueKeys(): void {
  for (const registration of opaque.values()) registration.update();
}

type Applied = [activation: string, mapOpen: boolean, task: "same task" | "later task"];
const applied: Applied[] = [];
let keyTask = 0;
let keyTaskEnded = 0;

/** On `#target`, an action "Apply probe" whose press records, for `appliedPresses`,
 *  its activation, whether the Page Map was open as it ran, and whether it ran in the
 *  task of the Enter that pressed it. */
export function offerProbe(): void {
  applied.length = 0;
  standAt(
    "probe",
    { target: byId("target") },
    {
      entries: [
        {
          key: "apply",
          symbol: "dot",
          label: "Apply probe",
          activation: "probe.apply",
        },
      ],
    },
    {
      pressed: (activation) =>
        void applied.push([
          activation,
          document.querySelector<HTMLDialogElement>('dialog[aria-label="Page Map"]')
            ?.open ?? false,
          keyTaskEnded === keyTask ? "later task" : "same task",
        ]),
    },
  );
  // A message posted as the key goes down is heard once the key's task ends.
  addEventListener(
    "keydown",
    ({ key }) => {
      if (key !== "Enter") return;
      const task = (keyTask += 1);
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        keyTaskEnded = task;
      };
      channel.port2.postMessage(null);
    },
    { capture: true },
  );
}

/** Whether the probe `offerProbe` stood has been pressed. */
export function probeApplied(): boolean {
  return applied.length > 0;
}

/** What each press of the probe recorded. */
export function appliedPresses(): Applied[] {
  return applied;
}

let swapped = false;
let movingTo = 14;
let reordered: Registration | null = null;

const standReordered = () => {
  reordered = standAt(
    "keyed-12",
    { target: byId("keyed-12") },
    {
      entries: [
        {
          key: "keep",
          symbol: "dot",
          label: "Action 12",
          rank: swapped ? "secondary" : "primary",
        },
        {
          key: "peer",
          symbol: "dot",
          label: "Action 12 peer",
          rank: swapped ? "primary" : "secondary",
        },
      ],
    },
  );
};

/** On `#keyed-1` to `#keyed-13`, an action each, named for its number, but the
 *  twelfth, which stands last and holds a peer ranked below it; and "Moving action" on
 *  `#keyed-14`, whose target `reorderKeyed` moves. */
export function offerKeyed(): void {
  swapped = false;
  movingTo = 14;
  for (let index = 1; index <= 13; index += 1)
    if (index !== 12)
      stand(`keyed-${index}`, `keyed-${index}`, {
        entries: [{ key: "action", symbol: "dot", label: `Action ${index}` }],
      });
  standReordered();
  standAt(
    "moving-group",
    { target: () => document.getElementById(`keyed-${movingTo}`) },
    { entries: [{ key: "action", symbol: "dot", label: "Moving action" }] },
  );
}

/** In one change, move "Moving action" to `#keyed-0` and swap the twelfth action's
 *  ranks; then, a frame later, read the map's control for the twelfth action, the
 *  row `control` held before: whether it is the same node, holds the user and stands
 *  in the document, the order of its row's entries, the first words the map lists, its
 *  search's query and its list's scroll. */
export async function reorderKeyed(control: Element): Promise<{
  sameNode: boolean;
  focused: boolean;
  connected: boolean;
  actions: (string | undefined)[];
  firstWord: string | null | undefined;
  query: string | undefined;
  scroll: number | undefined;
}> {
  movingTo = 0;
  swapped = true;
  standReordered();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  const current = reordered?.control("keep", "map", true);
  if (!current?.parentElement)
    throw new Error("the map draws no control for Action 12");
  const words = [
    ...document.querySelectorAll(".lf-page-map-list .lf-page-map-action-label-word"),
  ].map((node) => node.textContent);
  return {
    sameNode: current === control,
    focused: document.activeElement === current,
    connected: current.isConnected,
    actions: [...current.parentElement.children].map((node) =>
      node instanceof HTMLElement ? node.dataset["lfMarginEntryKey"] : undefined,
    ),
    firstWord: words[0],
    query: document.querySelector<HTMLInputElement>(".lf-page-map-search input")?.value,
    scroll: document.querySelector(".lf-page-map-list")?.scrollTop,
  };
}

/** On each of `#action-0` to `#action-<count - 1>`, an action "Review capture". */
export function offerCaptures(count: number): void {
  for (let index = 0; index < count; index += 1)
    stand(`capture-${index}`, `action-${index}`, {
      entries: [{ key: "review", glyph: "R", label: "Review capture" }],
    });
}
