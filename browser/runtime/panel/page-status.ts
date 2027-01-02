/* The page status, drawn by the chrome (document-root.js, `PageStatus`) and read by the
 * floating panel's parts through `panelStatus`.
 *
 * The status says that the page failed to start (`startupFailedAtom`), or how the server
 * answered its latest read (`reach`) and what the reading it adopted says, in the words
 * state/status-copy.js gives it (`statusEntryAtom`). It paints the tab's icon in its
 * tone and announces each state that lasts, in the row's one line.
 *
 * `PageStatus`, which the chrome draws on a live page (document-root.js), keeps what the
 * status has told the user in its Model and tells each change through a Command; it
 * draws the mark the tab's tone is read off, whose Mount paints the tab.
 */
import {
  Atom,
  Command,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { pageStatus, statusModel } from "../state/status-copy.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";
import { leafIconSvg } from "../shared/svg-shapes.js";
import { runtimeAtoms, runtimeResource } from "../state/context.js";
import { type AtomRead } from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { agentAtom, reachAtom, sendingAtom } from "../state/semantic-state.js";
import { startupFailedAtom } from "../readings/presentation.js";
import { workListsAtom } from "../state/work-list-api.js";
import { Errors } from "../transport/errors.js";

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
// off the icon's mark (`.lf-dot`, chrome.css) rather than mapped from kind
// to token again: one answer to what a tone looks like, so a project overriding --lf-ok
// overrides the tab with it. It is a read of the theme, not of the rendering.
const tabLink = Object.assign(document.createElement("link"), {
  rel: "icon",
  type: "image/svg+xml",
  href: runtimeResource("/icon.svg"),
});
tabLink.dataset.lfRuntime = "";
document.head.append(tabLink);
// Paints the tab in the color the mark it stands on wears for each tone the view draws on
// it. The href is written only on change: an unchanged reading must not hand the browser
// its icon again at each clock tick (host/state-feed.js, `TICK_MS`). It has the component
// read the status it mounted with.
const Message = UiSchema.TaggedEnum({ Read: {}, Stood: {} });
const PaintTab = Mount.make(
  "PageStatus.tab",
  { args: { tone: Schema.String } },
  (mark: HTMLElement, _first, changes) =>
    Stream.runForEach(changes, () =>
      Effect.sync(() => {
        const icon = leafIconSvg(getComputedStyle(mark).color);
        setAttrIfChanged(
          tabLink,
          "href",
          `data:image/svg+xml,${encodeURIComponent(icon)}`,
        );
      }),
    ).pipe(Effect.forkScoped, Effect.as(Message.Read())),
);

// What the page's status stands at once it has stood long enough to be news, which most
// states on the way from a comment to its answer don't: its kind, and the wait on the user
// it names.
const standingAtom = Atom.debounce(
  Atom.make((get) => {
    const { status } = get(statusEntryAtom);
    const waits = ("actionableWork" in status && status.actionableWork) || "";
    return `${status.kind} ${waits}`;
  }),
  "2.5 seconds",
);

// The agent's tone and the status's words, as the status last told them, or null before it
// has read any.
const Told = Schema.Struct({
  tone: Schema.NullOr(Schema.String),
  words: Schema.NullOr(Schema.String),
});
type Told = typeof Told.Type;

/** What one reading of the status tells: the error it holds, the words it announces and
 *  what the icon answers, the agent picking up work or going on to another step of it. */
class TellStatus extends Command.Service<TellStatus>()("PageStatus.tell", {
  args: {
    blocked: Schema.NullOr(Schema.String),
    announce: Schema.NullOr(Schema.String),
    moment: Schema.NullOr(Schema.Literals(["delivery", "step"])),
  },
}) {}
/** The status's Command, which the document's root provides. A refused key, or a
 *  reading the page could not apply, is an error the user should see wherever they are
 *  (transport/errors.js), held while the status says it, since it asks the user to act.
 *  An unreachable server is not: the page reconnects on its own, so the status reports
 *  it in its own face, and a change the user sends meanwhile says when it goes. */
export const tellStatusLayer = TellStatus.toLayer(
  Effect.gen(function* () {
    const hold = (yield* Errors).holdingError({ announce: false });
    const say = yield* Notifications;
    return ({ blocked, announce, moment }) =>
      Effect.sync(() => {
        hold(blocked);
        if (announce !== null) say.announce(announce);
        if (moment) say.gesture(moment);
      });
  }),
);

// What the status tells as it reads `current`, having told `told`, saying `announce`.
function tell(told: Told, current: StatusEntry, announce: string | null) {
  const { status, model } = current;
  const blocked = ["refused", "broken"].includes(status.kind) ? status.summary : null;
  const { tone } = model;
  // The tone turning to working after the first reading is a moment the icon
  // answers (transport/notifications.js, `gesture`). A read that failed says nothing of the agent,
  // so the tone it shows is passed over: work the page reconnects to isn't picked up.
  const pickUp = told.tone !== null && tone === "working" && told.tone !== tone;
  // Work under way moves the icon as each step of it starts, so a page where nothing new
  // happens draws nothing.
  const step =
    tone === "working" && told.words !== null && told.words !== model.summary;
  return {
    told: tone === "blocked" ? told : { tone, words: model.summary },
    args: {
      blocked,
      announce,
      moment: pickUp ? ("delivery" as const) : step ? ("step" as const) : null,
    },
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
  init: () => ({ tone: null, words: null }),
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
