/* lf-triage: one day's email, and what is left to do about it.
 *
 * Three columns, read from left to right: the emails, each by what it asks of the person;
 * the open one's work, which is the agent's note (the next step, why, and what led to it),
 * the reply as it will go out, and the line for asking the agent something; and the email
 * itself. What the note rests on lies over the email when it's pointed at.
 *
 * The agent works by editing the markup. An email it changed is marked until the person
 * opens it. Putting an email off is a `set`, which wakes the agent, since it says how they
 * like their email. Addressing a reply (`reply`), its words (its `lf-draft`) and filing an
 * email away (`archive`) are quiet. `send` wakes the agent, which sends the reply a minute
 * later if it still stands, so it can be taken back as in any mail program. Email that
 * went and wants an answer then stands under the day it's due back. */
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
  AgentName,
  asReadingRegion,
  Focus,
  itemMarks,
  Kept,
  OpenThread,
  RecordAction,
  renderHost,
  renderSource,
  scrollIntoView,
  sourceText,
  ThreadAction,
  ThreadCards,
  Threads,
  UndoAction,
  viewsOf,
  WidgetField,
  widgetProps,
  Work,
  withKeys,
} from "/runtime/leaf.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { MAC } from "/runtime/lib/keys.js";
import {
  BLANK,
  headed,
  holds,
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
/** What is being typed in a reply's lines, which a reload brings back. */
const Typing = Kept.atom({
  key: "typing",
  schema: Schema.NullOr(Schema.Any),
  defaultValue: () => null,
});
const Id = Schema.NullOr(Schema.String);
const Msg = UiSchema.TaggedEnum({
  Arrived: { open: Id },
  Opened: { mail: Schema.String, how: Schema.Literals(["press", "step", "reveal"]) },
  Stepped: { by: Schema.Number },
  /** The window took a phone's width, or left it. */
  Resized: {},
  Left: {},
  Searched: { words: Schema.String },
  Set: { to: Schema.String },
  Wrote: { kind: Schema.String },
  Typed: { name: Schema.String, text: Schema.String },
  Headed: {},
  Filed: { verb: Schema.Literals(["send", "archive"]) },
  /** Whether the words of a reply about to go hold a blank. */
  Checked: { blank: Schema.Boolean },
  Archived: {},
  Undone: { verb: Schema.String, units: Schema.Array(Schema.String) },
  ChoseDay: {},
  Seeks: {},
  /** Something said to the agent, of an email or of them all. */
  Said: {
    text: Schema.String,
    of: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
  OpenedThread: { thread: Schema.String, mail: Id },
});

// ---------- What acts on the drawn page ----------

const HostRef = Renderer.ref("Triage.host");
const command = (name, args, run) => {
  const make = Command.make(`Triage.${name}`, { args }, (given) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const root = Option.getOrNull(yield* (yield* Renderer.Refs).lookup(HostRef));
      const acts = root && run(root, given);
      if (acts) yield* acts;
    }),
  );
  return (given) => make.make(given).pipe(Command.asNoop);
};
/** What a conversation about all the email stands on. */
const ALL = "all";
const rowOf = (mail) => `.row[data-mail="${mail}"]`;
const go = (target) => {
  if (!target) return;
  Focus.to(target, "move");
  scrollIntoView(target.closest(".reply") ?? target, { block: "nearest" });
};
const focus = command("focus", { at: Schema.String }, (root, { at }) =>
  go(root.querySelector(at)),
);
const chooseDay = command("chooseDay", {}, (root) => {
  root.querySelector(".put-off > button")?.click();
});
const PHONE = matchMedia("(width < 52rem)");
const onPhone = () => PHONE.matches;
/** Where the page stood at the last press in the list, whether that was on a link, and
 *  the emails opened since. */
const listLeft = new WeakMap();
const leaveList = ({ currentTarget: root, target, key = "Enter" }) => {
  const link = key === "Enter" && Boolean(target.closest?.(".list a"));
  const left = root.hasAttribute("data-reading")
    ? listLeft.get(root)
    : { top: scrollY };
  listLeft.set(root, { ...left, link });
};
/** Back to the list: on a phone where they left it, and at the row of the email open now
 *  where they went on to others. */
const list = command("list", { mail: Id }, (root, { mail }) => {
  const row = root.querySelector(rowOf(mail));
  const left = listLeft.get(root);
  if (!onPhone() || left?.mails?.size !== 1) return go(row);
  Focus.to(row, "move");
  scrollTo({ top: left.top, behavior: "instant" });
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
    if (how !== "reveal" && onPhone()) scrollTo({ top: 0, behavior: "instant" });
    const left = listLeft.get(root);
    if (left) left.mails = new Set(left.mails).add(mail);
    if (how === "step") go(row);
    // A link in the list, such as a meeting of today's, leaves the list where it is.
    else if (row?.checkVisibility() && !left?.link)
      scrollIntoView(row, { block: "nearest" });
  },
);
/** Opens a reply for typing by its own pencil: no widget can open another's editor. */
const write = command("write", { draft: Schema.String }, (root, { draft }) => {
  root.querySelector(`#${draft} [data-lf-draft-action="edit"]`)?.click();
});
/** A letter with a blank in it doesn't go. It opens with the blank selected, for what is
 *  typed next to fill. */
const check = Command.make(
  "Triage.check",
  { args: { mail: Schema.String } },
  ({ mail }) =>
    Effect.gen(function* () {
      const root = Option.getOrNull(yield* (yield* Renderer.Refs).lookup(HostRef));
      const draft = root?.querySelector(`#${mail} .reply lf-draft`);
      // Its pencil is off while the words typed last are being saved.
      while (draft?.getAttribute("aria-busy") === "true") yield* nextDraw;
      const body = draft?.querySelector(".lf-draft-body");
      const texts = body && document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      while (texts?.nextNode()) {
        const { currentNode: node } = texts;
        const { 0: blank, index } = BLANK.exec(node.data) ?? {};
        if (!blank) continue;
        getSelection().setBaseAndExtent(node, index, node, index + blank.length);
        draft.querySelector('[data-lf-draft-action="edit"]')?.click();
        return Msg.Checked({ blank: true });
      }
      return Msg.Checked({ blank: false });
    }),
);
/** A click anywhere in a reply or the principles that is no control types there, as in any
 *  mail program, where the letters would else be the list's keys.
 *  `lf-draft` opens where it's clicked only with ⌘ or Ctrl held, so the click is passed on
 *  as one. */
