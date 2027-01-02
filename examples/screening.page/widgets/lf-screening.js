/* lf-screening: nine hundred papers and the desk they cross.
 *
 * Every paper is one mark. It stands on the left, hollow, while only the agent has read
 * it, and on the right, solid, once the reviewer has settled it. So the picture is the
 * review's flow diagram, and its counts are those the journal wants. The desk between the
 * two banks holds the work: one paper, twenty proposed exclusions, the random check, the
 * criteria, or the record. A mark on its way over passes behind the desk.
 *
 * Where a mark stands follows from the log (`fold` in ../screening.js) and the size of the
 * picture (`arrange`), so a decision, an undo and a draft of new criteria all move marks by
 * the same path. The next paper of a pile is the last mark of its pile, which leaves
 * without shifting the others. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  renderHost,
  renderSource,
  InputReading,
  Kept,
  Leaf,
  Focus,
  RecordAction,
  UndoAction,
  widgetProps,
  withKeys,
  ComposeThread,
  OpenThread,
  readThreads,
} from "/runtime/leaf.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import {
  agreement,
  alike,
  amended,
  cite,
  caughtShare,
  CRITERIA,
  day,
  fold,
  holds,
  interval,
  judgedAs,
  KEY,
  LEVERS,
  methods,
  ongoingStudies,
  paragraphs,
  parted,
  PARTS,
  percent,
  plain,
  plural,
  REASONS,
  reasonWords,
  record,
  sentence,
  TWENTY,
  TWICE,
  wholeText,
  wordsOf,
} from "../screening.js";

const LEFT = [
  ["new", "Monday’s new ones"],
  ["ask", "Doubtful"],
  ["again", "Settled, to look at again"],
  ["reread", "To be read again"],
  ["in", "Likely in"],
  ["twice", "Likely duplicates"],
  ["who", "Likely out: not dementia"],
  ["what", "Likely out: not music"],
  ["kind", "Likely out: kind of study"],
  ["measured", "Likely out: not agitation"],
  ["check", "Random check"],
];
const RIGHT = [
  ["in!", "In"],
  ["who!", "Out: not dementia"],
  ["what!", "Out: not music"],
  ["kind!", "Out: kind of study"],
  ["measured!", "Out: not agitation"],
  ["twice!", "Duplicates"],
];
const NAMES = Object.fromEntries([...LEFT, ...RIGHT]);
const ONE = ["ask", "again", "in", "new"];
const START = "ask";

const Size = { width: Schema.Number, height: Schema.Number, narrow: Schema.Boolean };
// Where the style sheet lays the page out for a phone.
const PHONE = "(width < 73.75rem)";
const Msg = UiSchema.TaggedEnum({
  Sized: Size,
  Barred: { height: Schema.Number },
  Went: { to: Schema.String },
  Closed: {},
  Sought: { words: Schema.String },
  Filtered: { filter: Schema.String },
  Opened: { id: Schema.String },
  Aimed: { id: Schema.NullOr(Schema.String) },
  AimedRule: { id: Schema.NullOr(Schema.String) },
  OpenedThread: { thread: Schema.String },
  Composed: { item: Schema.String },
  Judged: { to: Schema.String, reason: Schema.String, of: Schema.String },
  Agreed: {},
  Asked: { what: Schema.String },
  SoughtTwin: { words: Schema.String },
  TookBack: { verb: Schema.String, unit: Schema.String },
  Pulled: { id: Schema.String },
  Confirmed: {},
  Checked: { said: Schema.String },
  Corrected: { part: Schema.String, to: Schema.String },
  Drafted: { key: Schema.String, to: Schema.String },
  Dropped: {},
  Locked: {},
  Handed: { what: Schema.String },
  Copied: { what: Schema.String },
  Saved: {},
  CopiedIt: { what: Schema.String },
  Travelled: { id: Schema.Number, key: Schema.String },
});

const Model = Schema.Struct({
  size: Schema.Struct(Size),
  bar: Schema.Number,
  // A paper opened from the picture, ahead of its pile's own order.
  open: Schema.NullOr(Schema.String),
  trips: Schema.Number,
  // The pile a sheet (Change, Record or Find) was opened over, for the press that closes it.
  under: Schema.String,
  aimed: Schema.NullOr(Schema.String),
  aimedRule: Schema.NullOr(Schema.String),
  // What a paper's decision still asks: `why` it is out (on a phone), or which paper it is
  // the `twice` of.
  asking: Schema.String,
  soughtTwin: Schema.String,
  copied: Schema.String,
  findFilter: Schema.String,
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

// ---- What stands where -----------------------------------------------------------------

let held = {};
/** Where every paper stands now, which an update and the view it leads to share. */
function standing(props, draft) {
  const data = props.search?.value;
  if (!data) return null;
  const next = Object.keys(draft).length ? draft : null;
  const key = next ? JSON.stringify(next) : "";
  if (held.data !== data || held.state !== props.state || held.key !== key)
    held = { data, state: props.state, key, all: fold(data, props.state, next) };
  return held.all;
}
const locked = (props) => standing(props, {});
/** The draft the picture shows: only while the criteria lie on the desk. */
const drafted = (desk, open, draft) => (desk === "criteria" && !open ? draft : {});

/** Lays each bank out as piles of marks under their names, as large as the picture
 *  holds. A phone's piles stand without names, which its row of piles says instead. */
function arrange({ width, height, narrow }, lanes) {
  const bank = narrow
    ? Math.floor((width - 26) / 2)
    : Math.min(520, Math.max(280, Math.floor(width * 0.24)));
  const head = narrow ? 0 : 23;
  const gap = narrow ? 4 : 11;
  const top = narrow ? 0 : 62;
  const banks = [
    [0, LEFT],
    [width - bank, RIGHT],
  ];
  const tallOf = (pitch) => (narrow ? pitch * 1.2 : Math.round(pitch * 1.25));
  // The likely exclusions stand closer than what is settled or wants a look of its own.
  const smallOf = (pitch) =>
    narrow ? pitch * 0.8 : Math.max(6, Math.round(pitch * 0.7));
  const sizeOf = (lane, pitch) => {
    const wide = PARTS.includes(lane) ? smallOf(pitch) : pitch;
    return { wide, tall: tallOf(wide), cols: Math.floor(bank / wide) };
  };
  const tallest = (pitch) =>
    Math.max(
      ...banks.map(([, piles]) =>
        piles.reduce((sum, [lane]) => {
          const { tall, cols } = sizeOf(lane, pitch);
          const count = lanes[lane].length;
          return count ? sum + head + Math.ceil(count / cols) * tall + gap : sum;
        }, top),
      ),
    );
  let pitch = narrow ? 9 : 24;
  while (pitch > 3 && tallest(pitch) > height) pitch -= narrow ? 0.5 : 1;
  const spots = new Map();
  const heads = [];
  for (const [left, piles] of banks) {
    let y = top;
    for (const [lane] of piles) {
      const rows = lanes[lane];
      if (!rows.length) continue;
      const { wide, tall, cols } = sizeOf(lane, pitch);
      heads.push({ lane, x: left, y, count: rows.length });
      // Leaf hangs a comment's sign to the left of this point, level with it, which puts
      // it beside the heading, in the gutter by the desk.
      const sign = [left > 0 ? left + 4 : left + bank + SIGN, narrow ? y - 8 : y - 2];
      y += head;
      // On the left a pile's next paper is its last mark, so taking it moves no other.
      const order = left > 0 ? rows : rows.toReversed();
      order.forEach(({ paper }, at) =>
        spots.set(paper.id, {
          x: left + (at % cols) * wide,
          y: y + Math.floor(at / cols) * tall,
          wide,
          tall,
          sign,
        }),
      );
      y += Math.ceil(rows.length / cols) * tall + gap;
    }
  }
  return {
    bank,
    pitch,
    tall: tallOf(pitch),
    small: smallOf(pitch),
    tallOf,
    spots,
    heads,
  };
}
const SIGN = 38;

/** The paper on the desk: the one opened, else the next of its pile. */
const current = (desk, open, all) =>
  open ? (all.byId.get(open) ?? null) : (all.lanes[desk]?.[0] ?? null);
/** The paper the random check has on the desk: one drawn paper opened from anywhere is
 *  read there too, so its reading stays hidden until it is judged. */
const sampled = ({ open }, all) =>
  open ? all.lanes.check.find(({ paper }) => paper.id === open) : all.lanes.check[0];
const twenty = (desk, all) => all.lanes[desk].slice(0, TWENTY);
const isMany = (desk) => REASONS.includes(desk);
const isList = (desk) => desk === "reread" || desk.endsWith("!");

// ---- The pointer and the clock ---------------------------------------------------------

const Field = Mount.makeStream("lf-screening/Field", {}, (host) =>
  listenEvents((send) => {
    const measure = () => {
      const { width, height } = host.getBoundingClientRect();
      if (width)
        send(
          Msg.Sized({
            width: Math.floor(width),
            height: Math.floor(height),
            narrow: matchMedia(PHONE).matches,
          }),
        );
    };
    // The piles are laid out again for a new size, which a size's delivery may not do.
    const sizes = sizeObserver(() => nextRender(measure));
    sizes.observe(host);
    measure();
    return () => sizes.disconnect();
  }),
);

// How tall the bar stands, with the reasons that open over it on a phone.
const Bar = Mount.makeStream("lf-screening/Bar", {}, (bar) =>
  listenEvents((send) => {
    const why = bar.querySelector(".why");
    const sizes = sizeObserver(() => {
      const { top, bottom } = bar.getBoundingClientRect();
      const over = why?.offsetHeight ? why.getBoundingClientRect().top : top;
      send(Msg.Barred({ height: Math.ceil(bottom - Math.min(top, over)) }));
    });
    sizes.observe(bar);
    if (why) sizes.observe(why);
    return () => sizes.disconnect();
  }),
);

/* The desk keeps one box for whatever lies on it, so the keyboard stays where it is as one
 * paper follows another. Something new starts at its top, and what the reader comes back to
 * starts where they left it. It takes the focus, unless that stands elsewhere on the page,
 * so its keys work at once. `trips` counts the presses that ask for a pile, since one for
 * the pile already there moves the focus too. */
const lefts = new WeakMap();
const Fresh = Mount.makeStream(
  "lf-screening/Fresh",
  { args: { of: Schema.String, trips: Schema.Number } },
  (host, first, changes) => {
    let lies = first;
    // One paper follows another in this box, but a pile draws its own, so where each was
    // left is held for the widget.
    const widget = host.closest("lf-screening");
    if (!lefts.has(widget)) lefts.set(widget, new Map());
    const left = lefts.get(widget);
    // On a phone the page scrolls, not the desk.
    const phone = matchMedia(PHONE);
    const page = host.ownerDocument.scrollingElement;
    const leave = () =>
      left.set(lies.of, phone.matches ? page.scrollTop : host.scrollTop);
    let { trips } = first;
    let follows = false;
    const start = () => {
      const back = left.get(lies.of);
      const lead = host.querySelector("[data-start]");
      if (phone.matches) {
        const top = page.scrollTop + host.closest(".sheet").getBoundingClientRect().top;
        // The next paper of a pile takes the window; a pile just pressed keeps its name.
        const next = follows && lies.trips === trips;
        // So does a box to type in, or the phone's keyboard would cover it.
        const to = lead?.matches("input")
          ? top
          : (back ?? (next ? top : Math.min(page.scrollTop, top)));
        if (scrollMoves(page, { top: to }))
          page.scrollTo({ top: to, behavior: "instant" });
        trips = lies.trips;
        follows = true;
      } else if (scrollMoves(host, { top: back ?? 0 }))
        host.scrollTo({ top: back ?? 0, behavior: "instant" });
      const now = host.ownerDocument.activeElement;
      if (lead && (now === host.ownerDocument.body || widget.contains(now)))
        // A paper arrives with the keys already on it.
        Focus.to(lead, "move");
    };
    return Stream.merge(
      listenEvents((_send, signal) => {
        // Before the press acts, since by its click the desk may hold something else.
        host.addEventListener("pointerdown", leave, { signal });
        host.addEventListener(
          "keydown",
          ({ key, target }) => {
            if ((key === "Enter" || key === " ") && target.matches("button")) leave();
          },
          { signal },
        );
        nextRender(start);
        // A press on empty space, or on something that then goes, would leave the focus
        // nowhere and the keys dead, so the desk takes it back.
        const doc = host.ownerDocument;
        const hold = () =>
          nextRender(() => {
            const lead = host.querySelector("[data-start]:not(input)");
            if (lead && !signal.aborted && doc.activeElement === doc.body)
              Focus.to(lead, "return");
          });
        doc.addEventListener("click", hold, { signal });
        doc.addEventListener("focusout", hold, { signal });
      }),
      changes,
    ).pipe(
      Stream.tap((next) =>
        Effect.sync(() => {
          if (!next || (next.of === lies.of && next.trips === lies.trips)) return;
          const same = next.of === lies.of;
          lies = next;
          if (same) leave();
          // The desk is drawn anew after this word of it.
          nextRender(start);
        }),
      ),
      Stream.drain,
    );
  },
);

