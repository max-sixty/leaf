/* What the page says of each email, read from the markup and what the person did to it.
 *
 * What may change under the person's eyes is a fact: one string under a key. `<mail>.when`,
 * `.chase`, `.step`, `.todo`, `.draft` and `.head` (who the reply goes to, and its subject). The
 * agent writes them in the markup. An email is marked as changed until the person opens it
 * where one of its facts isn't what it was when they last had it open. A reply's words are
 * its `lf-draft`'s, which keeps the person's own edits. */
import { sourceText } from "/runtime/leaf.js";
import { elementChildren, walkSourceElements } from "/runtime/lib/source-nodes.js";

const isElement = (node) => typeof node !== "string";
const all = (node, test) => [...walkSourceElements(node?.children ?? [])].filter(test);
const classed = (node, name) =>
  elementChildren(node.children).filter(({ attrs }) => attrs.class === name);
const tagged = (node, name) =>
  elementChildren(node?.children).find(({ tag }) => tag === name);
/** What `node` says on one line, its paragraphs a space apart. */
export const line = (node) => {
  if (!node) return "";
  const list = /^[uo]l$/.test(node.tag);
  const parts =
    list || elementChildren(node.children).some(({ tag }) => /^(p|ul|ol)$/.test(tag))
      ? elementChildren(node.children).map(line)
      : [sourceText(node)];
  return parts
    .join(list ? ", " : " ")
    .replace(/\s+/g, " ")
    .trim();
};
/** The Markdown an `lf-draft` was written with, or null for an empty one. */
const markdown = (draft) =>
  elementChildren(draft?.children)[0]?.attrs["data-lf-source-words"]?.trim() || null;
/** What a draft leaves for the person to fill in: a few words in square brackets that are
 *  no link's. */
export const BLANK = /\[[^\][\n]+\](?!\()/;
const dated = (day, why) => (day ? [day, why].filter(Boolean).join(" ") : null);

// ---------- Addresses ----------

/** The addresses of a header, each as it is written. A comma in quotes joins. */
export const people = (header) =>
  (header ?? "")
    .match(/(?:"(?:\\.|[^"])*"|<[^>]*>|[^,;<"])+/g)
    ?.flatMap((one) => one.trim() || []) ?? [];
export const addressOf = (one) => (/<([^>]*)>/.exec(one)?.[1] ?? one).toLowerCase();
/** A person's name, or the address of one who gives none. */
export const nameOf = (one) => {
  const name = one.replace(/<[^>]*>/, "").trim();
  const [, quoted = name] = /^(?:"(.*)"|'(.*)')$/.exec(name) ?? [];
  return quoted.replace(/\\(.)/g, "$1") || addressOf(one);
};

/** Who a reply of `kind` to `message` goes to, and its subject, as a mail program has it. */
export const headed = (kind, message, subject, me) => {
  const { from = "", to, cc, "reply-to": back = from } = message;
  const mine = new Set(people(me).map(addressOf));
  const others = (list, but = []) =>
    people(list).filter(
      (one) =>
        !mine.has(addressOf(one)) &&
        !but.some((each) => addressOf(each) === addressOf(one)),
    );
  // A reply to what they wrote themselves goes on to whom they wrote it to.
  const writer = mine.has(addressOf(back)) ? others(to) : people(back);
  const bare = subject.replace(/^((re|fwd?|aw): *)+/i, "");
  return {
    kind,
    to: kind === "forward" ? "" : writer.join(", "),
    cc:
      kind === "all"
        ? others([to, cc].filter(Boolean).join(", "), writer).join(", ")
        : "",
    subject: `${kind === "forward" ? "Fwd" : "Re"}: ${bare}`,
  };
};

// ---------- The markup ----------

/** Whether the element `id` names is `mail`'s, or stands in it. */
export const holds = (mail, id) =>
  mail.id === id || all(mail.node, ({ attrs }) => attrs.id === id).length > 0;