const typeAtClick = (event) => {
  const { target, currentTarget, clientX, clientY } = event;
  // A link to a message opens it.
  const to = target.closest?.('a[href^="#"]')?.getAttribute("href");
  if (to)
    nextRender(() =>
      currentTarget.querySelector(`.message${to} > details`)?.setAttribute("open", ""),
    );
  const reply = target.closest?.(".reply:not(.sent), #principles lf-draft");
  if (!reply || target.closest("a, button, .whom, label, .files, leaf-text, [popover]"))
    return;
  const draft = reply.matches("lf-draft") ? reply : reply.querySelector("lf-draft");
  const held = { metaKey: MAC, ctrlKey: !MAC, bubbles: true, cancelable: true };
  // Words selected in it stay so, for what is typed next to replace.
  const some = !getSelection().isCollapsed;
  if (draft?.contains(target) && !some)
    target.dispatchEvent(new MouseEvent("mousedown", { ...held, clientX, clientY }));
  else if (draft) draft.querySelector('[data-lf-draft-action="edit"]')?.click();
  else Focus.to(reply.querySelector('[name="text"]'), "press");
};
/** In an address line that holds somebody, what is typed next is somebody else. */
const another = ({ target }) => {
  if (!/^(to|cc)$/.test(target.name) || !/[^,\s]\s*$/.test(target.value)) return;
  target.value = `${target.value.trimEnd()}, `;
  target.dispatchEvent(new InputEvent("input", { bubbles: true }));
};
/** ⌘ or Ctrl+Enter in a reply's words sends it. There the key is `lf-draft`'s, which
 *  saves on it and lets no widget round it hear it. Enter and ↓ leave the search for the
 *  first email it found. */
