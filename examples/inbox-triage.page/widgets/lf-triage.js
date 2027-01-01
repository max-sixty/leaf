/* lf-triage: a morning's mail that a person and their agent go through together.
 *
 * The agent works by editing the markup (registry.json says what it holds), and never
 * says what it changed: the page works that out (reading.js) and lists it, the old beside
 * the new, until the person says it looks right or puts it back. So one remark can change
 * ten things, and each can be checked and refused.
 *
 * What the person presses is recorded whole as `set`, so one undo takes back one press,
 * however many mails it touched, apart from a mail they move, which is a `move`. Their typed words are `words`, one draft or rule each.
 * Saying yes to a mail only marks it ready. `handover` gives the ready ones to the agent
 * together, and taking it back returns them as they were.
 *
 * Moving a mail and typing in a reply are messages in themselves, so each wakes the agent
 * (`task`). It answers with an offer: the sentence that would have put the mail there, with
 * what else the sentence would change. It stands beside the list, clear of the mail they
 * have gone on to, and adding it needs no agent.
 *
 * A rewritten rule, and “Always do this”, go to the agent as a comment in the person's
 * name, since sorting the mail again is the agent's work. */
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
import { symbolSvg } from "/runtime/lib/symbols.js";
import { classed, isMail, placeName, PLACES, read, snapshot } from "./reading.js";
import { addressed, excerpt, isEdit, runsOf, wordCount } from "./words.js";

/** The markup as the person last accepted it, for as long as the tab is open. */
const Seen = Kept.atom({
  key: "seen",
  schema: Schema.NullOr(Schema.Any),
  defaultValue: () => null,
});

/** The thread about the whole morning, which stands on nothing: what the person tells the
 *  agent beside the heading carries on one conversation, and what they last said there
 *  shows with its answer. */
const Talk = UiAtom.share(
  Atom.make((get) => {
    const thread = readThreads(get).threads.find(({ anchor }) => !anchor);
    const turns = thread?.turns ?? [];
    const at = turns.findLastIndex(({ author }) => author === "user");
    const { id, text, progress } = turns.slice(at + 1).at(-1) ?? {};
    return {
      thread: thread?.id ?? null,
      asked: turns[at]?.text ?? null,
      answer: text ? { id, text, progress: Boolean(progress) } : null,
    };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "Triage.talk" },
);

const Msg = UiSchema.TaggedEnum({
  Arrived: { open: Schema.NullOr(Schema.String) },
  Opened: { mail: Schema.String, how: Schema.Literals(["press", "step", "reveal"]) },
  Stepped: { by: Schema.Number },
  WentBack: {},
  PickedRule: { rule: Schema.String },
  Said: { text: Schema.String, attempt: Schema.optional(Schema.String) },
  Moved: { mail: Schema.NullOr(Schema.String), to: Schema.String },
  Answered: { mail: Schema.String, to: Schema.String },
  Agreed: { mail: Schema.NullOr(Schema.String), next: Schema.Boolean },
  AgreedToAll: { place: Schema.String },
  Edited: { of: Schema.NullOr(Schema.String) },
  Discarded: { of: Schema.String },
  Closed: { of: Schema.String },
  Saved: {
    of: Schema.String,
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
  AskedAlways: {},
  Offered: { offer: Schema.String, add: Schema.Boolean },
  LookedRight: {},
  PutBack: { ids: Schema.NullOr(Schema.Array(Schema.String)) },
  HandedOver: {},
  TookBack: {},
});

const HostRef = Renderer.ref("Triage.host");
const host = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  return Option.getOrNull(yield* refs.lookup(HostRef));
});
const rowOf = (root, mail) => root?.querySelector(`.row[data-mail="${mail}"]`);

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
      const row = rowOf(root, mail);
      if (!row) return;
      if (how === "step") Focus.to(row, "move");
      if (row.checkVisibility()) scrollIntoView(row, { block: "nearest" });
    }),
);
const FocusIn = Command.make(
  "Triage.focus",
  { args: { selector: Schema.String } },
  ({ selector }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const target = (yield* host)?.querySelector(selector);
      if (target) Focus.to(target, "move");
    }),
);
/** Takes the field away once its words have gone: Leaf keeps those of a field that goes
 *  first, in the page's own comment box. */