/* On a phone the paper goes the way it is pushed: right to let it in, left to put it out,
 * which asks why. A finger that moves up or down scrolls instead. */
const REACH = 88;
const Swipe = Mount.makeStream("lf-screening/Swipe", {}, (host) =>
  listenEvents((send, signal) => {
    let from = null;
    const on = (type, act) => host.addEventListener(type, act, { signal });
    const settle = () => {
      from = null;
      host.style.transform = "";
      host.removeAttribute("data-push");
    };
    on("pointerdown", (event) => {
      if (event.pointerType === "touch" && !event.target.closest("select, button, a"))
        from = { x: event.clientX, y: event.clientY, off: 0 };
    });
    on("pointermove", (event) => {
      if (!from) return;
      from.off = event.clientX - from.x;
      if (Math.abs(from.off) < 10) return;
      host.style.transform = `translateX(${from.off}px) rotate(${from.off / 60}deg)`;
      host.toggleAttribute("data-push", true);
      host.dataset.push =
        Math.abs(from.off) < REACH ? "some" : from.off > 0 ? "in" : "out";
    });
    on("pointerup", () => {
      const off = from?.off ?? 0;
      settle();
      if (off >= REACH) send(Msg.Judged({ to: "in", reason: "", of: "" }));
      if (off <= -REACH) send(Msg.Asked({ what: "why" }));
    });
    on("pointercancel", settle);
  }),
);

const CopyWords = Command.make(
  "CopyWords",
  { args: { words: Schema.String, what: Schema.String } },
  ({ words, what }) =>
    Effect.promise(() => navigator.clipboard.writeText(words).catch(() => {})).pipe(
      Effect.as(Msg.CopiedIt({ what })),
    ),
);
const SaveFile = Command.make(
  "SaveFile",
  { args: { name: Schema.String, words: Schema.String } },
  ({ name, words }) =>
    Effect.sync(() => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob(["\ufeff", words], { type: "text/csv" }),
      );
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      return Component.noop;
    }),
);

// ---- Recording -------------------------------------------------------------------------

const act = (verb, detail) =>
  RecordAction.make({
    verb,
    detail: { ...detail, at: new Date().toISOString() },
    summary: detail.says,
  });
