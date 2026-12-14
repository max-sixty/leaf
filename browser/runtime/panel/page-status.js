/* Compiled from page-status.ts by build/typescript.mjs; edit that file. */ /* The page status, presented by the floating panel (floating-panel.js).
 *
 * The status says how the server answered the page's latest read (`reach`) and what the
 * reading it adopted says, in the words state/activity-words.js gives it (`statusEntryAtom`). It
 * paints the tab's icon in its tone and announces a change after the first status
 * reading. Provisional interface readiness gives a status without establishing that
 * announcement baseline; saved state or a failed read does.
 */
import { Atom, Effect, Equal, HttpClient } from "/vendor/effect-ui.js";
import { pageStatus, statusModel } from "../state/activity-words.js";
import { keeps } from "../lib/keeps.js";
import { el } from "../lib/elements.js";
import { runtimeAtoms, runtimeResource } from "../state/context.js";
import { chromeRoot } from "../base/chrome.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {                createStateAtom } from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { agentAtom, reachAtom } from "../state/semantic-state.js";
import { UPGRADE } from "../readings/presentation.js";
import { onUserCountAtom, queuesAtom } from "../state/queue-api.js";
import { authoredTitleAtom } from "../state/page-source.js";
import { Errors,                    } from "../transport/errors.js";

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
const upgraded = createStateAtom(false);
// The status with its words (`statusModel`), or null before there is one to say. It is
// derived where it is read, so a presentation of it says the same words in the same tone
// and follows the same inputs, including `upgraded` when the page opens, and the clock
// only as far as the ages it says.
function computeStatus(get          ) {
  const answer = get(reachAtom);
  if (answer.reach === "waiting" && !get(upgraded.atom)) return null;
  const status =
    answer.reach === "waiting"
      ? LOADING
      : pageStatus(get, get(runtimeAtoms.state), answer);
  return { status, model: statusModel(status, get(queuesAtom), get(agentAtom)) };
}

export const statusEntryAtom                                = Atom.make(
  computeStatus,
).pipe(Atom.withEquality(Equal.equals));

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
let iconMark                 = null;
const iconUrls = new Map                ();
// The mark with one colour written over it. A style element appended last outranks the
// file's own rules, the dark-scheme block included, since a media query carries no
// specificity of its own. So this knows nothing about the icon beyond that class.
function iconUrl(mark         , color        ) {
  let url = iconUrls.get(color);
  if (url === undefined) {
    const svg = mark.cloneNode(true)           ;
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
export const loadIcon = Effect.gen(function* () {
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const svg = yield* client
    .get(runtimeResource("/icon.svg"))
    .pipe(Effect.flatMap((response) => response.text));
  iconMark = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  paintTab();
});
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
let saidKind                    ;
let saidActionableWork                           ;
let saidTone                    ;
// A refused key, or a reading the page could not apply, is an error the user should see
// wherever they are (transport/errors.js), held while the status says it, since it asks the user to
// act. An unreachable server is not: the page reconnects on its own, so the status
// reports it in its own face, and a change the user sends meanwhile holds its own error
// (host/delivery.js). The status announces a change of kind in its own words already.
let holdBlocked                                                   = null;
function paintStatus(current                    ) {
  (holdBlocked ??= getService(Errors).holdingError({ announce: false }))(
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
  if (changed) getService(Notifications).announce(model.explanation);
  if (pickedUp) getService(Notifications).gesture("pickup");
}

// The tab's title: the page's authored title, with what waits on the user counted in
// front of it while it is above zero ("(2) Finish the ship review"), which the document
// root draws (document-root.js). The user chose this: someone waiting on the agent has
// the terminal in front of them and the page in a tab, and the favicon says the agent's
// state but not whether anything waits on them. The count is On Me's own
// (`onUserCountAtom`, state/queue-api.js), so the tab and the panel's badge show one
// number.
export const tabTitleAtom = Atom.make((get) => {
  const count = get(onUserCountAtom);
  const title = get(authoredTitleAtom);
  return count > 0 ? `(${count}) ${title}`.trim() : title;
});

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
  document.addEventListener(
    UPGRADE,
    () => {
      upgraded.set(true);
    },
    { once: true },
  );
}
