/* lf-triage: a morning's mail, and what is left to do about it.
 *
 * The agent works by editing the markup, and never says what it changed: the page works
 * that out (facts.js), and lists the old beside the new until the person accepts it or
 * puts it back. What they set is a `set`, which wakes the agent, since it says how they
 * like their mail. A yes only marks a mail (`ok`), and `handover` gives the agent all of
 * them at once. Mail that went and wants an answer then stands under the day it's due
 * back, so what is handed over today is what the coming days are made of. */
import {
  Atom,
  Command,
  Effect,
  Equal,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  Draft,
  Focus,
  itemMarks,
  Kept,
  markdownSource,
  readAtom,
  readThreads,
  RecordAction,
  renderHost,
  renderSource,
  scrollIntoView,
  ThreadAction,
  UndoAction,
  viewsOf,
  WidgetField,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { isMail, read, reason } from "./facts.js";
import { addressed, excerpt, isEdit, runsOf, wordCount } from "./words.js";

const Seen = Kept.atom({
  key: "seen",
  schema: Schema.NullOr(Schema.Any),
  defaultValue: () => null,
});
/** What they last told the agent about the whole morning, and its answer. */
const Talk = UiAtom.share(
  Atom.make((get) => {
    const thread = readThreads(get).threads.findLast(({ anchor }) => !anchor);
    const at = thread?.turns.findLastIndex(({ author }) => author === "user") ?? -1;
    const { id, text, progress } = thread?.turns.slice(at + 1).at(-1) ?? {};
    return { thread: thread?.id, asked: thread?.turns[at]?.text, id, text, progress };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "Triage.talk" },
);

const Id = Schema.NullOr(Schema.String);
const Msg = UiSchema.TaggedEnum({
  Arrived: { open: Id },
  Opened: { mail: Schema.String, how: Schema.Literals(["press", "step", "reveal"]) },
  Stepped: { by: Schema.Number },
  Left: {},
  PickedDay: { day: Id },
  ShowedPast: {},
  Said: { text: Schema.String, attempt: Schema.optional(Schema.String) },
  Set: { fact: Schema.String, to: Schema.String },
  Agreed: { mail: Id, next: Schema.Boolean },
  Archived: {},
  Edited: { fact: Id },
  Discarded: { fact: Schema.String },
  Closed: { fact: Schema.String },
  Saved: {
    fact: Schema.String,
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
  Checked: {},
  Accepted: {},
  PutBack: { facts: Schema.Array(Schema.String) },
  HandedOver: {},
  TookBack: {},
  ChoosesDay: {},
});

const HostRef = Renderer.ref("Triage.host");
const host = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  return Option.getOrNull(yield* refs.lookup(HostRef));
});
const rowOf = (mail) => `.row[data-mail="${mail}"]`;
/** Shows a mail that the person or a link went to, and its row in the list. */
const Show = Command.make(
  "Triage.show",
  { args: { mail: Schema.String, how: Schema.String } },
  ({ mail, how }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const root = yield* host;
      if (!root) return;
      const views = viewsOf(root);
      const panel = views.members.find(({ id }) => id === mail);
      if (panel && how !== "reveal") yield* views.show(panel);
      const row = root.querySelector(rowOf(mail));
      if (row && how === "step") Focus.to(row, "move");
      if (row?.checkVisibility()) scrollIntoView(row, { block: "nearest" });
    }),
);
const FocusIn = Command.make(
  "Triage.focus",
  { args: { selector: Schema.String } },
  ({ selector }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const target = (yield* host)?.querySelector(selector);
      if (!target) return;
      Focus.to(target, "move");
      scrollIntoView(target, { block: "nearest" });
    }),
);
/** Takes a field away once its words have gone: Leaf keeps those of a field that goes
 *  first, in the page's own comment box. */
