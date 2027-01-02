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
/** A click in a reply's words types there, as in any mail program: `lf-draft` opens where
 *  it's clicked only with ⌘ or Ctrl held, so a plain click is passed on as one. */
const typeAtClick = (event) => {
  const { target, clientX, clientY } = event;
  const draft = target.closest?.("lf-draft");
  if (!draft || draft.querySelector("leaf-text") || target.closest("a, button")) return;
  if (!getSelection().isCollapsed) return;
  const held = { metaKey: MAC, ctrlKey: !MAC, bubbles: true, cancelable: true };
  target.dispatchEvent(new MouseEvent("mousedown", { ...held, clientX, clientY }));
};
/** ⌘ or Ctrl+Enter in a reply's words sends it, as in any mail program. There the key is
 *  `lf-draft`'s, which saves on it and lets no widget round it hear it. */
const sendAtEnter = (event) => {
  if (event.key !== "Enter" || !(MAC ? event.metaKey : event.ctrlKey)) return;
  const reply = event.target.closest?.(".reply");
  if (reply) requestAnimationFrame(() => reply.querySelector(".send")?.click());
};
const Follow = Mount.makeStream("Triage.follow", {}, (root) => {
  const views = viewsOf(root);
  root.addEventListener("click", typeAtClick);
  root.addEventListener("keydown", sendAtEnter, { capture: true });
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
  reads: { seen: { provider: Seen, select: (_model, props) => props } },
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
    const after = ($, { open, listed }, verb, unit, act) => {
      const at = listed.indexOf(open);
      const next =
        verb === "send" && open.todo
          ? open
          : (listed[at + 1] ?? listed[at - 1] ?? open);
      return $.evolve({ open: next.id, last: { verb, units: [unit] } }).run(
        act,
        show({ mail: next.id, how: "step" }),
      );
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
          ...headed(kind, to, open.subject, me),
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
              ? open.reply
                ? write({ draft: open.reply.draft.attrs.id })
                : focus({ at: `#${open.id} [name="text"]` })
              : back($),
        );
      }),
      Typed: ($, typed) => $.evolve({ typed }),
      Headed: acts(($, { open }) => {
        const { typed } = $.model;
        if (!typed) return $.model;
        const text =
          typed.name === "text" ? typed.text : typed.text.replace(/\s+/g, " ").trim();
        return $.evolve({ typed: null }).run(
          address(open, { ...open.head, on: open.head.on ?? "", [typed.name]: text }),
        );
      }),
      Filed: acts(($, page, { verb }) => {
        const { open } = page;
        if (verb === "send" ? !open.writing || open.sent : open.archived)
          return $.model;
        if (verb === "send" && !open.head.to)
          return $.run(focus({ at: `#${open.id} [name="to"]` }));
        return after($, page, verb, open.id, file(verb, open));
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
    /** Choices of a day: the next two weeks, and the one chosen where that is later. */
    const picker = (fact, name, value, before = [], after = []) => {
      const days = Array.from({ length: 14 }, (_, at) => dayAfter(today, at + 1));
      if (value > days.at(-1) && value < "a") days.push(value);
      return h.select
        .key(fact)
        .class("when")
        .attrs({ "aria-label": name, disabled: can ? undefined : "" })
        .on("change", ({ value: to }) => Msg.Set({ fact, to }))
        .children(
          [...before, ...days.map((day) => [day, dayOf(day)]), ...after].map(
            ([to, says]) =>
              h.option
                .key(to)
                .attrs({ value: to, selected: to === value ? "" : undefined })
                .children(says),
          ),
        );
    };

    // ---- Changes to check -----------------------------------------------------------

    const says = (key, value) => {
      if (value === null) return null;
      if (key.includes(".past.")) {
        const { on: day, by, via, open: owed, text, sure } = JSON.parse(value);
        const notes = [owed && "open", sure].filter(Boolean).join(", ");
        return `${fullDay(day)}, ${by}, ${via}: ${text}${notes && ` (${notes})`}`;
      }
      if (key.endsWith(".head")) {
        const { to, cc, subject } = JSON.parse(value);
        return `To ${to}${cc && `, cc ${cc}`}, “${subject}”`;
      }
      if (!/\.(when|chase)$/.test(key)) return value;
      const [day, ...why] = value.split(" ");
      if (day === "now") return "Today";
      if (day === "never") return "Nothing to do";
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
            h.li.key(owner).children(
              h.b.children(
                page.mails.find(({ id }) => id === owner)?.from ?? "Principles",
              ),
              h.div.children(
                changes
                  .filter((each) => each.owner === owner)
                  // A moment that only stopped bearing on the email reads as it did.
                  .filter(({ key, was, now }) => says(key, was) !== says(key, now))
                  .map(change),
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
        const some = events.length > 3 ? 2 : 3;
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
    const when = ({ back, due, group, archived }) => {
      if (group === "done") return archived ? "Archived" : "Sent";
      if (back || !due || group === "nothing") return null;
      return `By ${!due.startsWith(today) ? dayOf(due) : due[10] ? clock(due) : "tonight"}`;
    };
    const came = ({ back, newest: { date } }) =>
      back ? dayOf(back) : date?.startsWith(today) ? clock(date) : date && dayOf(date);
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
    const events = model.day && !model.search ? page.on(model.day).events : [];
    const list = found
      ? [
          section(
            "events",
            model.day && longDay(model.day),
            events.map(({ node, on: at, what }) =>
              renderSource(h, node, {
                children: [h.b.children(at[10] ? clock(at) : ""), what],
              }),
            ),
          ),
          section(
            "found",
            model.search ? "Found" : events.length ? "Emails" : longDay(model.day),
            found.map(row),
          ),
          !found.length &&
            box("p", "none", model.search ? "No email says that" : "No email"),
        ]
      : Object.entries(GROUPS).map(([key, name]) =>
          section(
            key,
            name,
            groups[key].map((mail) => row({ mail })),
            key === "nothing" && button("word", "Archive all", Msg.Archived()),
          ),
        );
    const { last } = model;
    const undo = (verb, units) =>
      button("word", "Undo", Msg.Undone({ verb, units }), "undo");
    const DID = {
      send: "Sent",
      archive: "Archived",
      set: "Put off",
      reply: "Discarded",
    };
    const hand = box(
      "div",
      "hand",
      last &&
        h.span
          .attr("role", "status")
          .children(
            `${DID[last.verb]}${last.units.length > 1 ? ` ${last.units.length}` : ""}`,
          ),
      last && undo(last.verb, last.units),
    );
    // The author's own parts, each drawn in its place.
    const part = (id) => {
      const node = (h.props.children ?? []).find(({ attrs }) => attrs?.id === id);
      return node && renderSource(h, node);
    };
    const title = (h.props.children ?? []).find(({ tag }) => tag === "h1");

    // ---- The open email -------------------------------------------------------------

    const names = (list) => {
      const each = people(list).map(nameOf);
      const more = each.length > 4 ? each.length - 3 : 0;
      const apart = each.some((one) => one.includes(",")) ? "; " : ", ";
      return `${each.slice(0, more ? 3 : 4).join(apart)}${more ? ` and ${more} more` : ""}`;
    };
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
    const field = ({ head }, name, label) =>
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
          .value(model.typed?.name === name ? model.typed.text : (head[name] ?? ""))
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
        mail.reply ? renderSource(h, mail.reply.draft) : field(mail, "text", ""),
        ...elementChildren(mail.reply?.node.children)
          .filter((child) => child !== mail.reply?.draft)
          .map((child) => renderSource(h, child)),
        mail.head.kind === "forward" &&
          box("p", "forwarded", `Forwarded: ${mail.subject}, from ${mail.from}`),
        box(
          "footer",
          "foot",
          ...(mail.sent
            ? [h.span.children("Sent"), undo("send", [mail.id])]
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
              ` ${reason({ ...mail, sent: true })}`,
            ),
        ),
      ];
      return mail.reply
        ? renderSource(h, mail.reply.node, { attrs, children })
        : h.section.key("reply").attrs(attrs).children(children);
    };
    const history = (mail) => {
      const entry = ({
        id,
        on: day,
        by,
        to,
        via,
        read: seen,
        sure,
        open: owed,
        text,
      }) =>
        h.li
          .key(id)
          .attr("id", id)
          .children(
            box(
              "p",
              "source",
              `${fullDay(day)}, ${by}${to ? ` to ${to}` : ""}, ${via}`,
            ),
            h.p.key("said").children(text, owed && box("small", "open", "still to do")),
            sure && box("p", "sure", `Read ${dayOf(seen)}. ${sure}`),
          );
      const rest = mail.past.filter(({ bears }) => !bears);
      return h.section
        .key("history")
        .class("history")
        .children(
          box("h4", "before", "Before"),
          mail.who && h.p.key("who").class("who").children(mail.who),
          h.ol
            .key("bearing")
            .children(mail.past.filter(({ bears }) => bears).map(entry)),
          rest.length > 0 &&
            h.details
              .key("rest")
              .attr("data-lf-open-key", `${mail.id}-past`)
              .children(
                h.summary.children(`${rest.length} more`),
                h.ol.children(rest.map(entry)),
              ),
        );
    };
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
              mail.todo && renderSource(h, mail.asks),
              (mail.past.length > 0 || mail.who) && history(mail),
            ),
        ],
      });
    };
    const never = open?.when.day === "never";
    const bar = () =>
      box(
        "div",
        "bar",
        button("word", "Back", Msg.Left(), "to-list"),
        open.archived
          ? h.span.children("Archived")
          : button(
              open.writing ? "word" : "commit",
              open.todo ? "Done" : "Archive",
              Msg.Filed({ verb: "archive" }),
            ),
        open.archived
          ? undo("archive", [open.id])
          : picker(
              `${open.id}.when`,
              "Put off until",
              open.when.day,
              [
                [
                  never ? "never" : "now",
                  open.group === "back" ? "Today" : "Put off until…",
                ],
              ],
              [never ? ["now", "Today"] : ["never", "Nothing to do"]],
            ),
      );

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
