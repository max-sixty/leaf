/* lf-still-broken: a project's open issues as one pile, and the way through it.
 *
 * The pile is a page of code seen from far off: each issue is a line, each word of its
 * title a stroke as wide as the word is long, oldest first, down the columns. A line
 * takes its colour from what happened when its code was run. Pointing opens a loupe on
 * the lines around the pointer. A press opens an issue, and a drag selects a run of them,
 * as in a text. The list and the case under the pile follow the filters.
 *
 * What the user settles is a verb's state, one for each issue, so Undo takes back one
 * decision at a time. A note or a few words being typed are this tab's (`Kept`) until the
 * field is left, which records them. `handover` holds the whole lot as it stood, so what
 * was handed over stays readable whatever is settled later.
 *
 * `../pile.js` works out everything that isn't drawing. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  itemMarks,
  defineWidget,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  RecordAction,
  UndoAction,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { ComposeThread, OpenThread, readThreads } from "/runtime/threads.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { nextFrame, sizeObserver } from "/runtime/lib/frame-pass.js";
import { focusDestination, scrollIntoView } from "/runtime/widget-api.js";
import {
  count,
  day,
  DOES,
  doesOf,
  evidenceBodyOf,
  evidenceOf,
  historyOf,
  layoutOf,
  shortMonth,
  notedOn,
  noteOf,
  offered,
  prepare,
  queueOf,
  shows,
  siteOf,
  STATES,
  strikePath,
  urlOf,
  VERDICTS,
  within,
  wordsPath,
} from "../pile.js";

const Spot = Schema.Struct({ x: Schema.Number, y: Schema.Number });
const Range = Schema.NullOr(Schema.Tuple([Schema.Number, Schema.Number]));
const Size = { width: Schema.Number, height: Schema.Number };

const Msg = UiSchema.TaggedEnum({
  Sized: Size,
  Pointed: { at: Schema.NullOr(Spot) },
  Pressed: { at: Spot, touch: Schema.Boolean },
  Dragged: { from: Spot, to: Spot },
  Showed: { show: Schema.String },
  Labelled: { label: Schema.String },
  Scoped: { scope: Schema.String },
  Sited: { site: Schema.String },
  Unranged: {},
  Sought: { find: Schema.String },
  TookBack: { n: Schema.Number },
  Went: { n: Schema.Number },
  Yeared: { from: Schema.Number, to: Schema.Number },
  Opened: { n: Schema.Number },
  OpenedThread: { thread: Schema.String },
  Commented: {},
  Stepped: { by: Schema.Number },
  Settled: { does: Schema.String },
  Typed: { n: Schema.Number, note: Schema.String },
  LeftNote: { n: Schema.Number },
  Worded: { n: Schema.Number, words: Schema.String },
  LeftWords: { n: Schema.Number },
  Reset: { n: Schema.Number },
  Reread: { n: Schema.Number, verdict: Schema.String },
  Handed: {},
  Travelled: { id: Schema.Number, key: Schema.String },
});

const Model = Schema.Struct({
  size: Schema.Struct(Size),
  aimed: Schema.NullOr(
    Schema.Struct({ index: Schema.Number, x: Schema.Number, y: Schema.Number }),
  ),
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

// ---- What the data and the record hold -----------------------------------------------

const prepared = new WeakMap();
const pileOf = (props) => {
  const value = props.runs?.value;
  if (!value) return null;
  let pile = prepared.get(value);
  if (!pile) prepared.set(value, (pile = prepare(value)));
  return pile;
};
const NONE = Object.freeze({});
const unitsOf = (props, verb) => props.state?.[verb]?.units ?? NONE;
const detailOf = (props, verb, n) => unitsOf(props, verb)[n]?.detail ?? null;
const available = (props, verb) =>
  !props.readonly && props.state?.[verb]?.available !== false;

const byWord = Object.fromEntries(
  Object.entries(VERDICTS).map(([key, { word }]) => [word, key]),
);
/** The verdict that stands on an issue: the user's, else the run's. */
const verdictIn = (props) => (issue) =>
  byWord[detailOf(props, "reread", issue.n)?.verdict] ?? issue.verdict;
/** What stands settled, by issue. A decision the verdict no longer offers doesn't stand:
 *  a corrected verdict takes back a close that rested on the old one. */
let decidedNow = {};
const decidedIn = (props) => {
  const pile = pileOf(props);
  const settle = unitsOf(props, "settle");
  const reread = unitsOf(props, "reread");
  if (
    decidedNow.pile !== pile ||
    decidedNow.settle !== settle ||
    decidedNow.reread !== reread
  ) {
    const decided = new Map();
    for (const [n, { detail }] of Object.entries(settle)) {
      const issue = pile?.byNumber.get(Number(n));
      const does = doesOf(detail?.decision);
      if (issue && does && offered(issue, verdictIn(props)(issue)).includes(does))
        decided.set(issue.n, does);
    }
    decidedNow = { pile, settle, reread, decided };
  }
  return decidedNow.decided;
};
const settledOn = (props, n) => decidedIn(props).get(n) ?? null;
/** The note as it stands: being typed, else as edited for this decision, else the first. */
const noteOn = (props, kept, pile, issue) => {
  const verdict = verdictIn(props)(issue);
  const edit = detailOf(props, "edit", issue.n);
  const edited =
    edit?.goes_with === DOES[notedOn(issue, verdict)]?.label ? edit?.note : null;
  return kept.notes[issue.n] ?? edited ?? noteOf(pile, { ...issue, verdict });
};
/** The whole comment, as it would be posted. */
const postOn = (props, kept, pile, issue) =>
  `${noteOn(props, kept, pile, issue)}\n\n${evidenceOf(pile, issue)}`;
const wordsOn = (props, kept, n) =>
  kept.words[n] ?? detailOf(props, "settle", n)?.words ?? "";

const EMPTY_THREADS = Object.freeze({
  commentable: false,
  byIssue: new Map(),
  discussed: new Set(),
  attention: new Set(),
  signature: "",
});
const EMPTY_THREADS_ATOM = Atom.make(EMPTY_THREADS);

const firstLine = (text) =>
  (text ?? "")
    .split(/\n+/)
    .find((line) => line.trim())
    ?.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]/g, "")
    .trim() ?? "";

/** Open Leaf threads anchored to issues in this widget, read live from Leaf. */
const PileThreads = UiAtom.family(
  Atom.family((regionId) => {
    if (!regionId) return EMPTY_THREADS_ATOM;
    return Atom.make((get) => {
      const scoped = readThreads(get, regionId);
      const commentable = Boolean(scoped.commentable);
      const byIssue = new Map();
      const discussed = new Set();
      const attention = new Set();
      const parts = [commentable ? "1" : "0"];
      for (const thread of scoped.threads) {
        const anchor = thread.anchor;
        if (anchor?.element !== regionId || !anchor.item || thread.resolved) continue;
        const n = Number(anchor.item);
        if (!Number.isFinite(n)) continue;
        const msgs = (thread.msgs ?? []).filter((m) => m.text);
        const firstUser = msgs.find((m) => m.author === "user")?.text ?? "";
        const lastAgentMsg = msgs.findLast((m) => m.author === "agent");
        const entry = {
          id: thread.id,
          title: thread.title ?? "",
          firstUser,
          agentName: lastAgentMsg?.agent ?? "",
          agentLine: firstLine(lastAgentMsg?.text),
          count: msgs.length,
          unread: Boolean(thread.unread?.length),
          awaitingUser: thread.leading?.next_actor === "user",
        };
        const list = byIssue.get(n);
        if (list) list.push(entry);
        else byIssue.set(n, [entry]);
        discussed.add(n);
        if (entry.unread || entry.awaitingUser) attention.add(n);
        parts.push(
          `${n}:${entry.id}:${entry.title}:${entry.count}:${entry.unread ? 1 : 0}:${entry.awaitingUser ? 1 : 0}:${entry.firstUser.slice(0, 80)}:${entry.agentLine.slice(0, 80)}`,
        );
      }
      return Object.freeze({
        commentable,
        byIssue,
        discussed,
        attention,
        signature: parts.join("|"),
      });
    }).pipe(Atom.withEquality((a, b) => a.signature === b.signature));
  }),
  { name: "StillBroken.threads" },
);