export const isMail = (node) => isElement(node) && node.tag === "article";
const factsOf = ({ id, attrs, step, todo, reply }) =>
  Object.entries({
    when: dated(attrs["data-when"] ?? "now", attrs["data-why"]),
    chase: dated(reply?.attrs["data-chase"], reply?.attrs["data-chase-why"]),
    step: step ? line(step) : null,
    todo: todo ? line(all(todo, ({ tag }) => /^h\d$/.test(tag))[0] ?? todo) : null,
    draft: reply ? markdown(reply.draft) : null,
    head: reply?.head.kind ? JSON.stringify(reply.head) : null,
  }).map(([name, value]) => [`${id}.${name}`, value]);

const field = (of, name) => of.attrs[`data-${name}`];
const message = (node) => ({
  node,
  id: node.attrs.id,
  ...Object.fromEntries(
    ["from", "to", "cc", "reply-to", "date", "subject"].map((name) => [
      name,
      field(node, name),
    ]),
  ),
});

const written = (children) => {
  const mails = (children ?? []).filter(isMail).map((node) => {
    const [[step], [gist], [background], [todo], [reply], messages] = [
      "step",
      "gist",
      "background",
      "todo",
      "reply",
      "message",
    ].map((name) => classed(node, name));
    const { id, ...attrs } = node.attrs;
    const title = tagged(node, "h3");
    return {
      id,
      node,
      attrs,
      step,
      gist,
      background,
      todo,
      // “Re:” says nothing that the thread doesn’t.
      subject: line(title).replace(/^(re: *)+/i, ""),
      messages: messages.map(message),
      reply: reply && {
        node: reply,
        attrs: reply.attrs,
        draft: tagged(reply, "lf-draft"),
        head: Object.fromEntries(
          ["kind", "to", "cc", "subject"].map((name) => [
            name,
            field(reply, name) ?? "",
          ]),
        ),
      },
    };
  });
  const part = (id) => (children ?? []).find(({ attrs }) => attrs?.id === id);
  return {
    mails,
    /** Emails that stand in no thread here, which a background rests on. */
    earlier: elementChildren(part("earlier")?.children).map(message),
    /** Who somebody is, by their address. */
    known: new Map(
      elementChildren(part("people")?.children).map((node) => [
        field(node, "address"),
        line(node),
      ]),
    ),
    events: elementChildren(part("calendar")?.children)
      .map((node) => ({
        node,
        on: node.attrs["data-on"] ?? "",
        what: line(node),
        /** The emails it is about. */
        about: all(node, ({ tag }) => tag === "a").map(({ attrs }) =>
          attrs.href.slice(1),
        ),
      }))
      // What has no hour stands after what has one.
      .sort((a, b) => (a.on.padEnd(11, "~") < b.on.padEnd(11, "~") ? -1 : 1)),
    facts: Object.fromEntries(mails.flatMap(factsOf)),
  };
};

const by = (key) => (a, b) => (a[key] ?? "9999").localeCompare(b[key] ?? "9999");

// ---------- With what the person did ----------