const Close = Command.make("Triage.close", { args: { fact: Schema.String } }, (fact) =>
  Effect.succeed(Msg.Closed(fact)),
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

const live = ({ readonly, state }) => !readonly && Boolean(state?.ok?.available);
const DOES = { send: "Send", accept: "Accept", decline: "Decline", archive: "Archive" };
const GROUPS = [
  ["needs", "Needs you"],
  ["ready", "Ready to send"],
  ["back", "Comes back"],
  ["nothing", "Nothing to do"],
];
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const formatted = (options) => (day) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" })
    .format(new Date(`${day.slice(0, 10)}T00:00Z`))
    .replace(",", "");
const weekday = formatted({ weekday: "short" });
const dayAndMonth = formatted({ weekday: "short", day: "numeric", month: "short" });
const fullDay = formatted({ day: "numeric", month: "short", year: "numeric" });
const longDay = formatted({ weekday: "long", day: "numeric", month: "long" });
const dayAfter = (day, count) =>
  new Date(Date.parse(`${day}T00:00Z`) + count * 864e5).toISOString().slice(0, 10);

const Triage = Html.component({
  name: "Triage",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    open: Id,
    /** The coming day the list shows, or null for what is left to do. */
    day: Id,
    /** On a phone, whether the open mail covers the list. */
    reading: Schema.Boolean,
    /** Whether the changes stand where the mail does. */
    checking: Schema.Boolean,
    /** Whether a mail shows all that has passed, not only what bears on it. */
    past: Schema.Boolean,
    editing: Schema.Array(Schema.String),
  }),
  message: Msg,
  reads: {
    seen: { provider: Seen, select: (_model, props) => props },
    talk: { provider: Talk },
  },
}).make({
  init: () => ({
    open: null,
    day: null,
    reading: false,
    checking: false,
    past: false,
    editing: [],
  }),
  update: (() => {
    const now = ($) => read($.props, $.reads.seen);
    const listed = ($, page) =>
      $.model.day
        ? page.on($.model.day).map(({ mail }) => mail)
        : GROUPS.flatMap(([key]) => page.groups[key]);
    const openIn = ($, page) =>
      page.mails.find(({ id }) => id === $.model.open) ?? listed($, page)[0];
    const field = ($, fact) => ({ id: $.props.id, verb: "set", unit: fact });
    const set = ($, page, fact, to, more, attempt) =>
      RecordAction.make({
        verb: "set",
        detail: { fact, to, over: page.authored(fact), ...more },
        summary: more?.back ? "Put back a change" : "Changed a mail",
        attempt,
      });
    const agree = ($, mails) => {
      const agreed = { ...$.props.state?.ok?.detail?.mails };
      for (const { id, ok, sign } of mails)
        if (ok) delete agreed[id];
        else agreed[id] = sign;
      return RecordAction.make({
        verb: "ok",
        detail: { mails: agreed },
        summary: plural(mails.length, "mail"),
      });
    };
    const go = ($, mail, how) =>
      $.evolve({
        open: mail,
        checking: false,
        reading: how !== "step" || $.model.reading,
      }).run(Show.make({ mail, how }).pipe(Command.asNoop));
    const focus = (selector) => FocusIn.make({ selector }).pipe(Command.asNoop);
    // A press leaves them on the mail's row, where the list's keys work.
    const back = ($) => focus(rowOf(openIn($, now($))?.id));
    return {
      Arrived: ($, { open }) => {
        const { facts, today } = now($);
        // Words they were typing when the page closed are open again.
        const editing = Object.keys(facts).filter(
          (fact) => readAtom(Draft.family(field($, fact)))?.text,
        );
        const reading = Boolean(open && location.hash);
        const next = $.evolve({ open, editing, reading });
        return $.reads.seen?.today === today
          ? next
          : next.run(Seen.set($.props, { today, facts }));
      },
      Opened: ($, { mail, how }) => go($, mail, how),
      Stepped: ($, { by }) => {
        const page = now($);
        const order = listed($, page);
        const at = order.indexOf(openIn($, page));
        const next = order[Math.min(order.length - 1, Math.max(0, at + by))];
        return next ? go($, next.id, "step") : $.model;
      },
      Left: ($) => $.evolve({ reading: false, checking: false }).run(back($)),
      PickedDay: ($, { day }) => $.evolve({ day, checking: false }),
      ShowedPast: ($) => $.evolve({ past: !$.model.past }),
      Said: ($, { text, attempt }) => {
        if (!text.trim()) return $.model;
        const { thread } = $.reads.talk;
        const sent = { text, ...(attempt && { attempt }) };
        return $.evolve({ checking: true }).run(
          ThreadAction.make({
            action: thread
              ? { kind: "reply", thread, ...sent }
              : { kind: "start", ...sent },
          }),
        );
      },
      Set: ($, { fact, to }) => {
        if (!live($.props)) return $.model;
        return $.run(set($, now($), fact, to), back($));
      },
      Agreed: ($, { mail: id, next }) => {
        const page = now($);
        const mail = page.mails.find((each) => each.id === (id ?? openIn($, page)?.id));
        if (!mail || mail.sent || !live($.props)) return $.model;
        if (!next)
          return mail.question
            ? $.run(focus(`#${mail.id} lf-option`))
            : $.run(agree($, [mail]), back($));
        // Enter goes down the list. It says yes only where the work is done, and never
        // takes a yes back on its way. After the last it's at the handover.
        const done = mail.group === "ready" || mail.group === "nothing";
        const acts = done && !mail.ok ? [agree($, [mail])] : [];
        const order = listed($, page);
        const after = order[order.indexOf(mail) + 1];
        return after
          ? go($, after.id, "step").run(...acts)
          : $.run(...acts, focus(".hand button"));
      },
      Archived: ($) => {
        const { nothing } = now($).groups;
        const left = nothing.filter(({ ok }) => !ok);
        return $.run(agree($, left.length ? left : nothing), back($));
      },
      Edited: ($, { fact: asked }) => {
        const page = now($);
        const fact = asked ?? `${openIn($, page)?.id}.draft`;
        if (!live($.props)) return $.model;
        const begun = $.model.editing.includes(fact);
        const mail = page.mails.find(({ id }) => fact === `${id}.draft`);
        const words = mail
          ? mail.draft
          : page.principles.find(({ id }) => fact === `${id}.principle`)?.text;
        return $.evolve({
          editing: begun ? $.model.editing : [...$.model.editing, fact],
        }).run(
          ...(begun ? [] : [Draft.set(field($, fact), words ?? "")]),
          focus(`[data-editing="${fact}"] leaf-text`),
        );
      },
      Discarded: ($, { fact }) =>
        $.run(Draft.discard(field($, fact)), Close.make({ fact })),
      Closed: ($, { fact }) =>
        $.evolve({ editing: $.model.editing.filter((each) => each !== fact) }).run(
          back($),
        ),
      Saved: ($, { fact, text, attempt }) =>
        $.run(
          text.trim()
            ? set($, now($), fact, text.trim(), {}, attempt)
            : Draft.set(field($, fact), null),
          Close.make({ fact }),
        ),
      Checked: ($) => $.evolve({ checking: true, reading: true }),
      Accepted: ($) => {
        const { facts, today, changes } = now($);
        // The key that accepts them first shows them.
        if (!$.model.checking)
          return $.evolve({ checking: changes.length > 0, reading: true });
        return $.evolve({ checking: false, reading: false }).run(
          Seen.set($.props, { today, facts }),
          back($),
        );
      },
      PutBack: ($, { facts }) => {
        const page = now($);
        const undone = page.changes.filter(({ key }) => facts.includes(key));
        return $.run(
          ...undone.map(({ key, was }) => set($, page, key, was, { back: true })),
        );
      },
      HandedOver: ($) => {
        const { agreed, handed, today } = now($);
        if (!agreed.length || !live($.props)) return $.model;
        const mails = Object.fromEntries(
          agreed.map(({ id, how, draft, attrs }) => {
            const { address = attrs["data-address"], body } = addressed(draft);
            return [id, draft ? { how, to: address, text: body } : { how }];
          }),
        );
        return $.evolve({ open: null }).run(
          RecordAction.make({
            verb: "handover",
            detail: { day: today, mails: { ...handed, ...mails } },
            summary: `Handed over ${plural(agreed.length, "mail")}`,
          }),
          focus(".row"),
        );
      },
      TookBack: ($) => $.run(UndoAction.make({ verb: "handover" })),
      ChoosesDay: ($) => $.run(focus(`#${openIn($, now($))?.id} .when`)),
    };
  })(),
  view: (h, model) => {
    const page = read(h.props, h.reads.seen);
    const { today, groups, changes, agreed } = page;
    /** A day by its weekday, and by its month too once that leaves it in doubt. */
    const shortDay = (day) =>
      day < dayAfter(today, 14)
        ? dayAndMonth(day).replace(/ \w+$/, "")
        : dayAndMonth(day);
    const can = live(h.props);
    const shown = model.day ? page.on(model.day) : null;
    const open =
      page.mails.find(({ id }) => id === model.open) ??
      GROUPS.flatMap(([key]) => groups[key])[0];
    const checking = model.checking && changes.length > 0;
    const button = (role, name, message, cls) =>
      h.button
        .attrs(buttonAttributes(role, cls))
        .attr("disabled", can ? undefined : "")
        .on("click", message)
        .children(name);
    const field = (fact, label) =>
      h.div
        .key("field")
        .attr("data-editing", fact)
        .children(
          WidgetField(h, {
            key: "words",
            props: {
              widget: h.props.id,
              verb: "set",
              unit: fact,
              name: "words",
              label,
              hint: label,
              sends: "save",
              refusesMedia: "No pictures here",
            },
            onEmit: {
              RequestedSend: ({ text, attempt }) => Msg.Saved({ fact, text, attempt }),
            },
          }),
          button("word", "Discard", Msg.Discarded({ fact }), "discard"),
        );
    const picker = (fact, name, value, choices, cls) =>
      h.select
        .key(name)
        .class(cls ?? "")
        .attrs({ "aria-label": name, disabled: can ? undefined : "" })
        .on("change", ({ value: to }) => Msg.Set({ fact, to }))
        .children(
          choices.map(([to, says]) =>
            h.option
              .key(to)
              .attrs({ value: to, selected: to === value ? "" : undefined })
              .children(says),
          ),
        );
    /** The next fortnight, and the day a mail has where that is later. */
    const days = (value) => {
      const next = Array.from({ length: 14 }, (_, at) => dayAfter(today, at + 1));
      if (value > next.at(-1) && value < "a") next.push(value);
      return next.map((day) => [day, shortDay(day)]);
    };

    // ---- Changes to check -----------------------------------------------------------

    const moment = (value) => {
      const { on, by, via, open: owed, text, sure } = JSON.parse(value);
      const notes = [owed && "open", sure].filter(Boolean).join(", ");
      return `${fullDay(on)}, ${by}, ${via}: ${text}${notes && ` (${notes})`}`;
    };
    const says = (key, value) => {
      if (value === null) return null;
      if (key.includes(".past.")) return moment(value);
      if (key.endsWith(".invite")) return DOES[value];
      if (!/\.(when|chase)$/.test(key)) return value;
      const [day, ...why] = value.split(" ");
      if (day === "now") return "Today";
      if (day === "never") return "Nothing to do";
      return [shortDay(day), why.join(" ")].filter(Boolean).join(", ");
    };
    const marks = (runs) =>
      runs.flatMap(({ kind, text }, at) => [
        kind === "insert" && runs[at - 1]?.kind === "delete" && " ",
        (kind === "delete" ? h.del : kind === "insert" ? h.ins : h.span)
          .key(`${at}`)
          .children(text),
      ]);
    const change = ({ key, was, now }) => {
      const draft = key.endsWith(".draft");
      const words =
        draft && was && now
          ? isEdit(was, now)
            ? marks(excerpt(was, now))
            : [`Rewritten, ${wordCount(was)} words to ${wordCount(now)}`]
          : draft
            ? [now ? "Reply drafted" : "Reply dropped", addressed(now).to].filter(
                Boolean,
              )
            : [
                was !== null && h.del.key("was").children(says(key, was)),
                " ",
                now !== null && h.ins.key("now").children(says(key, now)),
              ];
      return h.p
        .key(key)
        .children(draft && !(was && now) ? words.join(", to ") : words);
    };
    const owners = [...new Set(changes.map(({ owner }) => owner))].map((owner) => ({
      mail: page.mails.find(({ id }) => id === owner),
      key: owner,
      facts: changes.filter((each) => each.owner === owner),
    }));
    const check = h.section
      .key("check")
      .class("check")
      .attrs({ "data-lf-gen": "1", "aria-label": "Changes" })
      .children(
        h.header
          .key("head")
          .children(
            button("word", "Back", Msg.Left(), "to-list"),
            h.h2.children(plural(owners.length, "change")),
            button(
              "word",
              "Put all back",
              Msg.PutBack({ facts: changes.map(({ key }) => key) }),
            ),
            button("commit", "Accept", Msg.Accepted()),
          ),
        h.ul.key("list").children(
          owners.map(({ key, mail, facts }) =>
            h.li.key(key).children(
              mail
                ? h.button
                    .key("name")
                    .class("name")
                    .attr("type", "button")
                    .on("click", Msg.Opened({ mail: key, how: "press" }))
                    .children(mail.from)
                : h.span.key("name").class("name").children("Principle"),
              h.div.key("what").children(
                facts
                  // A moment that only stopped bearing on the mail reads as it did.
                  .filter(({ key, was, now }) => says(key, was) !== says(key, now))
                  .map(change),
              ),
              button(
                "word",
                "Put back",
                Msg.PutBack({ facts: facts.map((each) => each.key) }),
                "undo",
              ),
            ),
          ),
        ),
      );

    // ---- The list -------------------------------------------------------------------

    const row = (mail, why) =>
      h.li
        .key(mail.id)
        .attrs(itemMarks(mail.id, null, { label: mail.from, identity: mail.id }))
        .attrs({
          class: ["row", mail.ok && "ok", mail.changed && "changed"]
            .filter(Boolean)
            .join(" "),
          "data-mail": mail.id,
          tabindex: mail === open ? "0" : "-1",
          "aria-current": mail === open && !checking ? "true" : undefined,
        })
        .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
        .children(
          h.span.class("from").children(mail.from),
          h.span
            .class("at")
            .children(
              mail.ok
                ? "✓"
                : why
                  ? null
                  : mail.back
                    ? shortDay(mail.back)
                    : mail.due && mail.group !== "nothing"
                      ? mail.due.startsWith(today)
                        ? mail.due.slice(11) || "today"
                        : shortDay(mail.due)
                      : null,
            ),
          h.span
            .class("line")
            .children(why ?? (mail.back ? reason(mail) : mail.gist && lineOf(mail))),
        );
    const lineOf = ({ gist }) => renderSource(h, { ...gist, attrs: {} });
    const section = (key, name, rows, extra) =>
      rows.length > 0 &&
      h.section
        .key(key)
        .class(`group ${key}`)
        .children(
          h.header
            .key("head")
            .children(h.h2.children(name, h.small.children(`${rows.length}`)), extra),
          h.ul.key("rows").children(rows),
        );
    const list = shown
      ? [
          section(
            "day",
            longDay(model.day),
            shown.map(({ mail, why }) => row(mail, why)),
          ) ||
            h.p
              .key("none")
              .class("none")
              .children(`${longDay(model.day)}: nothing`),
        ]
      : GROUPS.map(([key, name]) =>
          section(
            key,
            name,
            groups[key].map((mail) => row(mail)),
            key === "nothing" &&
              button(
                "word",
                groups.nothing.every(({ ok }) => ok) ? "Keep all" : "Archive all",
                Msg.Archived(),
              ),
          ),
        );
    const strip = h.nav
      .key("days")
      .class("days")
      .attrs({ "aria-label": "Days", "data-lf-gen": "1" })
      .children(
        Array.from({ length: 7 }, (_, at) => dayAfter(today, at)).map((day, at) => {
          const count = at
            ? page.on(day).length
            : groups.needs.length + groups.ready.length;
          return button("word", null, Msg.PickedDay({ day: at ? day : null }))
            .key(day)
            .attr("aria-pressed", day === (model.day ?? today) ? "true" : "false")
            .children(
              h.span.children(weekday(day)),
              h.b.children(`${Number(day.slice(8))}`),
              h.small.children(count ? `${count}` : ""),
            );
        }),
      );

    // ---- The foot of the list: what goes out, the principles, and the agent ---------

    const counted = ["send", "accept", "decline", "archive"]
      .map((how) => [how, agreed.filter((mail) => mail.how === how).length])
      .filter(([, count]) => count)
      .map(([how, count]) => `${count} to ${how}`);
    const hand = h.div
      .key("hand")
      .class("hand")
      .attr("data-lf-gen", "1")
      .children(
        agreed.length > 0 &&
          button("commit", `Hand over ${counted.join(", ")}`, Msg.HandedOver()),
        Object.keys(page.handed).length > 0 &&
          button("word", "Take back", Msg.TookBack()),
      );
    const principle = ({ id, node, text }) => {
      const fact = `${id}.principle`;
      return renderSource(h, node, {
        children: model.editing.includes(fact)
          ? [field(fact, "Principle")]
          : [
              h.span.key("text").children(text),
              button("word", "Edit", Msg.Edited({ fact }), "edit"),
            ],
      });
    };
    const { asked, id: answer, text: answered, progress } = h.reads.talk;
    const talk = (node) =>
      h.div
        .key("talk")
        .class("talk")
        .attr("data-lf-gen", "1")
        .children(
          asked &&
            h.div
              .key("heard")
              .class("heard")
              .attr("aria-live", "polite")
              .children(
                h.p.class("asked").children(asked),
                answered && !progress
                  ? renderSource(h, markdownSource(answered.split("<lf-")[0], answer))
                  : h.p.class("asked").children(answered ?? "Sent"),
              ),
          !asked &&
            renderSource(h, node, {
              children: node.children
                .filter(({ tag }) => tag === "li")
                .map((item) => {
                  const text = item.children.join("").trim();
                  return renderSource(h, item, {
                    children: [button("word", text, Msg.Said({ text }))],
                  });
                }),
            }),
          WidgetField(h, {
            key: "tell",
            props: {
              widget: h.props.id,
              verb: "set",
              unit: "say",
              name: "tell",
              label: "Tell Claude",
              hint: "Tell Claude…",
              sends: "send",
              cornerAtRest: false,
            },
            onEmit: {
              RequestedSend: ({ text, attempt }) => Msg.Said({ text, attempt }),
            },
          }),
        );
    // The author's own parts, each drawn in its place.
    const part = (id) => (h.props.children ?? []).find(({ attrs }) => attrs?.id === id);
    const principles = part("principles");
    const others = (h.props.children ?? []).filter(
      (child) =>
        !isMail(child) &&
        !["principles", "suggestions", "since"].includes(child.attrs?.id),
    );

    // ---- The open mail --------------------------------------------------------------

    const linked = (mail, text) => {
      const rest = mail.rests.find(({ words }) => words && text.includes(words));
      if (!rest) return [text];
      const at = text.indexOf(rest.words);
      return [
        text.slice(0, at),
        h.a
          .key(rest.on)
          .class("rests")
          .attr("href", `#${rest.on}`)
          .children(rest.words, h.sup.children(`${numberOf(mail, rest.on) || ""}`)),
        ...linked(mail, text.slice(at + rest.words.length)),
      ];
    };
    const numberOf = (mail, id) =>
      mail.past
        .filter((each) => mail.rests.some(({ on }) => on === each.id))
        .findIndex((each) => each.id === id) + 1;
    const draft = (mail) => {
      const fact = `${mail.id}.draft`;
      const { to = `${mail.from} <${mail.attrs["data-address"]}>`, body } = addressed(
        mail.draft,
      );
      const edit = changes.find(({ key }) => key === fact);
      const editing = model.editing.includes(fact);
      if (!mail.draft && !editing)
        return (
          mail.group !== "nothing" &&
          h.p
            .key("write")
            .attr("data-lf-gen", "1")
            .children(button("word", "Reply", Msg.Edited({ fact }), "write"))
        );
      return h.section
        .key("reply")
        .class("reply")
        .children(
          h.header
            .key("head")
            .attr("data-lf-gen", "1")
            .children(
              h.h4.children(`To ${to}`),
              !editing &&
                !mail.sent &&
                button("word", "Edit", Msg.Edited({ fact }), "edit"),
            ),
          editing
            ? field(fact, `To ${to}`)
            : edit?.was && edit.now
              ? h.div
                  .key("compared")
                  .class("letter compared")
                  .children(marks(runsOf(edit.was, edit.now)))
              : h.div
                  .key("letter")
                  .class("letter")
                  .children(
                    body
                      .split(/\n{2,}/)
                      .map((text, at) => h.p.key(`${at}`).children(linked(mail, text))),
                  ),
          mail.chase.day &&
            h.p
              .key("chase")
              .class("chase")
              .attr("data-lf-gen", "1")
              .children(
                "Comes back ",
                picker(
                  `${mail.id}.chase`,
                  "Comes back after sending",
                  mail.chase.day,
                  days(mail.chase.day),
                ),
                ` ${reason({ ...mail, sent: true })}`,
              ),
        );
    };
    const person = (mail) => {
      if (!mail.past.length) return null;
      const from = Date.parse(mail.past[0].on);
      const span = Date.parse(today) - from || 1;
      const entry = ({ id, on, by, via, read: seen, sure, open: owed, text }) => {
        const number = numberOf(mail, id);
        return h.li
          .key(id)
          .attr("id", id)
          .children(
            h.p
              .class("source")
              .children(
                number > 0 && h.sup.children(`${number} `),
                `${fullDay(on)}, ${by}, ${via}`,
              ),
            h.p.class("said").children(text, owed && h.small.children("open")),
            sure && h.p.class("source").children(`Read ${shortDay(seen)}. ${sure}`),
          );
      };
      const bearing = mail.past.filter(({ bears }) => bears);
      return h.aside
        .key("person")
        .class("person")
        .children(
          h.div
            .key("line")
            .class("line-of-time")
            .attrs({ "data-lf-gen": "1", "aria-hidden": "true" })
            .children(
              mail.past.map(({ id, on, by, bears }) =>
                h.i
                  .key(id)
                  .class(
                    [by === "Tess" && "hers", bears && "bears"]
                      .filter(Boolean)
                      .join(" "),
                  )
                  .style({ left: `${((Date.parse(on) - from) / span) * 100}%` }),
              ),
              h.span.key("from").children(mail.past[0].on.slice(0, 4)),
              h.span.key("to").children(today.slice(0, 4)),
            ),
          h.ol.key("past").children((model.past ? mail.past : bearing).map(entry)),
          mail.past.length > bearing.length &&
            button(
              "word",
              model.past ? "Less" : `All ${mail.past.length}`,
              Msg.ShowedPast(),
              "all",
            ).key("all"),
        );
    };
    const reader = (node) => {
      const mail = page.mails.find((each) => each.node === node);
      const why = page.principles.find(({ id }) => id === mail.because);
      const original = node.children.filter(
        (child) =>
          ![mail.title, mail.gist, mail.person].includes(child) &&
          !["needs", "draft", "person"].includes(child.attrs?.class),
      );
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
            .key("bar")
            .class("bar")
            .attr("data-lf-gen", "1")
            .children(
              button("word", "Back", Msg.Left(), "to-list"),
              !mail.sent &&
                picker(
                  `${mail.id}.when`,
                  "Put off until",
                  mail.when.day,
                  [
                    ["now", mail.group === "back" ? "Today" : "Put off until…"],
                    ...days(mail.when.day),
                    ["never", "Nothing to do"],
                  ],
                  "when",
                ),
              mail.invite &&
                !mail.sent &&
                picker(`${mail.id}.invite`, "Answer", mail.invite, [
                  ["accept", "Accept"],
                  ["decline", "Decline"],
                ]),
              mail.sent
                ? h.span.key("sent").children("Handed over")
                : !mail.question &&
                    button(
                      mail.ok ? "word" : "commit",
                      `${mail.group === "needs" && !mail.draft ? "Done" : DOES[mail.how]}${mail.ok ? " ✓" : ""}`,
                      Msg.Agreed({ mail: mail.id, next: false }),
                      "yes",
                    ).attr("aria-pressed", mail.ok ? "true" : "false"),
            ),
          mail.title && renderSource(h, mail.title),
          h.p
            .key("from")
            .class("sender")
            .children(
              h.b.children(mail.from),
              mail.who ? ` ${mail.who}` : ` ${mail.attrs["data-address"]}`,
            ),
          mail.gist && renderSource(h, mail.gist),
          why &&
            h.a
              .key("because")
              .class("because")
              .attrs({ href: `#${why.id}`, "data-lf-gen": "1" })
              .children(why.text),
          h.div
            .key("body")
            .class("body")
            .children(
              h.div
                .key("work")
                .class("work")
                .children(
                  mail.needs &&
                    node.children
                      .filter(({ attrs }) => attrs?.class === "needs")
                      .map((child) => renderSource(h, child)),
                  draft(mail),
                ),
              person(mail),
              h.div
                .key("original")
                .class("original")
                .children(original.map((child) => renderSource(h, child))),
            ),
        ],
      });
    };

    const on = can && Boolean(open && !open.sent);
    const keys = [
      ["next", ["j", "ArrowDown"], "Next mail", Msg.Stepped({ by: 1 })],
      ["previous", ["k", "ArrowUp"], "Previous mail", Msg.Stepped({ by: -1 })],
      [
        "agree",
        ["Enter"],
        "Agree, and go on",
        Msg.Agreed({ mail: null, next: true }),
        on,
      ],
      ["yes", ["x"], "Agree or not", Msg.Agreed({ mail: null, next: false }), on],
      ["edit", ["i"], "Edit the reply", Msg.Edited({ fact: null }), on],
      ["put-off", ["b"], "Put off until", Msg.ChoosesDay(), on],
      ["past", ["p"], "All that has passed", Msg.ShowedPast()],
      ["archive", ["Shift+a"], "Archive all", Msg.Archived(), can],
      [
        "changes",
        ["y"],
        "Check, then accept, the changes",
        Msg.Accepted(),
        changes.length > 0,
      ],
      ["hand-over", ["Shift+Enter"], "Hand over", Msg.HandedOver(), agreed.length > 0],
    ].map(([id, bound, title, message, when = true]) => ({
      id: `mail.${id}`,
      keys: bound,
      title,
      message,
      when,
      travels: ["next", "previous", "agree"].includes(id),
      repeat: ["next", "previous"].includes(id),
    }));

    return renderHost(h, (root) =>
      root
        .ref(HostRef)
        .onMount(Follow())
        .attr("data-reading", model.reading ? "" : undefined)
        .children(
          withKeys(h, { title: "In the mail", at: "host", rows: keys }, () => [
            h.div
              .key("list")
              .class("list")
              .children(
                h.header
                  .key("top")
                  .class("top")
                  .children(
                    others.map((child) => renderSource(h, child)),
                    strip,
                  ),
                h.div
                  .key("rows")
                  .class("rows")
                  .pipe(asReadingRegion({ name: "mail" }))
                  .children(
                    !shown && part("since") && renderSource(h, part("since")),
                    changes.length > 0 &&
                      button(
                        "word",
                        `${plural(owners.length, "change")} to check`,
                        Msg.Checked(),
                        "to-check",
                      ).key("changes"),
                    list,
                  ),
                hand,
                part("suggestions") && talk(part("suggestions")),
                principles &&
                  renderSource(h, principles, {
                    children: principles.children.map((child) =>
                      child.tag === "ol"
                        ? renderSource(h, child, {
                            children: page.principles
                              .filter(({ text }) => text !== null)
                              .map(principle),
                          })
                        : renderSource(h, child),
                    ),
                  }),
              ),
            checking && check,
            ...(h.props.children ?? []).filter(isMail).map(reader),
          ]),
        ),
    );
  },
});

export default Triage;
