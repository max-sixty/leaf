/* lf-triage: one day's email, and what is left to do about it.
 *
 * The agent works by editing the markup, and never says what it changed: the page works
 * that out (facts.js), and lists the old beside the new until the person accepts it or
 * puts it back. What they set is a `set`, which wakes the agent, since it says how they
 * like their email. Addressing a reply (`reply`), its words (its `lf-draft`) and filing
 * an email away (`archive`) are quiet. `send` wakes the agent, which sends the reply a
 * minute later if it still stands, so it can be taken back as in any mail program. Email
 * that went and wants an answer then stands under the day it's due back. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  ComposeThread,
  Focus,
  itemMarks,
  Kept,
  RecordAction,
  renderHost,
  renderSource,
  scrollIntoView,
  UndoAction,
  viewsOf,
  widgetProps,
  Work,
  withKeys,
} from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { MAC } from "/runtime/lib/keys.js";
import { alignInlineText } from "/runtime/lib/text-alignment.js";
import {
  addressOf,
  headed,
  isMail,
  line,
  nameOf,
  people,
  read,
  reason,
} from "./facts.js";

const Seen = Kept.atom({
  key: "seen",
  schema: Schema.NullOr(Schema.Any),
  defaultValue: () => null,
});
const Id = Schema.NullOr(Schema.String);
const Msg = UiSchema.TaggedEnum({
  Arrived: { open: Id },
  Opened: { mail: Schema.String, how: Schema.Literals(["press", "step", "reveal"]) },
  Stepped: { by: Schema.Number },
  Left: {},
  PickedDay: { day: Schema.String },
  Searched: { words: Schema.String },
  Told: {},
  Set: { fact: Schema.String, to: Schema.String },
  Wrote: { kind: Schema.String, on: Schema.optional(Schema.String) },
  Typed: { name: Schema.String, text: Schema.String },
  Headed: {},
  Filed: { verb: Schema.Literals(["send", "archive"]) },
  Archived: {},
  Undone: { verb: Schema.String, units: Schema.Array(Schema.String) },
  Scrolled: {},
  Accepted: {},
  PutBack: { owners: Schema.Array(Schema.String) },
  ChoseDay: {},
  Seeks: {},
});

// ---------- What acts on the drawn page ----------

const HostRef = Renderer.ref("Triage.host");
const command = (name, args, run) => {
  const make = Command.make(`Triage.${name}`, { args }, (given) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const root = Option.getOrNull(yield* (yield* Renderer.Refs).lookup(HostRef));
      if (root) yield* run(root, given);
    }),
  );
  return (given) => make.make(given).pipe(Command.asNoop);
};
const rowOf = (mail) => `.row[data-mail="${mail}"]`;
const go = (target) => {
  if (!target) return;
  Focus.to(target, "move");
  scrollIntoView(target, { block: "nearest" });
};
const focus = command("focus", { at: Schema.String }, function* (root, { at }) {
  go(root.querySelector(at));
});
/** Turns a page of the open email, whose keys are on the list. */
const turnPage = command("page", {}, function* (root) {
  root
    .querySelector(".open-mail:not([hidden]) .thread")
    ?.scrollBy({ top: innerHeight * 0.6, behavior: "smooth" });
});
/** Shows an email the person or a link went to, and its row in the list. */
const show = command(
  "show",
  { mail: Schema.String, how: Schema.String },
  function* (root, { mail, how }) {
    const views = viewsOf(root);
    const panel = views.members.find(({ id }) => id === mail);
    if (panel && how !== "reveal") yield* views.show(panel);
    const row = root.querySelector(rowOf(mail));
    // On a phone the page scrolls as one, and an email opens at its top.
    if (how !== "reveal" && matchMedia("(width < 52rem)").matches)
      scrollTo({ top: 0, behavior: "instant" });
    if (how === "step") go(row);
    else if (row?.checkVisibility()) scrollIntoView(row, { block: "nearest" });
  },
);
/** Opens a reply for typing by its own pencil, and given `words` saves them in it: no
 *  widget can open another's editor or record an edit of it. */
const write = command(
  "write",
  { draft: Schema.String, words: Schema.optional(Schema.String) },
  function* (root, { draft, words }) {
    const at = root.querySelector(`#${draft}`);
    const press = (tool) =>
      at?.querySelector(`[data-lf-draft-action="${tool}"]`)?.click();
    press("edit");
    if (words === undefined) return;
    while (at?.isConnected && !at.querySelector("leaf-text")) yield* nextDraw;
    const editor = at.querySelector("leaf-text");
    editor.value = words;
    editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
    yield* nextDraw;
    press("save");
  },
);
/** A click anywhere in a reply that is no control types there, as in any mail program.
 *  `lf-draft` opens where it's clicked only with ⌘ or Ctrl held, so the click is passed on
 *  as one. */
