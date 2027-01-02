/* lf-triage: one day's email, and what is left to do about it.
 *
 * The agent works by editing the markup, and never says what it changed: the page works
 * that out (facts.js), and lists the old beside the new until the person accepts it or
 * puts it back. What they set is a `set`, which wakes the agent, since it says how they
 * like their email. Addressing a reply (`reply`), its words (its `lf-draft`) and saying
 * yes to one (`ok`) are quiet, and `handover` gives the agent every yes at once. Email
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
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { alignInlineText } from "/runtime/lib/text-alignment.js";
import { addressOf, headed, isMail, nameOf, people, read, reason } from "./facts.js";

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
  PickedDay: { day: Id },
  Searched: { words: Schema.String },
  Told: {},
  Set: { fact: Schema.String, to: Schema.String },
  Wrote: { kind: Schema.String },
  Headed: { name: Schema.String, text: Schema.String },
  Agreed: { next: Schema.Boolean },
  Archived: {},
  Accepted: {},
  PutBack: { owners: Schema.Array(Schema.String) },
  HandedOver: {},
  TookBack: {},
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
/** Shows an email the person or a link went to, and its row in the list. */
const show = command(
  "show",
  { mail: Schema.String, how: Schema.String },
  function* (root, { mail, how }) {
    const views = viewsOf(root);
    const panel = views.members.find(({ id }) => id === mail);
    if (panel && how !== "reveal") yield* views.show(panel);
    const row = root.querySelector(rowOf(mail));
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
const Follow = Mount.makeStream("Triage.follow", {}, (root) => {
  const views = viewsOf(root);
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
  needs: "Needs you",
  ready: "Ready to send",
  back: "Comes back",
  nothing: "Nothing to do",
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

const live = ({ readonly, state }) => !readonly && Boolean(state?.ok?.available);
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
  }),
  message: Msg,
  reads: { seen: { provider: Seen, select: (_model, props) => props } },
}).make({
  init: () => ({ open: null, day: null, search: "", reading: false, checking: false }),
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
    const agree = ($, mails) => {
      const agreed = { ...$.props.state?.ok?.detail?.mails };
      for (const { id, ok, sign } of mails)
        if (ok) delete agreed[id];
        else agreed[id] = sign;
      return RecordAction.make({
        verb: "ok",
        detail: { mails: agreed },
        summary: plural(mails.length, "email"),
      });
    };
    const turn = ($, mail, how) =>
      $.evolve({
        open: mail,
        checking: false,
        reading: how !== "step" || $.model.reading,
      }).run(show({ mail, how }));
    // A press leaves them on the email's row, where the list's keys work.
    const back = ($) => focus({ at: rowOf(now($).open?.id) });
    // What changes the page needs one that takes answers, and an email that hasn't gone.
    const acts = (act) => ($, message) => {
      const page = now($);
      return live($.props) && page.open && !page.open.sent
        ? act($, page, message)
        : $.model;
    };
    return {
      Arrived: ($, { open }) => {
        const { facts, today } = now($);
        const next = $.evolve({ open, reading: Boolean(open && location.hash) });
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
      PickedDay: ($, { day }) => $.evolve({ day, search: "", checking: false }),
      Searched: ($, { words }) => $.evolve({ search: words, day: null }),
      Told: ($) => $.run(ComposeThread.make({})),
      ChoseDay: ($) => $.run(focus({ at: ".when" })),
      Set: acts(($, page, { fact, to }) => $.run(set(page, fact, to), back($))),
      // Reply, Reply all and Forward set who it goes to, and leave its words alone.
      Wrote: acts(($, { open, me }, { kind }) => {
        if (!open.reply) return $.model;
        const head = { ...headed(kind, open.newest, open.subject, me), kind };
        return $.run(
          ...(open.head.kind === kind ? [] : [address(open, head)]),
          kind === "forward"
            ? focus({ at: `#${open.id} [name="to"]` })
            : kind
              ? write({ draft: open.reply.draft.attrs.id })
              : back($),
        );
      }),
      Headed: acts(($, { open }, { name, text }) =>
        $.run(
          address(open, { ...open.head, [name]: text.replace(/\s+/g, " ").trim() }),
        ),
      ),
      Agreed: acts(($, { open, listed }, { next }) => {
        if (!next)
          return open.question
            ? $.run(focus({ at: `#${open.id} lf-option` }))
            : $.run(agree($, [open]), back($));
        // Enter goes down the list. It says yes only where the work is done, and never
        // takes a yes back on its way. After the last it's at the handover.
        const yes = open.group !== "needs" && open.group !== "back" && !open.ok;
        const said = yes ? [agree($, [open])] : [];
        const after = listed[listed.indexOf(open) + 1];
        return after
          ? turn($, after.id, "step").run(...said)
          : $.run(...said, focus({ at: ".hand button" }));
      }),
      Archived: ($) => {
        const { nothing } = now($).groups;
        const left = nothing.filter(({ ok }) => !ok);
        return $.run(agree($, left.length ? left : nothing), back($));
      },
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
      HandedOver: ($) => {
        const { agreed, handed, today } = now($);
        if (!agreed.length || !live($.props)) return $.model;
        const mails = Object.fromEntries(agreed.map(({ id, how }) => [id, how]));
        return $.evolve({ open: null }).run(
          RecordAction.make({
            verb: "handover",
            detail: { day: today, mails: { ...handed, ...mails } },
            summary: `Handed over ${plural(agreed.length, "email")}`,
          }),
          focus({ at: ".row" }),
        );
      },
      TookBack: ($) => $.run(UndoAction.make({ verb: "handover" })),
    };
  })(),
  view: (h, model) => {
    const page = looked(h.props, model, h.reads.seen);
    const { today, groups, changes, agreed, found, open } = page;
    const can = live(h.props);
    const checking = model.checking && changes.length > 0;
    const on = can && Boolean(open && !open.sent);
    /** A day by its weekday while that says which, and then by its date. */
    const dayOf = (day) => (day < dayAfter(today, 7) ? shortDay(day) : farDay(day));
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
        const some = events.length > 2 ? 1 : 2;
        return h.button
          .key(day)
          .attrs({ type: "button", "aria-pressed": `${day === (model.day ?? today)}` })
          .on("click", Msg.PickedDay({ day: at ? day : null }))
          .children(
            h.b.children(at ? shortDay(day) : longDay(day)),
            ...events
              .slice(0, some)
              .map(({ on: when, what }) =>
                h.span.children(when[10] ? `${clock(when)} ` : "", what),
              ),
            events.length > some &&
              h.small.children(`and ${events.length - some} more`),
            mails.length > 0 &&
              h.small.children(
                `${plural(mails.length, "email")} ${at ? "back or due" : "due"}`,
              ),
          );
      }),
    );
    const when = ({ back, due, group }) => {
      if (back) return dayOf(back);
      if (!due || group === "nothing") return null;
      return `by ${!due.startsWith(today) ? dayOf(due) : due[10] ? clock(due) : "tonight"}`;
    };
    const row = ({ mail, why }) =>
      itemMarks(h.li, mail.id, null, { label: mail.from })
        .attrs({
          class: `row${mail.ok ? " ok" : ""}${mail.changed ? " changed" : ""}`,
          "data-mail": mail.id,
          tabindex: mail === open ? "0" : "-1",
          "aria-current": mail === open && !checking ? "true" : undefined,
        })
        .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
        .children(
          box("span", "from", mail.from),
          box("span", "at", mail.ok ? "✓" : when(mail)),
          box("span", "subject", mail.subject || "(no subject)"),
          h.span
            .class("line")
            .children(
              why ??
                (mail.back
                  ? reason(mail)
                  : mail.gist && renderSource(h, mail.gist.children)),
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
            key === "nothing" &&
              button(
                "word",
                groups.nothing.every(({ ok }) => ok) ? "Keep all" : "Archive all",
                Msg.Archived(),
              ),
          ),
        );
    const count = (how) => agreed.filter((mail) => mail.how === how).length;
    const going = [
      count("send") && `Send ${count("send")}`,
      count("archive") && `archive ${count("archive")}`,
    ]
      .filter(Boolean)
      .join(", ");
    const hand = box(
      "div",
      "hand",
      going &&
        button("commit", going[0].toUpperCase() + going.slice(1), Msg.HandedOver()),
      Object.keys(page.handed).length > 0 &&
        button("word", "Take back", Msg.TookBack()),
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
      return `${each.slice(0, more ? 3 : 4).join(", ")}${more ? ` and ${more} more` : ""}`;
    };
    /** A message's words, each block of them an item that can be pointed at. */
    const words = (id, nodes, count = { n: 0 }) =>
      nodes.flatMap((node) => {
        if (/^(details|blockquote|div|ul|ol)$/.test(node.tag))
          return [renderSource(h, node, { children: words(id, node.children, count) })];
        return /^(p|li|pre|table)$/.test(node.tag)
          ? [itemMarks(renderSource(h, node), `${id}.${++count.n}`, null)]
          : renderSource(h, [node]);
      });
    const message = ({ node, id, from = "", to, cc, date = "" }, at) =>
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
                h.time.children(
                  date && `${weekday(date)}, ${farDay(date)}, ${clock(date)}`,
                ),
              ),
              box(
                "details",
                "people",
                h.summary.children(`to ${names(to)}${cc ? `, cc ${names(cc)}` : ""}`),
                h.p.children(h.b.children("To "), to),
                cc && h.p.children(h.b.children("Cc "), cc),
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
          .value(head[name])
          .on("change", ({ value }) => Msg.Headed({ name, text: value })),
      );
    const reply = (mail) =>
      renderSource(h, mail.reply.node, {
        attrs: {
          hidden: mail.writing ? undefined : "",
          inert: mail.sent ? "" : undefined,
        },
        children: [
          field(mail, "to", "To"),
          field(mail, "cc", "Cc"),
          field(mail, "subject", "Subject"),
          renderSource(h, mail.reply.draft),
          mail.head.kind === "forward" &&
            box("p", "forwarded", `Forwarded: ${mail.subject}, from ${mail.from}`),
          box(
            "footer",
            "foot",
            mail.ok
              ? button("word", "Don’t send", Msg.Agreed({ next: false }))
              : button("commit", "Send", Msg.Agreed({ next: false })),
            button("word", "Discard", Msg.Wrote({ kind: "" })),
            mail.chase.day &&
              box(
                "p",
                "chase",
                "Comes back ",
                picker(`${mail.id}.chase`, "Comes back after sending", mail.chase.day),
                ` ${reason({ ...mail, sent: true })}`,
              ),
          ),
        ],
      });
    const history = (mail) => {
      const entry = ({
        id,
        on: day,
        by,
        via,
        read: seen,
        sure,
        open: owed,
        text,
        used,
      }) =>
        h.li
          .key(id)
          .attr("id", id)
          .children(
            box("p", "source", `${fullDay(day)}, ${by}, ${via}`),
            h.p.key("said").children(text, owed && box("small", "open", "open")),
            sure && box("p", "sure", `Read ${dayOf(seen)}. ${sure}`),
            used && box("p", "used", `In the reply: “${used}”`),
          );
      const rest = mail.past.filter(({ bears }) => !bears);
      return h.section
        .key("history")
        .class("history")
        .children(
          box("h4", "with", `With ${mail.from}`),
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
              mail.reply && reply(mail),
              mail.messages.map(message),
            ),
          h.aside
            .key("about")
            .class("about")
            .children(
              mail.gist && renderSource(h, mail.gist),
              mail.because && renderSource(h, mail.because),
              mail.todo && box("h4", "to-do", "To do"),
              mail.todo && renderSource(h, mail.asks),
              mail.past.length > 0 && history(mail),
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
        ...(open.sent
          ? [h.span.children("Handed over")]
          : [
              !open.writing &&
                !open.question &&
                button(
                  open.ok ? "word" : "commit",
                  `${open.todo ? "Done" : "Archive"}${open.ok ? " ✓" : ""}`,
                  Msg.Agreed({ next: false }),
                ),
              picker(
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
              ...Object.entries(open.reply ? KINDS : {}).map(([kind, name]) =>
                button("word", name, Msg.Wrote({ kind }), "kind").attr(
                  "aria-pressed",
                  `${open.head.kind === kind}`,
                ),
              ),
            ]),
      );

    const key = (id, keys, name, message, can = true) => ({
      id: `mail.${id}`,
      keys,
      title: name,
      message,
      when: can,
      travels: ["next", "previous", "agree"].includes(id),
      repeat: ["next", "previous"].includes(id),
    });
    const answers = on && Boolean(open.reply);
    const rows = [
      key("next", ["j", "ArrowDown"], "Next email", Msg.Stepped({ by: 1 })),
      key("previous", ["k", "ArrowUp"], "Previous email", Msg.Stepped({ by: -1 })),
      key("agree", ["Enter"], "Agree, and go on", Msg.Agreed({ next: true }), on),
      key("yes", ["x"], "Agree or not", Msg.Agreed({ next: false }), on),
      key(
        "write",
        ["i"],
        "Write the reply",
        Msg.Wrote({ kind: open?.head?.kind || "reply" }),
        answers,
      ),
      key("all", ["Shift+r"], "Reply all", Msg.Wrote({ kind: "all" }), answers),
      key("forward", ["f"], "Forward", Msg.Wrote({ kind: "forward" }), answers),
      key("put-off", ["b"], "Put off until", Msg.ChoseDay(), on),
      key("archive", ["Shift+a"], "Archive all", Msg.Archived(), can),
      key(
        "changes",
        ["y"],
        "Check, then accept, the changes",
        Msg.Accepted(),
        changes.length > 0,
      ),
      key(
        "hand-over",
        ["Shift+Enter"],
        "Hand over",
        Msg.HandedOver(),
        agreed.length > 0,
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
