/* The page status, presented by the floating panel (floating-panel.js).
 *
 * The status says how the server answered the page's latest read (`reach`) and what the
 * reading it adopted says, in the words state/activity-words.js gives it (`statusReading`). It
 * paints the tab's icon in its tone and announces a change after the first status
 * reading. Provisional interface readiness gives a status without establishing that
 * announcement baseline; saved state or a failed read does.
 */
import { Atom } from "/vendor/effect-ui.js";
import { pageStatus, statusModel } from "../state/activity-words.js";
import { keeps } from "../lib/keeps.js";
import { el } from "../lib/elements.js";
import { runtime, runtimeAtoms, runtimeResource } from "../state/context.js";
import { chromeRoot } from "../base/chrome.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { createStateAtom, untrackedRead } from "../base/state-atom.js";
import { announce, gesture } from "../transport/notifications.js";
import { agentAtom, agentName, selectPart } from "../state/semantic-state.js";
import { clockPulseAtom } from "../state/presence.js";
import { UPGRADE } from "../readings/presentation.js";
import { queuesAtom, readQueues } from "../state/queue-api.js";
import { paintTabTitle } from "../base/tab-title.js";
import { holdingError } from "../transport/errors.js";

// ---------- status ----------
// Upgrade opens new comments before the buffered saved reading is applied.
const LOADING_LINE =
  "The page is ready for reading and new comments. Saved comments and choices are still loading; new comments go through once they have.";
const LOADING = Object.freeze({
  kind: "loading",
  tone: "",
  summary: "Loading comments and choices…",
  explanation: LOADING_LINE,
  adds: LOADING_LINE,
});

// Before any answer the status says nothing until upgrade has opened the page, and then
// that saved state is loading.
const reachPart = selectPart((root) => root.reach);
const upgraded = createStateAtom(false);
// The status with its words (`statusModel`), or null before there is one to say. It is
// derived where it is read, so a presentation of it says the same words in the same tone
// and follows the same inputs, including `upgraded` when the page opens.
function computeStatus(
  answer: ReturnType<typeof reachPart.read>,
  isUpgraded: boolean,
  state: typeof runtime.state,
  queues: ReturnType<typeof readQueues>,
  agent: string,
) {
  if (answer.reach === "waiting" && !isUpgraded) return null;
  const status = answer.reach === "waiting" ? LOADING : pageStatus(state, answer);
  return { status, model: statusModel(status, queues, agent) };
}
type StatusEntry = NonNullable<ReturnType<typeof computeStatus>>;
type StatusPart = {
  readonly text: string;
  readonly voice: string;
  readonly source?: { readonly item: string; readonly event_id: string } | null;
};
const sameParts = (a: readonly StatusPart[], b: readonly StatusPart[]) =>
  a.length === b.length &&
  a.every(
    (part, i) =>
      part.text === b[i]?.text &&
      part.voice === b[i]?.voice &&
      part.source?.item === b[i]?.source?.item &&
      part.source?.event_id === b[i]?.source?.event_id,
  );
const sameStatusEntry = (a: StatusEntry | null, b: StatusEntry | null): boolean =>
  untrackedRead(() => {
    if (a === b) return true;
    if (!a || !b) return false;
    const aWork = "actionableWork" in a.status ? a.status.actionableWork : null;
    const bWork = "actionableWork" in b.status ? b.status.actionableWork : null;
    return (
      a.status.kind === b.status.kind &&
      aWork === bWork &&
      a.model.tone === b.model.tone &&
      a.model.summary === b.model.summary &&
      a.model.adds === b.model.adds &&
      a.model.asks === b.model.asks &&
      sameParts(a.model.summaryParts, b.model.summaryParts) &&
      sameParts(a.model.explanationParts, b.model.explanationParts) &&
      sameParts(a.model.addsParts, b.model.addsParts)
    );
  });
const statusEntryAtom: Atom.Atom<StatusEntry | null> = Atom.make((get) => {
  const answer = get(reachPart.atom);
  const isUpgraded = get(upgraded.atom);
  const state = get(runtimeAtoms.state);
  const queues = get(queuesAtom);
  const agent = get(agentAtom) || "the agent";
  get(clockPulseAtom);
  return untrackedRead(() => computeStatus(answer, isUpgraded, state, queues, agent));
}).pipe(Atom.withEquality(sameStatusEntry));
export const statusAtom: Atom.Atom<StatusEntry["model"] | null> = Atom.make(
  (get) => get(statusEntryAtom)?.model ?? null,
);
const onUserCountAtom: Atom.Atom<number> = Atom.make((get) => {
  const queues = get(queuesAtom);
  return queues.phase === "ready" ? queues.on_user.length : 0;
});
function currentStatus() {
  return computeStatus(
    reachPart.read(),
    upgraded.read(),
    runtime.state,
    readQueues(),
    agentName(),
  );
}
export const statusReading = () => currentStatus()?.model ?? null;