const typeAtClick = (event) => {
  const { target, clientX, clientY } = event;
  const reply = target.closest?.(".reply:not(.sent)");
  if (!reply || target.closest("a, button, select, label, leaf-text")) return;
  if (!getSelection().isCollapsed) return;
  const draft = reply.querySelector("lf-draft");
  const held = { metaKey: MAC, ctrlKey: !MAC, bubbles: true, cancelable: true };
  if (draft?.contains(target))
    target.dispatchEvent(new MouseEvent("mousedown", { ...held, clientX, clientY }));
  else if (draft) draft.querySelector('[data-lf-draft-action="edit"]')?.click();
  else reply.querySelector('[name="text"]')?.focus();
};
/** ⌘ or Ctrl+Enter in a reply's words sends it. There the key is `lf-draft`'s, which
 *  saves on it and lets no widget round it hear it. Enter and ↓ leave the search for what
 *  it found. */
const atKey = (event) => {
  const { key, target } = event;
  const reply = target.closest?.(".reply");
  if (reply && key === "Enter" && (MAC ? event.metaKey : event.ctrlKey))
    requestAnimationFrame(() => reply.querySelector(".send")?.click());
  if (target.type === "search" && (key === "Enter" || key === "ArrowDown")) {
    event.preventDefault();
    go(event.currentTarget.querySelector(".row[aria-current]"));
  }
};
const Follow = Mount.makeStream("Triage.follow", {}, (root) => {
  const views = viewsOf(root);
  root.addEventListener("click", typeAtClick);
  root.addEventListener("keydown", atKey, { capture: true });
  return Stream.concat(
    Stream.fromEffect(
      Effect.map(views.opening(), (view) => Msg.Arrived({ open: view?.id ?? null })),
    ),
    Stream.map(views.reveals, ({ id }) => Msg.Opened({ mail: id, how: "reveal" })),
  );
});

// ---------- Words for days and counts ----------

const KINDS = { reply: "Reply", all: "Reply all", forward: "Forward" };
const GROUPS = {
  ready: "Ready to send",
  needs: "Needs you",
  back: "Later",
  nothing: "Nothing to do",
  done: "Done",
};
/** How many lines a day has in the week. */
const FIT = 4;
const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;
const formatted = (options) => (day) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
    new Date(`${day.slice(0, 10)}T00:00Z`),
  );
const weekday = formatted({ weekday: "short" });
const shortDay = (day) => `${weekday(day)} ${Number(day.slice(8, 10))}`;
const farDay = formatted({ month: "short", day: "numeric" });
const fullDay = formatted({ month: "short", day: "numeric", year: "numeric" });
const longDay = formatted({ weekday: "long", month: "long", day: "numeric" });
const clock = (at) =>
  new Date(`${at.slice(0, 16)}Z`)
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    })
    .replace(":00", "");
const dayAfter = (day, count) =>
  new Date(Date.parse(`${day}T00:00Z`) + count * 864e5).toISOString().slice(0, 10);

const live = ({ readonly, state }) => !readonly && Boolean(state?.send?.available);
/** What the page says now, what the list shows of it, and the email that stands open. */
const looked = (props, { open, day, search }, seen) => {
  const page = read(props, seen);
  const found = search ? page.find(search) : day ? page.on(day).mails : null;
  const listed = found
    ? found.map(({ mail }) => mail)
    : Object.keys(GROUPS).flatMap((group) => page.groups[group]);
  const at = page.mails.find(({ id }) => id === open) ?? listed[0];
  return { ...page, found, listed, open: at };
};