const SCREENING_KEPT = {
  desk: Kept.atom({
    key: "desk",
    schema: Schema.UndefinedOr(Schema.String),
    defaultValue: () => undefined,
  }),
  pulled: Kept.atom({
    key: "pulled",
    schema: Schema.Array(Schema.String),
    defaultValue: () => [],
  }),
  sought: Kept.atom({
    key: "sought",
    schema: Schema.String,
    defaultValue: () => "",
  }),
  draft: Kept.atom({
    key: "draft",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
};

const keep = ($, name, value) => SCREENING_KEPT[name].set($.props, value);

const CHECKED = {
  out: "Rightly out",
  ask: "Shouldn’t have been put out",
  in: "Should have been in",
};

const SHEETS = ["criteria", "record", "find"];
const DESKS = [...[...LEFT, ...RIGHT].map(([lane]) => lane), ...SHEETS];
const deskOf = (desk) =>
  desk && (DESKS.includes(desk) || desk.startsWith("rule:")) ? desk : START;

const capital = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const settle = ($, to, reason, of = "") => {
  const all = locked($.props);
  const row = all && current(deskOf($.reads.desk), $.model.open, all);
  if (!row || $.props.readonly) return $;
  const { paper } = row;
  // A duplicate is of something. The page knows of what where it has paired the paper with
  // one other, and asks where it hasn't.
  if (reason === "twice" && !of) {
    const pairs = alike(row, all).pairs.filter((each) => each.settled?.on !== "twice");
    const kept =
      pairs.find((each) => each.paper.id === row.kept) ??
      (pairs.length === 1 ? pairs[0] : null);
    if (!kept) return $.evolve({ asking: "twice", soughtTwin: "" });
    of = kept.paper.id;
  }
  const detail = { to, reason, ...(of ? { of } : {}) };
  return $.evolve({ open: null, asking: "" }).run(
    act("judge", {
      paper: paper.id,
      title: paper.title,
      ...detail,
      version: String(all.version),
      says: capital(judgedAs(detail, all.byId)),
    }),
  );
};

/** What a version changes, in words. */
const changed = (changes) =>
  Object.entries(changes)
    .map(([key, to]) => {
      const [of, letter] = key.split(".");
      const lever = LEVERS.find((each) => each[0] === of && each[1] === letter);
      return `${lever?.[2] ?? key}: ${WORDS[to].toLowerCase()}.`;
    })
    .join(" ");
const quoted = (words) =>
  Object.entries(words)
    .map(([part, text]) => `“${CRITERIA[part].name}” now reads: “${text}”`)
    .join(" ");

/** The letter that goes with criteria in new words. */
const rereadOrder = ({ words, before, papers, afresh, mention, version }) => {
  const old = papers.length - afresh.length;
  return [
    ...Object.entries(words).map(
      ([part, text]) =>
        `I have changed what counts under “${CRITERIA[part].name}”. It was: “${before[part]}” It is now: “${text}”`,
    ),
    old
      ? `Read again on that the ${plural(old, "paper")} whose reading wasn’t a plain yes or no.`
      : "",
    afresh.length
      ? `Read afresh, on all four criteria, the ${plural(afresh.length, "paper")} that ${afresh.length === 1 ? "mentions" : "mention"} “${mention}”.`
      : "",
    `Read them under version ${version}, and give me the words each reading rests on. If the new words could turn a paper I haven’t listed, tell me which.`,
  ]
    .filter(Boolean)
    .join(" ");
};

const ORDERS = {
  again: () =>
    "Read sixty of them again, drawn at random, without looking at what you said the first time. How often do you agree with yourself?",
  texts: (papers) =>
    `Find the full texts of the ${plural(papers.length, "paper")} I have let in, and read each against the criteria its abstract couldn’t settle. Tell me where agitation was measured, with the page.`,
  second: (papers, all) =>
    `Send the record as it stands to the second reviewer: all ${all.papers.length} papers, what you proposed and on which words, what I decided and when, under which version of the criteria${all.standingRules.length ? `, and the ${plural(all.standingRules.length, "standing rule")} added during screening` : ""}. They judge without seeing my decisions first. Then show me where we differ.`,
};

/** Strip widget HTML, Markdown emphasis, and links for concise inline excerpts. */
const plainWords = (text) =>
  String(text ?? "")
    .replace(/<lf-[\w-]+[\s\S]*?<\/lf-[\w-]+>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

const clip = (text, max) => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf("? "),
    cut.lastIndexOf("! "),
  );
  if (end >= max * 0.55) return cut.slice(0, end + 1);
  return `${cut.replace(/\s+\S*$/, "").replace(/[.,;:]+$/, "")}…`;
};

/** Live threads on the page, projected to the compact facts the desk and criteria show. */
const Threads = UiAtom.share(
  Atom.make((get) =>
    readThreads(get).threads.map((thread) => {
      const userMsg = thread.msgs.find((m) => m.author === "user") ?? thread.msgs[0];
      const agentMsg = thread.msgs.findLast((m) => m.author === "agent") ?? null;
      return {
        id: thread.id,
        item: thread.anchor?.item ?? "",
        resolved: Boolean(thread.resolved),
        count: thread.msgs.length,
        asking: thread.leading?.next_actor === "user",
        unread: Object.keys(thread.unread ?? {}).length > 0,
        userText: plainWords(userMsg?.plainText ?? userMsg?.text ?? ""),
        // A thread the agent opened has no message of the user's to quote.
        userName: userMsg?.author === "agent" ? (userMsg.agent ?? "Claude") : "Sunniva",
        agentText: plainWords(agentMsg?.plainText ?? agentMsg?.text ?? ""),
        agentName: agentMsg?.agent ?? "Claude",
      };
    }),
  ),
  { name: "Screening.threads" },
);

const threadsForPaper = (threads, id) => threads.filter((thread) => thread.item === id);

const threadForRule = (threads, rule) =>
  (rule.thread && threads.find((t) => t.id === rule.thread)) ||
  threads.find((t) => t.item === rule.from) ||
  threads.find((t) => t.item === `criterion-${rule.part}`) ||
  null;

const Screening = Html.component({
  name: "lf-screening",
  props: Schema.Struct({
    ...widgetProps,
    search: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    desk: { provider: SCREENING_KEPT.desk, select: (_model, props) => props },
    pulled: { provider: SCREENING_KEPT.pulled, select: (_model, props) => props },
    sought: { provider: SCREENING_KEPT.sought, select: (_model, props) => props },
    draft: { provider: SCREENING_KEPT.draft, select: (_model, props) => props },
    threads: Threads,
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Travelled({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({
    bar: 0,
    size: {
      width: 0,
      height: 0,
      narrow: typeof matchMedia === "function" && matchMedia(PHONE).matches,
    },
    open: null,
    trips: 0,
    under: START,
    aimed: null,
    aimedRule: null,
    asking: "",
    soughtTwin: "",
    copied: "",
    findFilter: "all",
    shown: null,
  }),
  update: {
    Sized: ($, size) =>
      $.evolve({
        size: { width: size.width, height: size.height, narrow: size.narrow },
      }),
    Barred: ($, { height }) => $.evolve({ bar: height }),
    // A sheet's button pressed again puts the sheet away.
    Went: ($, { to }) => {
      const lies = deskOf($.reads.desk);
      const under = SHEETS.includes(lies) ? $.model.under : lies;
      return $.evolve({
        open: null,
        asking: "",
        aimedRule: null,
        trips: $.model.trips + 1,
        under,
      }).run(
        keep(
          $,
          "desk",
          to === lies && SHEETS.includes(to) && !$.model.open ? under : to,
        ),
      );
    },
    // What lay on the desk waits under the paper, and comes back when it is settled.
    Opened: ($, { id }) => $.evolve({ open: id, aimed: null, asking: "" }),
    Closed: ($) => $.evolve({ open: null, asking: "" }),
    Sought: ($, { words }) => $.run(keep($, "sought", words)),
    Filtered: ($, { filter }) => $.evolve({ findFilter: filter }),
    Aimed: ($, { id }) => ($.model.aimed === id ? $ : $.evolve({ aimed: id })),
    AimedRule: ($, { id }) =>
      $.model.aimedRule === id ? $ : $.evolve({ aimedRule: id }),
    OpenedThread: ($, { thread }) => $.run(OpenThread.make({ thread })),
    Composed: ($, { item }) => $.run(ComposeThread.make({ item })),
    Asked: ($, { what }) => $.evolve({ asking: what }),
    SoughtTwin: ($, { words }) => $.evolve({ soughtTwin: words }),
    Judged: ($, { to, reason, of }) => settle($, to, reason, of),
    Agreed: ($) => {
      const all = locked($.props);
      const row = all && current(deskOf($.reads.desk), $.model.open, all);
      if (!row || row.settled || row.proposal.to === "ask") return $;
      return settle(
        $,
        row.proposal.to,
        row.proposal.to === "out" ? row.proposal.on : "",
      );
    },
    TookBack: ($, { verb, unit }) => $.run(UndoAction.make({ verb, unit })),
    Pulled: ($, { id }) => {
      const { pulled } = $.reads;
      const next = pulled.includes(id)
        ? pulled.filter((each) => each !== id)
        : [...pulled, id];
      return $.run(keep($, "pulled", next));
    },
    Confirmed: ($) => {
      const all = locked($.props);
      const desk = deskOf($.reads.desk);
      const { pulled } = $.reads;
      if (!all || !isMany(desk) || $.props.readonly) return $;
      const papers = twenty(desk, all).map(({ paper }) => paper.id);
      if (!papers.length) return $;
      const back = papers.filter((id) => pulled.includes(id));
      const out = papers.length - back.length;
      const batch = String(
        Math.max(0, ...all.batches.map((each) => Number(each.batch))) + 1,
      );
      const says =
        desk === "twice"
          ? `Confirmed ${plural(out, "duplicate")} together${back.length ? `. Kept ${back.length} apart` : ""}`
          : `Confirmed ${plural(out, "paper")} out together: ${reasonWords(desk).toLowerCase()}${back.length ? `. Pulled back ${back.length}` : ""}`;
      return $.run(
        keep($, "pulled", []),
        act("confirm", {
          batch,
          reason: desk,
          papers,
          back,
          ...(desk === "twice"
            ? {
                kept: Object.fromEntries(
                  papers.map((id) => [id, all.byId.get(id).kept]),
                ),
              }
            : {}),
          version: String(all.version),
          says,
        }),
      );
    },
    Checked: ($, { said }) => {
      const all = locked($.props);
      const row = all && sampled($.model, all);
      if (!row || $.props.readonly) return $;
      const { paper } = row;
      return $.evolve({ open: null }).run(
        act("check", {
          paper: paper.id,
          title: paper.title,
          said,
          version: String(all.version),
          says: `Random check: ${CHECKED[said].toLowerCase()}`,
        }),
      );
    },
    Corrected: ($, { part, to }) => {
      const all = locked($.props);
      const row = all && current(deskOf($.reads.desk), $.model.open, all);
      if (!row || !CRITERIA[part]?.letters[to] || $.props.readonly) return $;
      const reading = `${row.paper.id}/${part}`;
      return $.evolve({ open: row.paper.id }).run(
        act("correct", {
          reading,
          title: row.paper.title,
          to,
          says: `${CRITERIA[part].name}: ${CRITERIA[part].letters[to]}`,
        }),
      );
    },
    Drafted: ($, { key, to }) => {
      const all = locked($.props);
      if (!all) return $;
      const [part, letter] = key.split(".");
      const now =
        key === "mention"
          ? ""
          : part === "words"
            ? all.versions.at(-1).words[letter]
            : all.rules[part][letter];
      const { [key]: _, ...rest } = $.reads.draft;
      const draft = now === to ? rest : { ...rest, [key]: to };
      return $.run(keep($, "draft", draft));
    },
    Dropped: ($) => $.evolve({ trips: $.model.trips + 1 }).run(keep($, "draft", {})),
    Locked: ($) => {
      const all = locked($.props);
      const draft = meant($.reads.draft);
      if (!all || !Object.keys(draft).length || $.props.readonly) return $;
      const { changes, words, mention } = parted(draft);
      const touched = touches($.props, draft);
      const moved = touched.filter((each) => each.moves).length;
      const papers = touched
        .filter((each) => each.reread)
        .map(({ row: { paper } }) => paper.id);
      const version = String(all.version + 1);
      const reworded = Object.keys(words).length > 0;
      if (!reworded && !Object.keys(changes).length) return $;
      const afresh = touched
        .filter((each) => each.named)
        .map(({ row: { paper } }) => paper.id);
      const desk = reworded && papers.length ? "reread" : "criteria";
      return $.evolve({ trips: $.model.trips + 1 }).run(
        keep($, "desk", desk),
        keep($, "draft", {}),
        act("criteria", {
          version,
          changes,
          moved,
          ...(reworded
            ? {
                words,
                papers,
                afresh,
                order: rereadOrder({
                  words,
                  before: all.versions.at(-1).words,
                  papers,
                  afresh,
                  mention,
                  version,
                }),
              }
            : {}),
          says: [
            `Locked version ${version} of the criteria.`,
            quoted(words),
            changed(changes),
            reworded
              ? `Handed over ${plural(papers.length, "paper")} to be read again under it.`
              : `That moves ${plural(moved, "paper")}.`,
          ]
            .filter(Boolean)
            .join(" "),
        }),
      );
    },
    Handed: ($, { what }) => {
      const all = locked($.props);
      if (!all || $.props.readonly) return $;
      const papers = all.lanes["in!"].map(({ paper }) => paper.id);
      return $.run(
        act("hand", {
          what,
          papers: what === "texts" ? papers : [],
          order: ORDERS[what](papers, all),
          says:
            what === "texts"
              ? `Handed over: find ${plural(papers.length, "full text")}`
              : what === "second"
                ? "Handed over: the record, for the second reviewer"
                : "Handed over: read sixty again without looking",
        }),
      );
    },
    Copied: ($, { what }) => {
      const all = locked($.props);
      const words =
        what === "ongoing"
          ? ongoingTable(all)
          : methods($.props.search.value, all).join("\n\n");
      return $.run(CopyWords.make({ words, what }));
    },
    CopiedIt: ($, { what }) => $.evolve({ copied: what }),
    Saved: ($) =>
      $.run(
        SaveFile.make({
          name: "screening-record.csv",
          words: record($.props.search.value, locked($.props)),
        }),
      ),
    Travelled: ($, { id, key }) => {
      const at = () => ({ id, at: key });
      if (key.startsWith("criterion-")) return $.evolve({ shown: at });
      const row = locked($.props)?.byId.get(key);
      if (!row) return $.evolve({ shown: () => ({ id, at: null }) });
      return $.evolve({
        open: key,
        shown: at,
      });
    },
  },
  view: (h, model) => {
    const data = h.props.search?.value;
    if (!data?.papers.length)
      return renderHost(h, (root) =>
        root.children(
          data
            ? h.p.class("wait").children("The search found nothing yet.")
            : (h.props.children ?? []).map((child) => renderSource(h, child)),
        ),
      );
    const desk = deskOf(h.reads.desk);
    const all = standing(h.props, meant(drafted(desk, model.open, h.reads.draft)));
    return renderHost(h, (root) =>
      root
        .class(`at-${model.open ? "one" : desk}`)
        .style({ "--bar": `${model.bar}px` })
        .children(
          criteria(h, model, all),
          h.div
            .key("desk")
            .class("desk")
            .children(
              picture(h, model, all),
              piles(h, all),
              sheet(h, model, all, data),
            ),
        ),
    );
  },
});

/** A draft without what says nothing: blank words, and papers named for no new words. */
const meant = (draft) => {
  const said = Object.entries(draft)
    .map(([key, to]) => [key, to.trim()])
    .filter(([, to]) => to);
  const reworded = said.some(([key]) => key.startsWith("words."));
  return Object.fromEntries(said.filter(([key]) => key !== "mention" || reworded));
};

/** Every paper a draft of the criteria bears on, whether or not it would move: those read
 *  the way it changes, and those whose reading its new words could turn. */
function touches(props, draft) {
  const now = locked(props);
  const next = fold(props.search.value, props.state, draft);
  const { changes, words, mention } = parted(draft);
  const parts = Object.keys(words);
  return next.papers.flatMap((row, at) => {
    if (row.twinned || row.settled?.on === "twice") return [];
    const letter = (part) => row.code[PARTS.indexOf(part)];
    const was = now.papers[at];
    const named = parts.length > 0 && holds(wholeText(row.paper), mention);
    const reread = named || parts.some((part) => !plain(part, letter(part)));
    if (!reread && !PARTS.some((part) => changes[`${part}.${letter(part)}`])) return [];
    const moves =
      was.lane !== row.lane ||
      (row.lane === "new" && was.proposal.to !== row.proposal.to);
    return [{ row, was, reread, named, moves }];
  });
}

// ---- The picture -----------------------------------------------------------------------

const paperMarks = (element, { id, title }) =>
  itemMarks(element, id, null, { label: title });

/** The colour of a mark: what its paper is, or that it wants the reviewer's eye. */
const tone = ({ settled, flag, lane, proposal }) =>
  settled ? settled.to : lane === "reread" ? "out" : flag ? "ask" : proposal.to;

function picture(h, model, all) {
  const { size, aimed, aimedRule } = model;
  const desk = deskOf(h.reads.desk);
  const { narrow } = size;
  const { bank, pitch, tall, small, tallOf, spots, heads } = arrange(size, all.lanes);
  const threads = h.reads.threads ?? [];
  const discussed = new Set(threads.map(({ item }) => item).filter(Boolean));
  const draft = meant(drafted(desk, model.open, h.reads.draft));
  const drafting = Object.keys(draft).length > 0;
  const on = current(desk, model.open, all);
  const carded =
    model.open || ONE.includes(desk) || desk === "check" ? on?.paper.id : null;
  const activeRuleId =
    aimedRule ?? (desk.startsWith("rule:") && !model.open ? desk.slice(5) : null);
  const activeRule = activeRuleId
    ? (all.standingRules.find((each) => each.id === activeRuleId) ?? null)
    : null;
  const inHand = new Set(
    (activeRule
      ? [...activeRule.moved, ...activeRule.unsure].map((id) => ({ paper: { id } }))
      : model.open
        ? []
        : isMany(desk)
          ? twenty(desk, all)
          : drafting
            ? touches(h.props, draft)
                .filter((each) => each.moves || each.reread)
                .map(({ row }) => row)
            : []
    ).map(({ paper }) => paper.id),
  );
  const found =
    desk === "find" && !model.open
      ? seekFiltered(h.reads.sought, model.findFilter, all, discussed)
      : null;
  const lit = activeRule
    ? new Set(activeRule.checked)
    : found
      ? new Set(found.map(({ paper }) => paper.id))
      : null;
  const tipped = aimed && all.byId.get(aimed);
  return h.div
    .key("picture")
    .class(`picture${narrow ? " narrow" : ""}${drafting ? " drafting" : ""}`)
    .attr("role", "group")
    .attr("aria-label", `${all.waiting} papers waiting, ${all.settled} settled`)
    .style({
      "--px": `${pitch}px`,
      "--py": `${tall}px`,
      "--sx": `${small}px`,
      "--sy": `${tallOf(small)}px`,
      "--bank": `${bank}px`,
    })
    .onMount(Field())
    .children(
      h.p
        .key("left")
        .class("total")
        .children(
          h.b.children(String(all.waiting)),
          // Some of them wait to be read again first.
          all.lanes.reread.length ? " waiting" : " waiting for you",
        ),
      h.p
        .key("right")
        .class("total mine")
        .children(h.b.children(String(all.settled)), " settled by you"),
      narrow || !size.width
        ? null
        : heads.map(({ lane, x, y, count }) => {
            const style = { transform: `translate(${x}px, ${y}px)` };
            const words = [
              h.span.children(NAMES[lane], h.i.children(` ${aside(lane, all)}`)),
              h.span.class("n").children(String(count)),
            ];
            return h.button
              .key(`h-${lane}`)
              .class(`pile${desk === lane && !drafting ? " on" : ""}`)
              .attr("type", "button")
              .attr("aria-pressed", String(desk === lane))
              .style(style)
              .on("click", Msg.Went({ to: lane }))
              .children(words);
          }),
      size.width
        ? all.papers.map((row) => {
            const { paper, settled } = row;
            const spot = spots.get(paper.id);
            const state = settled ? "done" : "wait";
            const held = carded === paper.id || inHand.has(paper.id);
            const dim = lit && !lit.has(paper.id);
            const noted = discussed.has(paper.id);
            return (
              // The paper on the desk is commented on there, and Leaf takes a datum once.
              (carded === paper.id ? h.i.key(paper.id) : paperMarks(h.i, paper))
                .class(
                  `mark ${tone(row)} ${state}${held ? " held" : ""}${dim ? " dim" : ""}${PARTS.includes(row.lane) ? " small" : ""}${noted ? " noted" : ""}`,
                )
                .style({ transform: `translate(${spot.x}px, ${spot.y}px)` })
                .on("click", Msg.Opened({ id: paper.id }))
                .on("pointerenter", ({ pointerType }) =>
                  pointerType === "touch" ? undefined : Msg.Aimed({ id: paper.id }),
                )
                .on("pointerleave", Msg.Aimed({ id: null }))
            );
          })
        : null,
      tipped && !narrow ? tip(h, tipped, spots.get(aimed), size, bank) : null,
    );
}

const standsAs = (row) =>
  row.settled
    ? row.settled.on === "twice"
      ? "Removed as a duplicate"
      : row.settled.to === "in"
        ? "You let it in"
        : `You put it out: ${reasonWords(row.settled.on).toLowerCase()}`
    : row.lane === "reread"
      ? "To be read again under the new words"
      : row.flag === "later"
        ? "Left for later"
        : row.flag === "back"
          ? "You pulled it back"
          : row.flag === "missed"
            ? "Put out wrongly, found in the random check"
            : row.flag === "moved"
              ? "Settled under older criteria, to look at again"
              : row.lane === "check"
                ? "Drawn for the random check"
                : proposed(row.proposal);
const proposed = ({ to, on }) =>
  on === "twice"
    ? "Likely a duplicate"
    : to === "in"
      ? "Likely in"
      : to === "out"
        ? `Likely out: ${reasonWords(on).toLowerCase()}`
        : `Doubtful: ${CRITERIA[on].name.toLowerCase()}`;

const tip = (h, row, { x, y }, { width, height }, bank) =>
  h.div
    .key("tip")
    .class("tip")
    .attr("aria-hidden", "true")
    .style({
      // Over the desk, clear of the marks and of what Leaf hangs on them.
      ...(x < bank ? { left: `${bank + 10}px` } : { right: `${bank + 10}px` }),
      ...(y < height / 2 ? { top: `${y - 4}px` } : { bottom: `${height - y - 20}px` }),
    })
    .children(
      h.b.children(row.paper.title),
      h.span.children(cite(row.paper)),
      h.span.children(standsAs(row)),
    );

/** What a pile's name carries beside it: what the random check has found so far, and how
 *  many doubtful papers were left for later. */
const aside = (lane, { sample: { wrong, read }, lanes }) => {
  if (lane === "check") return read ? `${wrong} wrong in ${read}` : "";
  const later = (lanes[lane] ?? []).filter(({ flag }) => flag === "later").length;
  return later ? `${later} for later` : "";
};

/** The papers whose title or abstract holds every word sought, in the order they stand. */
const seek = (sought, all, where = wholeText) =>
  sought.trim() ? all.papers.filter(({ paper }) => holds(where(paper), sought)) : null;

const seekFiltered = (sought, filter, all, discussed) => {
  const base = sought.trim()
    ? all.papers.filter(({ paper }) => holds(wholeText(paper), sought))
    : filter === "all"
      ? null
      : all.papers;
  if (!base) return null;
  if (filter === "reread")
    return base.filter(
      ({ paper }) =>
        Boolean(paper.was) ||
        all.standingRules.some((r) => r.unsure.includes(paper.id)),
    );
  if (filter === "discussed")
    return base.filter(({ paper }) => discussed.has(paper.id));
  if (filter === "waiting") return base.filter((row) => !row.settled);
  if (filter === "settled") return base.filter((row) => Boolean(row.settled));
  return base;
};

const ruleCount = (rule) => {
  const open = rule.unsureOpen?.length ?? rule.unsure.length;
  return (
    [
      rule.moved.length ? `${rule.moved.length} moved` : "",
      open ? `${open} unsure` : "",
    ]
      .filter(Boolean)
      .join(", ") || `${rule.checked.length} checked`
  );
};

/** The piles as a row of buttons, for a window too narrow to press the marks. */
const piles = (h, all) => {
  const desk = deskOf(h.reads.desk);
  return h.div
    .key("piles")
    .class("piles")
    .attr("role", "group")
    .attr("aria-label", "Piles")
    .children(
      [...LEFT, ...RIGHT]
        .filter(([lane]) => all.lanes[lane].length)
        .map(([lane, name]) =>
          h.button
            .key(lane)
            .class(desk === lane ? "on" : "")
            .attr("type", "button")
            .attr("aria-pressed", String(desk === lane))
            .on("click", Msg.Went({ to: lane }))
            .children(
              name,
              all.lanes[lane]
                ? h.span.class("n").children(` ${all.lanes[lane].length}`)
                : null,
              aside(lane, all) ? h.i.children(`, ${aside(lane, all)}`) : null,
            ),
        ),
      all.standingRules.map((rule) =>
        h.button
          .key(`prule-${rule.id}`)
          .class(desk === `rule:${rule.id}` ? "on" : "")
          .attr("type", "button")
          .attr("aria-pressed", String(desk === `rule:${rule.id}`))
          .on("click", Msg.Went({ to: `rule:${rule.id}` }))
          .children(rule.fromLabel, h.span.class("n").children(` ${ruleCount(rule)}`)),
      ),
    );
};

// ---- The criteria at the head ----------------------------------------------------------

const criteria = (h, model, all) => {
  const now = all.versions.at(-1);
  const desk = deskOf(h.reads.desk);
  const words = {
    ...now.words,
    ...parted(meant(drafted(desk, model.open, h.reads.draft))).words,
  };
  const threads = h.reads.threads ?? [];
  const { narrow } = model.size;
  const drawCriterion = (part) => {
    const partRules = all.standingRules.filter((each) => each.part === part);
    const skipLevers = partRules.flatMap((each) => each.levers ?? []);
    const criterionThread = threads.find((t) => t.item === `criterion-${part}`);
    const extra = amended(part, all.rules, skipLevers);
    return itemMarks(h.div, `criterion-${part}`, null, { label: CRITERIA[part].name })
      .class("criterion")
      .children(
        h.div.class("criterion-head").children(
          h.h2.children(CRITERIA[part].name),
          h.button
            .class("criterion-ask quiet")
            .attr("type", "button")
            .attr(
              "aria-label",
              criterionThread
                ? `Open thread on ${CRITERIA[part].name}`
                : `Comment on ${CRITERIA[part].name}`,
            )
            .on(
              "click",
              criterionThread
                ? Msg.OpenedThread({ thread: criterionThread.id })
                : Msg.Composed({ item: `criterion-${part}` }),
            )
            .children(criterionThread ? "Thread" : "Ask"),
        ),
        h.p.children(words[part], extra ? ` ${extra}` : null),
        partRules.map((rule) => {
          const active = desk === `rule:${rule.id}` && !model.open;
          return h.button
            .key(`rule-${rule.id}`)
            .class(`standing-rule${active ? " on" : ""}`)
            .attr("type", "button")
            .attr("aria-pressed", String(active))
            .on("click", Msg.Went({ to: `rule:${rule.id}` }))
            .on("pointerenter", ({ pointerType }) =>
              pointerType === "touch" ? undefined : Msg.AimedRule({ id: rule.id }),
            )
            .on("pointerleave", Msg.AimedRule({ id: null }))
            .on("focus", Msg.AimedRule({ id: rule.id }))
            .on("blur", Msg.AimedRule({ id: null }))
            .children(
              h.span.class("rule-say").children(rule.rule),
              " ",
              h.span
                .class("rule-reach")
                .children(`${rule.fromLabel} · ${ruleCount(rule)}`),
            );
        }),
      );
  };
  return h.section
    .key("criteria")
    .class("criteria")
    .attr("aria-label", "Criteria")
    .children(
      narrow ? null : PARTS.map(drawCriterion),
      h.div
        .key("version")
        .class("version")
        .children(
          h.p.children(
            h.b.children(`Version ${now.version}`),
            h.span.children(`locked ${day(now.at)}`),
          ),
          h.div.class("to").children(
            h.button
              .key("change")
              .class(desk === "criteria" ? "quiet on" : "quiet")
              .attr("type", "button")
              .on("click", Msg.Went({ to: "criteria" }))
              .children("Change"),
            h.button
              .key("record")
              .class(desk === "record" ? "quiet on" : "quiet")
              .attr("type", "button")
              .on("click", Msg.Went({ to: "record" }))
              .children("Record"),
            h.button
              .key("find")
              .class(desk === "find" ? "quiet on" : "quiet")
              .attr("type", "button")
              .on("click", Msg.Went({ to: "find" }))
              .children("Find"),
          ),
        ),
      narrow
        ? h.details
            .key("phone-criteria")
            .class("phone-criteria")
            .attr("data-lf-open-key", "phone-criteria")
            .children(
              itemMarks(h.summary, "phone-criteria", null, {
                label: "Criteria and standing rules",
              }).children(
                `Criteria and ${plural(all.standingRules.length, "standing rule")}`,
              ),
              h.div.class("phone-criteria-list").children(PARTS.map(drawCriterion)),
            )
        : null,
    );
};

// ---- The desk --------------------------------------------------------------------------

function sheet(h, model, all, data) {
  const desk = deskOf(h.reads.desk);
  const draw =
    model.open && sampled(model, all)
      ? checking(h, model, all)
      : model.open || ONE.includes(desk)
        ? single(h, model, all)
        : desk.startsWith("rule:")
          ? ruled(h, model, all, desk.slice(5))
          : desk === "criteria"
            ? editor(h, model, all)
            : desk === "record"
              ? ledger(h, model, all, data)
              : desk === "find"
                ? finding(h, model, all)
                : isList(desk)
                  ? listed(h, model, all)
                  : desk === "check"
                    ? checking(h, model, all)
                    : many(h, model, all);
  return h.section
    .key("sheet")
    .class(`sheet on-${desk.startsWith("rule:") ? "rule" : desk}`)
    .attr("aria-label", "Desk")
    .children(draw);
}

// What was done last, with its undo, in one line that is always there.
const lately = (h, all) => {
  const { last } = all;
  const today = last && day(last.at) === day(new Date().toISOString());
  return h.p
    .key("last")
    .class("last")
    .attr("aria-live", "polite")
    .children(
      last
        ? [
            h.span.children(
              `${today ? "Last" : day(last.at)}: ${last.words}`,
              // Its reason, told once the reviewer has judged without it.
              today && last.verb === "check" && all.byId.get(last.unit)
                ? `, “${reasonWords(all.byId.get(last.unit).first.on).toLowerCase()}”`
                : null,
            ),
            h.button
              .class("quiet")
              .attr("type", "button")
              .attr("title", "Undo (z)")
              .attr("aria-keyshortcuts", "z")
              .on("click", Msg.TookBack({ verb: last.verb, unit: last.unit }))
              .children("Undo"),
          ]
        : null,
    );
};

const head = (h, model, all, name, place) =>
  h.div
    .key("top")
    .class("top")
    .children(
      h.p
        .class("where")
        .children(
          h.b.children(name),
          model.open
            ? h.button
                .class("quiet")
                .attr("type", "button")
                .on("click", Msg.Closed())
                .children("Back")
            : place
              ? ` ${place}`
              : "",
        ),
      lately(h, all),
    );

const scroller = (h, { trips }, of, ...children) =>
  h.div.key("scroll").class("scroll").onMount(Fresh({ of, trips })).children(children);

/** An abstract with the agent's evidence marked: the words that decide, and the rest. */
function abstract(h, { paper, proposal }, marked) {
  const spans = marked
    ? PARTS.flatMap((part) => {
        const span = paper.says[KEY[part]];
        return span ? [{ part, from: span[0], to: span[1] }] : [];
      })
        // Two criteria can rest on overlapping words; the deciding one keeps them.
        .sort((a, b) => (b.part === proposal.on) - (a.part === proposal.on))
        .reduce(
          (kept, each) =>
            kept.some(({ from, to }) => each.from < to && from < each.to)
              ? kept
              : [...kept, each],
          [],
        )
        .sort((a, b) => a.from - b.from)
    : [];
  return paragraphs(paper.abstract).map(({ head, from, to }) => {
    const parts = [];
    let at = from;
    for (const span of spans) {
      const start = Math.max(span.from, at);
      const end = Math.min(span.to, to);
      if (start >= end) continue;
      parts.push(paper.abstract.slice(at, start));
      parts.push(
        h.mark
          .key(`${span.part}-${start}`)
          .class(span.part === proposal.on ? "decides" : "bears")
          .children(paper.abstract.slice(start, end)),
      );
      at = end;
    }
    parts.push(paper.abstract.slice(at, to));
    return h.p
      .key(String(from))
      .children(head ? h.b.class("h").children(`${head} `) : null, parts);
  });
}

const about = (h, { paper }, threads = []) => {
  const paperThread = threadsForPaper(threads, paper.id)[0] ?? null;
  return h.p
    .key("cite")
    .class("cite")
    .children(
      h.span.children(cite(paper)),
      paper.kind ? h.span.children(paper.kind) : null,
      h.a
        .attr("href", paper.url)
        .attr("target", "_blank")
        .attr("rel", "noopener")
        .children("Europe PMC"),
      paperThread
        ? null
        : h.button
            .key("ask-paper")
            .class("quiet cite-ask")
            .attr("type", "button")
            .on("click", Msg.Composed({ item: paper.id }))
            .children("Comment"),
    );
};

/** Live conversation or standing rule on this paper, with one press to open the thread. */
function exchange(h, row, all, threads) {
  const { paper } = row;
  const direct = threadsForPaper(threads, paper.id);
  if (direct.length) {
    const t = direct.at(-1);
    const rule = all.standingRules.find((r) => r.from === paper.id) ?? null;
    return h.div
      .key(`exchange-${t.id}`)
      .class("exchange")
      .children(
        h.p.class("ex-who").children(t.userName),
        h.div.class("ex-body").children(
          h.q.children(clip(t.userText, 195)),
          t.agentText
            ? h.p.class("ex-reply").children(
                h.b.children(`${t.agentName}: `),
                clip(t.agentText, 195),
                " ",
                h.button
                  .class("quiet")
                  .attr("type", "button")
                  .on("click", Msg.OpenedThread({ thread: t.id }))
                  .children(t.asking ? "Answer" : "Read exchange"),
                rule
                  ? [
                      " · ",
                      h.button
                        .class("quiet")
                        .attr("type", "button")
                        .on("click", Msg.Went({ to: `rule:${rule.id}` }))
                        .children(`${rule.checked.length} checked`),
                    ]
                  : null,
              )
            : h.p.class("ex-reply").children(
                "Waiting for reply · ",
                h.button
                  .class("quiet")
                  .attr("type", "button")
                  .on("click", Msg.OpenedThread({ thread: t.id }))
                  .children("Open thread"),
              ),
        ),
      );
  }
  const hit = all.standingRules.find(
    (r) => r.moved.includes(paper.id) || r.unsure.includes(paper.id),
  );
  if (!hit) return null;
  const ruleThread = threadForRule(threads, hit);
  return h.div
    .key(`rule-hit-${hit.id}`)
    .class("exchange")
    .children(
      h.p.class("ex-who").children(CRITERIA[hit.part].short),
      h.div.class("ex-body").children(
        h.p.class("ex-reply").children(
          h.b.children(hit.rule),
          " — from ",
          h.button
            .class("quiet")
            .attr("type", "button")
            .on("click", Msg.Opened({ id: hit.from }))
            .children(hit.fromLabel),
          ruleThread
            ? [
                " · ",
                h.button
                  .class("quiet")
                  .attr("type", "button")
                  .on("click", Msg.OpenedThread({ thread: ruleThread.id }))
                  .children("Read exchange"),
              ]
            : null,
          " · ",
          h.button
            .class("quiet")
            .attr("type", "button")
            .on("click", Msg.Went({ to: `rule:${hit.id}` }))
            .children(`${hit.checked.length} reached`),
        ),
      ),
    );
}

/** What the agent read, criterion by criterion, with the words it read it from. Pressing
 *  a reading corrects it, and the proposal follows. */
const readings = (h, { code, paper, proposal, waits }) =>
  h.div
    .key("readings")
    .class("readings")
    .children(
      PARTS.map((part, at) => {
        const { name, letters } = CRITERIA[part];
        const turns = proposal.to !== "in" && proposal.on === part;
        const span = paper.says[KEY[part]];
        const prev = paper.was?.[part];
        return h.div
          .key(part)
          .class(
            `reading${turns ? " turns" : ""}${code[at] !== paper.code[at] || prev ? " changed" : ""}`,
          )
          .children(
            h.span.key("name").class("name").children(name),
            h.div
              .key("read")
              .class("read")
              .children(
                h.label.children(
                  h.span.class("value").children(letters[code[at]]),
                  h.select
                    .attr("aria-label", name)
                    .value(code[at])
                    .on("change", ({ value }) => Msg.Corrected({ part, to: value }))
                    .children(
                      Object.entries(letters).map(([letter, words]) =>
                        h.option
                          .key(letter)
                          .attr("value", letter)
                          .attr("selected", letter === code[at] ? "" : undefined)
                          .children(words),
                      ),
                    ),
                ),
                code[at] !== paper.code[at]
                  ? h.span
                      .class("was")
                      .children(`Claude read: ${letters[paper.code[at]]}`)
                  : prev
                    ? h.span.class("was").children(`Was: ${letters[prev]}`)
                    : null,
                span ? h.q.children(paper.abstract.slice(...span)) : null,
                waits.has(part)
                  ? h.span
                      .class("why-ask")
                      .children("To be read again under the new words.")
                  : paper.why?.[part] && code[at] === paper.code[at]
                    ? h.span.class("why-ask").children(paper.why[part])
                    : null,
              ),
          );
      }),
    );

/** The papers this one may double, each to be opened, and where it stands. */
function doubles(h, row, all) {
  const { settled, twinned } = row;
  const { pairs, kin } = alike(row, all);
  const each = (other) =>
    h.li.key(other.paper.id).children(
      h.button
        .class("quiet")
        .attr("type", "button")
        .on("click", Msg.Opened({ id: other.paper.id }))
        .children(cite(other.paper)),
      h.span.children(standsAs(other)),
    );
  const group = (key, name, others, turns = false, note = null) =>
    others.length
      ? h.div
          .key(key)
          .class(`double${turns ? " turns" : ""}`)
          .children(
            h.p.children(name),
            h.ul.children(
              others.map(each),
              note ? h.li.key("note").children(h.span.children(note)) : null,
            ),
          )
      : null;
  const kept = settled?.on === "twice" && all.byId.get(settled.of);
  return [
    group("kept", "The same as", kept ? [kept] : []),
    group(
      "pairs",
      "Looks the same as",
      pairs.filter((other) => other !== kept),
      twinned && !settled,
    ),
    group(
      "kin",
      "Same trial",
      kin.filter((other) => other !== kept),
      false,
      row.paper.trial,
    ),
  ];
}

function turn(h, { flag, was, waits }) {
  const words =
    flag === "moved"
      ? `You ${was.to === "in" ? "let it in" : "put it out"} on ${day(was.at)}, under version ${was.version}. ${waits.size ? "It is to be read again under the new words." : "The criteria have changed since on what that turns on."}`
      : flag === "back"
        ? "You pulled it back from a batch."
        : flag === "missed"
          ? "Claude put it out and you disagreed, in the random check."
          : null;
  return words ? h.p.key("turn").class("turn").children(words) : null;
}

/** Which paper a duplicate is of, where the page can't tell. */
const Lead = Mount.makeStream("lf-screening/Lead", {}, (host) =>
  listenEvents(() => {
    nextRender(() => Focus.to(host, "move"));
  }),
);
function which(h, { soughtTwin }, row, all) {
  const { pairs, kin } = alike(row, all);
  const near = [...pairs, ...kin];
  const found = (seek(soughtTwin, all, ({ title }) => title) ?? near)
    .filter((each) => each !== row && each.settled?.on !== "twice")
    .slice(0, 5);
  return h.div
    .key("which")
    .class("which")
    .children(
      h.input
        .key("twin")
        .class("sought")
        .attr("type", "search")
        .attr("aria-label", "The same as which paper? Words of its title")
        .attr("placeholder", "The same as which paper? Words of its title")
        .value(soughtTwin)
        .onMount(Lead())
        .on("input", ({ value }) => Msg.SoughtTwin({ words: value }))
        .on("keydown", ({ key }) =>
          key === "Enter" && soughtTwin && found.length
            ? Msg.Judged({ to: "out", reason: "twice", of: found[0].paper.id })
            : key === "Escape"
              ? Msg.Asked({ what: "" })
              : undefined,
        ),
      h.ul.key("near").children(
        found.map(({ paper }) =>
          h.li.key(paper.id).children(
            h.button
              .class("title")
              .attr("type", "button")
              .on("click", Msg.Judged({ to: "out", reason: "twice", of: paper.id }))
              .children(paper.title),
            h.span.children(cite(paper)),
          ),
        ),
      ),
    );
}

/** A word whose first letter is its key. */
const byLetter = (h, word) =>
  h.span.children(h.span.class("key").children(word.charAt(0)), word.slice(1));

function single(h, model, all) {
  const desk = deskOf(h.reads.desk);
  const row = current(desk, model.open, all);
  if (!row) return done(h, model, all);
  const { paper, settled, proposal } = row;
  const pile = all.lanes[desk] ?? [];
  const fits = settled || proposal.to === "ask" || row.flag ? null : proposal;
  const place = `${pile.length} left`;
  const name = model.open ? standsAs(row) : NAMES[desk];
  const says = (to, reason = "") => Msg.Judged({ to, reason, of: "" });
  const rows = [
    ...(fits
      ? [
          {
            id: "screening.agree",
            title: "As proposed",
            keys: ["Enter"],
            message: Msg.Agreed(),
          },
        ]
      : []),
    { id: "screening.in", title: "In", keys: ["i"], message: says("in") },
    ...REASONS.map((reason, at) => ({
      id: `screening.out-${reason}`,
      title: `Out: ${reasonWords(reason).toLowerCase()}`,
      keys: [String(at + 1)],
      message: says("out", reason),
    })),
    { id: "screening.later", title: "Later", keys: ["l"], message: says("later") },
    ...(all.last
      ? [
          {
            id: "screening.undo",
            title: "Undo last",
            keys: ["z"],
            message: Msg.TookBack({ verb: all.last.verb, unit: all.last.unit }),
          },
        ]
      : []),
  ];
  return withKeys(h, { title: "Judging a paper", rows, at: "host" }, (keys) => [
    head(h, model, all, name, place),
    scroller(
      h,
      model,
      `paper-${paper.id}-${row.code}`,
      h.div
        .key("frame")
        .class("card-frame")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          paperMarks(h.article, paper)
            .key("card")
            .class("card")
            .onMount(Swipe())
            .children(
              about(h, row, h.reads.threads ?? []),
              h.h2.key("title").children(paper.title),
              turn(h, row),
              exchange(h, row, all, h.reads.threads ?? []),
              doubles(h, row, all),
              readings(h, row),
              h.div
                .key("abstract")
                .class("abstract")
                .children(abstract(h, row, true)),
            ),
        ),
    ),
    h.div
      .key("bar")
      .onMount(Bar())
      .class(`bar${model.asking === "why" ? " asking" : ""}`)
      .children(
        model.asking === "twice" ? which(h, model, row, all) : null,
        settled
          ? h.p
              .key("was")
              .class("was")
              .children(
                `${standsAs(row)}, on ${day(settled.at)}. `,
                settled.by === "twenty"
                  ? "It was one of a batch."
                  : settled.by === "check"
                    ? "It was in the random check."
                    : null,
              )
          : null,
        keys
          .control(h.button.key("in"), "screening.in")
          .class(`in${fits?.to === "in" ? " fits" : ""}`)
          .attr("type", "button")
          .on("click", says("in"))
          .children(
            fits?.to === "in" ? keys.badge(h.kbd, "screening.agree") : null,
            byLetter(h, "In"),
          ),
        h.button
          .key("out")
          .class("out ask-why")
          .attr("type", "button")
          .attr("aria-expanded", String(model.asking === "why"))
          .on("click", Msg.Asked({ what: model.asking ? "" : "why" }))
          .children("Out"),
        h.div
          .key("why")
          .class("why")
          .attr("role", "group")
          .attr("aria-label", "Out, because")
          .children(
            h.span.class("because").children("Out on"),
            REASONS.map((reason) =>
              keys
                .control(h.button.key(reason), `screening.out-${reason}`)
                .class(`out${fits?.to === "out" && fits.on === reason ? " fits" : ""}`)
                .attr("type", "button")
                .on("click", says("out", reason))
                .children(
                  keys.badge(
                    h.kbd,
                    fits?.to === "out" && fits.on === reason
                      ? "screening.agree"
                      : `screening.out-${reason}`,
                  ),
                  (CRITERIA[reason] ?? TWICE).short,
                ),
            ),
          ),
        keys
          .control(h.button.key("later"), "screening.later")
          .class("later")
          .attr("type", "button")
          .on("click", says("later"))
          .children(byLetter(h, "Later")),
      ),
  ]);
}

/** Nothing left in a pile, and where to go from there. */
function done(h, model, all) {
  const desk = deskOf(h.reads.desk);
  const next = LEFT.find(([lane]) => all.lanes[lane].length);
  return [
    head(h, model, all, next ? NAMES[desk] : "Nothing left", ""),
    scroller(
      h,
      model,
      `done-${desk}`,
      h.div
        .key("done")
        .class("empty")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          h.h2.children(
            next ? "This pile is empty" : `All ${all.papers.length} are settled`,
          ),
          h.p.children(
            next
              ? `${plural(all.waiting, "paper")} still ${all.waiting === 1 ? "waits" : "wait"} for you.`
              : `${all.lanes["in!"].length} go on to full text.`,
          ),
          h.button
            .class("main")
            .attr("type", "button")
            .on("click", Msg.Went({ to: next ? next[0] : "record" }))
            .children(
              next ? `${next[1]}, ${all.lanes[next[0]].length}` : "See the record",
            ),
        ),
    ),
  ];
}

function many(h, model, all) {
  const desk = deskOf(h.reads.desk);
  const { pulled } = h.reads;
  const twice = desk === "twice";
  const rows = twenty(desk, all);
  if (!rows.length) return done(h, model, all);
  const back = rows.filter(({ paper }) => pulled.includes(paper.id)).length;
  const out = rows.length - back;
  return [
    head(
      h,
      model,
      all,
      twice ? NAMES.twice : `Likely out: ${reasonWords(desk).toLowerCase()}`,
      `${rows.length} of ${all.lanes[desk].length}`,
    ),
    scroller(
      h,
      model,
      `many-${rows[0].paper.id}`,
      h.ol
        .key("many")
        .class("many")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          rows.map(({ paper, kept }) => {
            const off = pulled.includes(paper.id);
            if (twice) return pair(h, paper, all.byId.get(kept).paper, off);
            const [before, words, after] = sentence(
              paper.abstract,
              paper.says[KEY[desk]] ?? [0, 0],
            );
            return h.li
              .key(paper.id)
              .class(off ? "off" : "")
              .children(
                h.div.class("what").children(
                  h.button
                    .class("title")
                    .attr("type", "button")
                    .on("click", Msg.Opened({ id: paper.id }))
                    .children(paper.title),
                  h.p.children(before, h.mark.class("decides").children(words), after),
                ),
                h.button
                  .class("pull")
                  .attr("type", "button")
                  .attr("aria-pressed", String(off))
                  .attr("aria-label", `Pull back: ${paper.title}`)
                  .on("click", Msg.Pulled({ id: paper.id }))
                  .children(off ? "Pulled back" : "Pull back"),
              );
          }),
        ),
      h.div
        .key("end")
        .class("end")
        .children(
          h.button
            .class("main")
            .attr("type", "button")
            .on("click", Msg.Confirmed())
            .children(
              twice
                ? back
                  ? out
                    ? `Remove ${out}, keep ${back} apart`
                    : `Keep all ${back} apart`
                  : `Remove ${out === 1 ? "it" : `these ${out}`}`
                : back
                  ? out
                    ? `Put ${out} out, pull back ${back}`
                    : `Pull back all ${back}`
                  : rows.length === 1
                    ? "Put it out"
                    : `Put these ${out} out`,
            ),
        ),
    ),
  ];
}

/** A likely duplicate beside the record that would be kept, with what sets them apart. */
function pair(h, paper, kept, off) {
  const bare = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const mine = paper.title.split(" ");
  const theirs = kept.title.split(" ");
  const differ = (words, others) => {
    const known = new Set(others.map(bare));
    return words.flatMap((word, at) => {
      const said = at ? ` ${word}` : word;
      return known.has(bare(word))
        ? h.span.key(`w${at}`).children(said)
        : [at ? " " : "", h.mark.key(`w${at}`).class("decides").children(word)];
    });
  };
  const record = (key, words, each) =>
    h.div
      .key(key)
      .class("record")
      .children(
        h.button
          .class("title")
          .attr("type", "button")
          .on("click", Msg.Opened({ id: each.id }))
          .children(words),
        h.span.children([cite(each), each.kind].filter(Boolean).join(", ")),
      );
  // How alike they are was measured against one copy, which may not be the one that stays.
  const words = paper.twin === kept.id ? paper.alike.words : null;
  const shared =
    words === null ? null : `${percent(words, 0)} of the abstract the same`;
  return h.li
    .key(paper.id)
    .class(off ? "pair off" : "pair")
    .children(
      h.div.class("what").children(
        record("this", differ(mine, theirs), paper),
        record(
          "kept",
          [
            h.span.key("keeps").class("keeps").children("Keeps "),
            ...differ(theirs, mine),
          ],
          kept,
        ),
        h.p
          .key("shared")
          .children(
            shared && words < 0.5 ? h.mark.class("decides").children(shared) : shared,
          ),
        words !== null && words < 0.8
          ? h.details
              .key("compare")
              .class("pair-compare")
              .attr("data-lf-open-key", `pair-${paper.id}`)
              .children(
                h.summary.children("Compare abstracts"),
                h.div
                  .class("pair-cols")
                  .children(
                    h.div.children(
                      h.b.children(cite(paper)),
                      h.p.children(paper.abstract),
                    ),
                    h.div.children(
                      h.b.children(`Keeps: ${cite(kept)}`),
                      h.p.children(kept.abstract),
                    ),
                  ),
              )
          : null,
      ),
      h.button
        .class("pull")
        .attr("type", "button")
        .attr("aria-pressed", String(off))
        .attr("aria-label", `Keep apart: ${paper.title}`)
        .on("click", Msg.Pulled({ id: paper.id }))
        .children(off ? "Kept apart" : "Keep apart"),
    );
}

/** What stands in a settled pile, or is with the agent to be read again. */
function listed(h, model, all) {
  const desk = deskOf(h.reads.desk);
  const rows = all.lanes[desk];
  if (!rows.length) return done(h, model, all);
  const letter = all.versions.findLast(({ order }) => order);
  const how = ({ settled, was, proposal }) =>
    !settled
      ? !was
        ? proposed(proposal)
        : `You ${was.to === "in" ? "let it in" : "put it out"} on ${day(was.at)}`
      : settled.on === "twice" && all.byId.get(settled.of)
        ? `The same as ${cite(all.byId.get(settled.of).paper)}`
        : `${{ one: "On its own", twenty: "In a batch", check: "In the random check" }[settled.by]}, ${day(settled.at)}`;
  const rest =
    desk === "reread"
      ? all.papers.filter(({ waits, lane }) => waits.size && lane !== "reread")
      : [];
  const line = (row) =>
    h.li.key(row.paper.id).children(
      h.button
        .class("title")
        .attr("type", "button")
        .on("click", Msg.Opened({ id: row.paper.id }))
        .children(row.paper.title),
      h.span.children(cite(row.paper)),
      h.span.children(how(row)),
    );
  return [
    head(h, model, all, NAMES[desk], String(rows.length)),
    scroller(
      h,
      model,
      desk,
      h.div
        .key("listed")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          desk === "reread" && letter
            ? h.div
                .key("letter")
                .class("order sent")
                .children(
                  h.p.class("letter").children(letter.order),
                  h.div.class("acts").children(
                    h.span
                      .class("handed")
                      .children(`Handed over ${day(letter.at)}, no answer yet`),
                    letter === all.versions.at(-1)
                      ? h.button
                          .class("quiet")
                          .attr("type", "button")
                          .on(
                            "click",
                            Msg.TookBack({
                              verb: "criteria",
                              unit: String(letter.version),
                            }),
                          )
                          .children("Take back")
                      : null,
                  ),
                )
            : null,
          h.ul.key("rows").class("found").children(rows.map(line)),
          rest.length
            ? h.div
                .key("rest")
                .class("rest")
                .children(
                  h.h3.children(
                    "Read again too, but settled or out for another reason",
                    h.span.class("n").children(` ${rest.length}`),
                  ),
                  h.ul.class("found").children(rest.map(line)),
                )
            : null,
        ),
    ),
  ];
}

// ---- The random check ------------------------------------------------------------------

/** How often the agent was wrong and what that says of the papers that matter, each as a
 *  range on a scale, which narrows with each paper read. */
function gauge(h, all) {
  const { wrong, read } = all.sample;
  const found = caughtShare(all);
  const line = (key, share, words, [low, high], places, most) => {
    const at = (each) => `${Math.min(1, each / most) * 100}%`;
    const range = `${percent(low, places)} to ${percent(high, places)}`;
    return h.div.key(key).children(
      h.p.children(
        h.b.children(share === null ? range : percent(share, places)),
        h.span.children(words),
        share === null ? null : h.span.class("likely").children(`likely ${range}`),
      ),
      h.div
        .class("scale")
        .attr("aria-hidden", "true")
        .children(
          h.i
            .class("range")
            .style({ left: at(low), right: `calc(100% - ${at(high)})` }),
          share === null ? null : h.i.class("point").style({ left: at(share) }),
        ),
    );
  };
  return h.div
    .key("gauge")
    .class("gauge")
    .children(
      read
        ? line(
            "wrong",
            wrong / read,
            `of what Claude put out was wrong, ${wrong} in ${read}`,
            interval(wrong, read),
            1,
            0.25,
          )
        : null,
      found
        ? line(
            "caught",
            found.share,
            found.share === null
              ? "of the relevant papers caught, as far as can be told yet"
              : "of the relevant papers caught",
            [found.low, found.high],
            0,
            1,
          )
        : null,
    );
}

function checking(h, model, all) {
  const row = sampled(model, all);
  const { sample } = all;
  const place = `${sample.read} read, ${sample.left} left`;
  if (!row)
    return [
      head(h, model, all, NAMES.check, place),
      h.div.key("end").class("empty").children(gauge(h, all)),
    ];
  const options = [
    ["out", "Rightly out", "1"],
    ["ask", "Should have asked", "2"],
    ["in", "Should be in", "3"],
  ];
  const rows = [
    ...options.map(([said, title, key]) => ({
      id: `screening.check-${said}`,
      title,
      keys: [key],
      message: Msg.Checked({ said }),
    })),
    ...(all.last
      ? [
          {
            id: "screening.undo",
            title: "Undo last",
            keys: ["z"],
            message: Msg.TookBack({ verb: all.last.verb, unit: all.last.unit }),
          },
        ]
      : []),
  ];
  return withKeys(h, { title: "Random check", rows, at: "host" }, (keys) => [
    head(h, model, all, NAMES.check, place),
    gauge(h, all),
    scroller(
      h,
      model,
      `check-${row.paper.id}`,
      h.div
        .key("frame")
        .class("card-frame")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          paperMarks(h.article, row.paper)
            .key("card")
            .class("card")
            .children(
              about(h, row, h.reads.threads ?? []),
              h.h2.key("title").children(row.paper.title),
              h.div
                .key("abstract")
                .class("abstract")
                .children(abstract(h, row, false)),
            ),
        ),
    ),
    h.div
      .key("bar")
      .onMount(Bar())
      .class("bar checks")
      .children(
        options.map(([said, title]) =>
          keys
            .control(h.button.key(said), `screening.check-${said}`)
            .class(said === "in" ? "in" : said === "out" ? "out" : "later")
            .attr("type", "button")
            .on("click", Msg.Checked({ said }))
            .children(keys.badge(h.kbd, `screening.check-${said}`), title),
        ),
      ),
  ]);
}

