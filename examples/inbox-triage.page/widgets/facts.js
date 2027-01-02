/* What the page says of each email, read from the markup and what the person did to it.
 *
 * What may change under the person's eyes is a fact: one string under a key. `<mail>.when`,
 * `.chase`, `.todo`, `.draft`, `.head` (who the reply goes to, and its subject),
 * `<mail>.past.<entry>` and `principles.draft`. The agent writes them in the
 * markup, and one the person sets (`set`) stands until the agent changes it. So what
 * changed, its old beside its new, and putting it back are one rule for them all.
 * A reply's words are its `lf-draft`'s, which keeps the person's own edits. */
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
  const parts = elementChildren(node.children).some(({ tag }) => tag === "p")
    ? elementChildren(node.children).map(line)
    : [sourceText(node)];
  return parts.join(" ").replace(/\s+/g, " ").trim();
};
/** The Markdown an `lf-draft` was written with, or null for an empty one. */
const markdown = (draft) =>
  elementChildren(draft?.children)[0]?.attrs["data-lf-source-words"]?.trim() || null;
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

export const isMail = (node) => isElement(node) && node.tag === "article";
const factsOf = ({ id, attrs, todo, reply, past }) =>
  Object.entries({
    when: dated(attrs["data-when"] ?? "now", attrs["data-why"]),
    chase: dated(reply?.attrs["data-chase"], reply?.attrs["data-chase-why"]),
    todo: todo ? line(all(todo, ({ tag }) => /^h\d$/.test(tag))[0] ?? todo) : null,
    draft: reply ? markdown(reply.draft) : null,
    head: reply?.head.kind ? JSON.stringify(reply.head) : null,
    ...Object.fromEntries(past.map((node) => [`past.${node.attrs.id}`, line(node)])),
  }).map(([name, value]) => [`${id}.${name}`, value]);

const written = (children) => {
  const mails = (children ?? []).filter(isMail).map((node) => {
    const [[gist], [todo], [reply], [person], messages] = [
      "gist",
      "todo",
      "reply",
      "person",
      "message",
    ].map((name) => classed(node, name));
    const { id, ...attrs } = node.attrs;
    const title = tagged(node, "h3");
    const field = (of, name) => of.attrs[`data-${name}`];
    return {
      id,
      node,
      attrs,
      gist,
      todo,
      // “Re:” says nothing that the thread doesn’t.
      subject: line(title).replace(/^(re: *)+/i, ""),
      messages: messages.map((each) => ({
        node: each,
        id: each.attrs.id,
        ...Object.fromEntries(
          ["from", "to", "cc", "reply-to", "date"].map((name) => [
            name,
            field(each, name),
          ]),
        ),
      })),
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
      person,
      past: all(person, ({ tag }) => tag === "li"),
    };
  });
  const part = (id) => (children ?? []).find(({ attrs }) => attrs?.id === id);
  const rules = tagged(part("principles"), "lf-draft");
  return {
    mails,
    rules,
    events: elementChildren(part("calendar")?.children)
      .map((node) => ({ node, on: node.attrs["data-on"] ?? "", what: line(node) }))
      // What has no hour stands after what has one.
      .sort((a, b) => (a.on.padEnd(11, "~") < b.on.padEnd(11, "~") ? -1 : 1)),
    facts: Object.fromEntries([
      ...mails.flatMap(factsOf),
      ["principles.draft", markdown(rules)],
    ]),
  };
};

const by = (key) => (a, b) => (a[key] ?? "9999").localeCompare(b[key] ?? "9999");

// ---------- With what the person did ----------

