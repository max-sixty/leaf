/* The page status, drawn by the chrome (document-root.js, `PageStatus`) and read by the
 * floating panel's parts through `panelStatus`.
 *
 * The status says that the page failed to start (`startupFailedAtom`), or how the server
 * answered its latest read (`reach`) and what the reading it adopted says, in the words
 * state/activity-words.js gives it (`statusEntryAtom`). It paints the tab's icon in its
 * tone and announces each state that lasts, in the row's one line.
 *
 * `PageStatus`, which the chrome draws on a live page (document-root.js), keeps what the
 * status has told the user in its Model and tells each change through a Command; it
 * draws the mark the tab's tone is read off, whose Mount loads the icon and paints the
 * tab.
 */
import {
  Atom,
  Command,
  Effect,
  Equal,
  Html,
  HttpClient,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { pageStatus, statusModel } from "../state/activity-words.js";
import { keeps } from "../lib/keeps.js";
import { runtimeAtoms, runtimeResource } from "../state/context.js";
import { type AtomRead } from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { agentAtom, reachAtom, sendingAtom } from "../state/semantic-state.js";
import { startupFailedAtom } from "../readings/presentation.js";
import { workListsAtom } from "../state/work-list-api.js";
import { Errors } from "../transport/errors.js";
import { ServerClient } from "../transport/server-client.js";

// ---------- status ----------
// The status with its words (`statusModel`). It is derived where it is read, so a
// presentation of it says the same words in the same tone and follows the same inputs,
// and the clock only as far as the ages it says.
function computeStatus(get: AtomRead) {
  const answer = get(startupFailedAtom) ? { reach: "broken" as const } : get(reachAtom);
  const status = pageStatus(
    get,
    get(runtimeAtoms.state),
    answer,
    get(sendingAtom).length > 0,
  );
  return { status, model: statusModel(status, get(workListsAtom), get(agentAtom)) };
}
type StatusEntry = ReturnType<typeof computeStatus>;
export const statusEntryAtom: Atom.Atom<StatusEntry> = Atom.make(computeStatus).pipe(
  Atom.withEquality(Equal.equals),
);

// ---------- the tab's icon ----------
// The judgment's third seat. A user keeps a leaf in a tab for days and looks at six of
// them; the tab strip is the whole of what the browser shows about a page nobody has
// open, so the state that decides whether to go there belongs in it. The tone is taken
// off the Leaf icon's mark (`.lf-dot`, chrome.css) rather than mapped from kind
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
// Loads the icon once and paints the tab in the colour the mark it stands on wears for
// each tone the view draws on it. A tone drawn before the icon arrives is painted as it
// does. The href is written only on change: an unchanged reading must not hand the
// browser its icon again at each clock tick (host/state-feed.js, `TICK_MS`). It has the
// component read the status it mounted with.
const Message = UiSchema.TaggedEnum({ Read: {}, Stood: {} });
const PaintTab = Mount.make(
  "PageStatus.tab",
  { args: { tone: Schema.String } },
  (mark: HTMLElement, _first, changes) =>
    Effect.gen(function* () {
      const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
      const svg = yield* client
        .get(runtimeResource("/icon.svg"))
        .pipe(Effect.flatMap((response) => response.text));
      const icon = new DOMParser().parseFromString(
        svg,
        "image/svg+xml",
      ).documentElement;
      yield* Stream.runForEach(changes, () =>
        Effect.sync(() =>
          keeps(tabLink, "href", iconUrl(icon, getComputedStyle(mark).backgroundColor)),
        ),
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          (yield* ServerClient).reportPageError(error, "tab icon failed to load");
        }),
      ),
      Effect.forkScoped,
      Effect.as(Message.Read()),
    ),
);

// What the page's status stands at once it has stood long enough to be news, which most
// states on the way from a comment to its answer don't: the wait on the user it names, or
// else its kind.
const standingAtom = Atom.debounce(
  Atom.make((get) => {
    const { status } = get(statusEntryAtom);
    return ("actionableWork" in status && status.actionableWork) || status.kind;
  }),
  "2.5 seconds",
);

// The agent's tone, as the status last told it, or null before it has read one.
const Told = Schema.Struct({ tone: Schema.NullOr(Schema.String) });
type Told = typeof Told.Type;

/** What one reading of the status tells: the error it holds, the words it announces and
 *  whether the Leaf icon answers the agent picking up work. */
class TellStatus extends Command.Service<TellStatus>()("PageStatus.tell", {
  args: {
    blocked: Schema.NullOr(Schema.String),
    announce: Schema.NullOr(Schema.String),
    pickUp: Schema.Boolean,
  },
}) {}
/** The status's Command, which the document's root provides. A refused key, or a
 *  reading the page could not apply, is an error the user should see wherever they are
 *  (transport/errors.js), held while the status says it, since it asks the user to act.
 *  An unreachable server is not: the page reconnects on its own, so the status reports
 *  it in its own face, and a change the user sends meanwhile says when it goes. The
 *  status announces a change of kind in its own words already. */
export const tellStatusLayer = TellStatus.toLayer(
  Effect.gen(function* () {
    const hold = (yield* Errors).holdingError({ announce: false });
    const say = yield* Notifications;
    return ({ blocked, announce, pickUp }) =>
      Effect.sync(() => {
        hold(blocked);
        if (announce !== null) say.announce(announce);
        if (pickUp) say.gesture("pickup");
      });
  }),
);

// What the status tells as it reads `current`, having told `told`, saying `announce`.
function tell(told: Told, current: StatusEntry, announce: string | null) {
  const { status, model } = current;
  const blocked = ["refused", "broken"].includes(status.kind) ? status.summary : null;
  const { tone } = model;
  // The tone turning to working after the first reading is a moment the Leaf icon
  // answers (transport/notifications.js, `gesture`). A read that failed says nothing of the agent,
  // so the tone it shows is passed over: work the page reconnects to isn't picked up.
  const pickUp = told.tone !== null && tone === "working" && told.tone !== tone;
  return {
    told: { tone: tone === "blocked" ? told.tone : tone },
    args: { blocked, announce, pickUp },
  };
}

const Entry = UiAtom.share(statusEntryAtom, { name: "PageStatus.entry" });
const Standing = UiAtom.share(standingAtom, { name: "PageStatus.standing" });
/** The page status, which the chrome draws on a live page (document-root.js): the mark
 *  the tab's tone is read off, which shows nothing, and what the status tells as it
 *  changes from the one the chrome first drew. */
export const PageStatus = Html.component({
  name: "PageStatus",
  model: Told,
  message: Message,
  reads: {
    entry: { provider: Entry, onChange: () => Message.Read() },
    standing: { provider: Standing, onChange: () => Message.Stood() },
  },
}).make({
  init: () => ({ tone: null }),
  update: {
    Read: ($) => {
      const { told, args } = tell($.model, $.reads.entry, null);
      return $.evolve(told).run(TellStatus.make(args));
    },
    Stood: ($) => {
      const { entry } = $.reads;
      const { told, args } = tell($.model, entry, entry.model.summary);
      return $.evolve(told).run(TellStatus.make(args));
    },
  },
  view: (h) => {
    const tone = h.reads.entry.model.tone;
    return h.span
      .class("lf-dot")
      .attr("hidden", "")
      .attr("aria-hidden", "true")
      .attr("data-lf-tone", tone || undefined)
      .onMount(PaintTab({ tone }));
  },
});

/** The page's status as the panel says it. */
export const panelStatus = (get: AtomRead) => get(statusEntryAtom).model;