// ---- Changing the criteria -------------------------------------------------------------

const WORDS = { in: "In", ask: "Ask me", out: "Out" };
/** What a draft does to each paper it bears on, said once for every like outcome: the
 *  settled first, then those that move, then those that stay and what still holds them. */
const outcomes = (list) => {
  const stand = (row) =>
    row.lane === "check"
      ? "the random check"
      : row.proposal.to === "ask" || row.flag
        ? "doubtful"
        : row.proposal.to === "in"
          ? "likely in"
          : "likely out";
  const name = ({ row, was, reread, moves }) => {
    if (reread)
      return was.settled
        ? row.settled
          ? [2, "To be read again; your decision stands on another reason"]
          : [0, "To be read again, settled by you"]
        : row.lane === "reread"
          ? [1, "To be read again, waiting for you"]
          : [3, "To be read again, though likely out for another reason"];
    if (!moves && row.lane === "reread")
      return [1, "To be read again before it can move"];
    if (was.settled)
      return row.settled
        ? [5, "Settled by you, and it stands"]
        : [0, "Settled by you, to look at again"];
    if (!moves)
      return [
        6,
        `Still ${standsAs(row).replace(/^[A-Z]/, (first) => first.toLowerCase())}`,
      ];
    return stand(was) === "likely out" && stand(row) === "likely out"
      ? [4, "Still likely out, for another reason"]
      : [3, `From ${stand(was)} to ${row.settled ? "settled" : stand(row)}`];
  };
  const groups = new Map();
  for (const each of list) {
    const [rank, words] = name(each);
    if (!groups.has(words)) groups.set(words, { rank, words, rows: [] });
    groups.get(words).rows.push(each.row);
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank);
};