// The last queue, which an update and the view after it share.
let held = {};
const queueIn = (props, kept, discussed = null) => {
  const pile = pileOf(props);
  const { show, label, scope, range, site, find } = kept;
  const reread = unitsOf(props, "reread");
  const settled = scope === "unsettled" ? decidedIn(props) : null;
  const sig = discussed ? [...discussed].join(",") : "";
  if (
    held.pile !== pile ||
    held.show !== show ||
    held.label !== label ||
    held.scope !== scope ||
    held.range !== range ||
    held.site !== site ||
    held.find !== find ||
    held.reread !== reread ||
    held.settled !== settled ||
    held.sig !== sig
  )
    held = {
      pile,
      show,
      label,
      scope,
      range,
      site,
      find,
      reread,
      settled,
      sig,
      queue: queueOf(pile, verdictIn(props), kept, discussed, settled),
    };
  return held.queue;
};
/** The issue the case shows: the one opened, else the first the filters pass. */
const openIn = (props, kept, discussed = null) =>
  pileOf(props).byNumber.get(kept.at) ??
  queueIn(props, kept, discussed).issues[0] ??
  null;
let laid = {};
const layoutIn = (pile, size) => {
  if (laid.pile !== pile || laid.size !== size)
    laid = { pile, size, layout: layoutOf(pile.issues, size) };
  return laid.layout;
};

const PARTS = {
  close: "close",
  tell: "comment",
  ask: "comment",
  test: "failing_tests",
  again: "look_again",
  keep: "keep_open",
};
const LOT = [...new Set(Object.values(PARTS)), "corrected"];

/** Everything settled, as `handover` takes it. */
function lotOf(props, kept, pile) {
  const lot = Object.fromEntries(LOT.map((part) => [part, []]));
  const decided = decidedIn(props);
  for (const issue of pile.issues) {
    const { n, title } = issue;
    const does = decided.get(n);
    const words = wordsOn(props, kept, n).trim();
    const own = detailOf(props, "reread", n)?.verdict;
    if (does)
      lot[PARTS[does]].push({
        issue: String(n),
        title,
        ...(words && { words }),
        ...(does === notedOn(issue, verdictIn(props)(issue)) && {
          note: postOn(props, kept, pile, issue),
        }),
      });
    if (own && own !== VERDICTS[issue.verdict].word)
      lot.corrected.push({ issue: String(n), title, verdict: own });
  }
  return lot;
}
const settledIn = (lot) =>
  LOT.reduce((sum, part) => sum + (part === "corrected" ? 0 : lot[part].length), 0);
const SAID = {
  close: "to close",
  comment: "to post a note on",
  failing_tests: "to write a failing test for",
  look_again: "to look at again",
  keep_open: "to keep open",
};
const sumOf = (lot) =>
  Object.entries(SAID)
    .filter(([part]) => lot[part]?.length)
    .map(([part, words]) => `${lot[part].length} ${words}`)
    .join(", ");
/** Each issue in a lot, with what was decided and a mark that changes with any of it. A
 *  handover carries this for all that stands, so the next one can hold only what differs. */
function ledgerOf(lot) {
  const ledger = new Map();
  for (const part of LOT)
    for (const item of lot[part]) {
      const before = ledger.get(item.issue);
      const text = `${before?.mark ?? ""}${part}${JSON.stringify(item)}`;
      let mark = 5381;
      for (let at = 0; at < text.length; at += 1)
        mark = (mark * 33 + text.charCodeAt(at)) >>> 0;
      ledger.set(item.issue, {
        issue: item.issue,
        was: before?.was ?? SAID[part] ?? "a verdict you changed",
        mark: mark.toString(36),
      });
    }
  return ledger;
}
/** What differs from the last handover: a lot of only those, and what it takes back. */
function changesSince(sent, lot) {
  const now = ledgerOf(lot);
  const was = new Map((sent?.handed_over ?? []).map((each) => [each.issue, each]));
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter(
    (n) => was.get(n)?.mark !== now.get(n)?.mark,
  );
  const differs = new Set(changed);
  return {
    changed,
    lot: Object.fromEntries(
      LOT.map((part) => [
        part,
        lot[part]
          .filter(({ issue }) => differs.has(issue))
          .map((item) =>
            was.has(item.issue) ? { ...item, was: was.get(item.issue).was } : item,
          ),
      ]),
    ),
    back: changed
      .filter((n) => !now.has(n))
      .map((n) => ({ issue: n, was: was.get(n).was })),
    standing: [...now.values()],
  };
}

// ---- The pointer on the pile ---------------------------------------------------------

const noSelection = (event) => event.preventDefault();

/* A press opens the line under it and a drag selects a run of lines. A finger that moves
 * up or down scrolls the page instead, and the browser cancels the drag. */
const Pile = Mount.makeStream("lf-still-broken/Pile", {}, (host) =>
  listenEvents((send, signal) => {
    let drag = null;
    const on = (type, act) => host.addEventListener(type, act, { signal });
    const spot = (event) => {
      const box = host.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    on("selectstart", noSelection);
    const sizes = sizeObserver(([{ contentRect }]) =>
      send(
        Msg.Sized({
          width: Math.round(contentRect.width),
          height: Math.round(contentRect.height),
        }),
      ),
    );
    sizes.observe(host);
    // The keys work from the start: the pile takes the focus that nothing else has.
    nextFrame(() => {
      frameCode();
      const row = document.querySelector("lf-still-broken .row[aria-current]");
      const list = row?.closest(".list");
      if (list && row) {
        const box = row.getBoundingClientRect();
        const frame = inWindow(list);
        if (box.top < frame.top + 24)
          list.scrollBy({ top: box.top - frame.top - 60, behavior: "instant" });
        else if (box.bottom > frame.bottom - 24)
          list.scrollBy({ top: box.bottom - frame.bottom + 60, behavior: "instant" });
      }
      if (
        document.activeElement === document.body &&
        matchMedia("(pointer: fine)").matches
      )
        focusDestination(host.closest("lf-still-broken"), "return");
    });
    on("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest(".year")) return;
      drag = { from: spot(event), moved: false };
      if (event.pointerType === "touch") send(Msg.Pointed({ at: drag.from }));
    });
    on("pointermove", (event) => {
      const at = spot(event);
      if (!drag && event.target.closest(".year"))
        return send(Msg.Pointed({ at: null }));
      if (
        drag &&
        !drag.moved &&
        Math.hypot(at.x - drag.from.x, at.y - drag.from.y) > 5
      ) {
        drag.moved = true;
        host.setPointerCapture(event.pointerId);
      }
      if (drag?.moved) {
        send(Msg.Pointed({ at: null }));
        send(Msg.Dragged({ from: drag.from, to: at }));
      } else if (event.pointerType !== "touch" || drag) send(Msg.Pointed({ at }));
    });
    on("pointerup", (event) => {
      if (drag && !drag.moved)
        send(Msg.Pressed({ at: drag.from, touch: event.pointerType === "touch" }));
      drag = null;
      if (event.pointerType === "touch") send(Msg.Pointed({ at: null }));
    });
    on("pointercancel", () => {
      drag = null;
      send(Msg.Pointed({ at: null }));
    });
    on("pointerleave", () => send(Msg.Pointed({ at: null })));
    // Leaving a field, by Escape or by Enter in the few words, leaves the keys working. So
    // does a press on a button that then goes, which Firefox tells by no `focusout`.
    const page = host.closest("lf-still-broken");
    for (const type of ["focusout", "click"])
      page.addEventListener(
        type,
        () =>
          nextFrame(() => {
            if (document.activeElement === document.body)
              focusDestination(page, "return");
          }),
        { signal },
      );
    page.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" && event.target.matches(".words, .find"))
          event.target.blur();
      },
      { signal },
    );
    // So does choosing from a menu with the pointer. By keyboard the menu keeps the focus.
    page.addEventListener(
      "change",
      ({ target }) => {
        if (target.matches("select") && !target.matches(":focus-visible"))
          target.blur();
      },
      { signal },
    );
    return () => sizes.disconnect();
  }),
);

const BAR = 60;
/** The part of a box above the bar at the window's foot. */
const inWindow = (node) => {
  const { top, bottom } = node.getBoundingClientRect();
  return { top: Math.max(0, top), bottom: Math.min(bottom, innerHeight - BAR) };
};
/** Long code opens at the line that matters. */
function frameCode() {
  const code = document.querySelector("lf-still-broken .code");
  const line = code?.querySelector(".at");
  if (!line || code.scrollHeight <= code.clientHeight) return;
  // A pane shorter than the window is framed whole, wherever it stands on the page.
  const { top, bottom } =
    code.clientHeight < innerHeight / 2 ? code.getBoundingClientRect() : inWindow(code);
  const at = line.getBoundingClientRect().top;
  if (at <= bottom - 40) return;
  const room = code.scrollHeight - code.clientHeight - code.scrollTop;
  // A third of the way down, or as far as the code goes, but always in sight.
  const want = Math.max(
    Math.min(at - top - (bottom - top) / 3, room),
    at - bottom + 64,
  );
  // A whole line stands at the top.
  const first = [...code.querySelectorAll("li")].find(
    (each) => each.getBoundingClientRect().top >= top + want - 1,
  );
  const by = first.getBoundingClientRect().top - top;
  if (by > room) code.style.paddingBottom = `${Math.ceil(by - room) + 16}px`;
  code.scrollBy({ top: by, behavior: "instant" });
}

