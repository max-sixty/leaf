/* What the page says of each email, read from the markup and what the person did to it.
 *
 * What may change under the person's eyes is a fact: one string under a key. `<mail>.when`,
 * `.chase`, `.todo`, `.draft`, `.head` (who the reply goes to, and its subject),
 * `.who`, `<mail>.past.<entry>` and `principles.draft`. The agent writes them in the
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
export const line = (node) =>
  node ? sourceText(node).replace(/\s+/g, " ").trim() : "";
/** The Markdown an `lf-draft` was written with, or null for an empty one. */
const markdown = (draft) =>
  elementChildren(draft?.children)[0]?.attrs["data-lf-source-words"]?.trim() || null;
const dated = (day, why) => (day ? [day, why].filter(Boolean).join(" ") : null);

// ---------- Addresses ----------

/** The addresses of a header, each as it is written. A comma in quotes joins. */
export const people = (header) =>
  (header ?? "")
    .match(/(?:"[^"]*"|<[^>]*>|[^,;<"])+/g)
    ?.flatMap((one) => one.trim() || []) ?? [];
export const addressOf = (one) => (/<([^>]*)>/.exec(one)?.[1] ?? one).toLowerCase();
/** A person's name, or the address of one who gives none. */
export const nameOf = (one) =>
  one.replace(/<[^>]*>/, "").replace(/^[\s"']+|[\s"']+$/g, "") || addressOf(one);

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
const factsOf = ({ id, attrs, todo, reply, who, past }) =>
  Object.entries({
    when: dated(attrs["data-when"] ?? "now", attrs["data-why"]),
    chase: dated(reply?.attrs["data-chase"], reply?.attrs["data-chase-why"]),
    todo: todo ? line(all(todo, ({ tag }) => /^h\d$/.test(tag))[0] ?? todo) : null,
    draft: reply ? markdown(reply.draft) : null,
    head: reply?.head.kind ? JSON.stringify(reply.head) : null,
    who: who ? line(who) : null,
    ...Object.fromEntries(
      past.map((node) => {
        const at = (name) => node.attrs[`data-${name}`];
        return [
          `past.${node.attrs.id}`,
          JSON.stringify({
            on: at("on"),
            by: at("by"),
            via: at("via"),
            read: at("read"),
            sure: at("sure"),
            used: at("used"),
            bears: at("bears") !== undefined,
            open: at("open") !== undefined,
            text: line(node),
          }),
        ];
      }),
    ),
  }).map(([name, value]) => [`${id}.${name}`, value]);

const written = (children) => {
  const mails = (children ?? []).filter(isMail).map((node) => {
    const [[gist], [because], [todo], [reply], [person], messages] = [
      "gist",
      "because",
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
      because,
      todo,
      subject: line(title),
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
      who: person && classed(person, "who")[0],
      past: elementChildren(tagged(person, "ol")?.children),
    };
  });
  const part = (id) => (children ?? []).find(({ attrs }) => attrs?.id === id);
  const rules = tagged(part("principles"), "lf-draft");
  return {
    mails,
    rules,
    events: elementChildren(part("calendar")?.children)
      .map((node) => ({ node, on: node.attrs["data-on"] ?? "", what: line(node) }))
      .sort(by("on")),
    facts: Object.fromEntries([
      ...mails.flatMap(factsOf),
      ["principles.draft", markdown(rules)],
    ]),
  };
};

const by = (key) => (a, b) => (a[key] ?? "9999").localeCompare(b[key] ?? "9999");

// ---------- With what the person did ----------

export function read({ attrs, children, state }, seen) {
  const today = attrs?.["data-today"] ?? "";
  const me = attrs?.["data-me"] ?? "";
  const { mails, rules, events, facts } = written(children);
  // What they last accepted, on a page that has moved on a day, is what it says now.
  const last = seen?.today === today ? seen.facts : facts;
  const shown = (key) => {
    const authored = facts[key] ?? null;
    const own = state?.set?.units?.[key]?.detail;
    if (!own) return { now: authored, was: key in last ? last[key] : null };
    return { now: own.over === authored ? own.to : authored, was: own.to };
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

  const agreed = state?.ok?.detail?.mails ?? {};
  // What went on an earlier day, the page has been written again since.
  const over = state?.handover?.detail;
  const handed = (over?.day === today && over.mails) || {};
  const every = mails.map((mail) => {
    const { id, reply, messages } = mail;
    const [when, chase] = ["when", "chase"].map((name) => {
      const [, day, why] = /^(\S+) ?(.*)$/.exec(fact(`${id}.${name}`) ?? "") ?? [];
      return { day, why };
    });
    const todo = fact(`${id}.todo`);
    const head =
      state?.reply?.units?.[id]?.detail ??
      JSON.parse(fact(`${id}.head`) ?? "null") ??
      reply?.head;
    const writing = Boolean(reply && head.kind);
    const sent = handed[id];
    const put = when.day > today && when.day < "a";
    const group = sent
      ? writing && chase.day
        ? "back"
        : "gone"
      : when.day === "never" && !writing
        ? "nothing"
        : put
          ? "back"
          : !todo && writing
            ? "ready"
            : "needs";
    const how = writing ? "send" : "archive";
    const newest = messages[0] ?? {};
    return {
      ...mail,
      newest,
      from: nameOf(newest.from ?? "") || "Unknown sender",
      due: mail.attrs["data-due"],
      when,
      chase,
      asks: mail.todo,
      todo,
      head,
      writing,
      how,
      // A yes is to these words of the agent's, so an edit of them since asks again.
      sign: [how, facts[`${id}.draft`], facts[`${id}.head`]].join("\n"),
      sent,
      // A question is answered by its own options, so nothing else settles the email.
      question:
        todo !== null && all(mail.todo, ({ tag }) => tag === "lf-options").length > 0,
      group,
      back: sent ? chase.day : put ? when.day : undefined,
      who: fact(`${id}.who`),
      past: [...Object.keys(facts), ...Object.keys(state?.set?.units ?? {})]
        .filter(
          (key, at, keys) => key.startsWith(`${id}.past.`) && keys.indexOf(key) === at,
        )
        .map((key) => ({ id: key.split(".")[2], ...JSON.parse(fact(key) ?? "null") }))
        .filter(({ on }) => on)
        .sort(by("on")),
      changed: changes.some(({ owner }) => owner === id),
    };
  });
  for (const mail of every) mail.ok = !mail.sent && agreed[mail.id] === mail.sign;
  const grouped = (name, key) =>
    every.filter(({ group }) => group === name).sort(key ? by(key) : () => 0);
  return {
    today,
    me,
    facts,
    mails: every,
    changes,
    handed,
    agreed: every.filter(({ ok }) => ok),
    groups: {
      needs: grouped("needs", "due"),
      ready: grouped("ready", "due"),
      back: grouped("back", "back"),
      nothing: grouped("nothing"),
    },
    /** What `day` holds: what is on, what comes back, and what is due. */
    on: (day) => ({
      events: events.filter(({ on }) => on.startsWith(day)),
      mails: every.flatMap((mail) => {
        if (mail.group === "gone" || mail.group === "nothing") return [];
        if (mail.back === day) return [{ mail, why: reason(mail) }];
        return !mail.back && mail.due?.startsWith(day) ? [{ mail }] : [];
      }),
    }),
    /** The emails that say every word of `words`, each with the line that says the first. */
    find: (words) => {
      const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
      return every.flatMap((mail) => {
        const said = [
          mail.subject,
          ...mail.messages.map(({ from, to, cc }) => [from, to, cc].join(" ")),
          ...all(mail.node, ({ tag }) => /^(p|li|td|pre)$/.test(tag)).map(line),
        ];
        const whole = said.join(" ").toLowerCase();
        if (!wanted.every((word) => whole.includes(word))) return [];
        const best = said.find((each) =>
          each.toLowerCase().includes(words.toLowerCase().trim()),
        );
        const text =
          best ?? said.find((each) => each.toLowerCase().includes(wanted[0])) ?? "";
        const at = Math.max(0, text.toLowerCase().indexOf(wanted[0]) - 30);
        return [{ mail, why: `${at ? "… " : ""}${text.slice(at, at + 140)}` }];
      });
    },
  };
}

/** Why an email comes back on its day. */
export const reason = ({ sent, chase, when }) =>
  sent ? chase.why || "if there’s no answer" : when.why;