function editor(h, model, all) {
  const draft = meant(h.reads.draft);
  const now = locked(h.props);
  const drafting = Object.keys(draft).length > 0;
  const { words } = parted(draft);
  const reworded = Object.keys(words).length > 0;
  const touched = drafting ? touches(h.props, draft) : [];
  const moved = touched.filter((each) => each.moves).length;
  const again = touched.filter((each) => each.reread).length;
  const named = touched.filter((each) => each.named).length;
  const mine = touched.filter(({ was, reread }) => reread && was.settled).length;
  const unread = touched.filter(
    ({ row, reread, moves }) => !reread && !moves && row.lane === "reread",
  ).length;
  const backs = touched.filter(({ was, row }) => was.settled && !row.settled).length;
  const readAs = (part, letter) => {
    const rows = now.papers.filter(
      (row) =>
        row.code[PARTS.indexOf(part)] === letter &&
        !row.twinned &&
        row.settled?.on !== "twice",
    );
    const waiting = rows.filter((row) => !row.settled).length;
    return { total: rows.length, waiting };
  };
  const lever = ([of, letter, name]) => {
    const key = `${of}.${letter}`;
    const value = all.rules[of][letter];
    const { total, waiting } = readAs(of, letter);
    return h.fieldset
      .key(key)
      .class(`lever${key in draft ? " changed" : ""}`)
      .children(
        h.legend.children(
          name,
          h.span
            .class("n")
            .children(
              ` ${plural(total, "paper")}${waiting ? `, ${waiting} waiting` : ""}`,
            ),
        ),
        h.span.class("choice").children(
          Object.entries(WORDS).map(([to, word]) =>
            h.button
              .key(to)
              .class(`to-${to}`)
              .attr("type", "button")
              .attr("aria-pressed", String(value === to))
              .on("click", Msg.Drafted({ key, to }))
              .children(word),
          ),
        ),
      );
  };
  return [
    head(
      h,
      model,
      all,
      drafting ? `Version ${now.version + 1}, not locked` : `Version ${now.version}`,
      "",
    ),
    scroller(
      h,
      model,
      "criteria",
      h.div
        .key("levers")
        .class("levers")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          PARTS.map((part) => {
            const key = wordsOf(part);
            return h.div
              .key(part)
              .class("rule")
              .children(
                h.label.children(
                  h.span.children(CRITERIA[part].name),
                  h.textarea
                    .class(key in draft ? "changed" : "")
                    .attr("rows", "1")
                    .value(h.reads.draft[key] ?? now.versions.at(-1).words[part])
                    .on("input", ({ value }) => Msg.Drafted({ key, to: value })),
                ),
                key in draft
                  ? h.label
                      .key("mention")
                      .class("mention")
                      .children(
                        h.span.children("And read afresh any that mention"),
                        h.input
                          .attr("type", "search")
                          .value(h.reads.draft.mention ?? "")
                          .on("input", ({ value }) =>
                            Msg.Drafted({ key: "mention", to: value }),
                          ),
                      )
                  : null,
                LEVERS.filter(([of]) => of === part).map(lever),
              );
          }),
        ),
      drafting
        ? h.div
            .key("moves")
            .class("moves")
            .children(
              outcomes(touched).map(({ rank, words: name, rows }) => {
                const list = h.ul.children(
                  rows.map(({ paper }) =>
                    h.li
                      .key(paper.id)
                      .children(paper.title, h.span.children(` ${cite(paper)}`)),
                  ),
                );
                return rank >= 4
                  ? h.details
                      .key(name)
                      .class("moves-kept")
                      .attr("data-lf-open-key", `moves-${rank}-${rows.length}`)
                      .children(
                        h.summary.children(
                          name,
                          h.span.class("n").children(` ${rows.length}`),
                        ),
                        list,
                      )
                  : h.div
                      .key(name)
                      .children(
                        h.h3.children(
                          name,
                          h.span.class("n").children(` ${rows.length}`),
                        ),
                        list,
                      );
              }),
            )
        : h.ol
            .key("versions")
            .class("versions")
            .children(
              now.versions
                .toReversed()
                .map(({ version, at, changes, reworded: anew }) =>
                  h.li.key(String(version)).children(
                    h.b.children(`Version ${version}`),
                    h.span.children(day(at)),
                    h.span.children(
                      version === 1
                        ? "Written before the first paper was read."
                        : [quoted(anew), changed(changes)].filter(Boolean).join(" "),
                    ),
                    version > 1 && version === now.version
                      ? h.button
                          .class("quiet")
                          .attr("type", "button")
                          .on(
                            "click",
                            Msg.TookBack({ verb: "criteria", unit: String(version) }),
                          )
                          .children("Take back")
                      : null,
                  ),
                ),
            ),
    ),
    drafting
      ? h.div
          .key("bar")
          .onMount(Bar())
          .class("bar lock")
          .children(
            h.button
              .key("lock")
              .class("main")
              .attr("type", "button")
              .on("click", Msg.Locked())
              .children(
                reworded && again
                  ? `Lock version ${now.version + 1}, hand over ${again}`
                  : `Lock version ${now.version + 1}`,
              ),
            h.button
              .key("drop")
              .class("later")
              .attr("type", "button")
              .on("click", Msg.Dropped())
              .children("Leave as it was"),
            h.p
              .key("count")
              .class("counts")
              .children(
                reworded
                  ? [
                      `${plural(again, "paper")} to be read again`,
                      named
                        ? `: ${again - named} whose reading wasn’t plain, ${named} that mention “${parted(draft).mention}”`
                        : ", whose reading wasn’t plain",
                      `. You have settled ${mine} of them.`,
                    ].join("")
                  : [
                      `${moved} of ${plural(touched.length, "paper")} read this way would move`,
                      backs ? `${backs} you have settled among them` : "",
                      unread ? `${unread} have first to be read again` : "",
                    ]
                      .filter(Boolean)
                      .join(", "),
              ),
          )
      : null,
  ];
}