// ---------- the tab's icon ----------
// The judgment's third seat. A user keeps a leaf in a tab for days and looks at six of
// them; the tab strip is the whole of what the browser shows about a page nobody has
// open, so the state that decides whether to go there belongs in it. The tone is taken
// off the leaf mark the chrome draws (`.lf-dot`, chrome.css) rather than mapped from kind
// to token again: one answer to what a tone looks like, so a project overriding --lf-ok
// overrides the tab with it. It is a read of the theme, not of the rendering.
//
// The mark is Leaf's icon.svg, and all the runtime does to it is paint its one
// `lf-tone` element.
const tabLink = Object.assign(document.createElement("link"), {
  rel: "icon",
  type: "image/svg+xml",
  href: runtimeResource("/icon.svg"),
});
tabLink.dataset.lfRuntime = "";
document.head.append(tabLink);
// The mark the tone is read off, which shows nothing.
const toneProbe = el("span", "lf-dot");
toneProbe.hidden = true;
toneProbe.setAttribute("aria-hidden", "true");
let iconMark: Element | null = null;
const iconUrls = new Map<string, string>();
// The mark with one colour written over it. A style element appended last outranks the
// file's own rules, the dark-scheme block included, since a media query carries no
// specificity of its own. So this knows nothing about the icon beyond that class.
function iconUrl(mark: Element, color: string) {
  let url = iconUrls.get(color);
  if (url === undefined) {
    const svg = mark.cloneNode(true) as Element;
    const style = svg.ownerDocument.createElementNS(
      "http://www.w3.org/2000/svg",
      "style",
    );
    style.textContent = `.lf-tone { fill: ${color} }`;
    svg.append(style);
    url =
      "data:image/svg+xml," +
      encodeURIComponent(new XMLSerializer().serializeToString(svg));
    iconUrls.set(color, url);
  }
  return url;
}
export async function loadIcon() {
  const response = await fetch(runtimeResource("/icon.svg"));
  if (!response.ok) throw new Error(`icon.svg answered ${response.status}`);
  const doc = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
  iconMark = doc.documentElement;
  paintTab();
}
// Called from two places, because the fetch above can land after the first poll has
// already judged the page.
let tone = "";
function paintTab() {
  if (!iconMark || !toneProbe.isConnected) return;
  keeps(toneProbe, "data-lf-tone", tone || null);
  // Written only on change: an unchanged poll must not hand the browser its icon again
  // every two seconds.
  keeps(
    tabLink,
    "href",
    iconUrl(iconMark, getComputedStyle(toneProbe).backgroundColor),
  );
}

// Announcements report the explanation when the page kind changes or current work
// begins waiting for user input or approval, not on every observed work step or poll.
let saidKind: string | undefined;
let saidActionableWork: string | null | undefined;
let saidTone: string | undefined;
// A refused key, or a reading the page could not apply, is an error the user should see
// wherever they are (transport/errors.js), held while the status says it, since it asks the user to
// act. An unreachable server is not: the page reconnects on its own, so the status
// reports it in its own face, and a change the user sends meanwhile holds its own error
// (host/delivery.js). The status announces a change of kind in its own words already.
const holdBlocked = holdingError({ announce: false });
function paintStatus(current: ReturnType<typeof currentStatus>) {
  holdBlocked(
    current && ["refused", "broken"].includes(current.status.kind)
      ? current.status.summary
      : null,
  );
  if (!current) return;
  const { status, model } = current;
  const { kind } = status;
  const actionableWork = "actionableWork" in status ? status.actionableWork : null;
  tone = model.tone;
  paintTab();
  // Interface readiness precedes the first saved reading. It gives a usable status, but
  // only a state or failed read establishes the announcement baseline.
  if (kind === "loading") return;
  const changed =
    saidKind !== undefined &&
    (saidKind !== kind ||
      (actionableWork !== null && actionableWork !== saidActionableWork));
  // The tone turning to working after the first reading is a moment the panel's leaf
  // answers (transport/notifications.js, `gesture`). A read that failed says nothing of the agent,
  // so the tone it shows is passed over: work the page reconnects to isn't picked up.
  const pickedUp = saidTone !== undefined && tone === "working" && saidTone !== tone;
  saidKind = kind;
  saidActionableWork = actionableWork;
  if (tone !== "blocked") saidTone = tone;
  if (changed) announce(model.explanation);
  if (pickedUp) gesture("pickup");
}

/** Start the page status. */
export function mountPageStatus() {
  chromeRoot.append(toneProbe);
  documentRuntime.registry.subscribe(
    statusEntryAtom,
    (current) => paintStatus(current),
    {
      immediate: true,
    },
  );
  // The count follows the same reading as the panel's badge (base/tab-title.js).
  documentRuntime.registry.subscribe(onUserCountAtom, (count) => paintTabTitle(count), {
    immediate: true,
  });
  document.addEventListener(
    UPGRADE,
    () => {
      upgraded.set(true);
    },
    { once: true },
  );
}