const Close = Command.make("Triage.close", { args: { of: Schema.String } }, ({ of }) =>
  Effect.succeed(Msg.Closed({ of })),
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

/** Words the person settled on, each numbered after the last they typed. */
const stamped = (texts, last) =>
  Object.fromEntries(
    texts.map(([id, text, over]) => [id, { text, over, n: last + 1 }]),
  );
/** A draft as it goes out, to whom it names or else to its mail's sender. */
const sent = (draft) => {
  const { to, text } = addressed(draft);
  return to ? { to, text } : { text };
};
const live = ({ readonly, state }) => !readonly && Boolean(state?.set?.available);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const DOES = { send: "Send", accept: "Accept", decline: "Decline", archive: "Archive" };
const WILL = {
  send: "Ready to send",
  accept: "Ready to accept",
  decline: "Ready to decline",
  archive: "Ready to archive",
};
const WENT = {
  send: "sent",
  accept: "accepted",
  decline: "declined",
  archive: "archived",
};

const listed = (names) => new Intl.ListFormat("en-GB").format(names);
/** Mails they moved, gathered by where they went, as “A and B from Today to This week”. */
const movesIn = (mails, from = () => null) => {
  const ways = Object.groupBy(
    mails,
    (mail) =>
      `${from(mail) ? ` from ${from(mail)}` : ""} to ${placeName(mail.place.now)}`,
  );
  return listed(
    Object.entries(ways).map(([way, all]) => listed(all.map((m) => m.from)) + way),
  );
};
/** The mails they moved that no line of the list, or offer of one, accounts for yet. */
const unexplained = ({ mails, offers }, said) =>
  mails.filter(
    ({ id, moved, explained, gone }) =>
      moved &&
      !explained &&
      !gone &&
      !said.includes(id) &&
      !offers.some(({ from }) => from.includes(id)),
  );

const summed = (mails) => {
  const count = (how) => mails.filter(({ act }) => act === how).length;
  return [
    count("send") && plural(count("send"), "reply", "replies"),
    count("accept") && `${count("accept")} to accept`,
    count("decline") && `${count("decline")} to decline`,
    count("archive") && `${count("archive")} to archive`,
  ]
    .filter(Boolean)
    .join(", ");
};

const Triage = Html.component({
  name: "Triage",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    open: Schema.NullOr(Schema.String),
    /** On a phone, whether the open mail covers the list. */
    reading: Schema.Boolean,
    rule: Schema.NullOr(Schema.String),
    /** The mails and rules whose words are open to edit. */
    editing: Schema.Array(Schema.String),
    said: Schema.Array(Schema.String),
  }),
  message: Msg,
  reads: {
    seen: { provider: Seen, select: (_model, props) => props },
    talk: { provider: Talk },
  },
}).make({
  init: () => ({ open: null, reading: false, rule: null, editing: [], said: [] }),
  update: (() => {
    const now = ($) => read($.props, $.reads.seen);
    const openIn = ($, { order }) =>
      order.find(({ id }) => id === $.model.open) ?? order[0];
    const record = ($, changes, summary) => {
      if (!live($.props)) return [];
      const { set } = now($);
      const detail = {};
      for (const key of ["places", "invites", "texts", "ready"])
        // Null takes an entry away, but an offer turned down stays so.
        detail[key] = Object.fromEntries(
          Object.entries({ ...set[key], ...changes[key] }).filter(([, each]) => each),
        );
      detail.offers = { ...set.offers, ...changes.offers };
      return [RecordAction.make({ verb: "set", detail, summary })];
    };
    const field = ($, of) => ({ id: $.props.id, verb: "words", unit: of });
    const say = (text, element, attempt) =>
      ThreadAction.make({
        action: {
          kind: "start",
          text,
          ...(element && { anchor: { element } }),
          ...(attempt && { attempt }),
        },
      });
    const go = ($, mail, how) =>
      $.evolve({
        open: mail,
        reading: how !== "step" || $.model.reading,
      }).run(Show.make({ mail, how }).pipe(Command.asNoop));
    // A press leaves the person on the mail's row, where the pile's keys work.
    const back = ($) =>
      FocusIn.make({ selector: `.row[data-mail="${openIn($, now($))?.id}"]` }).pipe(
        Command.asNoop,
      );
    const agree = ($, mail) =>
      record(
        $,
        { ready: { [mail.id]: mail.ready ? null : mail.yes } },
        `${mail.ready ? "Not ready" : WILL[mail.act]}: ${mail.from}`,
      );
    return {
      Arrived: ($, { open }) => {
        const { mails, rules } = now($);
        // Words they were typing when the page closed are open again.
        const editing = [...mails, ...rules]
          .map(({ id }) => id)
          .filter((id) => readAtom(Draft.family(field($, id)))?.text);
        const reading = Boolean(open && location.hash);
        const next = $.evolve({ open, reading, editing });
        return $.reads.seen
          ? next
          : next.run(Seen.set($.props, snapshot($.props.children)));
      },
      Opened: ($, { mail, how }) => go($, mail, how),
      Stepped: ($, { by }) => {
        const { order } = now($);
        const at = order.indexOf(openIn($, { order }));
        const next = order[Math.min(order.length - 1, Math.max(0, at + by))];
        return next ? go($, next.id, "step") : $.model;
      },
      WentBack: ($) => $.evolve({ reading: false }).run(back($)),
      PickedRule: ($, { rule }) =>
        $.evolve({ rule: $.model.rule === rule ? null : rule, reading: false }),
      Said: ($, { text, attempt }) =>
        text.trim()
          ? $.evolve({ said: [...$.model.said, text] }).run(
              $.reads.talk.thread
                ? ThreadAction.make({
                    action: {
                      kind: "reply",
                      thread: $.reads.talk.thread,
                      text,
                      ...(attempt && { attempt }),
                    },
                  })
                : say(text, null, attempt),
            )
          : $.model,
      Moved: ($, { mail: id, to }) => {
        const page = now($);
        const mail = page.mails.find((each) => each.id === (id ?? openIn($, page)?.id));
        if (!mail || mail.gone || mail.place.now === to) return $.model;
        const acts = live($.props)
          ? [
              RecordAction.make({
                verb: "move",
                detail: {
                  mail: mail.id,
                  from: mail.place.now,
                  to,
                  over: mail.authored.place,
                  because: mail.rule ?? "",
                  n: page.last + 1,
                },
                summary: `${mail.from} to ${placeName(to)}`,
              }),
            ]
          : [];
        // A key goes on down the pile, as Enter does. A press stays with the mail.
        const after = page.order[page.order.indexOf(mail) + 1];
        return !id && after
          ? go($, after.id, "step").run(...acts)
          : $.run(...acts, back($));
      },
      Answered: ($, { mail: id, to }) => {
        const mail = now($).mails.find((each) => each.id === id);
        const set = { to, over: mail.authored.invite };
        return $.run(
          ...record($, { invites: { [id]: set } }, `${DOES[to]}: ${mail.subject}`),
        );
      },
      Agreed: ($, { mail: id, next }) => {
        const page = now($);
        const mail = page.mails.find((each) => each.id === (id ?? openIn($, page)?.id));
        if (!mail || mail.gone) return $.model;
        const after = page.order[page.order.indexOf(mail) + 1];
        // Enter goes down the pile, so it never takes back a yes on its way, or says one
        // to a mail the agent left for them. After the last it's at Hand over.
        const acts = next && (mail.ready || !mail.settled) ? [] : agree($, mail);
        if (!next) return $.run(...acts, back($));
        return after && !after.gone
          ? go($, after.id, "step").run(...acts)
          : $.run(
              ...acts,
              FocusIn.make({ selector: ".tray button" }).pipe(Command.asNoop),
            );
      },
      AgreedToAll: ($, { place }) => {
        const { mails } = now($).groups.find(({ key }) => key === place);
        const all = mails.every(({ ready }) => ready);
        const ready = Object.fromEntries(mails.map((m) => [m.id, all ? null : m.yes]));
        return $.run(
          ...record($, { ready }, `${all ? "Not ready" : "Ready"}: ${summed(mails)}`),
        );
      },
      Edited: ($, { of }) => {
        const page = now($);
        const id = of ?? openIn($, page)?.id;
        const found = [...page.mails, ...page.rules].find((each) => each.id === id);
        if (!found || found.gone || !live($.props)) return $.model;
        const words =
          typeof found.now === "string" ? found.now : (found.text?.now ?? "");
        const begun = $.model.editing.includes(id);
        return $.evolve({
          editing: begun ? $.model.editing : [...$.model.editing, id],
        }).run(
          ...(begun ? [] : [Draft.set(field($, id), words)]),
          FocusIn.make({ selector: `[data-editing="${id}"] leaf-text` }).pipe(
            Command.asNoop,
          ),
        );
      },
      Discarded: ($, { of }) => $.run(Draft.discard(field($, of)), Close.make({ of })),
      Closed: ($, { of }) =>
        $.evolve({ editing: $.model.editing.filter((id) => id !== of) }).run(back($)),
      Saved: ($, { of, text, attempt }) => {
        const page = now($);
        const rule = page.rules.find(({ id }) => id === of);
        const mail = page.mails.find(({ id }) => id === of);
        const over = rule ? rule.authored : (mail.authored.text ?? "");
        const was = rule ? rule.now : mail.text.now;
        const words = text.trim();
        if (!words || words === was)
          return $.run(Draft.set(field($, of), null), Close.make({ of }));
        // A sentence goes to the agent as a comment, so its record needn't wake it too.
        if (rule)
          return $.run(
            ...record(
              $,
              { texts: stamped([[of, words, over]], page.last) },
              "Rewrote how you like it",
            ),
            say(
              `This one should say: “${words}” Please sort the mail again by it.`,
              of,
            ),
            Draft.set(field($, of), null),
            Close.make({ of }),
          );
        return $.run(
          RecordAction.make({
            verb: "words",
            detail: { of, text: words, over, n: page.last + 1 },
            summary: `Edited the reply to ${mail.from}`,
            attempt,
          }),
          Close.make({ of }),
        );
      },
      AskedAlways: ($) => {
        const mails = unexplained(now($), $.model.said);
        const from = (mail) => placeName(mail.moved);
        return $.evolve({ said: [...$.model.said, ...mails.map(({ id }) => id)] }).run(
          say(
            `I moved ${movesIn(mails, from)}. Add the sentence to my list that explains ${mails.length > 1 ? "these together" : "this"}, and move any others it covers.`,
            mails.length > 1 ? "likes" : mails[0].id,
          ),
        );
      },
      Offered: ($, { offer: id, add }) => {
        const { offers, mails, last } = now($);
        const offer = offers.find((each) => each.id === id);
        if (!offer) return $.model;
        const would = offer.would.flatMap(({ id: of, ...to }) =>
          mails
            .filter((mail) => mail.id === of && !mail.gone)
            .map((mail) => ({ mail, to })),
        );
        return $.run(
          ...record(
            $,
            add
              ? {
                  offers: { [id]: offer.text },
                  places: Object.fromEntries(
                    would
                      .filter(({ to }) => to.place)
                      .map(({ mail, to }) => [
                        mail.id,
                        { to: to.place, over: mail.authored.place, n: last + 1 },
                      ]),
                  ),
                  texts: stamped(
                    would
                      .filter(({ to }) => to.text)
                      .map(({ mail, to }) => [mail.id, to.text, mail.authored.text]),
                    last,
                  ),
                }
              : { offers: { [id]: null } },
            add ? `Added “${offer.text}”` : `Turned down “${offer.text}”`,
          ),
          back($),
        );
      },
      LookedRight: ($) => {
        const { changedMails, changedRules, last, mails, set } = now($);
        // An older choice of theirs gives way, and their typed words take the edit in.
        const stale = (key) =>
          mails
            .filter(
              ({ id, authored }) =>
                set[`${key}s`][id] && set[`${key}s`][id].over !== authored[key],
            )
            .map(({ id }) => [id, null]);
        const texts = [
          ...changedMails
            .filter(({ text, changes }) => text.own && changes.includes("text"))
            .map((mail) => [mail.id, mail.text.now, mail.authored.text]),
          ...changedRules
            .filter(({ own }) => own)
            .map((rule) => [rule.id, rule.now, rule.authored]),
        ];
        const [places, invites] = [stale("place"), stale("invite")];
        return $.run(
          Seen.set($.props, snapshot($.props.children)),
          back($),
          ...(texts.length + places.length + invites.length
            ? record(
                $,
                {
                  places: Object.fromEntries(places),
                  invites: Object.fromEntries(invites),
                  texts: stamped(texts, last),
                },
                "Kept the changes",
              )
            : []),
        );
      },
      PutBack: ($, { ids }) => {
        const { changedMails, changedRules, last } = now($);
        // A rule goes back with the mails it moved.
        const some = ({ id, rule }) => !ids || ids.includes(id) || ids.includes(rule);
        const [mails, rules] = [changedMails.filter(some), changedRules.filter(some)];
        const undone = (key) =>
          Object.fromEntries(
            mails
              .filter(({ changes }) => changes.includes(key))
              .map((mail) => [
                mail.id,
                {
                  to: mail[key].was,
                  over: mail.authored[key],
                  ...(key === "place" && { n: last + 1 }),
                },
              ]),
          );
        const texts = [
          ...mails
            .filter(({ changes }) => changes.includes("text"))
            .map((mail) => [mail.id, mail.text.was, mail.authored.text]),
          ...rules.map((rule) => [rule.id, rule.was, rule.authored]),
        ];
        return $.run(
          ...record(
            $,
            {
              places: undone("place"),
              invites: undone("invite"),
              texts: stamped(texts, last),
            },
            `Put back ${plural(mails.length + rules.length, "change")}`,
          ),
          back($),
        );
      },
      HandedOver: ($) => {
        const { ready, gone, handed } = now($);
        if (!ready.length || !live($.props)) return $.model;
        const ids = (how) => [
          ...(handed?.[how] ?? []),
          ...ready.filter(({ act }) => act === how).map(({ id }) => id),
        ];
        return $.run(
          RecordAction.make({
            verb: "handover",
            detail: {
              send: [
                ...(handed?.send ?? []),
                ...ready
                  .filter(({ text }) => text.now)
                  .map((mail) => ({
                    mail: mail.id,
                    to: mail.address,
                    ...sent(mail.text.now),
                  })),
              ],
              accept: ids("accept"),
              decline: ids("decline"),
              archive: ids("archive"),
            },
            summary: `Handed over ${summed([...gone, ...ready])}`,
          }),
          back($),
        );
      },
      TookBack: ($) => $.run(UndoAction.make({ verb: "handover" })),
    };
  })(),
  view: (h, model) => {
    const page = read(h.props, h.reads.seen);
    const { rules, groups, order, ready, changedRules, changedMails } = page;
    const open = order.find(({ id }) => id === model.open) ?? order[0];
    const left = order.filter((mail) => !mail.ready && !mail.gone).length;
    const asking = unexplained(page, model.said);
    const can = live(h.props);
    const changed = changedRules.length + changedMails.length;
    const reworded = page.mails.filter((mail) => mail.reworded && !mail.changes.length);
    const button = (role, name, message, cls) =>
      h.button
        .attrs(buttonAttributes(role, cls))
        .attr("disabled", can ? undefined : "")
        .on("click", message)
        .children(name);
    const marks = (runs) =>
      runs.flatMap(({ kind, text }, at) => [
        kind === "insert" && runs[at - 1]?.kind === "delete" && " ",
        (kind === "delete" ? h.del : kind === "insert" ? h.ins : h.span)
          .key(`${at}`)
          .children(text),
      ]);

    const field = (of, label) =>
      h.div
        .key("field")
        .attr("data-editing", of)
        .children(
          WidgetField(h, {
            key: "words",
            props: {
              widget: h.props.id,
              verb: "words",
              unit: of,
              name: "words",
              label,
              hint: label,
              sends: "save",
              refusesMedia: "Pictures can’t go in here",
            },
            onEmit: {
              RequestedSend: ({ text, attempt }) => Msg.Saved({ of, text, attempt }),
            },
          }),
          h.p
            .key("keep")
            .class("field-foot")
            .children(button("word", "Discard", Msg.Discarded({ of }))),
        );

    // ---- Old beside new -------------------------------------------------------------

    const textChange = ({ text: { was, now } }) => {
      if (was === null) {
        const { name } = addressed(now);
        return h.p
          .key("text")
          .children(name ? `Reply drafted, to ${name}.` : "Reply drafted.");
      }
      if (now === null) return h.p.key("text").children("Reply dropped.");
      if (!isEdit(was, now))
        return h.p
          .key("text")
          .children(`Reply rewritten, ${wordCount(was)} words to ${wordCount(now)}.`);
      return h.p
        .key("text")
        .class("excerpt")
        .children(marks(excerpt(was, now)));
    };
    const swap = (key, was, now) =>
      h.p.key(key).children(h.del.children(was), " ", h.ins.children(now));

    // ---- How they like it -----------------------------------------------------------

    const rule = (each) => {
      const decided = page.mails.filter((mail) => mail.rule === each.id).length;
      const isNew = changedRules.includes(each);
      const body = {
        attrs: {
          class: ["rule", model.rule === each.id && "picked", isNew && "changed"]
            .filter(Boolean)
            .join(" "),
        },
        children: model.editing.includes(each.id)
          ? [field(each.id, "How you like it")]
          : [
              ...(each.node && each.now === each.authored
                ? each.node.children.map((child) => renderSource(h, child))
                : [h.span.key("own").children(each.now)]),
              !each.node && explains(each),
              h.span
                .key("tools")
                .class("rule-tools")
                .attr("data-lf-gen", "1")
                .children(
                  decided > 0 &&
                    h.button
                      .key("count")
                      .attrs(buttonAttributes("word", "count"))
                      .attr("aria-pressed", model.rule === each.id ? "true" : "false")
                      .attr("aria-label", `${plural(decided, "mail")} decided by this`)
                      .on("click", Msg.PickedRule({ rule: each.id }))
                      .children(plural(decided, "mail")),
                  button("word", "Rewrite", Msg.Edited({ of: each.id }), "rewrite"),
                ),
            ],
      };
      return each.node
        ? renderSource(h, each.node, body)
        : h.li
            .key(each.id)
            .attrs({ id: each.id, ...body.attrs })
            .children(body.children);
    };
    /** Mails that stand where the person put them, and that `each` is the reason for. */
    const explains = (each) => {
      const mails = page.mails.filter((mail) => mail.moved && mail.rule === each.id);
      return (
        mails.length > 0 &&
        h.p
          .key("explains")
          .class("explains")
          .children(`Explains ${listed(mails.map((m) => m.from))}, where you put them.`)
      );
    };
    const offerBox = (offer) => {
      const named = (id) => page.mails.find((mail) => mail.id === id);
      const acts = offer.from.map(named).filter(Boolean);
      const [moved, edited] = [
        acts.filter((m) => m.moved),
        acts.filter((m) => !m.moved),
      ];
      const did = [
        moved.length > 0 && `moved ${movesIn(moved)}`,
        edited.length > 0 && `edited the reply to ${listed(edited.map((m) => m.from))}`,
      ].filter(Boolean);
      const old = rules.find(({ id }) => id === offer.instead);
      const touched = offer.would
        .map((to) => ({ to, mail: named(to.id) }))
        .filter(({ mail }) => mail && !mail.gone);
      return h.section
        .key(offer.id)
        .class("offered")
        .attrs({ id: offer.id, "aria-label": "A sentence to add" })
        .children(
          did.length > 0 &&
            h.p
              .key("did")
              .class("did")
              .children(`You ${did.join(", and ")}. Add this?`),
          h.p
            .key("says")
            .class("sentence")
            .children(old && h.del.children(old.now), old && " ", offer.text),
          touched.length > 0 &&
            h.ul.key("would").children(
              touched.map(({ to, mail }) =>
                h.li.key(mail.id).children(
                  h.button
                    .class("name")
                    .attr("type", "button")
                    .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
                    .children(mail.from),
                  to.place &&
                    to.place !== mail.place.now &&
                    swap("place", placeName(mail.place.now), placeName(to.place)),
                  to.text && textChange({ text: { was: mail.text.now, now: to.text } }),
                ),
              ),
            ),
          h.div
            .key("answer")
            .class("answers")
            .children(
              button("commit", "Add it", Msg.Offered({ offer: offer.id, add: true })),
              button("word", "No", Msg.Offered({ offer: offer.id, add: false })),
            ),
        );
    };
    const rulesBox = h.section
      .key("how")
      .class("how")
      .attr("data-lf-gen", "1")
      .children(
        page.offers.map(offerBox),
        h.h2.key("name").children("How you like it"),
        page.list && renderSource(h, page.list, { children: rules.map(rule) }),
      );

    // ---- What the agent changed -----------------------------------------------------

    const changeRow = (id, name, body) =>
      h.li
        .key(id)
        .children(
          name,
          h.div.key("what").class("what").children(body),
          button("word", "Put back", Msg.PutBack({ ids: [id] }), "back"),
        );
    const changesBox =
      changed + reworded.length > 0 &&
      h.section
        .key("changes")
        .class("changes")
        .attrs({ "data-lf-gen": "1", "aria-label": "Changes to check" })
        .children(
          h.header
            .key("head")
            .children(
              h.h2.children(
                changed
                  ? `${plural(changed, "change")} to check`
                  : `${plural(reworded.length, "summary", "summaries")} reworded`,
              ),
              changed > 1 && button("word", "Put all back", Msg.PutBack({ ids: null })),
              button("commit", "Looks right", Msg.LookedRight()),
            ),
          changed > 0 &&
            reworded.length > 0 &&
            h.p
              .key("reworded")
              .class("reworded")
              .children(
                `${plural(reworded.length, "summary", "summaries")} reworded too.`,
              ),
          h.ul.key("list").children(
            changedRules.map((each) =>
              changeRow(
                each.id,
                h.a.key("name").attr("href", `#${each.id}`).children("How you like it"),
                [
                  each.was === null
                    ? h.p.key("new").children(h.ins.children(each.now))
                    : swap("edit", each.was, each.now),
                  explains(each),
                ],
              ),
            ),
            changedMails.map((mail) =>
              changeRow(
                mail.id,
                h.button
                  .key("name")
                  .class("name")
                  .attr("type", "button")
                  .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
                  .children(mail.from),
                [
                  mail.changes.includes("place") &&
                    swap("place", placeName(mail.place.was), placeName(mail.place.now)),
                  mail.changes.includes("invite") &&
                    swap(
                      "invite",
                      DOES[mail.invite.was] ?? "No answer",
                      DOES[mail.invite.now] ?? "No answer",
                    ),
                  mail.changes.includes("text") && textChange(mail),
                ],
              ),
            ),
          ),
        );

    // ---- The list -------------------------------------------------------------------

    const row = (keys, mail) => {
      const at = mail === open;
      return h.li
        .key(mail.id)
        .attrs(itemMarks(mail.id, null, { label: mail.from, identity: mail.id }))
        .attrs({
          class: [
            "row",
            mail.changes.length && "changed",
            (mail.ready || mail.gone) && "done",
            model.rule && mail.rule !== model.rule && "faded",
          ]
            .filter(Boolean)
            .join(" "),
          "data-mail": mail.id,
          tabindex: at ? "0" : "-1",
          "aria-current": at ? "true" : undefined,
        })
        .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
        .children(
          h.span.class("from").children(mail.from),
          h.span.class("at").children(mail.date),
          h.span
            .class("state")
            .children(
              mail.ready || mail.gone
                ? symbolSvg(h, "check", "tick")
                : mail.invite.now
                  ? DOES[mail.invite.now]
                  : mail.text.now
                    ? "Reply"
                    : null,
            ),
          h.span
            .class("line")
            .children(mail.warning ? h.b.children(mail.warning) : mail.gist),
        );
    };
    const group =
      (keys) =>
      ({ key, name, mails }) => {
        const all = mails.length > 0 && mails.every((mail) => mail.ready);
        return (
          mails.length > 0 &&
          h.section
            .key(key)
            .class(`group ${key}`)
            .children(
              h.header
                .key("head")
                .children(
                  h.h2.children(
                    name,
                    h.span.class("number").children(`${mails.length}`),
                  ),
                  key === "archive" &&
                    button(
                      "word",
                      all ? "Keep them for now" : `Archive all ${mails.length}`,
                      Msg.AgreedToAll({ place: key }),
                    ),
                ),
              h.ul.key("rows").children(mails.map((mail) => row(keys, mail))),
            )
        );
      };
    const tray =
      (ready.length > 0 || page.handed) &&
      h.footer
        .key("tray")
        .class("tray")
        .attr("data-lf-gen", "1")
        .children(
          ready.length > 0
            ? [
                h.p
                  .key("says")
                  .children(
                    h.strong.children("Ready: "),
                    `${summed(ready)}. ${left ? `${left} left.` : "That’s all of them."}`,
                  ),
                button("commit", "Hand over", Msg.HandedOver()),
              ]
            : h.p
                .key("says")
                .children(
                  `Handed over: ${summed(page.gone.map((m) => ({ act: m.gone })))}`,
                ),
          page.handed && button("word", "Take it back", Msg.TookBack()),
        );

    // ---- The open mail --------------------------------------------------------------

    const draft = (keys, mail, node) => {
      const { now, was, own } = mail.text;
      const editing = model.editing.includes(mail.id);
      const pending = mail.changes.includes("text");
      const paragraphs = (text) => text.split(/\n{2,}/);
      const body = editing
        ? field(mail.id, `Reply to ${mail.from}`)
        : pending && was && now
          ? h.div
              .key("body")
              .class("letter compared")
              .children(marks(runsOf(was, now)))
          : now &&
            (own || !node || addressed(now).to
              ? h.div
                  .key("body")
                  .class("letter")
                  .children(
                    paragraphs(now).map((text, i) => h.p.key(`${i}`).children(text)),
                  )
              : renderSource(h, node, { attrs: { class: "draft letter" } }));
      return h.section
        .key("reply")
        .class(`reply${pending ? " changed" : ""}`)
        .children(
          h.header
            .key("head")
            .attr("data-lf-gen", "1")
            .children(
              h.h4.children(
                mail.gone && now
                  ? "Your reply, handed over"
                  : now
                    ? own && mail.typed
                      ? "Your reply, with your edits"
                      : "Your reply"
                    : "No reply",
              ),
              !editing &&
                !mail.gone &&
                button(
                  "word",
                  now ? "Edit" : "Write one",
                  Msg.Edited({ of: mail.id }),
                  "edit",
                ),
            ),
          body,
        );
    };
    const reader = (keys) => (node) => {
      const mail = page.mails.find((each) => each.node === node);
      const title = node.children.find(({ tag }) => /^h\d$/.test(tag));
      const [gist, drafted, warning] = ["gist", "draft", "heads-up"].map((name) =>
        classed(node, name),
      );
      const why = rules.find(({ id }) => id === mail.rule);
      const to = addressed(mail.text.now).name;
      const whom = to && mail.act === "send" ? ` to ${to}` : "";
      const rest = node.children.filter(
        (child) => ![title, gist, drafted, warning].includes(child),
      );
      return renderSource(h, node, {
        attrs: {
          class: "open-mail",
          "data-lf-view": "",
          "data-lf-scroll": "panel",
          hidden: mail === open ? undefined : "",
          tabindex: "-1",
        },
        children: [
          h.div
            .key("bar")
            .class("bar")
            .attr("data-lf-gen", "1")
            .children(
              button("word", "Back to the list", Msg.WentBack(), "to-list"),
              !mail.gone &&
                h.div
                  .key("places")
                  .class("places")
                  .attrs({ role: "group", "aria-label": "Where it belongs" })
                  .children(
                    PLACES.map(([key, name]) =>
                      button("word", name, Msg.Moved({ mail: mail.id, to: key }))
                        .key(key)
                        .attr(
                          "aria-pressed",
                          mail.place.now === key ? "true" : "false",
                        ),
                    ),
                  ),
              mail.gone
                ? h.p.key("gone").class("gone").children(`To be ${WENT[mail.gone]}`)
                : button(
                    mail.ready ? "word" : "commit",
                    mail.ready ? `${WILL[mail.act]} ✓` : `${DOES[mail.act]}${whom}`,
                    Msg.Agreed({ mail: mail.id, next: false }),
                    "yes",
                  )
                    .children(
                      mail === open &&
                        !mail.ready &&
                        keys.badge(h.kbd, mail.settled ? "mail.agree" : "mail.ready"),
                    )
                    .attr("aria-pressed", mail.ready ? "true" : "false"),
            ),
          mail.moved &&
            h.p
              .key("moved")
              .class("moved")
              .attr("data-lf-gen", "1")
              .children(
                `You moved this from ${placeName(mail.moved)}. `,
                asking.includes(mail) &&
                  button(
                    "word",
                    asking.length > 1
                      ? `Always sort like these ${asking.length}`
                      : "Always do this",
                    Msg.AskedAlways(),
                  ),
              ),
          mail.warning &&
            h.p
              .key("warning")
              .class("warning")
              .attr("data-lf-gen", "1")
              .children(mail.warning),
          title && renderSource(h, title),
          h.p
            .key("who")
            .class("who")
            .attr("data-lf-gen", "1")
            .children(
              h.b.children(mail.from),
              ` ${mail.address}`,
              h.span.children(mail.at),
            ),
          h.div
            .key("gist")
            .class("says")
            .children(
              gist && renderSource(h, gist),
              why &&
                h.button
                  .key("why")
                  .class("why")
                  .attrs({ type: "button", "data-lf-gen": "1" })
                  .on("click", Msg.PickedRule({ rule: why.id }))
                  .children(why.now),
            ),
          mail.invite.now &&
            !mail.gone &&
            h.div
              .key("invite")
              .class("places invite")
              .attrs({ role: "group", "aria-label": "Your answer", "data-lf-gen": "1" })
              .children(
                ["accept", "decline"].map((to) =>
                  button("word", DOES[to], Msg.Answered({ mail: mail.id, to }))
                    .key(to)
                    .attr("aria-pressed", mail.invite.now === to ? "true" : "false"),
                ),
              ),
          draft(keys, mail, drafted),
          ...rest.map((child) => renderSource(h, child)),
        ],
      });
    };

    const walking = {
      title: "In the mail",
      at: "host",
      rows: [
        {
          id: "mail.next",
          keys: ["j", "ArrowDown"],
          title: "Next mail",
          repeat: true,
          travels: true,
          message: Msg.Stepped({ by: 1 }),
        },
        {
          id: "mail.previous",
          keys: ["k", "ArrowUp"],
          title: "Previous mail",
          repeat: true,
          travels: true,
          message: Msg.Stepped({ by: -1 }),
        },
        {
          id: "mail.agree",
          keys: ["Enter"],
          title: open?.settled
            ? `${DOES[open.act]}, and go to the next`
            : "Go to the next",
          travels: true,
          when: can && Boolean(open && !open.gone),
          message: Msg.Agreed({ mail: null, next: true }),
        },
        {
          id: "mail.ready",
          keys: ["x"],
          title: open?.ready ? "Not ready after all" : "Ready, and stay here",
          when: can && Boolean(open && !open.gone),
          message: Msg.Agreed({ mail: null, next: false }),
        },
        {
          id: "mail.edit",
          keys: ["i"],
          title: "Edit the reply",
          when: can && Boolean(open && !open.gone),
          message: Msg.Edited({ of: null }),
        },
        ...PLACES.map(([key, name], index) => ({
          id: `mail.to-${key}`,
          keys: [`${index + 1}`],
          title: `Move to ${name}`,
          when: can && Boolean(open && !open.gone),
          message: Msg.Moved({ mail: null, to: key }),
        })),
        {
          id: "mail.archive-all",
          keys: ["Shift+a"],
          title: "Archive the whole pile",
          when: can && groups[3].mails.length > 0,
          message: Msg.AgreedToAll({ place: "archive" }),
        },
        {
          id: "mail.looks-right",
          keys: ["y"],
          title: "The changes look right",
          when: can && changed + reworded.length > 0,
          message: Msg.LookedRight(),
        },
        {
          id: "mail.add-offer",
          keys: ["a"],
          title: "Add the sentence Claude offers",
          when: can && page.offers.length > 0,
          message: Msg.Offered({ offer: page.offers[0]?.id ?? "", add: true }),
        },
        {
          id: "mail.refuse-offer",
          keys: ["n"],
          title: "Turn that sentence down",
          when: can && page.offers.length > 0,
          message: Msg.Offered({ offer: page.offers[0]?.id ?? "", add: false }),
        },
        {
          id: "mail.hand-over",
          keys: ["Shift+Enter"],
          title: "Hand over what’s ready",
          when: can && ready.length > 0,
          message: Msg.HandedOver(),
        },
      ],
    };

    const head = (h.props.children ?? []).filter(
      (child) =>
        !isMail(child) && child !== page.list && child.attrs?.class !== "offer",
    );
    const about = head.find((child) => child.attrs?.id === "invented");
    const say = (node) => {
      if (typeof node === "string" || node.attrs.id !== "morning")
        return renderSource(h, node);
      const drafted = page.mails.filter(({ text }) => text.now).length;
      const tally = h.p
        .key("tally")
        .class("tally")
        .attr("data-lf-gen", "1")
        .children(
          [
            plural(page.mails.length, "mail"),
            `${plural(drafted, "reply", "replies")} drafted`,
          ].join(" · "),
        );
      const { thread, asked, answer } = h.reads.talk;
      // A choice the answer offers is the thread's to draw, so it's a link away.
      const [words, choice] = (answer?.text ?? "").split(/\n\s*(?=<lf-)/, 2);
      const heard = h.div
        .key("heard")
        .class("heard")
        .attrs({ "data-lf-gen": "1", "aria-live": "polite" })
        .children(
          h.p.key("asked").class("asked").children(asked),
          answer && !answer.progress
            ? h.div
                .key("answer")
                .class("answer")
                .children(
                  renderSource(h, markdownSource(words, answer.id)),
                  choice &&
                    h.p
                      .key("choice")
                      .children(
                        h.a
                          .attr("href", `#thread=${thread}`)
                          .children("Choose in the thread"),
                      ),
                )
            : h.p
                .key("working")
                .class("working")
                .children(answer?.text ?? "Sent to Claude"),
        );
      const offer = (item) => {
        const text = item.children.join("").trim();
        return renderSource(h, item, {
          children: [button("word", text, Msg.Said({ text }))],
        });
      };
      return renderSource(h, node, {
        children: node.children.flatMap((child) => {
          if (child.attrs?.id === "lede") return [tally, renderSource(h, child)];
          if (typeof child === "string" || child.attrs.id !== "suggestions")
            return [renderSource(h, child)];
          const offers = child.children.filter(
            (item) =>
              item.tag === "li" && !model.said.includes(item.children.join("").trim()),
          );
          return [
            h.div
              .key("tell")
              .class("tell")
              .children(
                WidgetField(h, {
                  key: "tell",
                  props: {
                    widget: h.props.id,
                    verb: "words",
                    unit: node.attrs.id,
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
              ),
            asked !== null && heard,
            renderSource(h, child, { children: offers.map(offer) }),
          ];
        }),
      });
    };

    return renderHost(h, (root) =>
      root
        .ref(HostRef)
        .onMount(Follow())
        .attr("data-reading", model.reading ? "" : undefined)
        .children(
          withKeys(h, walking, (keys) => [
            h.aside
              .key("side")
              .class("side")
              .pipe(asReadingRegion({ name: "how" }))
              .children(
                head.filter((c) => c !== about).map(say),
                rulesBox,
                about && renderSource(h, about),
              ),
            changesBox,
            h.div
              .key("list")
              .class("list")
              .children(
                h.div
                  .key("rows")
                  .class("rows")
                  .pipe(asReadingRegion({ name: "mail" }))
                  .attr("data-lf-gen", "1")
                  .children(
                    groups.map(group(keys)),
                    page.gone.length > 0 &&
                      h.section
                        .key("gone")
                        .class("group gone")
                        .children(
                          h.header
                            .key("head")
                            .children(
                              h.h2.children(
                                "Handed over",
                                h.span.class("number").children(`${page.gone.length}`),
                              ),
                            ),
                          h.ul.key("rows").children(page.gone.map((m) => row(keys, m))),
                        ),
                  ),
                tray,
              ),
            ...(h.props.children ?? []).filter(isMail).map(reader(keys)),
          ]),
        ),
    );
  },
});

export default Triage;