const Triage = Html.component({
  name: "Triage",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    open: Id,
    /** The coming day the list shows, or null for what is left to do. */
    day: Id,
    search: Schema.String,
    /** On a phone, whether the open email covers the list. */
    reading: Schema.Boolean,
    /** Whether the changes stand where the email does. */
    checking: Schema.Boolean,
    /** What is being typed in a reply's To, Cc or Subject. */
    typed: Schema.NullOr(Schema.Struct({ name: Schema.String, text: Schema.String })),
    /** What was last sent or archived, which can be taken back. */
    last: Schema.NullOr(
      Schema.Struct({ verb: Schema.String, units: Schema.Array(Schema.String) }),
    ),
  }),
  message: Msg,
  reads: {
    seen: { provider: Seen, select: (_model, props) => props },
    work: { provider: Work },
  },
}).make({
  init: () => ({
    open: null,
    day: null,
    search: "",
    reading: false,
    checking: false,
    typed: null,
    last: null,
  }),
  update: (() => {
    const now = ($) => looked($.props, $.model, $.reads.seen);
    const set = (page, fact, to, more) =>
      RecordAction.make({
        verb: "set",
        detail: { fact, to, over: page.facts[fact] ?? null, ...more },
        summary: more ? "Put back a change" : "Changed an email",
      });
    const address = ({ id }, head) =>
      RecordAction.make({
        verb: "reply",
        detail: { mail: id, ...head },
        summary: head.kind ? "Addressed a reply" : "Took a reply out",
      });
    /** A reply's addresses and words with what is being typed in them. */
    const filled = ({ typed }, { head, letter }) => {
      const given = { ...head, on: head.on ?? "" };
      if (!typed) return given;
      return typed.name === "text"
        ? { ...given, words: { ...head.words, [letter]: typed.text } }
        : { ...given, [typed.name]: typed.text.replace(/\s+/g, " ").trim() };
    };
    const file = (verb, { id, newest }) =>
      RecordAction.make({
        verb,
        detail: { mail: id, on: newest.id ?? "" },
        summary: verb === "send" ? "Sent a reply" : "Archived an email",
      });
    const turn = ($, mail, how) =>
      $.evolve({
        open: mail,
        checking: false,
        typed: null,
        reading: how !== "step" || $.model.reading,
      }).run(show({ mail, how }));
    // A press leaves them on the email's row, where the list's keys work.
    const back = ($) => focus({ at: rowOf(now($).open?.id) });
    // What changes the page needs one that takes answers, and an email open in it.
    const acts = (act) => ($, message) => {
      const page = now($);
      return live($.props) && page.open ? act($, page, message) : $.model;
    };
    // What was sent, archived or put off leaves the list, and the next email down takes
    // its place. One sent with something left to do stays.
    const after = ($, { open, listed }, verb, unit, ...done) => {
      const at = listed.indexOf(open);
      const next =
        verb === "send" && open.todo
          ? open
          : (listed[at + 1] ?? listed[at - 1] ?? open);
      return $.evolve({
        open: next.id,
        last: { verb, units: [unit] },
        typed: null,
      }).run(...done, show({ mail: next.id, how: "step" }));
    };
    return {
      Arrived: ($, { open }) => {
        const { facts, today, listed } = now($);
        const next = $.evolve({
          open: open ?? listed[0]?.id ?? null,
          reading: Boolean(open && location.hash),
        });
        return $.reads.seen?.today === today
          ? next
          : next.run(Seen.set($.props, { today, facts }));
      },
      Opened: ($, { mail, how }) => turn($, mail, how),
      Stepped: ($, { by }) => {
        const { listed, open } = now($);
        const next = listed[listed.indexOf(open) + by];
        return next ? turn($, next.id, "step") : $.model;
      },
      Left: ($) => $.evolve({ reading: false, checking: false }).run(back($)),
      PickedDay: ($, { day }) =>
        $.evolve({
          day: day === $.model.day ? null : day,
          search: "",
          checking: false,
        }),
      // What is found opens, so what stands open is always one of them.
      Searched: ($, { words }) => {
        const next = { ...$.model, search: words, day: null, checking: false };
        const { found } = looked($.props, next, $.reads.seen);
        if (found?.length && !found.some(({ mail }) => mail.id === next.open))
          next.open = found[0].mail.id;
        return $.evolve(next);
      },
      Scrolled: ($) => $.run(turnPage({})),
      Told: ($) => $.run(ComposeThread.make({})),
      Seeks: ($) => $.run(focus({ at: ".top input" })),
      ChoseDay: ($) => $.run(focus({ at: ".when" })),
      Set: acts(($, page, { fact, to }) =>
        fact.endsWith(".when") && to !== "now"
          ? after($, page, "set", fact, set(page, fact, to))
          : $.run(set(page, fact, to), back($)),
      ),
      // Reply, Reply all and Forward set who it goes to, and leave its words alone.
      Wrote: acts(($, { open, me }, { kind, on }) => {
        if (open.sent) return $.model;
        const to = open.messages.find(({ id }) => id === on) ?? open.newest;
        const head = {
          ...open.head,
          // Back at the kind the agent drafted, its own addresses stand again.
          ...(kind && open.reply?.head.kind === kind
            ? open.reply.head
            : headed(kind, to, open.subject, me)),
          kind,
          on: to.id ?? "",
        };
        const same =
          open.head.kind === kind && (!on || (open.head.on || open.newest.id) === on);
        const last = kind ? $.model.last : { verb: "reply", units: [open.id] };
        return $.evolve({ last }).run(
          ...(same ? [] : [address(open, head)]),
          kind === "forward"
            ? focus({ at: `#${open.id} [name="to"]` })
            : kind
              ? open.reply && open.reply.head.kind !== "forward"
                ? write({ draft: open.reply.draft.attrs.id })
                : focus({ at: `#${open.id} [name="text"]` })
              : back($),
        );
      }),
      Typed: ($, typed) => $.evolve({ typed }),
      Headed: acts(($, { open }) =>
        $.model.typed
          ? $.evolve({ typed: null }).run(address(open, filled($.model, open)))
          : $.model,
      ),
      Filed: acts(($, page, { verb }) => {
        const { open } = page;
        if (verb === "send" ? !open.writing || open.sent : open.archived)
          return $.model;
        if (verb === "archive") return after($, page, verb, open.id, file(verb, open));
        // One with nobody to go to, or nothing in it, asks for that.
        const { to, words } = filled($.model, open);
        const wordless =
          !open.drafted && open.letter !== "forward" && !words?.[open.letter];
        if (!to || wordless)
          return $.run(focus({ at: `#${open.id} [name="${to ? "text" : "to"}"]` }));
        const typed = $.model.typed ? [address(open, filled($.model, open))] : [];
        return after($, page, verb, open.id, ...typed, file(verb, open));
      }),
      Archived: ($) => {
        const { nothing } = now($).groups;
        if (!live($.props) || !nothing.length) return $.model;
        return $.evolve({
          last: { verb: "archive", units: nothing.map(({ id }) => id) },
        }).run(...nothing.map((mail) => file("archive", mail)));
      },
      Undone: ($, { verb, units }) =>
        $.evolve({
          last: null,
          open: units.length === 1 ? units[0].split(".")[0] : $.model.open,
        }).run(...units.map((unit) => UndoAction.make({ verb, unit }))),
      // The press that accepts the changes first shows them.
      Accepted: ($) => {
        const { facts, today, changes } = now($);
        return $.model.checking
          ? $.evolve({ checking: false, reading: false }).run(
              Seen.set($.props, { today, facts }),
              back($),
            )
          : $.evolve({ checking: changes.length > 0, reading: true });
      },
      PutBack: ($, { owners }) => {
        const page = now($);
        const undone = page.changes.filter(({ owner }) => owners.includes(owner));
        return $.run(
          ...undone.map(({ key, was }) => set(page, key, was, { back: true })),
          ...undone
            .filter(({ key }) => key.endsWith(".draft"))
            .map(({ draft, was }) => write({ draft, words: was ?? "" })),
        );
      },
    };
  })(),
  view: (h, model) => {
    const page = looked(h.props, model, h.reads.seen);
    const { today, groups, changes, found, open } = page;
    const can = live(h.props);
    const checking = model.checking && changes.length > 0;
    const on = can && Boolean(open);
    /** A day by its weekday while that says which, and then by its date. */
    const dayOf = (day) =>
      day < today || day >= dayAfter(today, 7) ? dateOf(day) : shortDay(day);
    const dateOf = (day) =>
      (day.slice(0, 4) === today.slice(0, 4) ? farDay : fullDay)(day);
    /** A part the widget draws, named for its look. */
    const box = (tag, name, ...children) =>
      h[tag].key(name).class(name).attr("data-lf-gen", "1").children(children.flat());
    const button = (role, name, message, cls) =>
      h.button
        .key(name)
        .attrs({ ...buttonAttributes(role, cls), disabled: can ? undefined : "" })
        .on("click", message)
        .children(name);
    /** Choices of a day: the next two weeks, the Mondays after them, and the one chosen where that is later. */
    const picker = (fact, name, value, before = []) => {
      const days = Array.from({ length: 70 }, (_, at) =>
        dayAfter(today, at + 1),
      ).filter((day, at) => at < 14 || weekday(day) === "Mon");
      if (value > days.at(-1) && value < "a") days.push(value);
      return h.select
        .key(fact)
        .class("when")
        .attrs({ "aria-label": name, disabled: can ? undefined : "" })
        .on("change", ({ value: to }) => Msg.Set({ fact, to }))
        .children(
          [
            ...before,
            ...days.map((day) => [day, `${weekday(day)}, ${farDay(day)}`]),
          ].map(([to, says]) =>
            h.option
              .key(to)
              .attrs({ value: to, selected: to === value ? "" : undefined })
              .children(says),
          ),
        );
    };

    const names = (list) => {
      const each = people(list).map(nameOf);
      const more = each.length > 4 ? each.length - 3 : 0;
      const apart = each.some((one) => one.includes(",")) ? "; " : ", ";
      return `${each.slice(0, more ? 3 : 4).join(apart)}${more ? ` and ${more} more` : ""}`;
    };

    // ---- Changes to check -----------------------------------------------------------

    const says = (key, value) => {
      if (value === null) return null;
      if (key.endsWith(".head")) {
        const { to, cc, subject } = JSON.parse(value);
        return `To ${to}${cc && `, cc ${cc}`}, “${subject}”`;
      }
      if (!/\.(when|chase)$/.test(key)) return value;
      const [day, ...why] = value.split(" ");
      if (day === "now") return "Now";
      if (day === "never") return "Nothing to do";
      if (day === "later") return "Later today";
      return [dayOf(day), why.join(" ")].filter(Boolean).join(", ");
    };
    /** What changed in a reply, each change with a few words either side. */
    const compared = (was, now) =>
      alignInlineText(was, now).flatMap(({ kind, text }, at, runs) => {
        const words = text.match(/\s*\S+\s*/g) ?? [];
        const head = at ? words.slice(0, 3).join("") : "";
        const tail = at < runs.length - 1 ? words.slice(-3).join("") : "";
        const short = kind === "same" && words.length > 7 ? `${head} … ${tail}` : text;
        return [
          kind === "insert" && runs[at - 1]?.kind === "delete" && " ",
          h[{ delete: "del", insert: "ins" }[kind] ?? "span"]
            .key(`${at}`)
            .children(short),
        ];
      });
    const change = ({ key, was, now }) =>
      h.p
        .key(key)
        .children(
          key.endsWith(".draft") && was && now
            ? compared(was, now)
            : [
                was !== null && h.del.key("was").children(says(key, was)),
                " ",
                now !== null && h.ins.key("now").children(says(key, now)),
              ],
        );
    const owners = [...new Set(changes.map(({ owner }) => owner))];
    const check = () =>
      box(
        "section",
        "check",
        h.header.children(
          button("word", "Back", Msg.Left(), "to-list"),
          h.h2.children(plural(owners.length, "change")),
          button("word", "Put all back", Msg.PutBack({ owners })),
          button("commit", "Accept", Msg.Accepted()),
        ),
        h.ul.children(
          owners.map((owner) =>
            h.li
              .key(owner)
              .children(
                h.b.children(
                  page.mails.find(({ id }) => id === owner)?.from ?? "Principles",
                ),
                h.div.children(
                  changes.filter((each) => each.owner === owner).map(change),
                ),
                button("word", "Put back", Msg.PutBack({ owners: [owner] }), "undo"),
              ),
          ),
        ),
      );

    // ---- The week, and the list -----------------------------------------------------

    const week = box(
      "nav",
      "week",
      Array.from({ length: 7 }, (_, at) => dayAfter(today, at)).map((day, at) => {
        const { events, mails } = page.on(day);
        const some = events.length > FIT ? FIT - 1 : FIT;
        return h.button
          .key(day)
          .attrs({
            type: "button",
            class: at ? undefined : "today",
            "aria-pressed": `${day === model.day}`,
          })
          .on("click", Msg.PickedDay({ day }))
          .children(
            h.b.children(
              at ? shortDay(day) : longDay(day),
              mails.length > 0 && h.small.children(plural(mails.length, "email")),
            ),
            events
              .slice(0, some)
              .map(({ on: when, what }) =>
                h.span.children(when[10] ? `${clock(when)} ` : "", what),
              ),
            events.length > some &&
              h.small.children(`and ${events.length - some} more`),
          );
      }),
    );
    const ended = new Set(
      (h.reads.work?.all ?? [])
        .filter(({ state }) => state === "ended")
        .map(({ id }) => id),
    );
    const when = ({ back, due, group, archived, asks }) => {
      if (asks.length && asks.every((id) => ended.has(`widget:${id}`)) && !archived)
        return "Answered";
      if (group === "done") return archived ? "Archived" : "Sending";
      if (back || !due || group === "nothing") return null;
      return `By ${!due.startsWith(today) ? dayOf(due) : due[10] ? clock(due) : "tonight"}`;
    };
    const came = ({ back, newest: { date } }) =>
      back
        ? back === today
          ? "Later today"
          : dayOf(back)
        : date?.startsWith(today)
          ? clock(date)
          : date && dayOf(date);
    const row = ({ mail, why }) =>
      itemMarks(h.li, mail.id, null, { label: mail.from })
        .attrs({
          class: `row${mail.changed ? " changed" : ""}`,
          "data-mail": mail.id,
          tabindex: mail === open ? "0" : "-1",
          "aria-current": mail === open && !checking ? "true" : undefined,
        })
        .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
        .children(
          box(
            "span",
            "from",
            mail.from,
            mail.messages.length > 1 && h.small.children(`${mail.messages.length}`),
          ),
          box("span", "at", came(mail)),
          box("span", "subject", mail.subject || "(no subject)"),
          h.span
            .class("line")
            .children(
              when(mail) && h.b.children(when(mail)),
              why ?? (mail.back ? reason(mail) : line(mail.gist)),
            ),
        );
    const section = (key, name, rows, extra) =>
      rows.length > 0 &&
      h.section
        .key(key)
        .class(`group ${key}`)
        .children(
          h.header.children(
            h.h2.children(name, h.small.children(`${rows.length}`)),
            extra,
          ),
          h.ul.children(rows),
        );
    // What doesn't fit in today's place in the week stands over the list.
    const day = model.day ?? (page.on(today).events.length > FIT ? today : null);
    const events = day && !model.search ? page.on(day).events : [];
    const held = section(
      "events",
      day && longDay(day),
      events.map(({ node, on: at }) =>
        renderSource(h, node, {
          children: [
            h.b.children(at[10] ? clock(at) : ""),
            h.span.children(renderSource(h, node.children)),
          ],
        }),
      ),
    );
    const list = found
      ? [
          held,
          section(
            "found",
            model.search ? "Found" : events.length ? "Emails" : longDay(model.day),
            found.map(row),
          ),
          !found.length &&
            box("p", "none", model.search ? "No email says that" : "No email"),
        ]
      : [
          held,
          ...Object.entries(GROUPS).map(([key, name]) =>
            section(
              key,
              name,
              groups[key].map((mail) => row({ mail })),
              key === "nothing" && button("word", "Archive all", Msg.Archived()),
            ),
          ),
        ];
    const { last } = model;
    const undo = (verb, units) =>
      button("word", "Undo", Msg.Undone({ verb, units }), "undo");
    /** What was done last, and to which email. */
    const did = ({ verb, units }) => {
      const mail = page.mails.find(({ id }) => id === units[0].split(".")[0]);
      if (units.length > 1) return `Archived ${units.length} emails`;
      const who = mail?.from.replace(/^To /, "");
      if (verb === "send") return `Sending to ${names(mail?.head.to)}`;
      if (verb === "set") return `Put off ${who}`;
      return `${verb === "archive" ? "Archived" : "Discarded the reply to"} ${who}`;
    };
    const hand = box(
      "div",
      "hand",
      last && h.span.attr("role", "status").children(did(last)),
      last && undo(last.verb, last.units),
    );
    // The author's own parts, each drawn in its place.
    const part = (id) => {
      const node = (h.props.children ?? []).find(({ attrs }) => attrs?.id === id);
      return node && renderSource(h, node);
    };
    const title = (h.props.children ?? []).find(({ tag }) => tag === "h1");

    // ---- The open email -------------------------------------------------------------

    /** A message's words, each block of them an item that can be pointed at. */
    const words = (id, nodes, count = { n: 0 }) =>
      nodes.flatMap((node) => {
        if (/^(details|blockquote|div|ul|ol)$/.test(node.tag))
          return [renderSource(h, node, { children: words(id, node.children, count) })];
        if (!/^(p|li|pre|table)$/.test(node.tag)) return renderSource(h, [node]);
        const key = `${id}.${++count.n}`;
        // Leaf draws a table and a `pre` in boxes of its own, so theirs is marked round them.
        return /^(p|li)$/.test(node.tag)
          ? [itemMarks(renderSource(h, node), key, null)]
          : [itemMarks(h.div, key, null).children(renderSource(h, node))];
      });
    const addressees = (label, list) =>
      list
        ? [
            h.b.key(label).children(label),
            h.ul
              .key(`${label}s`)
              .children(people(list).map((one) => h.li.children(one))),
          ]
        : [];
    /** The message a reply answers, which it stands under. */
    const answered = ({ head, newest }) => head.on || newest.id;
    const message = (mail, { node, id, from = "", to, cc, date = "" }, at) =>
      renderSource(h, node, {
        children: [
          h.details
            .key("message")
            .attrs({ open: at ? undefined : "", "data-lf-open-key": id })
            .children(
              box(
                "summary",
                "sender",
                h.b.children(nameOf(from)),
                h.span.children(
                  addressOf(from) === nameOf(from) ? "" : addressOf(from),
                ),
                box("em", "start", line(node).slice(0, 160)),
                h.time.children(
                  date && `${weekday(date)}, ${dateOf(date)}, ${clock(date)}`,
                ),
              ),
              h.div
                .key("to")
                .class("to-line")
                .attr("data-lf-gen", "1")
                .children(
                  box(
                    "details",
                    "people",
                    h.summary.children(
                      `to ${names(to)}${cc ? `, cc ${names(cc)}` : ""}`,
                    ),
                    ...addressees("To", to),
                    ...addressees("Cc", cc),
                  ),
                  !mail.sent &&
                    Object.entries(KINDS).map(([kind, name]) =>
                      button("word", name, Msg.Wrote({ kind, on: id }), "kind").attr(
                        "aria-pressed",
                        `${mail.head.kind === kind && answered(mail) === id}`,
                      ),
                    ),
                ),
              h.div.key("words").class("words").children(words(id, node.children)),
            ),
        ],
      });
    const field = (mail, name, label) =>
      box(
        "label",
        name,
        h.span.children(label),
        h.textarea
          .attrs({
            name,
            rows: "1",
            spellcheck: "false",
            disabled: on ? undefined : "",
          })
          .value(
            mail === open && model.typed?.name === name
              ? model.typed.text
              : ((name === "text" ? mail.head.words?.[mail.letter] : mail.head[name]) ??
                  ""),
          )
          .on("input", ({ value }) => Msg.Typed({ name, text: value }))
          .on("blur", Msg.Headed()),
      );
    /** A reply, in the agent's draft of it or, where there is none, in a plain field. */
    const reply = (mail) => {
      const attrs = {
        hidden: mail.writing ? undefined : "",
        class: mail.sent ? "reply sent" : "reply",
      };
      const children = [
        field(mail, "to", "To"),
        field(mail, "cc", "Cc"),
        field(mail, "subject", "Subject"),
        mail.drafted ? renderSource(h, mail.reply.draft) : field(mail, "text", ""),
        ...elementChildren(mail.reply?.node.children)
          .filter((child) => child !== mail.reply?.draft)
          .map((child) => renderSource(h, child)),
        mail.head.kind === "forward" &&
          box("p", "forwarded", `Forwarded: ${mail.subject}, from ${mail.from}`),
        box(
          "footer",
          "foot",
          ...(mail.sent
            ? [h.span.children("Sending"), undo("send", [mail.id])]
            : [
                button("commit", "Send", Msg.Filed({ verb: "send" }), "send"),
                button("word", "Discard", Msg.Wrote({ kind: "" })),
              ]),
          mail.chase.day &&
            box(
              "p",
              "chase",
              "Reminder ",
              picker(`${mail.id}.chase`, "Reminder", mail.chase.day),
              ` ${reason({ ...mail, sent: true, back: null })}`,
            ),
        ),
      ];
      return mail.reply
        ? renderSource(h, mail.reply.node, { attrs, children })
        : h.section.key("reply").attrs(attrs).children(children);
    };
    /** What was said before, each moment in the words it was put back to. */
    const history = (nodes, kept) =>
      nodes.flatMap((node) => {
        if (typeof node === "string") return renderSource(h, [node]);
        const given = node.tag === "li" ? kept[node.attrs.id] : undefined;
        if (given === undefined && !/^(ol|details|li)$/.test(node.tag))
          return [renderSource(h, node)];
        const children = given ? [given] : history(node.children, kept);
        return [renderSource(h, node, { children })];
      });
    const reader = (node) => {
      const mail = page.mails.find((each) => each.node === node);
      return renderSource(h, node, {
        attrs: {
          class: "open-mail",
          "data-lf-view": "",
          "data-lf-scroll": "panel",
          hidden: mail === open && !checking ? undefined : "",
          tabindex: "-1",
        },
        children: [
          h.div
            .key("thread")
            .class("thread")
            .children(
              h.h3.key("subject").children(mail.subject || "(no subject)"),
              !mail.messages.length && reply(mail),
              mail.messages.flatMap((each, at) => [
                message(mail, each, at),
                (answered(mail) ?? "") === (each.id ?? "") && reply(mail),
              ]),
            ),
          h.aside
            .key("about")
            .class("about")
            .children(
              mail.gist && box("h4", "summary", "Summary"),
              mail.gist &&
                itemMarks(renderSource(h, mail.gist), `${mail.id}.summary`, null),
              mail.todo && box("h4", "to-do", "To do"),
              mail.todo && renderSource(h, mail.todoNode),
              mail.person && box("h4", "before", "Before"),
              mail.person &&
                renderSource(h, mail.person, {
                  attrs: { class: "history" },
                  children: history(mail.person.children, mail.kept),
                }),
            ),
        ],
      });
    };
    const bar = () => {
      const { day } = open.when;
      const put = open.group === "back";
      return box(
        "div",
        "bar",
        button("word", "Back", Msg.Left(), "to-list"),
        open.archived
          ? [h.span.key("archived").children("Archived"), undo("archive", [open.id])]
          : [
              button(
                "word",
                open.todo ? "Done" : "Archive",
                Msg.Filed({ verb: "archive" }),
              ),
              picker(`${open.id}.when`, "Put off until", day, [
                [day === "never" ? day : "now", put ? "Now" : "Put off until…"],
                ["later", "Later today"],
              ]),
            ],
      );
    };

    const key = (id, keys, name, message, can = true) => ({
      id: `mail.${id}`,
      keys,
      title: name,
      message,
      when: can,
      travels: ["next", "previous", "send", "done"].includes(id),
      repeat: ["next", "previous"].includes(id),
    });
    const rows = [
      key("next", ["j", "ArrowDown"], "Next email", Msg.Stepped({ by: 1 })),
      key("previous", ["k", "ArrowUp"], "Previous email", Msg.Stepped({ by: -1 })),
      key("page", [" "], "Read on", Msg.Scrolled(), on),
      key("send", ["Mod+Enter"], "Send", Msg.Filed({ verb: "send" }), on),
      key("done", ["e"], "Archive, or done", Msg.Filed({ verb: "archive" }), on),
      key(
        "write",
        ["r"],
        "Reply",
        Msg.Wrote({ kind: open?.head?.kind || "reply" }),
        on,
      ),
      key("all", ["a"], "Reply all", Msg.Wrote({ kind: "all" }), on),
      key("forward", ["f"], "Forward", Msg.Wrote({ kind: "forward" }), on),
      key("put-off", ["b"], "Put off until", Msg.ChoseDay(), on),
      key("search", ["/"], "Search", Msg.Seeks()),
      key("archive", ["Shift+a"], "Archive all", Msg.Archived(), can),
      key(
        "changes",
        ["y"],
        "Check, then accept, the changes",
        Msg.Accepted(),
        changes.length > 0,
      ),
    ];

    return renderHost(h, (root) =>
      root
        .ref(HostRef)
        .onMount(Follow())
        .attr("data-reading", model.reading ? "" : undefined)
        .children(
          withKeys(h, { title: "In the email", at: "host", rows }, () => [
            h.header
              .key("head")
              .class("head")
              .children(title && renderSource(h, title), week),
            h.div
              .key("list")
              .class("list")
              .children(
                box(
                  "div",
                  "top",
                  h.input
                    .attrs({
                      type: "search",
                      "aria-label": "Search",
                      placeholder: "Search",
                    })
                    .value(model.search)
                    .on("input", ({ value }) => Msg.Searched({ words: value })),
                ),
                h.div
                  .key("rows")
                  .class("rows")
                  .pipe(asReadingRegion({ name: "email" }))
                  .children(
                    !found && part("since"),
                    owners.length > 0 &&
                      button(
                        "word",
                        `${plural(owners.length, "change")} to check`,
                        Msg.Accepted(),
                        "to-check",
                      ),
                    list,
                  ),
                hand,
                button("word", "Tell Claude…", Msg.Told(), "tell"),
                part("principles"),
              ),
            checking && check(),
            open && !checking && bar(),
            ...(h.props.children ?? []).filter(isMail).map(reader),
          ]),
        ),
    );
  },
});

export default Triage;
