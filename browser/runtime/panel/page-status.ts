/* The page status, presented by the floating panel (floating-panel.js).
 *
 * The status says how the server answered the page's latest read (`reach`) and what the
 * reading it adopted says, in the words state/activity-words.js gives it (`statusEntryAtom`). It
 * paints the tab's icon in its tone and announces a change after the first status
 * reading. Provisional interface readiness gives a status without establishing that
 * announcement baseline; saved state or a failed read does.
 *
 * `PageStatus`, which the chrome draws on a live page (document-root.js), keeps what the
 * status has told the user in its Model and tells each change through a Command; it
 * draws the mark the tab's tone is read off, whose Mount loads the icon and paints the
 * tab.
 */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HttpClient,
  Mount,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { pageStatus, statusModel } from "../state/activity-words.js";
import { keeps } from "../lib/keeps.js";
import { runtimeAtoms, runtimeResource } from "../state/context.js";
import { type AtomRead } from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { agentAtom, reachAtom } from "../state/semantic-state.js";
import { upgradedAtom } from "../readings/presentation.js";
import { onListsAtom } from "../state/on-list-api.js";
import { Errors } from "../transport/errors.js";
import { ServerClient } from "../transport/server-client.js";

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

// Before any answer the status says nothing until upgrade has opened the page
// (`upgradedAtom`), and then that saved state is loading.
// The status with its words (`statusModel`), or null before there is one to say. It is
// derived where it is read, so a presentation of it says the same words in the same tone
// and follows the same inputs, including `upgraded` when the page opens, and the clock
// only as far as the ages it says.
function computeStatus(get: AtomRead) {
  const answer = get(reachAtom);
  if (answer.reach === "waiting" && !get(upgradedAtom)) return null;
  const status =
    answer.reach === "waiting"
      ? LOADING
      : pageStatus(get, get(runtimeAtoms.state), answer);
  return { status, model: statusModel(status, get(onListsAtom), get(agentAtom)) };
}
type StatusEntry = NonNullable<ReturnType<typeof computeStatus>>;
export const statusEntryAtom: Atom.Atom<StatusEntry | null> = Atom.make(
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
// does. The href is written only on change: an unchanged poll must not hand the browser
// its icon again every two seconds.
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
      ).pipe(Effect.forkScoped);
      return Component.noop;
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          (yield* ServerClient).reportPageError(error, "tab icon failed to load");
          return Component.noop;
        }),
      ),
    ),
);

// What the status has told the user: the page's kind, the work it said waits on them and
// the agent's tone, each as it last told them, or null before the first saved reading.
const Told = Schema.Struct({
  kind: Schema.NullOr(Schema.String),
  work: Schema.NullOr(Schema.String),
  tone: Schema.NullOr(Schema.String),
});
type Told = typeof Told.Type;

// What a reading of the status says that the status tells: its kind, the work it says
// waits on the user, its tone, its explanation and its summary.
const Reading = Schema.Struct({
  kind: Schema.String,
  work: Schema.NullOr(Schema.String),
  tone: Schema.String,
  explanation: Schema.String,
  summary: Schema.String,
});
type Reading = typeof Reading.Type;
const reading = ({ status, model }: StatusEntry): Reading => ({
  kind: status.kind,
  work: "actionableWork" in status ? (status.actionableWork ?? null) : null,
  tone: model.tone,
  explanation: model.explanation,
  summary: status.summary,
});

/** What one reading of the status tells: the error it holds, the words it announces and
 *  whether the leaf answers the agent picking up work. */
export class TellStatus extends Command.Service<TellStatus>()("PageStatus.tell", {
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
 *  it in its own face, and a change the user sends meanwhile holds its own error
 *  (host/delivery.js). The status announces a change of kind in its own words already. */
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

// What the status tells as it reads `current`, having told `told`. Announcements report
// the explanation when the page kind changes or current work begins waiting for user
// input or approval, not on every observed work step or poll.
function tell(told: Told, current: Reading | null) {
  const blocked =
    current && ["refused", "broken"].includes(current.kind) ? current.summary : null;
  // Interface readiness precedes the first saved reading. It gives a usable status, but
  // only a state or failed read establishes the announcement baseline.
  if (!current || current.kind === "loading")
    return { told, args: { blocked, announce: null, pickUp: false } };
  const { kind, work, tone } = current;
  const changed =
    told.kind !== null && (told.kind !== kind || (work !== null && work !== told.work));
  // The tone turning to working after the first reading is a moment the panel's leaf
  // answers (transport/notifications.js, `gesture`). A read that failed says nothing of the agent,
  // so the tone it shows is passed over: work the page reconnects to isn't picked up.
  const pickUp = told.tone !== null && tone === "working" && told.tone !== tone;
  return {
    told: { kind, work, tone: tone === "blocked" ? told.tone : tone },
    args: { blocked, announce: changed ? current.explanation : null, pickUp },
  };
}

const Entry = UiAtom.share(statusEntryAtom, { name: "PageStatus.entry" });
const Message = UiSchema.TaggedEnum({ Read: { reading: Schema.NullOr(Reading) } });
// Each reading of the status, the one standing as the view mounts first.
const readings = Subscription.make("PageStatus.readings", null, () =>
  Atom.toStream(statusEntryAtom).pipe(
    Stream.map((entry) => Message.Read({ reading: entry && reading(entry) })),
  ),
);
/** The page status, which the chrome draws on a live page (document-root.js): the mark
 *  the tab's tone is read off, which shows nothing, and what the status tells as it
 *  changes. */
export const PageStatus = Html.component({
  name: "PageStatus",
  model: Told,
  message: Message,
  reads: { entry: Entry },
}).make({
  init: () => ({ kind: null, work: null, tone: null }),
  update: {
    Read: ($, { reading }) => {
      const { told, args } = tell($.model, reading);
      return $.evolve(told).run(TellStatus.make(args));
    },
  },
  subscriptions: () => [readings],
  view: (h) => {
    const tone = h.reads.entry?.model.tone ?? "";
    return h.span
      .class("lf-dot")
      .attr("hidden", "")
      .attr("aria-hidden", "true")
      .attr("data-lf-tone", tone || undefined)
      .onMount(PaintTab({ tone }));
  },
});