const atKey = (event) => {
  const { key, target, currentTarget: root } = event;
  const reply = target.closest?.(".reply");
  if (reply && key === "Enter" && (MAC ? event.metaKey : event.ctrlKey))
    nextRender(() => reply.querySelector(".send")?.click());
  // Enter in an address line makes the name typed there an address, and the line stays
  // open for the next: letters typed outside one are the list's keys.
  else if (reply && key === "Enter" && /^(to|cc|subject)$/.test(target.name)) {
    event.preventDefault();
    target.dispatchEvent(new Event("change", { bubbles: true }));
    nextRender(() => another({ target }));
  }
  // Escape leaves any line for the email's row, where the list's keys work, and takes the
  // search with it.
  else if (key === "Escape" && (target.name || target.closest?.(".say"))) {
    if (target.type === "search") {
      target.value = "";
      target.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    nextRender(() => go(root.querySelector(".row[aria-current]")));
  }
  const menu = /^Arrow(Up|Down)$/.test(key) && target.closest?.(".put-off > [popover]");
  if (menu) {
    event.preventDefault();
    event.stopPropagation();
    const each = [...menu.querySelectorAll("button, input")];
    const next = each.indexOf(target) + (key === "ArrowDown" ? 1 : -1);
    Focus.to(each.at(next % each.length), "move");
  }
  if (target.type === "search" && (key === "Enter" || key === "ArrowDown")) {
    event.preventDefault();
    const row = root.querySelector(".row");
    const first = row?.querySelector(":scope > lf-gloss") ?? row;
    first?.click();
    go(first);
  }
};
/** The way from a phrase to the email it shows runs over the rest of its line. A pointer
 *  that rests on another phrase there asks for that one. */
let resting;
const crossing = ({ target, clientX, clientY }) => {
  clearTimeout(resting);
  const card = target.closest?.(".mail-card");
  const other =
    card &&
    document
      .elementsFromPoint(clientX, clientY)
      .find((each) => each.matches("lf-gloss") && !each.contains(card));
  if (other && !card.contains(other))
    resting = setTimeout(() => {
      card.hidePopover();
      other.querySelector(":scope > [popover]")?.showPopover();
    }, 250);
};
const Follow = Mount.makeStream("Triage.follow", {}, (root) => {
  const views = viewsOf(root);
  for (const press of ["pointerdown", "keydown"])
    root.addEventListener(press, leaveList, { capture: true });
  root.addEventListener("click", typeAtClick);
  root.addEventListener("keydown", atKey, { capture: true });
  root.addEventListener("focusin", another);
  root.addEventListener("pointermove", crossing);
  return Stream.concat(
    Stream.fromEffect(
      Effect.map(views.opening(), (view) => Msg.Arrived({ open: view?.id ?? null })),
    ),
    Stream.merge(
      Stream.map(views.reveals, ({ id }) => Msg.Opened({ mail: id, how: "reveal" })),
      Stream.as(Stream.fromEventListener(PHONE, "change"), Msg.Resized()),
    ),
  );
});

// ---------- Words for days and counts ----------

const KINDS = { reply: "Reply", all: "Reply all", forward: "Forward" };
/** The bar's signs, a 16px stroke each. */
const SIGNS = {
  Search: "M11.2 11.2 14 14M12.2 7.2a5 5 0 1 1-10 0 5 5 0 0 1 10 0z",
  Back: "M10 3.5 5.5 8l4.5 4.5",
  Archive: "M2 3.5h12v3H2zM3 6.5V13h10V6.5M6.5 9h3",
  "Put off": "M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM8 4.8V8l2.3 1.5",
  Reply: "M6 3.5 2.25 7.25 6 11M2.25 7.25h7.5a4 4 0 0 1 4 4v1.25",
  "Reply all":
    "M4.75 3.5 1 7.25 4.75 11M8.5 3.5 4.75 7.25 8.5 11M4.75 7.25h6a4 4 0 0 1 4 4v1.25",
  Forward: "M10 3.5l3.75 3.75L10 11M13.75 7.25h-7.5a4 4 0 0 0-4 4v1.25",
};
const GROUPS = {
  due: "Due today",
  ready: "Ready to send",
  needs: "Needs you",
  /** What they answered, which is the agent’s turn. */
  asked: "With",
  back: "Later",
  nothing: "Nothing to do",
  done: "Done",
};
/** Who of these lists is named with no address, or with more than one. */
const placeless = (lists) =>
  lists
    .flatMap(people)
    .filter((one) => !/^([^<>]*<[^<>\s@]+@[^<>\s@]+>|[^<>\s@]+@[^<>\s@]+)$/.test(one));
const capital = (words = "") =>
  typeof words === "string" ? words.slice(0, 1).toUpperCase() + words.slice(1) : words;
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
const looked = (props, { open, search }, { seen, work }) => {
  const page = read(props, seen, work);
  const found = search ? page.find(search) : null;
  const listed = found
    ? found.mails.map(({ mail }) => mail)
    : Object.keys(GROUPS).flatMap((group) => page.groups[group]);
  const at = page.mails.find(({ id }) => id === open) ?? listed[0];
  return { ...page, found, listed, open: at };
};

const Triage = Html.component({
  name: "Triage",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    open: Id,
    search: Schema.String,
    /** On a phone, whether the open email covers the list. */
    reading: Schema.Boolean,
    /** What is being typed in a reply's To, Cc or Subject. */
    typed: Schema.NullOr(Schema.Struct({ name: Schema.String, text: Schema.String })),
    /** What was last sent, archived, put off or discarded, which Undo takes back. */
    last: Schema.NullOr(
      Schema.Struct({
        verb: Schema.String,
        units: Schema.Array(Schema.String),
        whom: Schema.String,
      }),
    ),
  }),
  message: Msg,
  reads: {
    seen: { provider: Seen, select: (_model, props) => props },
    typing: { provider: Typing, select: (_model, props) => props },
    work: { provider: Work },
    threads: { provider: Threads },
    agent: { provider: AgentName },
  },
}).make({
  init: () => ({
    open: null,
    search: "",
    reading: false,
    typed: null,
    last: null,
  }),
  update: (() => {
    const now = ($) => looked($.props, $.model, $.reads);
    const address = ({ id, reply }, head) =>
      RecordAction.make({
        verb: "reply",
        detail: {
          mail: id,
          ...head,
          ...(!head.kind && { over: reply?.attrs.id ?? null }),
        },
        summary: head.kind ? "Addressed a reply" : "Took a reply out",
      });
    /** A reply's addresses and words with what is being typed in them. */
    const filled = ({ typed }, { head, letter }, known) => {
      if (!typed) return head;
      return typed.name === "text"
        ? { ...head, words: { ...head.words, [letter]: typed.text } }
        : {
            ...head,
            [typed.name]: typed.name === "subject" ? typed.text : known(typed.text),
          };
    };
    const file = (verb, { id, newest }) =>
      RecordAction.make({
        verb,
        detail: { mail: id, on: newest.id ?? "" },
        summary: verb === "send" ? "Sent a reply" : "Archived an email",
      });
    /** That they have seen these emails as they now stand. */
    const saw = ($, { today, facts, last }, ...mails) => {
      const owned = Object.entries(facts).filter(([key]) =>
        mails.includes(key.split(".")[0]),
      );
      return Seen.set($.props, {
        today,
        facts: { ...last, ...Object.fromEntries(owned) },
      });
    };
    const turn = ($, mail, how, ...more) => {
      const page = now($);
      return $.evolve({
        open: mail,
        typed: null,
        reading: how !== "step" || $.model.reading,
      }).run(saw($, page, page.open?.id, mail), show({ mail, how }), ...more);
    };
    // A press leaves them on the email's row, where the list's keys work.
    const back = ($) => focus({ at: rowOf(now($).open?.id) });
    // What changes the page needs one that takes answers, and an email open in it.
    const acts = (act) => ($, message) => {
      const page = now($);
      return live($.props) && page.open ? act($, page, message) : $.model;
    };
    // After an email is sent, archived or put off, the next of its kind stands open, or
    // else the first of what is left.
    const after = ($, page, verb, unit, ...done) => {
      const { open, listed } = page;
      const left = listed.filter(
        (mail) => mail !== open && !/back|done|asked/.test(mail.group),
      );
      const at = listed.indexOf(open);
      const next =
        left.find((mail) => mail.group === open.group && listed.indexOf(mail) > at) ??
        left[0] ??
        open;
      const whom = verb === "send" ? open.head.to : open.from;
      return $.evolve({
        open: next.id,
        last: { verb, units: [unit], whom },
        typed: null,
      }).run(
        Typing.set($.props, null),
        ...done,
        saw($, page, open.id, next.id),
        show({ mail: next.id, how: "step" }),
      );
    };
    return {
      Arrived: ($, { open }) => {
        const { facts, today, listed, mails } = now($);
        const { mail, typed } = $.reads.typing ?? {};
        const back = mails.some(({ id }) => id === mail);
        const next = $.evolve({
          open: (back ? mail : open) ?? listed[0]?.id ?? null,
          reading: back || Boolean(open && location.hash),
          ...(back && { typed }),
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
      // The email they had beside the list stays in sight where there's room for one.
      Resized: ($) => $.evolve({ reading: true }),
      Left: ($) =>
        $.evolve({ reading: false }).run(list({ mail: now($).open?.id ?? null })),
      Searched: ($, { words }) => $.evolve({ search: words }),
      Seeks: ($) => $.run(focus({ at: ".top input" })),
      ChoseDay: ($) => $.run(chooseDay({})),
      Set: acts(($, page, { to }) => {
        const fact = `${page.open.id}.when`;
        const over = page.facts[fact] ?? null;
        const now = to === "now";
        const set = RecordAction.make({
          verb: "set",
          // One with nothing to do comes back as that.
          detail: { fact, to: now && /^never/.test(over) ? over : to, over },
          summary: now ? "Brought an email back" : "Put an email off",
        });
        return now
          ? $.evolve({ last: null }).run(set, back($))
          : after($, page, "set", fact, set);
      }),
      // Reply, Reply all and Forward set who it goes to, and leave its words alone.
      Wrote: acts(($, { open, me }, { kind }) => {
        if (open.sent) return $.model;
        const { reply } = open;
        // Back at the kind the agent drafted, its own addresses stand again.
        // So do they where another draft is taken out from over it.
        const head =
          reply?.head.kind && (kind ? reply.head.kind === kind : !open.drafted)
            ? reply.head
            : { ...headed(kind, open.newest, open.subject, me), kind };
        const last = kind
          ? $.model.last
          : { verb: "reply", units: [open.id], whom: open.from };
        return $.evolve({ last }).run(
          ...(open.head.kind === kind ? [] : [address(open, head)]),
          !kind
            ? back($)
            : kind === "forward"
              ? focus({ at: `#${open.id} [name="to"]` })
              : reply && reply.head.kind !== "forward"
                ? write({ draft: reply.draft.attrs.id })
                : focus({ at: `#${open.id} [name="text"]` }),
        );
      }),
      Typed: ($, { name, text }) => {
        const typed = { name, text };
        return $.evolve({ typed }).run(
          Typing.set($.props, { mail: now($).open?.id ?? null, typed }),
        );
      },
      Headed: acts(($, page) => {
        if (!$.model.typed) return $.model;
        const { head } = page.open;
        const next = filled($.model, page.open, page.known);
        const same = JSON.stringify(next) === JSON.stringify(head);
        return $.evolve({ typed: null }).run(
          ...(same ? [] : [address(page.open, next)]),
          Typing.set($.props, null),
        );
      }),
      Filed: acts(($, page, { verb }) => {
        const { open } = page;
        if (verb === "send" ? !open.writing || open.sent : open.archived)
          return $.model;
        if (verb === "archive") return after($, page, verb, open.id, file(verb, open));
        // One with nobody to go to, somebody with no address, or nothing in it, asks for
        // that.
        const { to, cc, words } = filled($.model, open, page.known);
        const lacks =
          !to || placeless([to]).length
            ? "to"
            : placeless([cc]).length
              ? "cc"
              : !open.drafted &&
                open.letter !== "forward" &&
                !words?.[open.letter] &&
                "text";
        return $.run(
          lacks
            ? focus({ at: `#${open.id} [name="${lacks}"]` })
            : check.make({ mail: open.id }),
        );
      }),
      Checked: acts(($, page, { blank }) => {
        const { open } = page;
        if (blank) return $.model;
        const typed = $.model.typed
          ? [address(open, filled($.model, open, page.known))]
          : [];
        return after($, page, "send", open.id, ...typed, file("send", open));
      }),
      Archived: ($) => {
        const nothing = now($).groups.nothing.filter(({ writing }) => !writing);
        if (!live($.props) || !nothing.length) return $.model;
        return $.evolve({
          last: { verb: "archive", units: nothing.map(({ id }) => id), whom: "" },
        }).run(...nothing.map((mail) => file("archive", mail)));
      },
      Undone: ($, { verb, units }) =>
        $.evolve({
          last: null,
          open: units.length === 1 ? units[0].split(".")[0] : $.model.open,
        }).run(...units.map((unit) => UndoAction.make({ verb, unit }))),
      Said: ($, { text, of, attempt }) =>
        text.trim()
          ? $.evolve({ search: "" }).run(
              ThreadAction.make({
                action: {
                  kind: "start",
                  text: text.trim(),
                  ...(attempt && { attempt }),
                  item: of,
                },
              }),
            )
          : $.model,
      OpenedThread: ($, { thread, mail }) =>
        mail
          ? turn($, mail, "press", OpenThread.make({ thread }))
          : $.run(OpenThread.make({ thread })),
    };
  })(),
  view: (h, model) => {
    const page = looked(h.props, model, h.reads);
    const { today, groups, found, open } = page;
    const { agent } = h.reads;
    const can = live(h.props);
    const on = can && Boolean(open);
    const dateOf = (day) =>
      (day.slice(0, 4) === today.slice(0, 4) ? farDay : fullDay)(day);
    /** A day by its weekday while that says which, and then by its date. */
    const dayOf = (day) =>
      day < today || day >= dayAfter(today, 7) ? dateOf(day) : shortDay(day);
    /** A part named for its look: one of the page's own, or `box`, one the widget adds. */
    const part = (tag, name, ...children) =>
      h[tag].key(name).class(name).children(children.flat());
    const box = (...given) => part(...given).attr("data-lf-gen", "1");
    const sign = (name) =>
      name in SIGNS &&
      h.svg
        .key("sign")
        .attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" })
        .children(h.path.attrs({ d: SIGNS[name] }));
    const press = (name, message, cls, more) =>
      h.button
        .key(name)
        .attrs({
          type: "button",
          class: cls,
          "data-lf-gen": "1",
          disabled: can ? undefined : "",
        })
        // The next email's Send stands where the last one's was, so the second click of a
        // double click is none of its own.
        .on("click", ({ clickCount }) => (clickCount > 1 ? undefined : message))
        .children(/^act/.test(cls) && sign(name), name, more && h.small.children(more));
    const names = (list) => {
      const each = people(list).map((one) => (page.who(one).own ? "you" : nameOf(one)));
      const more = each.length > 4 ? each.length - 3 : 0;
      const apart = each.some((one) => one.includes(",")) ? "; " : ", ";
      return `${each.slice(0, more ? 3 : 4).join(apart)}${more ? ` and ${more} more` : ""}`;
    };

    // ---- What pointing shows -----------------------------------------------------------

    /** A phrase with a card that pointing at it shows and a press keeps: Leaf's gloss, of
     *  nodes that stand elsewhere on the page, where their ids are. Leaf tells one from
     *  another by `key`, which no other on the page has. */
    const nodeOf = (tag, key, attrs, children) => ({ tag, key, attrs, children });
    const bare = (node) =>
      typeof node === "string"
        ? node
        : {
            ...node,
            attrs: Object.fromEntries(
              Object.entries(node.attrs).filter(([name]) => name !== "id"),
            ),
            children: node.children.map(bare),
          };
    const shows = (key, phrase, cls, card) =>
      renderSource(
        h,
        nodeOf("lf-gloss", key, {}, [
          ...[phrase].flat(),
          nodeOf("div", "card", { popover: "", class: cls }, card),
        ]),
      );
    const textOf = (key, cls, words) => nodeOf("p", key, { class: cls }, [words]);
    /** Somebody by name, who they are and their address in the card. */
    const person = (one, key, called) => {
      const { name, address, says, own } = page.who(one);
      if (own) return "you";
      return shows(key, called ?? name, "who-card", [
        textOf("name", "name", address === name ? (called ?? name) : name),
        ...(says ? [textOf("says", "says", says)] : []),
        textOf("address", "address", address),
      ]);
    };
    /** A list of people by name, the last of a long one in a card together. */
    const persons = (list, name) => {
      // Theirs comes first, so that they needn't look for it.
      const each = people(list).toSorted((a, b) => page.who(b).own - page.who(a).own);
      const shown = each.length > 4 ? 3 : each.length;
      const apart = each.some((one) => nameOf(one).includes(",")) ? "; " : ", ";
      return [
        ...each
          .slice(0, shown)
          .flatMap((one, at) => [at > 0 && apart, person(one, `${name}${at}`)]),
        ...(each.length > shown
          ? [
              " and ",
              shows(
                `${name}-rest`,
                `${each.length - shown} more`,
                "who-card",
                each.slice(shown).map((one, at) => textOf(`${at}`, "", nameOf(one))),
              ),
            ]
          : []),
      ];
    };
    /** A phrase that shows an email whole. */
    const email = (key, { from = "", to, cc, date, subject, node }, phrase) =>
      shows(key, phrase, "mail-card", [
        nodeOf("div", "email", { class: "email" }, [
          nodeOf("header", "head", { class: "head" }, [
            textOf("subject", "subject", subject || "(no subject)"),
            nodeOf("p", "from", { class: "from" }, [
              nodeOf("b", "b", {}, [capital(names(from))]),
              [to && ` to ${names(to)}`, cc && ` cc ${names(cc)}`]
                .filter(Boolean)
                .join(","),
            ]),
            textOf("date", "date", date ? when(date) : ""),
          ]),
          nodeOf("div", "words", { class: "words" }, node.children.map(bare)),
        ]),
      ]);
    const when = (date) => `${weekday(date)}, ${dateOf(date)}, ${clock(date)}`;

    const onDay = (day) => page.events.filter(({ on: at }) => at.startsWith(day));

    // ---- What they asked the agent --------------------------------------------------

    /** The conversations it has in hand, or has answered since they last looked. */
    const asked = (h.reads.threads?.threads ?? []).flatMap((thread) => {
      const { id, title, msgs, anchor, resolved, unread, leading } = thread;
      const working = leading?.next_actor === "agent";
      if (resolved || !(working || Object.keys(unread ?? {}).length)) return [];
      // That one stands at the foot of the list.
      if (anchor?.item === ALL) return [];
      const at = (anchor?.item ?? anchor?.element)?.split(".")[0];
      const mail = at && page.mails.find((each) => holds(each, at));
      return [
        {
          id,
          mail: mail?.id ?? null,
          about: msgs[0]?.text || title || "",
          says: !working ? "Answered" : leading.state === "running" ? "On it" : "Asked",
        },
      ];
    });

    /** What they say to the agent of an email, or of them all, and what came of it: one
     *  conversation, which its own reply box carries on. */
    const say = (of, label, hint) => [
      ThreadCards(h, { key: "said", props: { item: of } }),
      !(h.reads.threads?.threads ?? []).some(
        ({ anchor, resolved }) => !resolved && anchor?.item === of,
      ) &&
        WidgetField(h, {
          key: "ask",
          props: {
            widget: h.props.id,
            verb: "ask",
            unit: of,
            name: "ask",
            label,
            hint,
            sends: "send",
          },
          onEmit: {
            RequestedSend: ({ text, attempt }) => Msg.Said({ text, of, attempt }),
          },
        }),
    ];

    // ---- The list -------------------------------------------------------------------

    const due = ({ due: day, group, back }) => {
      if (back) return back === today ? "Later today" : `Until ${dayOf(back)}`;
      if (!day || /nothing|done/.test(group)) return null;
      if (!day.startsWith(today)) return `By ${dayOf(day)}`;
      return day[10] ? `By ${clock(day)}` : "By tonight";
    };
    const state = (mail) =>
      mail.archived
        ? "Archived"
        : mail.sent
          ? mail.sending
            ? "Sending"
            : "Sent"
          : asked.find((each) => each.mail === mail.id)?.says;
    const span = (name, ...children) => nodeOf("span", name, { class: name }, children);
    /** An email's subject and the line of it that says what they search for. */
    const said = ({ subject }, why) => [
      span("subject", subject || "(no subject)"),
      span(
        "line",
        ...why.map((text, at) =>
          at % 2 ? nodeOf("mark", `m${at}`, {}, [text]) : text,
        ),
      ),
    ];
    const row = ({ mail, why }) => {
      const day = due(mail);
      return itemMarks(h.li, mail.id, null, { label: mail.from })
        .attrs({
          class: mail.changed && mail !== open ? "row changed" : "row",
          "data-mail": mail.id,
          tabindex: mail === open ? "0" : "-1",
          "aria-current": mail === open ? "true" : undefined,
        })
        .on("click", Msg.Opened({ mail: mail.id, how: "press" }))
        .children(
          box(
            "span",
            "from",
            mail.from,
            mail.messages.length > 1 && h.small.children(`${mail.messages.length}`),
          ),
          box(
            "span",
            "at",
            state(mail) && h.small.key("state").children(state(mail)),
            day &&
              !mail.sending &&
              h.small
                .key("day")
                .attr("data-today", mail.group === "due" ? "" : undefined)
                .children(day),
          ),
          why
            ? renderSource(h, said(mail, why))
            : h.span
                .class(mail.step ? "line step" : "line")
                .children(
                  (mail.back && capital(reason(mail))) || mail.step || line(mail.gist),
                ),
        );
    };
    /** An earlier email that says what they search for, in a card as its phrase has one. */
    const old = ({ mail, why }) =>
      h.li
        .key(mail.id)
        .class("row old")
        .children(
          email(`found-${mail.id}`, mail, [
            span("from", capital(names(mail.from))),
            span("at", mail.date ? dateOf(mail.date) : ""),
            ...said(mail, why),
          ]),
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
    /** What is on a day, in the author's own words. */
    const happens = (day, events = onDay(day)) =>
      h.ul.key(day).children(
        events.map(({ node, on: at, about }) =>
          h.li
            .key(node.attrs.id)
            .attr("aria-current", about.includes(open?.id) ? "true" : undefined)
            .children(
              h.span.class("hour").children(at[10] ? clock(at) : ""),
              h.span.children(
                about[0]
                  ? h.a.attrs({ href: `#${about[0]}` }).children(line(node))
                  : line(node),
              ),
            ),
        ),
      );
    const agenda = (day, events = onDay(day)) =>
      events.length > 0 &&
      h.section
        .key(`day-${day}`)
        .class("events")
        .children(h.h4.children(longDay(day)), happens(day, events));
    /** Today's, with the days after it that hold something a press away. */
    const week = () => {
      const ahead = [
        ...new Set(page.events.map(({ on: at }) => at.slice(0, 10))),
      ].filter((day) => day > today);
      return [
        agenda(today),
        ahead.length > 0 &&
          h.details
            .key("ahead")
            .attrs({ class: "events ahead", "data-lf-open-key": "ahead" })
            .children(
              h.summary.children("Days ahead"),
              ahead
                .toSorted()
                .flatMap((day) => [
                  h.h4.key(`h${day}`).children(longDay(day)),
                  happens(day),
                ]),
            ),
      ];
    };
    const wanting = groups.due.length + groups.ready.length + groups.needs.length;
    const list = found
      ? [
          section("found", "Found", found.mails.map(row)),
          section("before", "Earlier", found.earlier.map(old)),
          ...[...new Set(found.events.map(({ on: at }) => at.slice(0, 10)))].map(
            (day) =>
              agenda(
                day,
                found.events.filter(({ on: at }) => at.startsWith(day)),
              ),
          ),
          !Object.values(found).flat().length &&
            box("p", "none", "Nothing here says that"),
          press(
            `Have ${agent} look through the rest`,
            Msg.Said({
              text: `Find “${model.search}” in the rest of the email`,
              of: ALL,
            }),
            "ask-all",
          ),
        ]
      : [
          ...week(),
          !wanting && box("p", "none", "That’s everything that needed you"),
          ...Object.entries(GROUPS).map(([key, name]) => {
            const rows = groups[key].map((mail) => row({ mail }));
            return section(
              key,
              key === "asked" ? `${name} ${agent}` : name,
              rows,
              key === "nothing" && press("Archive all", Msg.Archived(), "act"),
            );
          }),
        ];
    const undo = ({ verb, units }) =>
      press("Undo", Msg.Undone({ verb, units }), "undo");
    /** What was done last, and to which email. */
    const told = ({ verb, units, whom }) => {
      const mail = page.mails.find(({ id }) => id === units[0].split(".")[0]);
      if (units.length > 1) return `Archived ${plural(units.length, "email")}`;
      if (verb === "send")
        return `${mail?.sending ? "Sending" : "Sent"} to ${names(whom)}`;
      if (verb === "archive") return `Archived ${whom}`;
      if (verb === "reply") return `Discarded the reply to ${whom}`;
      return `Put off ${whom} until ${mail?.back > today ? dayOf(mail.back) : "later today"}`;
    };
    const { last } = model;
    const gone =
      last?.verb === "send" &&
      !page.mails.find(({ id }) => id === last.units[0])?.sending;
    // The reply itself says so while it is open.
    const shown = last && !(last.verb === "send" && last.units[0] === open?.id);
    const hand = box(
      "div",
      "hand",
      shown && h.span.attr("role", "status").children(told(last)),
      shown && !gone && undo(last),
    );
    // The author's own parts, each drawn in its place.
    const principles = (h.props.children ?? []).find(
      ({ attrs }) => attrs?.id === "principles",
    );
    const title = (h.props.children ?? []).find(({ tag }) => tag === "h1");

    // ---- What came in ---------------------------------------------------------------

    /** The author's nodes, those in a box of theirs too, with what `own` draws of them. */
    const drawn = (nodes, own) =>
      nodes.flatMap((node) => {
        const mine = typeof node !== "string" && own(node);
        if (mine) return [mine];
        return /^(details|blockquote|div|ul|ol)$/.test(node.tag)
          ? [renderSource(h, node, { children: drawn(node.children, own) })]
          : renderSource(h, [node]);
      });
    /** A message's words, each block of them an item that can be pointed at. Leaf draws a
     *  table and a `pre` in boxes of its own, so theirs is marked round them. */
    const words = ({ id, node }) => {
      let count = 0;
      return drawn(node.children, (block) => {
        if (!/^(p|li|pre|table)$/.test(block.tag)) return null;
        const view = renderSource(h, block);
        const key = `${id}.${++count}`;
        return /^(p|li)$/.test(block.tag)
          ? itemMarks(view, key, null)
          : itemMarks(h.div, key, null).children(view);
      });
    };
    /** Who wrote an email, to whom, and when. */
    const head = ({ id, from = "", to, cc, date = "" }) => [
      h.b.key("from").children(capital(person(from, `${id}-from`))),
      h.time.key("date").children(date && when(date)),
      part(
        "span",
        "people",
        "to ",
        persons(to, `${id}-to`),
        cc ? [", cc ", ...persons(cc, `${id}-cc`)] : null,
      ),
    ];
    const message = (each, at) => {
      const { node, id, from = "", date = "" } = each;
      return renderSource(h, node, {
        children: [
          h.details
            .key("message")
            .attrs({ open: at ? undefined : "", "data-lf-open-key": id })
            .children(
              box(
                "summary",
                "sender",
                h.b.children(capital(names(from))),
                box("span", "start", line(node).slice(0, 160)),
                h.time.children(date && dateOf(date)),
              ),
              part("header", "head", head(each)),
              part("div", "words", words({ id, node })),
            ),
        ],
      });
    };
    /** A long thread's messages between the newest two and the oldest stand in one line. */
    const thread = ({ id, messages }) => {
      const each = messages.map(message);
      return each.length < 5
        ? each
        : [
            ...each.slice(0, 2),
            h.details
              .key("between")
              .attrs({
                class: "between",
                "data-lf-gen": "1",
                "data-lf-open-key": `${id}-between`,
              })
              .children(
                h.summary.children(`${each.length - 3} more between`),
                each.slice(2, -1),
              ),
            each.at(-1),
          ];
    };

    // ---- The work -------------------------------------------------------------------

    const field = (mail, name, label) =>
      h.label
        .key(name)
        .class(name)
        .attr("data-empty", mail.head[name] ? undefined : "")
        .children(
          h.span.key("label").children(label),
          h.textarea
            .attrs({
              name,
              rows: "1",
              spellcheck: "false",
              disabled: on ? undefined : "",
              placeholder: name === "text" ? "Write here" : undefined,
            })
            .value(
              mail === open && model.typed?.name === name
                ? model.typed.text
                : name === "text"
                  ? (mail.head.words?.[mail.letter] ?? "")
                  : name === "subject"
                    ? (mail.head.subject ?? "")
                    : page.named(mail.head[name]),
            )
            .on("input", ({ value }) => Msg.Typed({ name, text: value }))
            .on("change", Msg.Headed())
            .on("blur", Msg.Headed()),
          /to|cc/.test(name) &&
            part("span", "names", persons(mail.head[name], `${mail.id}-${name}`)),
        );
    /** A reply, in the agent's draft of it or, where there is none, in a plain field. */
    const reply = (mail) => {
      const attrs = {
        hidden: mail.writing ? undefined : "",
        class: mail.sent ? "reply sent" : "reply",
      };
      const lost = placeless([mail.head.to, mail.head.cc]);
      const children = [
        part("div", "whom", field(mail, "to", "To"), field(mail, "cc", "Cc")),
        field(mail, "subject", "Subject"),
        part(
          "div",
          "body",
          mail.drafted ? renderSource(h, mail.reply.draft) : field(mail, "text", ""),
          elementChildren(mail.reply?.node.children)
            .filter((child) => child !== mail.reply?.draft)
            .map((child) => renderSource(h, child)),
          mail.head.kind === "forward" &&
            box("p", "forwarded", `With ${mail.from}’s email`),
        ),
        lost.length > 0 && box("p", "placeless", `No address for ${lost.join(", ")}`),
        box(
          "footer",
          "foot",
          ...(mail.sent
            ? [
                h.span.children(
                  `${mail.sending ? "Sending" : "Sent"} to ${names(mail.head.to)}`,
                ),
                mail.sending && undo({ verb: "send", units: [mail.id] }),
              ]
            : [
                press("Send", Msg.Filed({ verb: "send" }), "send"),
                press("Discard", Msg.Wrote({ kind: "" }), "act"),
              ]),
          mail.chase.day &&
            box(
              "p",
              "chase",
              `Reminder ${dayOf(mail.chase.day)} ${reason({ ...mail, put: false })}`,
            ),
        ),
      ];
      return mail.reply
        ? renderSource(h, mail.reply.node, { attrs, children })
        : h.section.key("reply").attrs(attrs).children(children);
    };
    const kinds = (mail) =>
      mail.messages.length > 0 &&
      !mail.sent &&
      Object.entries(KINDS).map(([kind, name]) =>
        press(name, Msg.Wrote({ kind }), "act").attr(
          "aria-pressed",
          `${mail.head.kind === kind}`,
        ),
      );
    /** What led to an email. A name in it shows who that is, and a phrase the earlier
     *  email it rests on, whole. */
    const background = ({ background: node }) =>
      renderSource(h, node, {
        children: node.children.map((child) => {
          const to = child.tag === "a" && child.attrs.href;
          if (!to) return renderSource(h, child);
          if (to.startsWith("mailto:"))
            return person(to.slice(7), child.key, sourceText(child));
          const mail = page.email(to.slice(1));
          return mail
            ? email(child.key, mail, [sourceText(child)])
            : renderSource(h, child);
        }),
      });
    /** The days ahead on which something is about this email. */
    const daysOf = (mail) =>
      [
        ...new Set(
          page.events
            .filter(({ about }) => about.includes(mail.id))
            .map(({ on: at }) => at.slice(0, 10)),
        ),
      ].filter((day) => day > today);
    /** What is left for them to do about an email, which heads all that is said of it. */
    const step = (mail) => {
      const now = mail.sent
        ? `${mail.sending ? "Sending" : "Sent"} to ${names(mail.head.to)}`
        : mail.archived
          ? "Archived"
          : /nothing|done/.test(mail.group) && "Nothing to do";
      if (now) return box("p", "step", now);
      return mail.stepNode
        ? itemMarks(renderSource(h, mail.stepNode), `${mail.id}.step`, null)
        : null;
    };
    const reader = (node) => {
      const mail = page.mails.find((each) => each.node === node);
      return renderSource(h, node, {
        attrs: {
          class: "open-mail",
          "data-lf-view": "",
          "data-lf-scroll": "panel",
          hidden: mail === open ? undefined : "",
          tabindex: "-1",
        },
        children: [
          part(
            "div",
            "work",
            part(
              "div",
              "pane",
              part(
                "section",
                "notes",
                step(mail),
                mail.group === "nothing" &&
                  !mail.writing &&
                  press("Archive", Msg.Filed({ verb: "archive" }), "send"),
                mail.gist
                  ? itemMarks(renderSource(h, mail.gist), `${mail.id}.gist`, null)
                  : null,
                mail.todo ? renderSource(h, mail.todoNode) : null,
                mail.group === "asked" && box("p", "with", `${agent} has your answer`),
                mail.background ? background(mail) : null,
              ),
              part("section", "out", reply(mail)),
            ),
            box(
              "div",
              "say",
              say(
                mail.id,
                `Ask ${agent} about this email`,
                `Ask ${agent} ${mail.writing ? "to change" : "about"} this`,
              ),
            ),
          ),
          part(
            "section",
            "in",
            part(
              "div",
              "letter",
              // One they begin has no email to show, and holds the place for those its
              // note shows.
              mail.messages.length > 0 && [
                h.h3.key("subject").children(mail.subject || "(no subject)"),
                ...thread(mail),
              ],
            ),
            daysOf(mail).map((day) => agenda(day)),
          ),
        ],
      });
    };

    // ---- What files it --------------------------------------------------------------

    const menu = h.id("put-off");
    /** Later today, the next working day, the two Mondays after it, and any other day. */
    const putOff = () => {
      const monday = (after) =>
        Array.from({ length: 7 }, (_, at) => dayAfter(after, at + 1)).find(
          (day) => weekday(day) === "Mon",
        );
      const next = /Fri|Sat/.test(weekday(today)) ? monday(today) : dayAfter(today, 1);
      const days = [next, monday(next), monday(monday(next))];
      const choice = (to, name, more) =>
        press(name, Msg.Set({ to }), undefined, more).attrs({
          popovertarget: menu,
          popovertargetaction: "hide",
        });
      return box(
        "div",
        "put-off",
        h.button
          .key("menu")
          .attrs({
            type: "button",
            class: "act",
            popovertarget: menu,
            disabled: can ? undefined : "",
          })
          .attr("aria-pressed", open.put ? "true" : undefined)
          .children(sign("Put off"), "Put off"),
        h.div
          .key("days")
          .attrs({ id: menu, popover: "auto", class: "lf-popover", role: "group" })
          .children(
            open.put && choice("now", "Bring it back now"),
            choice("later", "Later today").attr("autofocus", ""),
            days.map((day) =>
              choice(
                day,
                day === dayAfter(today, 1)
                  ? "Tomorrow"
                  : `${weekday(day)}, ${farDay(day)}`,
                onDay(day)
                  .filter(({ on: at }) => !at[10])
                  .map(({ what }) => what)
                  .join(", "),
              ),
            ),
            h.label.children(
              "Another day",
              h.input
                .attrs({ type: "date", min: dayAfter(today, 1) })
                .value(open.back > today ? open.back : "")
                .on("change", ({ value: to }) => Msg.Set({ to: to || "now" })),
            ),
          ),
      );
    };
    const bar = () =>
      box(
        "div",
        "bar",
        press("Back", Msg.Left(), "act to-list"),
        open.archived
          ? press(
              "Bring back",
              Msg.Undone({ verb: "archive", units: [open.id] }),
              "act",
            )
          : [press("Archive", Msg.Filed({ verb: "archive" }), "act"), putOff()],
        box("span", "gap"),
        kinds(open),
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
    const wrote = (kind) => Msg.Wrote({ kind });
    const rows = [
      key("next", ["j", "ArrowDown"], "Next email", Msg.Stepped({ by: 1 })),
      key("previous", ["k", "ArrowUp"], "Previous email", Msg.Stepped({ by: -1 })),
      key("send", ["Mod+Enter"], "Send", Msg.Filed({ verb: "send" }), on),
      key("done", ["e"], "Archive", Msg.Filed({ verb: "archive" }), on),
      key("write", ["r"], "Reply", wrote(open?.head?.kind || "reply"), on),
      key("all", ["a"], "Reply all", wrote("all"), on),
      key("forward", ["f"], "Forward", wrote("forward"), on),
      key("put-off", ["b"], "Put off", Msg.ChoseDay(), on),
      key("search", ["/"], "Search", Msg.Seeks()),
      key("archive", ["Shift+a"], "Archive all", Msg.Archived(), can),
    ];

    return renderHost(h, (root) =>
      root
        .ref(HostRef)
        .onMount(Follow())
        .attr("data-reading", model.reading ? "" : undefined)
        .children(
          withKeys(h, { title: "In the email", at: "host", rows }, () => [
            part(
              "div",
              "list",
              part(
                "div",
                "top",
                title && renderSource(h, title),
                sign("Search"),
                h.input
                  .attrs({
                    type: "search",
                    name: "search",
                    "aria-label": "Search",
                    placeholder: "Search",
                  })
                  .value(model.search)
                  .on("input", ({ value }) => Msg.Searched({ words: value })),
              ),
              asked.length > 0 &&
                box(
                  "ul",
                  "asked-of",
                  asked.map(({ id, mail, about, says }) =>
                    h.li
                      .key(id)
                      .children(
                        press(about, Msg.OpenedThread({ thread: id, mail })),
                        h.small
                          .class(says === "Answered" ? "ready" : "working")
                          .children(says),
                      ),
                  ),
                ),
              itemMarks(h.div.key("rows"), ALL, null, { label: "All the email" })
                .class("rows")
                .pipe(asReadingRegion({ name: "email" }))
                .children(list),
              box(
                "div",
                "say",
                say(
                  ALL,
                  `Ask ${agent} about all the email`,
                  `Ask ${agent} for anything`,
                ),
              ),
              principles && renderSource(h, principles),
            ),
            hand,
            open && bar(),
            ...(h.props.children ?? []).filter(isMail).map(reader),
          ]),
        ),
    );
  },
});

export default Triage;