export function read({ attrs, children, state }, seen, work) {
  const today = attrs?.["data-today"] ?? "";
  const me = attrs?.["data-me"] ?? "";
  const myself = new Set(people(me).map(addressOf));
  const mine = (from) => myself.has(addressOf(from));
  const { mails, earlier, known, events, facts } = written(children);
  // What the person set stands until the agent changes it in the markup.
  const fact = (key) => {
    const authored = facts[key] ?? null;
    const given = state?.set?.units?.[key]?.detail;
    return given?.over === authored ? given.to : authored;
  };
  const last = seen?.today === today ? seen.facts : facts;
  const moved = ({ id }) =>
    Object.keys(facts).some(
      (key) => key.startsWith(`${id}.`) && (last[key] ?? null) !== facts[key],
    );

  const every = mails.map((mail) => {
    const { id, reply, messages } = mail;
    const [when, chase] = ["when", "chase"].map((name) => {
      const [, day, why] = /^(\S+) ?(.*)$/.exec(fact(`${id}.${name}`) ?? "") ?? [];
      return { day, why };
    });
    const todo = fact(`${id}.todo`);
    // A draft they took out stays out until the agent writes another.
    const own = state?.reply?.units?.[id]?.detail;
    const head = (own?.kind === "" && own.over !== reply?.attrs.id ? null : own) ??
      JSON.parse(fact(`${id}.head`) ?? "null") ??
      reply?.head ?? { kind: "" };
    const writing = Boolean(head.kind);
    // An answer and a forward each have words of their own, and the agent drafted one.
    const letter = head.kind === "all" ? "reply" : head.kind;
    const drafted =
      Boolean(reply) &&
      (!writing || letter === (reply.head.kind === "all" ? "reply" : reply.head.kind));
    const newest = messages[0] ?? {};
    // What was sent or archived stands until the thread has another message.
    const went = (verb) => {
      const { on } = state?.[verb]?.units?.[id]?.detail ?? {};
      return on !== undefined && on === (newest.id ?? "");
    };
    const sent = went("send");
    const archived = went("archive");
    // It is on its way until the agent says that it went, by ending the task.
    const { event } = state?.send?.units?.[id] ?? {};
    const sending =
      sent &&
      (!event || work?.work.tasks.some(({ record }) => record.source.id === event));
    // Sending settles neither a to-do nor a day they chose.
    const put = when.day === "later" || (when.day > today && when.day < "a");
    const waits = sent && chase.day;
    const asks = all(mail.todo, ({ tag }) => tag === "lf-options");
    const answered =
      asks.length > 0 &&
      asks.every(({ attrs }) =>
        work?.all.some(
          (each) => each.id === `widget:${attrs.id}` && each.state === "ended",
        ),
      );
    const settled = archived || (sent && (!todo || answered));
    const group =
      (put && !archived) || (settled && waits)
        ? "back"
        : settled
          ? "done"
          : answered
            ? "asked"
            : when.day === "never"
              ? // One they have answered is done, and one that only told them something
                // is theirs to archive.
                mine(newest.from ?? "")
                ? "done"
                : "nothing"
              : mail.attrs["data-due"]?.slice(0, 10) <= today
                ? "due"
                : !todo &&
                    writing &&
                    reply?.head.kind &&
                    !BLANK.test(facts[`${id}.draft`] ?? "")
                  ? "ready"
                  : "needs";
    return {
      ...mail,
      newest,
      // Everyone who wrote in the thread but the person, the newest first; one that
      // begins with them is named by whom it goes to.
      from:
        [
          ...new Set(
            messages.map(({ from }) => from ?? "").filter((from) => !mine(from)),
          ),
        ]
          .slice(0, 3)
          .map(nameOf)
          .join(", ") ||
        (head?.to || newest.to
          ? `To ${people(head?.to || newest.to)
              .map(nameOf)
              .join(", ")}`
          : "No sender"),
      due: mail.attrs["data-due"],
      // News for today stands before what is due.
      first: mail.attrs["data-due"] ?? (todo ? undefined : ""),
      when,
      chase,
      stepNode: mail.step,
      step: fact(`${id}.step`),
      todoNode: mail.todo,
      answered,
      todo,
      head,
      letter,
      drafted,
      writing,
      sent,
      sending,
      archived,
      group,
      put,
      back:
        group !== "back"
          ? undefined
          : !put
            ? chase.day
            : when.day === "later"
              ? today
              : when.day,
      // What is settled or waits asks nobody to look again.
      changed: /^(due|ready|needs)$/.test(group) && moved(mail),
    };
  });
  // Everybody the emails name, for who is typed by name alone.
  const sent = [...every.flatMap(({ messages }) => messages), ...earlier];
  const named = [...sent, ...every.flatMap(({ reply }) => reply?.head ?? [])].flatMap(
    ({ from, to, cc }) => [from, to, cc].flatMap(people),
  );
  /** The address somebody means by `one`, a name or part of one. */
  const knownBy = (one) => {
    const name = nameOf(one);
    const words = name.toLowerCase().split(/\s+/);
    const match = (each) =>
      each.includes("<") &&
      words.every((word) => ` ${nameOf(each).toLowerCase()}`.includes(` ${word}`));
    const whole = (each) => match(each) && nameOf(each).length === name.length;
    return one.includes("@") ? one : (named.find(whole) ?? named.find(match) ?? one);
  };
  const grouped = (name, key) =>
    every.filter(({ group }) => group === name).sort(key ? by(key) : () => 0);
  return {
    today,
    me,
    facts,
    last,
    mails: every,
    events,
    groups: {
      due: grouped("due", "due"),
      ready: grouped("ready", "due"),
      needs: grouped("needs", "first"),
      asked: grouped("asked", "due"),
      back: grouped("back", "back"),
      nothing: grouped("nothing"),
      done: grouped("done"),
    },
    /** The email `id` names, in a thread or among the earlier ones, with its subject. */
    email: (id) => {
      const mail = every.find(({ messages }) =>
        messages.some((each) => each.id === id),
      );
      const found = sent.find((each) => each.id === id);
      return found && { ...found, subject: found.subject ?? mail?.subject };
    },
    /** Somebody by their address, as the emails name them, and who they are. */
    who: (one) => {
      const address = addressOf(one);
      const written = one.includes("<")
        ? one
        : named.find((each) => each.includes("<") && addressOf(each) === address);
      return {
        address,
        name: nameOf(written ?? one),
        says: known.get(address),
        own: myself.has(address),
      };
    },
    known: (list) => people(list).map(knownBy).join(", "),
    /** A list of addresses by name alone, where the name leads back to the address. */
    named: (list) =>
      people(list)
        .map((one) => {
          // A comma in a name would part it in two.
          const name = nameOf(one).replace(/^.*,.*$/, '"$&"');
          return knownBy(name) === one ? name : one;
        })
        .join(", "),
    /** The emails, the earlier ones and the events that say every word of `words`. An email
     *  comes with the line that says the most of them, from a little before the first, and
     *  those with them in their subject come first. */
    find: (words) => {
      // Each word from its start, so “lease” doesn’t find “please”.
      const wanted = words.match(/[\p{L}\d]+/gu) ?? [];
      const word = (each) => RegExp(`\\b${each}`, "i");
      const any = RegExp(`\\b(${wanted.join("|")})`, "i");
      const says = (text) => wanted.filter((each) => word(each).test(text)).length;
      const most = (best, text) => (says(text) > says(best) ? text : best);
      const fits = (text) => wanted.length > 0 && says(text) === wanted.length;
      const among = (each, messages) =>
        each
          .map((mail) => ({
            mail,
            said: [
              line(mail.gist),
              ...all(mail.node, ({ tag }) => /^(p|td|pre)$/.test(tag)).map(line),
              ...messages(mail).flatMap(({ from, to, cc }) =>
                [from, to, cc].map((list) => people(list).map(nameOf).join(", ")),
              ),
            ],
          }))
          .filter(({ mail, said }) => fits([mail.subject, ...said].join(" ")))
          .map(({ mail, said }) => {
            const best = said.reduce(most);
            const from = Math.max(0, best.search(any));
            const start = from < 60 ? 0 : best.lastIndexOf(" ", from - 30) + 1;
            return {
              mail,
              why: `${start ? "… " : ""}${best.slice(start, start + 160)}`.split(
                RegExp(`(\\b(?:${wanted.join("|")})\\p{L}*)`, "giu"),
              ),
            };
          })
          .sort((a, b) => says(b.mail.subject ?? "") - says(a.mail.subject ?? ""));
      return {
        mails: among(every, ({ messages }) => messages),
        earlier: among(earlier.toSorted(by("date")).reverse(), (mail) => [mail]),
        events: events.filter(({ what }) => fits(what)),
      };
    },
  };
}

/** Why an email comes back on its day. */
export const reason = ({ put, chase, when }) =>
  put ? when.why : chase.why || "if there’s no answer";