// ---- Standing rule sweep ---------------------------------------------------------------

function ruled(h, model, all, ruleId) {
  const rule = all.standingRules.find((each) => each.id === ruleId);
  if (!rule) return done(h, model, all);
  const threads = h.reads.threads ?? [];
  const thread = threadForRule(threads, rule);
  const origin = all.byId.get(rule.from);
  const item = (id) => {
    const row = all.byId.get(id);
    if (!row) return null;
    const { paper } = row;
    const prev = paper.was?.[rule.part];
    const at = PARTS.indexOf(rule.part);
    const note = paper.why?.[rule.part];
    return h.li
      .key(id)
      .children(
        h.button
          .class("title")
          .attr("type", "button")
          .on("click", Msg.Opened({ id }))
          .children(paper.title),
        h.span.children(cite(paper)),
        h.span.children(
          prev
            ? `${CRITERIA[rule.part].letters[prev]} → ${CRITERIA[rule.part].letters[row.code[at]]}`
            : standsAs(row),
        ),
        prev ? h.span.children(standsAs(row)) : null,
        note ? h.p.class("rule-note").children(note) : null,
      );
  };
  return [
    head(h, model, all, CRITERIA[rule.part].name, `${rule.checked.length} checked`),
    scroller(
      h,
      model,
      `rule-${rule.id}`,
      h.div
        .key("rule-view")
        .class("rule-view")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          h.h2.children(rule.rule),
          h.p.class("rule-meta").children(
            "From ",
            origin
              ? h.button
                  .class("quiet")
                  .attr("type", "button")
                  .on("click", Msg.Opened({ id: rule.from }))
                  .children(origin.paper.title)
              : rule.fromLabel,
            thread
              ? [
                  " · ",
                  h.button
                    .class("quiet")
                    .attr("type", "button")
                    .on("click", Msg.OpenedThread({ thread: thread.id }))
                    .children(thread.asking ? "Answer in thread" : "Open thread"),
                ]
              : null,
            rule.levers?.length
              ? [
                  " · ",
                  h.button
                    .class("quiet")
                    .attr("type", "button")
                    .on("click", Msg.Went({ to: "criteria" }))
                    .children("Criteria"),
                ]
              : null,
          ),
          thread
            ? h.div.class("exchange rule-ex").children(
                h.p.class("ex-who").children(thread.userName),
                h.div.class("ex-body").children(
                  h.q.children(clip(thread.userText, 220)),
                  thread.agentText
                    ? h.p.class("ex-reply").children(
                        h.b.children(`${thread.agentName}: `),
                        clip(thread.agentText, 240),
                        " ",
                        h.button
                          .class("quiet")
                          .attr("type", "button")
                          .on("click", Msg.OpenedThread({ thread: thread.id }))
                          .children("Read full thread"),
                      )
                    : null,
                ),
              )
            : null,
          rule.unsure.length
            ? h.div
                .key("unsure")
                .class("rule-group")
                .children(
                  h.h3.children(
                    "Not sure — for your eye",
                    h.span.class("n").children(` ${rule.unsure.length}`),
                  ),
                  h.ul.class("found").children(rule.unsure.map(item)),
                )
            : null,
          rule.moved.length
            ? h.div
                .key("moved")
                .class("rule-group")
                .children(
                  h.h3.children(
                    "Changed or moved",
                    h.span.class("n").children(` ${rule.moved.length}`),
                  ),
                  h.ul.class("found").children(rule.moved.map(item)),
                )
            : null,
          rule.untouched.length
            ? h.details
                .key("untouched")
                .class("rule-group rule-checked")
                .attr("data-lf-open-key", `rule-checked-${rule.id}`)
                .children(
                  h.summary.children(
                    `Checked, stayed as they were`,
                    h.span.class("n").children(` ${rule.untouched.length}`),
                  ),
                  h.ul.class("found").children(rule.untouched.map(item)),
                )
            : null,
        ),
    ),
  ];
}