/** Bring an issue's row into the list's window, and the case back to its start. */
const ShowRow = Command.make(
  "lf-still-broken/ShowRow",
  { args: { n: Schema.Number } },
  ({ n }) =>
    Effect.sync(() => {
      nextFrame(() => {
        const row = document.querySelector(`lf-still-broken [data-row="${n}"]`);
        const list = row?.closest(".list");
        if (row && document.activeElement?.matches("body, .row, .site"))
          focusDestination(row, "step");
        // The case is read down the page. A new one starts where the last one started.
        const bench = document.querySelector("lf-still-broken .bench");
        if (bench?.getBoundingClientRect().top < 0)
          scrollIntoView(bench, { block: "start" });
        if (list) {
          const box = row.getBoundingClientRect();
          const frame = inWindow(list);
          if (box.top < frame.top + 24)
            list.scrollBy({ top: box.top - frame.top - 60, behavior: "instant" });
          else if (box.bottom > frame.bottom - 24)
            list.scrollBy({ top: box.bottom - frame.bottom + 60, behavior: "instant" });
        }
        frameCode();
      });
      return Component.noop;
    }),
);

/** From the settled list back up to the case. */
const ShowCase = Command.make(
  "lf-still-broken/ShowCase",
  { args: { n: Schema.Number } },
  () =>
    Effect.sync(() => {
      nextFrame(() =>
        scrollIntoView(document.querySelector("lf-still-broken .bench"), {
          block: "start",
        }),
      );
      return Component.noop;
    }),
);

// ---- The widget ----------------------------------------------------------------------