export function read({ attrs, children, state }, seen, questions) {
  const today = attrs?.["data-today"] ?? "";
  const me = attrs?.["data-me"] ?? "";
  const own = new Set(people(me).map(addressOf));
  const mine = (from) => own.has(addressOf(from));
  const { mails, rules, events, facts } = written(children);
  // What they last accepted, on a page that has moved on a day, is what it says now.
  const last = seen?.today === today ? seen.facts : facts;
  const shown = (key) => {
    const authored = facts[key] ?? null;
    const given = state?.set?.units?.[key]?.detail;
    if (!given) return { now: authored, was: key in last ? last[key] : null };
    return { now: given.over === authored ? given.to : authored, was: given.to };
  };
  const fact = (key) => shown(key).now;
  const changes = [...new Set([...Object.keys(facts), ...Object.keys(last)])]
    .map((key) => {
      const owner = key.split(".")[0];
      const draft = mails.find(({ id }) => id === owner)?.reply?.draft ?? rules;
      return { key, owner, draft: draft?.attrs.id, ...shown(key) };
    })
    .filter(
      ({ key, owner, now, was }) =>
        now !== was &&
        (last[key] ?? null) !== (facts[key] ?? null) &&
        // An email that has just come, or gone, is no change to check.
        (owner === "principles" ||
          (`${owner}.when` in last && `${owner}.when` in facts)),
    );

  const every = mails.map((mail) => {
    const { id, reply, messages } = mail;
    const [when, chase] = ["when", "chase"].map((name) => {
      const [, day, why] = /^(\S+) ?(.*)$/.exec(fact(`${id}.${name}`) ?? "") ?? [];
      return { day, why };
    });
    const todo = fact(`${id}.todo`);
    const head = state?.reply?.units?.[id]?.detail ??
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
    // Sending settles neither a to-do nor a day they chose.
    const put = when.day === "later" || (when.day > today && when.day < "a");
    const waits = sent && chase.day;
    const asks = all(mail.todo, ({ tag }) => tag === "lf-options");
    const answered =
      asks.length > 0 &&
      asks.every(({ attrs }) =>
        questions.some(
          (each) => each.id === `widget:${attrs.id}` && each.state === "ended",
        ),
      );
    const settled = archived || (sent && (!todo || answered));
    const group =
      (put && !archived) || (settled && waits)
        ? "back"
        : settled
          ? "done"
          : when.day === "never"
            ? "nothing"
            : mail.attrs["data-due"]?.slice(0, 10) <= today
              ? "due"
              : !todo && writing && reply?.head.kind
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
        (head?.to ? `To ${people(head.to).map(nameOf).join(", ")}` : "No sender"),
      due: mail.attrs["data-due"],
      // News for today stands before what is due.
      first: mail.attrs["data-due"] ?? (todo ? undefined : ""),
      when,
      chase,
      todoNode: mail.todo,
      answered,
      todo,
      head,
      letter,
      drafted,
      writing,
      sent,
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
      // A moment of the history as it stands where the person put it back, by its id.
      kept: Object.fromEntries(
        Object.keys(state?.set?.units ?? {})
          .filter((key) => key.startsWith(`${id}.past.`))
          .map((key) => [key.split(".")[2], fact(key)]),
      ),
      changed: changes.some(({ owner }) => owner === id),
    };
  });
  // Everybody the emails name, for who is typed by name alone.
  const named = every.flatMap(({ messages }) =>
    messages.flatMap(({ from, to, cc }) => [from, to, cc].flatMap(people)),
  );
  const grouped = (name, key) =>
    every.filter(({ group }) => group === name).sort(key ? by(key) : () => 0);
  return {
    today,
    me,
    facts,
    mails: every,
    changes,
    groups: {
      due: grouped("due", "due"),
      ready: grouped("ready", "due"),
      needs: grouped("needs", "first"),
      back: grouped("back", "back"),
      nothing: grouped("nothing"),
      done: grouped("done"),
    },
    known: (list) =>
      people(list)
        .map((one) => {
          const said = one.toLowerCase();
          const match = (each) =>
            each.includes("<") && nameOf(each).toLowerCase().includes(said);
          return one.includes("@") ? one : (named.find(match) ?? one);
        })
        .join(", "),
    /** What `day` holds: what is on, and the emails about that, due or back then. */
    on: (day) => {
      const held = events.filter(({ on }) => on.startsWith(day));
      const about = held.flatMap(({ node }) =>
        all(node, ({ tag }) => tag === "a").map(({ attrs }) => attrs.href.slice(1)),
      );
      const mails = every.flatMap((mail) => {
        if (mail.back === day) return [{ mail, why: reason(mail) }];
        if (mail.group === "done") return [];
        const due = mail.group !== "nothing" && mail.due?.startsWith(day);
        return due || about.includes(mail.id) ? [{ mail }] : [];
      });
      return { events: held, mails };
    },
    /** The emails that say every word of `words`, each with the line that says the most
     *  of them, those with it in their subject first. */
    find: (words) => {
      // Each word from its start, so “lease” doesn’t find “please”.
      const wanted = words
        .match(/[\p{L}\d]+/gu)
        ?.map((word) => RegExp(`\\b${word}`, "i"));
      const says = (text) => (wanted ?? []).filter((word) => word.test(text)).length;
      const most = (best, text) => (says(text) > says(best) ? text : best);
      return every
        .map((mail) => ({
          mail,
          said: [
            mail.subject,
            ...all(mail.node, ({ tag }) => /^(p|td|pre)$/.test(tag)).map(line),
            ...mail.messages.flatMap(({ from, to, cc }) =>
              [from, to, cc].map((list) => people(list).map(nameOf).join(", ")),
            ),
          ],
        }))
        .filter(({ said }) => wanted && says(said.join(" ")) === wanted.length)
        .map(({ mail, said }) => ({ mail, why: said.reduce(most).slice(0, 140) }))
        .sort((a, b) => says(b.mail.subject) - says(a.mail.subject));
    },
  };
}

/** Why an email comes back on its day. */
export const reason = ({ put, chase, when }) =>
  put ? when.why : chase.why || "if there’s no answer";