// ---- Finding a paper --------------------------------------------------------------------

const FIND_FILTERS = [
  ["all", "All"],
  ["reread", "Re-read"],
  ["discussed", "With thread"],
  ["waiting", "Waiting"],
  ["settled", "Settled"],
];

function finding(h, model, all) {
  const threads = h.reads.threads ?? [];
  const discussed = new Set(threads.map(({ item }) => item).filter(Boolean));
  const found = seekFiltered(h.reads.sought, model.findFilter, all, discussed);
  return [
    head(h, model, all, "Find", found ? plural(found.length, "paper") : ""),
    scroller(
      h,
      model,
      "find",
      h.input
        .key("sought")
        .class("sought")
        .attr("type", "search")
        .attr("aria-label", "Words in a title or abstract")
        .attr("placeholder", "Words in a title or abstract")
        .attr("data-start", "")
        .value(h.reads.sought)
        .on("input", ({ value }) => Msg.Sought({ words: value }))
        .on("keydown", ({ key }) =>
          key === "Enter" && found?.length
            ? Msg.Opened({ id: found[0].paper.id })
            : undefined,
        ),
      h.div
        .key("filters")
        .class("find-filters")
        .attr("role", "group")
        .attr("aria-label", "Filter")
        .children(
          FIND_FILTERS.map(([key, label]) =>
            h.button
              .key(key)
              .class(model.findFilter === key ? "quiet on" : "quiet")
              .attr("type", "button")
              .attr("aria-pressed", String(model.findFilter === key))
              .on("click", Msg.Filtered({ filter: key }))
              .children(label),
          ),
        ),
      h.ul
        .key("found")
        .class("found")
        .children(
          (found ?? []).map((row) =>
            h.li.key(row.paper.id).children(
              h.button
                .class("title")
                .attr("type", "button")
                .on("click", Msg.Opened({ id: row.paper.id }))
                .children(row.paper.title),
              h.span.children(cite(row.paper)),
              h.span.children(standsAs(row)),
              discussed.has(row.paper.id) ? h.span.children("Thread") : null,
            ),
          ),
        ),
    ),
  ];
}