const STILL_BROKEN_KEPT = {
  filters: Kept.atom({
    key: "filters",
    schema: Schema.UndefinedOr(
      Schema.Struct({
        show: Schema.String,
        label: Schema.String,
        scope: Schema.String,
        site: Schema.String,
        find: Schema.String,
        range: Range,
      }),
    ),
    defaultValue: () => undefined,
  }),
  at: Kept.atom({
    key: "at",
    schema: Schema.UndefinedOr(Schema.NullOr(Schema.Number)),
    defaultValue: () => undefined,
  }),
  notes: Kept.atom({
    key: "notes",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
  words: Kept.atom({
    key: "words",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
};

const keep = ($, name, value) => STILL_BROKEN_KEPT[name].set($.props, value);

function keptOf(props, reads) {
  const filters = reads.filters ?? {};
  const open = Number(props.attrs?.open) || null;
  const at = typeof reads.at === "number" ? reads.at : open;
  const openVerdict = open ? pileOf(props)?.byNumber.get(open)?.verdict : null;
  const show = [...STATES, "all", "new"].includes(filters.show)
    ? filters.show
    : openVerdict && STATES.includes(openVerdict)
      ? openVerdict
      : "g";
  return {
    show,
    label: typeof filters.label === "string" ? filters.label : "",
    scope: typeof filters.scope === "string" ? filters.scope : "",
    site: typeof filters.site === "string" ? filters.site : "",
    find: typeof filters.find === "string" ? filters.find : "",
    range: Array.isArray(filters.range) ? filters.range : null,
    at,
    notes: reads.notes,
    words: reads.words,
  };
}

// `next` is what the update has worked out so far: it holds no props, which `$` has.
const opened = ($, n, next = $) => next.run(keep($, "at", n), ShowRow.make({ n }));

/** New filters, and the first issue they pass where the one open doesn't. Words that name
 *  nothing under the tab that is open go to the first tab where they name something. */
function filtered($, change) {
  const state = { ...keptOf($.props, $.reads), ...change };
  const discussed = $.reads.threads.discussed;
  if (change.find || change.scope === "discussed") {
    const verdictOf = verdictIn($.props);
    const pile = pileOf($.props);
    const settled = state.scope === "unsettled" ? decidedIn($.props) : null;
    const near = within(pile, state, discussed, settled);
    if (!near.some(shows(pile, verdictOf, state.show)))
      state.show =
        STATES.find((key) => near.some(shows(pile, verdictOf, key))) ?? state.show;
  }
  const next = $.run(
    keep($, "filters", {
      show: state.show,
      label: state.label,
      scope: state.scope,
      site: state.site,
      find: state.find,
      range: state.range,
    }),
  );
  const { issues } = queueIn($.props, state, discussed);
  if (!issues.length || issues.some(({ n }) => n === state.at)) return next;
  const first = issues.find(({ n }) => !settledOn($.props, n)) ?? issues[0];
  return opened($, first.n, next);
}

/** The list an issue stands in when the filters leave it out. */
const alone = ($, issue) =>
  filtered($, {
    show: verdictIn($.props)(issue),
    label: "",
    scope: "",
    site: "",
    find: "",
    range: null,
    at: issue.n,
  });

const record = (verb, detail, says) =>
  RecordAction.make({ verb, detail, ...(says && { summary: says }) }).pipe(
    Command.asNoop,
  );

const Widget = Html.component({
  name: "lf-still-broken",
  props: Schema.Struct({
    ...widgetProps,
    runs: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    filters: { provider: STILL_BROKEN_KEPT.filters, select: (_model, props) => props },
    at: { provider: STILL_BROKEN_KEPT.at, select: (_model, props) => props },
    notes: { provider: STILL_BROKEN_KEPT.notes, select: (_model, props) => props },
    words: { provider: STILL_BROKEN_KEPT.words, select: (_model, props) => props },
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
    threads: {
      provider: PileThreads,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: () => ({
    size: { width: 0, height: 0 },
    aimed: null,
    shown: null,
  }),
  update: {
    Sized: ($, size) => $.evolve({ size: () => size }),
    Pointed: ($, { at }) => {
      const pile = pileOf($.props);
      const layout = pile && layoutIn(pile, $.model.size);
      const index = at && layout ? layout.near(at.x, at.y) : null;
      if (index === null) return $.model.aimed ? $.evolve({ aimed: () => null }) : $;
      return $.evolve({ aimed: () => ({ index, x: at.x, y: at.y }) });
    },
    Pressed: ($, { at, touch }) => {
      const pile = pileOf($.props);
      const layout = layoutIn(pile, $.model.size);
      if (!layout) return $;
      const kept = keptOf($.props, $.reads);
      const discussed = $.reads.threads.discussed;
      const wanted = touch
        ? new Set(queueIn($.props, kept, discussed).issues.map(({ index }) => index))
        : null;
      const index = layout.near(at.x, at.y, wanted);
      if (index === null) return $;
      const issue = pile.issues[index];
      const inside = queueIn($.props, kept, discussed).issues.includes(issue);
      if (inside) return opened($, issue.n);
      // A line the filters leave out brings its own list with it.
      return opened($, issue.n, alone($, issue));
    },
    Dragged: ($, { from, to }) => {
      const layout = layoutIn(pileOf($.props), $.model.size);
      if (!layout) return $;
      const a = layout.near(from.x, from.y);
      const b = layout.near(to.x, to.y);
      if (a === null || b === null) return $;
      const range = [Math.min(a, b), Math.max(a, b)];
      const now = keptOf($.props, $.reads).range;
      if (now && now[0] === range[0] && now[1] === range[1]) return $;
      return filtered($, { range, site: "" });
    },
    Showed: ($, { show }) => filtered($, { show, site: "" }),
    Labelled: ($, { label }) => filtered($, { label, site: "" }),
    Scoped: ($, { scope }) => filtered($, { scope, site: "" }),
    Sited: ($, { site }) =>
      filtered($, { site: keptOf($.props, $.reads).site === site ? "" : site }),
    Yeared: ($, { from, to }) => {
      const now = keptOf($.props, $.reads).range;
      const same = now && now[0] === from && now[1] === to;
      return filtered($, { range: same ? null : [from, to], site: "" });
    },
    Sought: ($, { find }) => filtered($, { find, site: "" }),
    Went: ($, { n }) => {
      const issue = pileOf($.props).byNumber.get(n);
      const inside = queueIn(
        $.props,
        keptOf($.props, $.reads),
        $.reads.threads.discussed,
      ).issues.includes(issue);
      return opened($, n, inside ? $ : alone($, issue)).run(ShowCase.make({ n }));
    },
    TookBack: ($, { n }) =>
      $.run(UndoAction.make({ verb: "settle", unit: String(n) }).pipe(Command.asNoop)),
    Unranged: ($) => filtered($, { range: null }),
    Opened: ($, { n }) => {
      const issue = pileOf($.props)?.byNumber.get(n);
      if (!issue) return $;
      return opened(
        $,
        n,
        queueIn(
          $.props,
          keptOf($.props, $.reads),
          $.reads.threads.discussed,
        ).issues.includes(issue)
          ? $
          : alone($, issue),
      );
    },
    OpenedThread: ($, { thread }) => $.run(OpenThread.make({ thread })),
    Commented: ($) => {
      const pile = pileOf($.props);
      const issue =
        pile && openIn($.props, keptOf($.props, $.reads), $.reads.threads.discussed);
      if (!issue || !$.reads.threads.commentable) return $;
      return $.run(ComposeThread.make({ item: String(issue.n) }));
    },
    Stepped: ($, { by }) => {
      const kept = keptOf($.props, $.reads);
      const { issues } = queueIn($.props, kept, $.reads.threads.discussed);
      if (!issues.length) return $;
      const at = kept.at ?? issues[0].n;
      const now = issues.findIndex(({ n }) => n === at);
      const to = now < 0 ? 0 : Math.min(issues.length - 1, Math.max(0, now + by));
      return to === now ? $ : opened($, issues[to].n);
    },
    Settled: ($, { does }) => {
      const { props } = $;
      const pile = pileOf(props);
      const kept = keptOf(props, $.reads);
      const discussed = $.reads.threads.discussed;
      const issue = pile && openIn(props, kept, discussed);
      if (
        !issue ||
        !available(props, "settle") ||
        !offeredOn(props, issue).includes(does)
      )
        return $;
      const unit = String(issue.n);
      if (settledOn(props, issue.n) === does)
        return $.run(UndoAction.make({ verb: "settle", unit }).pipe(Command.asNoop));
      const words = wordsOn(props, kept, issue.n).trim();
      const next = $.run(
        record(
          "settle",
          {
            issue: unit,
            title: issue.title,
            decision: DOES[does].label,
            ...(does === notedOn(issue, verdictIn(props)(issue)) && {
              note: postOn(props, kept, pile, issue),
            }),
            ...(words && { words }),
          },
          `#${unit}: ${DOES[does].label.toLowerCase()}`,
        ),
      );
      // On to the next that is still to settle, after this one or else before it.
      const { issues } = queueIn(props, kept, discussed);
      const now = issues.indexOf(issue);
      const left = [
        ...issues.slice(now + 1),
        ...issues.slice(0, Math.max(0, now)),
      ].find(({ n }) => n !== issue.n && !settledOn(props, n));
      return left ? opened($, left.n, next) : next;
    },
    Typed: ($, { n, note }) =>
      $.run(keep($, "notes", { ...$.reads.notes, [n]: note })),
    LeftNote: ($, { n }) => {
      const { [n]: note, ...notes } = $.reads.notes;
      if (note === undefined) return $;
      const pile = pileOf($.props);
      const issue = pile.byNumber.get(n);
      const was = noteOn($.props, { notes }, pile, issue);
      const next = $.run(keep($, "notes", notes));
      if (note === was) return next;
      const goes = notedOn(issue, verdictIn($.props)(issue));
      const sent = next.run(
        record("edit", { issue: String(n), goes_with: DOES[goes].label, note }),
      );
      const settled = detailOf($.props, "settle", n);
      return settledOn($.props, n) === goes
        ? sent.run(
            record("settle", {
              ...settled,
              note: `${note}\n\n${evidenceOf(pile, issue)}`,
            }),
          )
        : sent;
    },
    Reset: ($, { n }) => {
      const { [n]: _, ...notes } = $.reads.notes;
      const next = $.run(keep($, "notes", notes));
      const pile = pileOf($.props);
      const issue = pile.byNumber.get(n);
      return detailOf($.props, "edit", n)
        ? next.run(
            record("edit", {
              issue: String(n),
              goes_with: DOES[notedOn(issue, verdictIn($.props)(issue))].label,
              note: noteOf(pile, { ...issue, verdict: verdictIn($.props)(issue) }),
            }),
          )
        : next;
    },
    Worded: ($, { n, words: value }) =>
      $.run(keep($, "words", { ...$.reads.words, [n]: value })),
    // Words written after the decision join it; before it, they wait for the press.
    LeftWords: ($, { n }) => {
      const typed = $.reads.words[n];
      const settled = detailOf($.props, "settle", n);
      if (
        typed === undefined ||
        !settledOn($.props, n) ||
        (settled.words ?? "") === typed.trim()
      )
        return $;
      const { words: _, ...rest } = settled;
      return $.run(
        record("settle", { ...rest, ...(typed.trim() && { words: typed.trim() }) }),
      );
    },
    Reread: ($, { n, verdict }) => {
      const issue = pileOf($.props).byNumber.get(n);
      if (!available($.props, "reread") || verdictIn($.props)(issue) === verdict)
        return $;
      const next = $.run(
        record(
          "reread",
          {
            issue: String(n),
            title: issue.title,
            was: VERDICTS[issue.verdict].word,
            verdict: VERDICTS[verdict].word,
          },
          `#${n}: ${VERDICTS[verdict].word.toLowerCase()}`,
        ),
      );
      return next;
    },
    Handed: ($) => {
      const { props } = $;
      const pile = pileOf(props);
      const lot = lotOf(props, keptOf(props, $.reads), pile);
      const sent = sentOf(props);
      const since = changesSince(sent, lot);
      if (!since.changed.length || (!sent && !settledIn(lot))) return $;
      if (!available(props, "handover")) return $;
      const many = settledIn(since.lot);
      const before = since.standing.length - (since.changed.length - since.back.length);
      return $.run(
        record(
          "handover",
          {
            summary: [
              many &&
                `${count(many, "Xarray issue")} ${sent ? "new or changed" : "settled"}: ${sumOf(since.lot)}.`,
              ...since.back.map(
                ({ issue, was }) => `#${issue} is taken back, and was ${was}.`,
              ),
              before > 0 &&
                `${count(before, "issue")} handed over earlier ${before === 1 ? "stands" : "stand"} as before.`,
            ]
              .filter(Boolean)
              .join(" "),
            at: new Date().toISOString(),
            ...since.lot,
            ...(since.back.length && { taken_back: since.back }),
            handed_over: since.standing,
          },
          `Handed over ${since.changed.length}`,
        ),
      );
    },
    Travelled: ($, { id, key }) => {
      const pile = pileOf($.props);
      const issue = pile?.byNumber.get(Number(key));
      if (!issue) return $.evolve({ shown: () => ({ id, at: null }) });
      const inside = queueIn(
        $.props,
        keptOf($.props, $.reads),
        $.reads.threads.discussed,
      ).issues.includes(issue);
      const next = inside ? $ : alone($, issue);
      return opened($, issue.n, next).evolve({ shown: () => ({ id, at: key }) });
    },
  },
  view: (h, model) => {
    const { props } = h;
    const pile = pileOf(props);
    if (!pile)
      return drawRoot(h, (root) =>
        root.children((props.children ?? []).map((child) => drawSource(h, child))),
      );
    const kept = keptOf(props, h.reads);
    const threads = h.reads.threads;
    const verdictOf = verdictIn(props);
    const queue = queueIn(props, kept, threads.discussed);
    const issue = openIn(props, kept, threads.discussed);
    const does = issue ? offeredOn(props, issue) : [];
    const rows = [
      {
        id: "pile.next",
        title: "Next in the list",
        keys: ["ArrowRight", "ArrowDown"],
        repeat: true,
        message: Msg.Stepped({ by: 1 }),
      },
      {
        id: "pile.previous",
        title: "Previous in the list",
        keys: ["ArrowLeft", "ArrowUp"],
        repeat: true,
        message: Msg.Stepped({ by: -1 }),
      },
      {
        id: "pile.comment",
        title: "Comment on this issue",
        keys: ["c"],
        when: Boolean(issue && threads.commentable),
        message: Msg.Commented(),
      },
      ...Object.entries(DOES).map(([each, { key, label }]) => ({
        id: `pile.${each}`,
        title: label,
        keys: [key],
        when: does.includes(each) && available(props, "settle"),
        message: Msg.Settled({ does: each }),
      })),
    ];
    const lot = lotOf(props, kept, pile);
    // A press on plain text leaves the focus in the page, where the keys still work.
    return drawRoot(h, (root) =>
      root.attr("tabindex", "-1").children(
        withKeys(h, { title: "Going through the issues", rows, at: "host" }, (keys) => [
          top(h, kept, pile, verdictOf, threads),
          field(h, model, kept, pile, queue, issue, verdictOf, threads.discussed),
          h.section
            .key("case")
            .class("bench")
            .children(
              list(h, kept, queue, issue, pile, threads),
              issue && queue.issues.length
                ? theCase(h, kept, pile, issue, verdictOf(issue), queue, keys, threads)
                : h.p
                    .key("none")
                    .class("none")
                    .children(
                      pile.issues.length
                        ? "No issue matches all of these."
                        : "No open issues.",
                    ),
            ),
          foot(h, props, pile, lot),
          bar(h, props, lot),
        ]),
      ),
    );
  },
});

const offeredOn = (props, issue) => offered(issue, verdictIn(props)(issue));

// ---- Above the pile ------------------------------------------------------------------

const SCOPES = [
  ["", "all issues"],
  ["unsettled", "unsettled"],
  ["low", "0–2 comments"],
  ["mid", "3–4 comments"],
  ["many", "5+ comments"],
  ["clean", "no warnings"],
  ["warns", "with warnings"],
  ["discussed", "discussed here"],
];

function envSummary(pile) {
  const byName = new Map(pile.beside.map(([name, ver]) => [name.toLowerCase(), ver]));
  const checks = (pile.floors ?? []).map(([name, floor]) => {
    const latest = byName.get(name.toLowerCase());
    return latest ? `${name} ${floor} & ${latest}` : `${name} ${floor}`;
  });
  return [
    `v${pile.version}`,
    ...(checks.length ? [checks.join(", ")] : []),
    "first post only",
  ].join(" · ");
}

function top(h, kept, pile, verdictOf, threads) {
  const many = { g: 0, d: 0, s: 0, u: 0, n: 0 };
  for (const issue of pile.issues) many[verdictOf(issue)] += 1;
  // The tabs count what they would list; the heading keeps the whole pile's count.
  const settled = kept.scope === "unsettled" ? decidedIn(h.props) : null;
  const near = within(pile, kept, threads.discussed, settled);
  const under = (key) => near.filter(shows(pile, verdictOf, key)).length;
  const hasNews = (key) =>
    pile.issues.some(
      (issue) => threads.attention.has(issue.n) && shows(pile, verdictOf, key)(issue),
    );
  const total = pile.issues.length;
  const tab = (key, number, words, most) =>
    h.button
      .key(key)
      .class(`tab is-${key}`)
      .attr("type", "button")
      .attr("aria-pressed", String(kept.show === key))
      .on("click", Msg.Showed({ show: key }))
      .children(
        // Room for the whole pile's count, so a filter moves no tab.
        h.b
          .style({ "min-width": `${String(most).length}ch` })
          .children(number.toLocaleString("en-US")),
        ` ${words}`,
        hasNews(key)
          ? h.span.class("tab-dot").attr("aria-label", "has unread reply or question")
          : null,
      );
  const { since } = pile;
  const { range } = kept;
  return h.header
    .key("top")
    .class("top")
    .children(
      h.div
        .class("lead")
        .children(
          h.h1.children(
            h.span.class("is-g").children(String(many.g)),
            ` of Xarray’s ${total.toLocaleString("en-US")} open issues no longer happen`,
          ),
          h.p.children(envSummary(pile)),
        ),
      h.div
        .class("tabs")
        .attr("role", "group")
        .attr("aria-label", "Show")
        .children(
          STATES.map((key) =>
            tab(
              key,
              under(key),
              key === "n" ? "not run" : VERDICTS[key].many,
              many[key],
            ),
          ),
          since
            ? tab(
                "new",
                under("new"),
                `changed since v${since.version}`,
                Object.keys(since.changed).length,
              )
            : null,
        ),
      range
        ? h.button
            .key("unrange")
            .class("unrange")
            .attr("type", "button")
            .on("click", Msg.Unranged())
            .children(
              `${spanOf(pile, range)} `,
              h.span.attr("aria-hidden", "true").children("×"),
              h.span.class("sr").children(", show the whole pile"),
            )
        : null,
      h.div
        .key("pick")
        .class("pick")
        .children(
          h.input
            .class("find")
            .attr("type", "text")
            .attr("name", "pile-find")
            .attr("aria-label", "Issue number, or words in its title")
            .attr("placeholder", "number or words")
            .attr("autocomplete", "off")
            .attr("spellcheck", "false")
            .value(kept.find)
            .on("input", ({ value }) => Msg.Sought({ find: value })),
          h.select
            .attr("name", "pile-scope")
            .attr("aria-label", "Filter")
            .value(kept.scope)
            .on("change", ({ value }) => Msg.Scoped({ scope: value }))
            .children(
              SCOPES.map(([value, label]) =>
                h.option
                  .key(value || "all")
                  .attr("value", value)
                  .children(label),
              ),
            ),
          h.select
            .attr("name", "pile-label")
            .attr("aria-label", "Label")
            .value(kept.label)
            .on("change", ({ value }) => Msg.Labelled({ label: value }))
            .children(
              h.option.attr("value", "").children("any label"),
              pile.labels.map((label) =>
                h.option.key(label).attr("value", label).children(label),
              ),
            ),
        ),
    );
}

/** A run of issues in words: a year where it is a whole one, else its months. */
function spanOf({ issues }, [from, to]) {
  const [a, b] = [issues[from].opened, issues[to].opened];
  const year = a.slice(0, 4);
  const whole =
    b.startsWith(year) &&
    !issues[from - 1]?.opened.startsWith(year) &&
    !issues[to + 1]?.opened.startsWith(year);
  const when = whole
    ? `all of ${year}`
    : shortMonth(a) === shortMonth(b)
      ? shortMonth(a)
      : `${shortMonth(a)} to ${shortMonth(b)}`;
  return `${count(to - from + 1, "issue")}, ${when}`;
}

// ---- The pile ------------------------------------------------------------------------

const LOUPE = 4;

function field(h, model, kept, pile, queue, issue, verdictOf, discussed) {
  const { props } = h;
  const layout = layoutIn(pile, model.size);
  const { aimed } = model;
  const { range } = kept;
  return h.div
    .key("field")
    .class("field")
    .children(
      h.div
        .class("pile")
        .attr("role", "group")
        .attr(
          "aria-label",
          "Every open issue as a line, oldest first. The list below names those that show.",
        )
        .onMount(Pile())
        .children(
          layout
            ? h.svg
                .key("lines")
                .attrs({
                  width: String(model.size.width),
                  height: String(model.size.height),
                  "aria-hidden": "true",
                })
                .style({ "--pitch": `${layout.pitch}px` })
                .children(
                  range
                    ? h.path
                        .key("range")
                        .class("range")
                        .attr("d", rangePath(layout, range))
                    : null,
                  h.lazy(
                    Lines,
                    pile,
                    layout,
                    queue.issues,
                    decidedIn(props),
                    unitsOf(props, "reread"),
                    discussed,
                  ),
                  issue && queue.issues.length
                    ? marker(h, layout, issue, "here")
                    : null,
                  aimed && aimed.index !== issue?.index
                    ? marker(h, layout, pile.issues[aimed.index], "aim")
                    : null,
                )
            : null,
          layout
            ? layout.years.map(({ year, x, y, from, to }) =>
                h.button
                  .key(year)
                  .class("year")
                  .attr("type", "button")
                  .attr("aria-pressed", String(range?.[0] === from && range[1] === to))
                  .style({ left: `${x}px`, top: `${y}px` })
                  .on("click", Msg.Yeared({ from, to }))
                  .children(year),
              )
            : null,
          layout && aimed ? loupe(h, model, pile, verdictOf) : null,
        ),
    );
}

function rangePath(layout, [from, to]) {
  // One box down each column the run crosses.
  const boxes = new Map();
  for (let index = from; index <= to; index += 1) {
    const x = layout.x(index);
    const y = layout.y(index);
    const box = boxes.get(x);
    if (box) box[1] = y;
    else boxes.set(x, [y, y]);
  }
  return [...boxes]
    .map(
      ([x, [a, b]]) =>
        `M${x - 5} ${a - 1}h${layout.colW + 10}v${b - a + layout.pitch + 2}h${-layout.colW - 10}z`,
    )
    .join("");
}

const marker = (h, layout, { index }, cls) =>
  h.path
    .key(cls)
    .class(cls)
    .attr(
      "d",
      `M${layout.x(index) - 5} ${layout.y(index) - 2}h${layout.colW + 10}v${layout.pitch + 4}h${-layout.colW - 10}z`,
    );

/* Every line, in one path for each way a line can look: its verdict, whether the filters
 * pass it, and what was decided. Drawn again only as one of those changes. */
function Lines(h, pile, layout, passing, decided, reread, discussed) {
  const on = new Set(passing);
  const paths = new Map();
  const add = (cls, d) => paths.set(cls, (paths.get(cls) ?? "") + d);
  let talked = "";
  for (const issue of pile.issues) {
    const verdict = byWord[reread[issue.n]?.detail?.verdict] ?? issue.verdict;
    const does = decided.get(issue.n);
    const seen = on.has(issue) ? "on" : "off";
    if (does === "close")
      add(`line is-${verdict} ${seen} closed`, strikePath(layout, issue));
    else
      add(`line is-${verdict} ${seen}${does ? " kept" : ""}`, wordsPath(layout, issue));
    if (discussed?.has(issue.n)) {
      const x = (layout.x(issue.index) - 4.5).toFixed(1);
      const y = (layout.y(issue.index) + layout.pitch / 2 - 1.5).toFixed(1);
      talked += `M${x} ${y}h3v3h-3z`;
    }
  }
  return h.g.children(
    [...paths]
      .sort(([a], [b]) => a.includes(" on") - b.includes(" on"))
      .map(([cls, d]) => h.path.key(cls).class(cls).attr("d", d)),
    talked ? h.path.key("talked").class("talked").attr("d", talked) : null,
  );
}

function loupe(h, { aimed, size }, pile, verdictOf) {
  const from = Math.max(0, aimed.index - LOUPE);
  const near = pile.issues.slice(from, aimed.index + LOUPE + 1);
  const wide = Math.min(560, size.width - 16);
  const left = Math.max(0, Math.min(size.width - wide, aimed.x - wide / 2));
  const above = aimed.y > size.height * 0.52;
  return h.div
    .key("loupe")
    .class("loupe")
    .attr("aria-hidden", "true")
    .style({
      left: `${left}px`,
      width: `${wide}px`,
      ...(above
        ? { bottom: `${size.height - aimed.y + 18}px` }
        : { top: `${aimed.y + 18}px` }),
    })
    .children(
      near.map((issue) =>
        h.div
          .key(String(issue.n))
          .class(
            `glass is-${verdictOf(issue)}${issue.index === aimed.index ? " aimed" : ""}`,
          )
          .children(
            h.span.class("num").children(String(issue.n)),
            h.span.class("title").children(issue.title),
          ),
      ),
    );
}

// ---- The list ------------------------------------------------------------------------

function list(h, kept, queue, issue, pile, threads) {
  const { props } = h;
  const settled = decidedIn(props);
  return h.nav
    .key("list")
    .class("list")
    .attr("aria-label", "Issues that show")
    .pipe(asReadingRegion({ name: "list" }))
    .children(
      queue.groups
        ? queue.groups.map((group) =>
            h.lazy(Group, group, issue?.n ?? 0, settled, kept.site, threads),
          )
        : h.lazy(Rows, queue.issues, issue?.n ?? 0, settled, pile, threads),
    );
}

const MARKS = { close: "×", tell: "“", ask: "“", test: "+", keep: "·", again: "?" };
const row = (h, { n, title, comments }, at, settled, threads) => {
  const does = settled.get(n);
  const hasThread = Boolean(threads?.discussed.has(n));
  const needsEye = Boolean(threads?.attention.has(n));
  return h.button
    .key(String(n))
    .class(`row${does ? ` done ${does}` : ""}${hasThread ? " discussed" : ""}`)
    .attr("type", "button")
    .attr("data-row", String(n))
    .attr("aria-current", at === n ? "true" : undefined)
    .attr("tabindex", at === n ? "0" : "-1")
    .attr("title", title)
    .on("click", Msg.Opened({ n }))
    .children(
      h.span
        .class("mark")
        .attr("aria-label", does ? DOES[does].label : undefined)
        .children(does ? MARKS[does] : ""),
      h.span.class("num").children(String(n)),
      h.span.class("title").children(title),
      hasThread || comments
        ? h.span.class("row-meta").children(
            hasThread
              ? h.svg
                  .class(needsEye ? "row-thread attention" : "row-thread")
                  .attrs({
                    viewBox: "0 0 12 12",
                    width: "11",
                    height: "11",
                    "aria-label": needsEye
                      ? "Has unread reply or question"
                      : "Has discussion",
                  })
                  .children(h.path.attr("d", "M1.5 2h9v6.5H5.2L2.5 10.5V8.5h-1z"))
              : null,
            comments
              ? h.span
                  .class(comments >= 5 ? "cmts many" : "cmts")
                  .attr("title", `${count(comments, "comment")} on GitHub, not read`)
                  .children(`${comments}c`)
              : null,
          )
        : null,
    );
};
const Rows = (h, issues, at, settled, _pile, threads) =>
  h.div
    .key("rows")
    .children(issues.map((issue) => row(h, issue, at, settled, threads)));

function Group(h, { key, name, raised, issues }, at, settled, site, threads) {
  return h.div
    .key(key || "none")
    .class("group")
    .children(
      raised
        ? h.button
            .class("site")
            .attr("type", "button")
            .attr("aria-pressed", String(site === key))
            .on("click", Msg.Sited({ site: key }))
            .children(
              h.span
                .class("where")
                .children(`${raised[0].split("/").at(-1)}:${raised[1]} ${raised[2]}`),
              h.b.children(String(issues.length)),
            )
        : h.p
            .class("site")
            .children(
              h.span.class("where").children(name),
              h.b.children(String(issues.length)),
            ),
      issues.map((issue) => row(h, issue, at, settled, threads)),
    );
}

// ---- The case ------------------------------------------------------------------------

function latestFor(pile, floorLabel) {
  const pkg = floorLabel.split(" ")[0].toLowerCase();
  const match = pile.beside.find(([name]) => name.toLowerCase() === pkg);
  return match ? `${match[0]} ${match[1]}` : `v${pile.version}`;
}

function exchangeBar(h, list) {
  if (!list?.length) return null;
  return h.div
    .key("exchange")
    .class("exchange")
    .children(
      list.map((thread) => {
        const quote = (thread.firstUser || thread.title).replace(/\s+/g, " ").trim();
        const status = thread.awaitingUser
          ? `agent asked · ${count(thread.count, "message")}`
          : thread.unread
            ? `replied · ${count(thread.count, "message")}`
            : count(thread.count, "message");
        return h.button
          .key(thread.id)
          .class(
            `exchange-row${thread.awaitingUser || thread.unread ? " attention" : ""}`,
          )
          .attr("type", "button")
          .on("click", Msg.OpenedThread({ thread: thread.id }))
          .children(
            h.span
              .class("exchange-quote")
              .children(quote ? `“${quote}”` : thread.title || "Discussion"),
            thread.agentLine
              ? h.span
                  .class("exchange-reply")
                  .children(
                    h.b.children(`${thread.agentName || "Agent"}: `),
                    thread.agentLine,
                  )
              : null,
            h.span.class("exchange-meta").children(`${status} →`),
          );
      }),
    );
}

function theCase(h, kept, pile, issue, verdict, queue, keys, threads) {
  const { props } = h;
  const { n, run } = issue;
  const at = queue.issues.indexOf(issue);
  const own = detailOf(props, "reread", n)?.verdict;
  const issueThreads = threads.byIssue.get(n) ?? null;
  const alike = run?.raised
    ? pile.issues.filter(
        (each) => siteOf(each) === siteOf(issue) && verdictIn(props)(each) === "s",
      ).length
    : 0;
  return h.article
    .key(`case-${n}`)
    .class(`case is-${verdict}${run && run.code.length <= 14 ? " brief" : ""}`)
    .attrs(
      itemMarks(String(n), null, {
        identity: String(n),
        label: `#${n} ${issue.title}`,
      }),
    )
    .children(
      h.div
        .key("lid")
        .class("lid")
        .children(
          h.div
            .key("head")
            .class("head")
            .children(
              h.h2.children(issue.title),
              h.p
                .class("facts")
                .children(
                  h.a
                    .attr("href", urlOf(n))
                    .attr("target", "_blank")
                    .attr("rel", "noreferrer")
                    .children(`#${n}`),
                  ` ${day(issue.opened)}, ${count(issue.comments, "comment")}${issue.comments ? " not read" : ""}${issue.reactions ? `, ${count(issue.reactions, "reaction")}` : ""}`,
                  issue.labels.length ? `, ${issue.labels.join(", ")}` : "",
                ),
              h.div.class("steps").children(
                threads.commentable
                  ? keys
                      .control(
                        h.button
                          .key("ask")
                          .class("ask")
                          .attr("type", "button")
                          .on("click", Msg.Commented()),
                        "pile.comment",
                      )
                      .children(
                        "Comment ",
                        h.kbd.attr("aria-hidden", "true").children("c"),
                      )
                  : null,
                h.button
                  .attr("type", "button")
                  .attr("aria-label", "Previous")
                  .attr("aria-disabled", String(at <= 0))
                  .on("click", Msg.Stepped({ by: -1 }))
                  .children("←"),
                h.span.children(
                  at < 0
                    ? ""
                    : `${(at + 1).toLocaleString("en-US")} of ${queue.issues.length.toLocaleString("en-US")}`,
                ),
                h.button
                  .attr("type", "button")
                  .attr("aria-label", "Next")
                  .attr("aria-disabled", String(at === queue.issues.length - 1))
                  .on("click", Msg.Stepped({ by: 1 }))
                  .children("→"),
              ),
            ),
          decision(h, props, kept, issue, keys),
          exchangeBar(h, issueThreads),
        ),
      run ? code(h, run) : null,
      h.div
        .key("proof")
        .class("proof")
        .children(
          run
            ? h.div
                .key("found")
                .class("found")
                .children(
                  h.div.class("verdict").children(
                    h.select
                      .attr("name", "pile-verdict")
                      .attr("aria-label", "What happens now")
                      .value(verdict)
                      .on("change", ({ value }) => Msg.Reread({ n, verdict: value }))
                      .children(
                        Object.entries(VERDICTS).map(([key, { word }]) =>
                          h.option.key(key).attr("value", key).children(word),
                        ),
                      ),
                    own && own !== VERDICTS[issue.verdict].word
                      ? h.span
                          .class("own")
                          .children(
                            `you changed it from “${VERDICTS[issue.verdict].word.toLowerCase()}”`,
                          )
                      : run.was && VERDICTS[run.was]
                        ? h.span
                            .class("own moved")
                            .children(`was “${VERDICTS[run.was].word.toLowerCase()}”`)
                        : h.span.class("own").children("an agent’s reading"),
                  ),
                  h.p.class("says").children(run.says),
                  h.div.class("diff").children(
                    run.then
                      ? h.pre
                          .key("then")
                          .class(run.prose ? "then prose" : "then")
                          .attr("aria-label", "In the issue")
                          .children(run.then)
                      : null,
                    h.pre
                      .key("now")
                      .class(run.floor ? "now latest" : "now")
                      .attr(
                        "aria-label",
                        run.floor ? latestFor(pile, run.floor[0]) : "Today",
                      )
                      .children(
                        run.floor
                          ? h.span
                              .class("env-tag")
                              .children(`${latestFor(pile, run.floor[0])}\n`)
                          : null,
                        // NumPy pads before a comma, where a line would break.
                        run.now?.replace(/ (?=,)/g, "\u00a0") ||
                          "No error, and nothing printed.",
                      ),
                    run.floor
                      ? h.pre
                          .key("floor")
                          .class("floor")
                          .attr("aria-label", `On ${run.floor[0]}`)
                          .children(
                            h.span
                              .class("env-tag")
                              .children(`${run.floor[0]} (supported floor)\n`),
                            run.floor[1],
                          )
                      : null,
                    run.also
                      ? h.pre
                          .key("also")
                          .class("floor")
                          .attr("aria-label", run.also[0])
                          .children(
                            h.span.class("env-tag").children(`${run.also[0]}\n`),
                            run.also[1],
                          )
                      : null,
                    run.others
                      ? h.p
                          .key("others")
                          .class("others")
                          .children(
                            run.others === 1
                              ? "1 other line has output too."
                              : `${run.others} other lines have output too.`,
                          )
                      : null,
                  ),
                  run.moved_with?.length
                    ? h.p
                        .key("moved-with")
                        .class("moved-with")
                        .children(
                          "Also moved: ",
                          run.moved_with.flatMap((other, index) => [
                            index ? ", " : "",
                            h.button
                              .key(String(other))
                              .attr("type", "button")
                              .on("click", Msg.Opened({ n: other }))
                              .children(`#${other}`),
                          ]),
                        )
                    : null,
                  run.warns?.map((each) =>
                    h.p.key(each).class("warned").children(`It now gives a ${each}`),
                  ) ?? null,
                  track(h, pile, issue),
                  run.raised
                    ? h.p.class("raised").children(
                        h.span.children(
                          `${run.raised[0]}:${run.raised[1]} in ${run.raised[2]}`,
                        ),
                        run.raised[3] && !run.raised[3].endsWith("(")
                          ? h.code.children(run.raised[3])
                          : null,
                        alike > 1 && verdict === "s"
                          ? h.button
                              .attr("type", "button")
                              .on("click", Msg.Sited({ site: siteOf(issue) }))
                              .children(
                                kept.site === siteOf(issue)
                                  ? "All that still happen"
                                  : `${alike} issues stop at this line`,
                              )
                          : null,
                      )
                    : null,
                  told(
                    h,
                    run.hoped ? "Expected: " : "The issue: ",
                    run.hoped ?? run.told,
                  ),
                )
            : h.div
                .key("found")
                .class("found")
                .children(
                  h.p.class("verdict").children("Not run"),
                  h.p.class("says").children(issue.why),
                  told(h, "The issue: ", issue.told),
                ),
          run && notedOn(issue, verdict)
            ? noteField(h, props, kept, pile, issue, verdict)
            : null,
        ),
    );
}

const told = (h, lead, words) =>
  words ? h.blockquote.class("told").children(h.b.children(lead), words) : null;

function code(h, run) {
  const at = new Set(run.at);
  let line = 0;
  return h.div
    .key("code")
    .class("code")
    .pipe(asReadingRegion({ name: "code" }))
    .children(
      h.ol.children(
        run.code.map((text, index) => {
          const sign = text[0];
          if (sign !== "-") line += 1;
          const words = text.slice(1);
          const hash = words.search(/(^|\s)#/);
          return h.li
            .key(String(index))
            .class(
              `${sign === "+" ? "added" : sign === "-" ? "gone" : ""}${at.has(index) ? " at" : ""}`,
            )
            .children(
              h.span
                .class("ln")
                .attr("aria-hidden", "true")
                .children(sign === " " ? String(line) : sign === "+" ? "+" : "−"),
              hash >= 0
                ? h.span.children(words.slice(0, hash), h.i.children(words.slice(hash)))
                : h.span.children(words || " "),
            );
        }),
      ),
      run.mend
        ? h.p.class("mend").children(h.b.children("+ "), `${run.mend.join("; ")}.`)
        : null,
    );
}

/* The releases the code was tried on, on their own dates: ink where it fails, colour
 * from where it works. */
function track(h, pile, issue) {
  const { run } = issue;
  const history = historyOf(pile, issue);
  if (!run.tried?.length)
    return history ? h.p.class("track since").children(history) : null;
  const { tried, fixed } = run;
  const time = (iso) => Date.parse(iso);
  const dateOf = (version) => pile.dates.get(version);
  const from = time(dateOf(tried[0][0]));
  const to = time(pile.ran);
  // Each release at its date, and then far enough from the next for two dots to part.
  const stops = [
    ...tried.map(([version, worked]) => ({
      version,
      worked,
      x: (time(dateOf(version)) - from) / (to - from),
    })),
    { version: pile.version, worked: true, x: 1 },
  ];
  const PART = 0.045;
  for (let at = 1; at < stops.length; at += 1)
    stops[at].x = Math.max(stops[at].x, stops[at - 1].x + PART);
  stops.at(-1).x = 1;
  for (let at = stops.length - 2; at >= 0; at -= 1)
    stops[at].x = Math.min(stops[at].x, stops[at + 1].x - PART);
  const bad = tried.filter(([, worked]) => !worked);
  const turn = fixed ? (stops.find(({ version }) => version === fixed)?.x ?? 1) : 0;
  return h.div.class("track").children(
    h.p
      .class("span")
      .attr("aria-hidden", "true")
      .children(
        h.span.children(`v${tried[0][0]}`),
        h.span.children(`v${pile.version}`),
      ),
    h.div
      .class("rail")
      .attr("aria-hidden", "true")
      .style({ "--turn": String(turn) })
      .children(
        stops.map(({ version, worked, x }, at) =>
          h.i
            .key(`${at} ${version}`)
            .class(worked ? "works" : "fails")
            .style({ "--x": String(x) }),
        ),
      ),
    h.p
      .class("ends")
      .attr("aria-hidden", "true")
      .children(
        fixed
          ? h.span
              .class("turn")
              .style({
                "--x": String(turn),
                "--bad": `${bad.at(-1)[0].length + 1.5}ch`,
                "--both": `${bad.at(-1)[0].length + fixed.length + 4}ch`,
              })
              .children(h.span.children(`v${bad.at(-1)[0]}`), h.b.children(`v${fixed}`))
          : null,
      ),
    history ? h.p.class("since").children(history) : null,
  );
}

function decision(h, props, kept, issue, keys) {
  const { n } = issue;
  const now = settledOn(props, n);
  const button = (each) =>
    keys
      .control(
        h.button
          .key(each)
          .class(`do ${each}`)
          .attr("type", "button")
          .attr("aria-pressed", String(now === each))
          .on("click", Msg.Settled({ does: each })),
        `pile.${each}`,
      )
      .children(
        h.span.class("long").children(DOES[each].label),
        h.span.class("short").children(DOES[each].short),
        h.kbd.attr("aria-hidden", "true").children(DOES[each].key),
      );
  return h.div
    .key("decision")
    .class("decision")
    .children(
      h.div.class("dos").children(offeredOn(props, issue).map(button)),
      h.input
        .key("words")
        .class("words")
        .attr("type", "text")
        .attr("name", "pile-words")
        .attr("aria-label", "Note for handover")
        .attr("placeholder", "Note for handover")
        .attr("autocomplete", "off")
        .value(wordsOn(props, kept, n))
        .on("input", ({ value }) => Msg.Worded({ n, words: value }))
        .on("blur", Msg.LeftWords({ n })),
    );
}

const NOTES = {
  close: "The note that closes it",
  tell: "The note that says what changed",
  ask: "The note that asks",
};
function noteField(h, props, kept, pile, issue, verdict) {
  const { n } = issue;
  const note = noteOn(props, kept, pile, issue);
  return h.div
    .key("note")
    .class("note")
    .children(
      h.h3.children(
        NOTES[notedOn(issue, verdict)],
        note === noteOf(pile, { ...issue, verdict })
          ? null
          : h.button
              .class("reset")
              .attr("type", "button")
              .on("click", Msg.Reset({ n }))
              .children("Put the first one back"),
      ),
      h.textarea
        .attr("name", "pile-note")
        .attr("aria-label", NOTES[notedOn(issue, verdict)])
        .attr("spellcheck", "false")
        .value(note)
        .on("input", ({ value }) => Msg.Typed({ n, note: value }))
        .on("blur", Msg.LeftNote({ n })),
      h.details
        .class("evidence")
        .attr("data-lf-open-key", `evidence-${n}`)
        .children(
          h.summary.children("The code and its output, folded under it"),
          h.pre.children(evidenceBodyOf(pile, issue)),
        ),
    );
}

// ---- The foot ------------------------------------------------------------------------

const FOOT = [
  ["close", "Post the note, then close"],
  ["comment", "Post the note, leave it open"],
  ["failing_tests", "Write a failing test on a branch, with no pull request"],
  ["look_again", "Look again"],
  ["keep_open", "Keep open"],
  ["corrected", "Verdicts you changed"],
];

const sentOf = (props) =>
  props.state?.handover?.action ? props.state.handover.detail : null;
const clock = (iso) => {
  const at = new Date(iso);
  const two = (n) => String(n).padStart(2, "0");
  return `${day(iso.slice(0, 10))} at ${two(at.getUTCHours())}:${two(at.getUTCMinutes())} UTC`;
};

/** What the agent does with a lot, in words that say how far each goes. */
function doingOf(lot) {
  const notes = lot.close.length + lot.comment.length;
  const doing = [
    notes && `posts ${count(notes, "note")} from your GitHub account`,
    lot.close.length &&
      `closes ${lot.close.length === notes ? (notes === 1 ? "that issue" : "those issues") : count(lot.close.length, "issue")}`,
    lot.failing_tests.length &&
      `writes ${count(lot.failing_tests.length, "failing test")} on a branch (no pull request)`,
    lot.look_again.length && `looks at ${lot.look_again.length} again`,
    lot.keep_open.length &&
      `leaves ${lot.keep_open.length} as ${lot.keep_open.length === 1 ? "it is" : "they are"}`,
    lot.taken_back?.length && `undoes the ${lot.taken_back.length} you took back`,
  ].filter(Boolean);
  return doing.length > 1
    ? `${doing.slice(0, -1).join(", ")} and ${doing.at(-1)}`
    : (doing[0] ?? "has nothing to do");
}

/* Always at the window's foot: what is settled, and the one press that hands it over. */
function bar(h, props, lot) {
  const many = settledIn(lot);
  const sent = sentOf(props);
  const changed = sent ? changesSince(sent, lot).changed.length : many;
  const said = sent
    ? "Handed to your agent."
    : many
      ? `${many.toLocaleString("en-US")} settled.`
      : "Nothing settled yet";
  const then = changed
    ? sent
      ? `${count(changed, "change")} since, not handed over yet.`
      : `Once handed over, your agent ${doingOf(lot)}.`
    : sent
      ? `When it next reads this page, it ${doingOf(sent)}.`
      : "";
  return h.div
    .key("bar")
    .class("bar")
    .children(
      h.a
        .attr("href", "#settled")
        .class("tally")
        .attr("aria-live", "polite")
        .children(
          said,
          many || sent ? h.span.class("sum").children(` ${then}`) : null,
          // A phone has room for whose account and when, not for the count of each.
          sent && !changed
            ? h.span
                .class("brief")
                .children(
                  " It posts from your GitHub account when it next reads this page.",
                )
            : null,
        ),
      changed
        ? h.button
            .key("hand")
            .class("hand")
            .attr("type", "button")
            .on("click", Msg.Handed())
            .children(
              sent
                ? `Hand over ${count(changed, "change")}`
                : `Hand over ${many.toLocaleString("en-US")}`,
            )
        : null,
    );
}

function foot(h, props, pile, lot) {
  const sent = sentOf(props);
  const changed = sent ? new Set(changesSince(sent, lot).changed) : null;
  return h.footer
    .key("foot")
    .class("foot")
    .children(
      h.section
        .key("settled")
        .class("settled")
        .attr("id", "settled")
        .children(
          h.h2.children(
            sent && !changed.size
              ? `Handed to your agent on ${clock(sent.at)}`
              : "Settled",
          ),
          sent && !changed.size
            ? h.p
                .key("next")
                .class("none")
                .children("It does what is new here when it next reads this page.")
            : null,
          sent && changed.size
            ? h.p
                .key("last")
                .class("none")
                .children(
                  `Handed to your agent on ${clock(sent.at)}. Changed since: ${[...changed].map((n) => `#${n}`).join(", ")}.`,
                )
            : null,
          settledIn(lot) || lot.corrected.length
            ? FOOT.map(([part, heading]) =>
                lot[part].length
                  ? h.div
                      .key(part)
                      .class("part")
                      .children(
                        h.h3.children(heading, h.b.children(String(lot[part].length))),
                        h.ul.children(
                          lot[part].map((item) => entry(h, props, pile, part, item)),
                        ),
                      )
                  : null,
              )
            : h.p.key("empty").class("none").children("Nothing yet."),
        ),
      about(h, pile),
    );
}

function entry(h, props, pile, part, { issue, title, note, words, verdict }) {
  const n = Number(issue);
  const run = pile.byNumber.get(n);
  const own =
    note &&
    !note.startsWith(
      `${noteOf(pile, { ...run, verdict: verdictIn(props)(run) })}\n\n<details>`,
    );
  return h.li
    .key(issue)
    .children(
      h.div
        .class("line")
        .children(
          h.button
            .class("goto")
            .attr("type", "button")
            .on("click", Msg.Went({ n }))
            .children(h.span.class("num").children(issue), h.span.children(title)),
          part === "corrected"
            ? null
            : h.button
                .class("back")
                .attr("type", "button")
                .attr("aria-label", `Take back what was settled on #${issue}`)
                .on("click", Msg.TookBack({ n }))
                .children("take back"),
        ),
      note
        ? h.details
            .attr("data-lf-open-key", `note-${issue}`)
            .children(
              h.summary.children(own ? "note, edited" : "note"),
              h.pre.children(note),
            )
        : null,
      words || verdict ? h.p.class("said").children(words ?? verdict) : null,
    );
}

function about(h, pile) {
  const ran = pile.issues.filter(({ run }) => run).length;
  const floors = pile.floors?.length
    ? ` Also checked on minimum supported dependencies: ${pile.floors.map((each) => each.join(" ")).join(", ")}.`
    : "";
  return h.section
    .key("about")
    .class("about")
    .attr("id", "about")
    .children(
      h.h2.children("What was run"),
      h.p.children(
        `Xarray’s ${pile.issues.length.toLocaleString("en-US")} open issues, read on ${day(pile.read)}: the first post of each, not the comments under it. An AI agent read the code in ${ran} of them, ran it twice on ${day(pile.ran)}, and judged each by comparing the two outputs. No person has checked its verdicts. Each run was in a fresh process with no network and 9 GB of memory: Xarray v${pile.version} with ${pile.beside.map((each) => each.join(" ")).join(", ")}, on Linux.${floors} The other ${pile.issues.length - ran} weren’t run, and each says why.`,
      ),
      h.p.children(
        "Issue text and code are from ",
        h.a
          .attr("href", "https://github.com/pydata/xarray/issues")
          .children("github.com/pydata/xarray"),
        " and belong to those who wrote them. Nothing on this page has been posted there. The threads on #6256, #4336 and #12136 and the three issues already settled are made up to show how it goes; what they say of the runs is true.",
      ),
      h.p.children("Type: Commit Mono, SIL Open Font License."),
    );
}

export default defineWidget("lf-still-broken", Widget);