// ---- The record ------------------------------------------------------------------------

/** What came of reading sixty again: how often the two agree, and where they don't. */
function reread(h, data, all) {
  const { of, same, reason, apart } = agreement(data);
  return h.div.class("answer").children(
    h.p.children(
      h.b.children(`${same} of ${of}`),
      ` came out the same, ${reason} of them for the same reason. `,
      apart.length === 1 ? "This one didn’t:" : "These didn’t:",
    ),
    apart.map((id) =>
      h.p
        .key(id)
        .children(
          h.button
            .class("title")
            .attr("type", "button")
            .on("click", Msg.Opened({ id }))
            .children(all.byId.get(id).paper.title),
        ),
    ),
  );
}

const TRIAL_REG = /NCT\d{8}|ISRCTN ?\d{7,8}|ACTRN\d{14}|DRKS\d{8}/g;
const trialRegs = (paper) => [
  ...new Set(
    (paper.abstract.match(TRIAL_REG) ?? []).map((each) => each.replace(/\s+/g, "")),
  ),
];
const ongoingTable = (all) =>
  [
    ["Study", "Journal", "Year", "Trial registration", "Status", "Europe PMC"].join(
      "\t",
    ),
    ...ongoingStudies(all).map((row) =>
      [
        row.paper.title,
        row.paper.journal,
        row.paper.year ?? "",
        trialRegs(row.paper).join(", "),
        standsAs(row),
        row.paper.url,
      ].join("\t"),
    ),
  ].join("\n");

function ledger(h, model, all, data) {
  const first = data.papers.length - data.rerun.length;
  const { lanes, hands } = all;
  const out = PARTS.map((on) => [on, lanes[`${on}!`].length]).filter(([, n]) => n);
  const twice = lanes["twice!"].length;
  const likely = all.papers.filter(
    ({ settled, twinned }) => twinned && !settled,
  ).length;
  const excluded = out.reduce((sum, [, n]) => sum + n, 0);
  const box = (key, ...children) =>
    h.div.key(key).class(`box ${key}`).children(children);
  const chosen = lanes["in!"].map(({ paper }) => paper);
  const ongoing = ongoingStudies(all);
  const order = (what, name) => {
    const handed = hands.get(what);
    const words = ORDERS[what](chosen, all);
    const stale = handed && what === "texts" && handed.papers.length !== chosen.length;
    return h.div
      .key(what)
      .class(`order ${what}`)
      .children(
        h.h3.children(name),
        h.p.class("letter").children(handed ? handed.order : words),
        h.div.class("acts").children(
          handed
            ? h.span
                .class("handed")
                .children(
                  `Handed over ${day(handed.at)}${what === "again" ? "" : ", no answer yet"}`,
                )
            : h.button
                .class("main")
                .attr("type", "button")
                .attr("disabled", what === "texts" && !chosen.length ? "" : undefined)
                .on("click", Msg.Handed({ what }))
                .children("Hand over"),
          stale
            ? h.button
                .class("quiet")
                .attr("type", "button")
                .on("click", Msg.Handed({ what }))
                .children(`Hand over again, for all ${chosen.length}`)
            : null,
          handed && what !== "again"
            ? h.button
                .class("quiet")
                .attr("type", "button")
                .on("click", Msg.TookBack({ verb: "hand", unit: what }))
                .children("Take back")
            : null,
        ),
        handed && what === "again" ? reread(h, data, all) : null,
      );
  };
  return [
    head(
      h,
      model,
      all,
      "Record",
      all.waiting ? `${all.waiting} not settled` : "complete",
    ),
    scroller(
      h,
      model,
      "record",
      h.div
        .key("prisma")
        .class("prisma")
        .attr("tabindex", "-1")
        .attr("data-start", "")
        .children(
          box("found", h.b.children(String(first)), " found in November"),
          box("again", h.b.children(String(data.rerun.length)), " more on Monday"),
          box(
            "removed",
            h.b.children(String(twice)),
            twice === 1 ? " duplicate removed" : " duplicates removed",
            likely
              ? h.p.children(
                  `${likely} more ${likely === 1 ? "looks" : "look"} like it`,
                )
              : null,
          ),
          box(
            "screened",
            h.b.children(String(all.settled - twice)),
            ` of ${all.papers.length - twice} screened`,
            all.waiting ? h.p.children(`${all.waiting} not settled`) : null,
          ),
          box(
            "excluded",
            h.p.children(h.b.children(String(excluded)), " excluded"),
            h.dl.children(
              out.map(([on, n]) =>
                h.div
                  .key(on)
                  .children(h.dt.children(reasonWords(on)), h.dd.children(String(n))),
              ),
            ),
          ),
          box("texts", h.b.children(String(chosen.length)), " to full text"),
        ),
      chosen.length
        ? h.section
            .key("in")
            .class("chosen")
            .children(
              h.h2.children("In"),
              h.ul.children(
                chosen.map((paper) =>
                  h.li.key(paper.id).children(
                    h.button
                      .class("title")
                      .attr("type", "button")
                      .on("click", Msg.Opened({ id: paper.id }))
                      .children(paper.title),
                    h.span.children(cite(paper)),
                    h.a
                      .attr("href", paper.url)
                      .attr("target", "_blank")
                      .attr("rel", "noopener")
                      .children("Full text"),
                  ),
                ),
              ),
            )
        : null,
      ongoing.length
        ? h.section
            .key("ongoing")
            .class("chosen")
            .children(
              h.h2.children(
                "Ongoing studies ",
                h.span.class("n").children(String(ongoing.length)),
              ),
              h.ul.children(
                ongoing.map((row) => {
                  const { paper } = row;
                  const regs = trialRegs(paper);
                  const kin = alike(row, all).kin;
                  return h.li.key(paper.id).children(
                    h.button
                      .class("title")
                      .attr("type", "button")
                      .on("click", Msg.Opened({ id: paper.id }))
                      .children(paper.title),
                    h.span.children(cite(paper)),
                    regs.length ? h.span.children(regs.join(", ")) : null,
                    h.span.children(standsAs(row)),
                    h.a
                      .attr("href", paper.url)
                      .attr("target", "_blank")
                      .attr("rel", "noopener")
                      .children("Europe PMC"),
                    kin.length
                      ? h.span.class("ongoing-kin").children(
                          "Later in search: ",
                          kin.flatMap((other, at) => [
                            at ? ", " : null,
                            h.button
                              .key(other.paper.id)
                              .class("quiet")
                              .attr("type", "button")
                              .on("click", Msg.Opened({ id: other.paper.id }))
                              .children(cite(other.paper)),
                          ]),
                        )
                      : null,
                  );
                }),
              ),
              h.div.class("acts").children(
                h.button
                  .class("quiet")
                  .attr("type", "button")
                  .on("click", Msg.Copied({ what: "ongoing" }))
                  .children(
                    model.copied === "ongoing"
                      ? "Copied table"
                      : "Copy ongoing studies table",
                  ),
              ),
            )
        : null,
      h.section
        .key("methods")
        .class("methods")
        .children(
          h.h2.children("For the methods section"),
          methods(data, all).map((words, at) => h.p.key(String(at)).children(words)),
          h.div.class("acts").children(
            h.button
              .class("quiet")
              .attr("type", "button")
              .on("click", Msg.Copied({ what: "methods" }))
              .children(model.copied === "methods" ? "Copied" : "Copy"),
            h.button
              .class("quiet")
              .attr("type", "button")
              .on("click", Msg.Saved())
              .children(`Save all ${all.papers.length} decisions as a spreadsheet`),
          ),
        ),
      h.section
        .key("orders")
        .class("orders")
        .children(
          order("texts", "Full texts"),
          order("second", "Second reviewer"),
          order("again", "Read again"),
        ),
    ),
  ];
}

export const standIn = (key, data) => {
  if (key.startsWith("criterion-")) return [key, "phone-criteria"];
  const rule = data.search?.value?.rules?.find((r) => r.from === key);
  if (rule) return [key, `criterion-${rule.part}`, "phone-criteria"];
  return data.search?.value?.papers?.some((p) => p.id === key)
    ? [key, "phone-criteria"]
    : [];
};

export default Screening;
