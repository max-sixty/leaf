/* What the page says of each mail, as a flat list of facts.
 *
 * A fact is one string under a key: `<mail>.when`, `.chase`, `.invite`, `.needs`, `.draft`,
 * `.who`, `<mail>.past.<entry>` for a moment of its history, and `<line>.principle`. The
 * agent writes them in the markup. The person sets one by pressing or typing (`set`),
 * which records what the markup said then (`over`) and stands until the agent changes it.
 * So what changed, its old beside its new, and putting it back are one rule for them all.
 * A draft they typed in is never replaced: the agent's edit is made to it (`joined`). */
import { elementChildren, walkSourceElements } from "/runtime/lib/source-nodes.js";
import { draftText, joined, line } from "./words.js";

const classed = (node, name) =>
  elementChildren(node.children).find(({ attrs }) => attrs.class === name);
const tagged = (node, name) =>
  elementChildren(node?.children).find(({ tag }) => tag === name);
const dated = (day, why) => (day ? [day, why].filter(Boolean).join(" ") : null);

/** What `.needs` asks for: its question, short of the answers to it. */
const asked = (node) =>
  [...walkSourceElements(node.children)].find(({ tag }) => /^h\d$/.test(tag)) ?? node;

const factsOf = (mail) => {
  const { attrs, needs, draft, person } = mail;
  const facts = {
    when: dated(attrs["data-when"] ?? "now", attrs["data-why"]),
    chase: dated(attrs["data-chase"], attrs["data-chase-why"]),
    invite: attrs["data-invite"] ?? null,
    needs: needs ? line(asked(needs)) : null,
    draft: draftText(draft),
    who: person ? line(classed(person, "who") ?? person) : null,
  };
  for (const { attrs: at, ...node } of elementChildren(tagged(person, "ol")?.children))
    facts[`past.${at.id}`] = JSON.stringify({
      on: at["data-on"],
      by: at["data-by"],
      via: at["data-via"],
      read: at["data-read"],
      sure: at["data-sure"],
      bears: "data-bears" in at,
      open: "data-open" in at,
      text: line(node),
    });
  return Object.entries(facts).map(([name, value]) => [`${mail.id}.${name}`, value]);
};

export const isMail = (node) => typeof node !== "string" && node.tag === "article";
export function written(children) {
  const mails = (children ?? []).filter(isMail).map((node) => {
    const [gist, needs, draft, person] = ["gist", "needs", "draft", "person"].map(
      (name) => classed(node, name),
    );
    const { id, ...attrs } = node.attrs;
    const title = tagged(node, "h3");
    return { id, node, attrs, title, gist, needs, draft, person };
  });
  const principles = elementChildren(
    tagged(
      (children ?? []).find(({ attrs }) => attrs?.id === "principles"),
      "ol",
    )?.children,
  );
  return {
    mails,
    principles,
    facts: Object.fromEntries([
      ...mails.flatMap(factsOf),
      ...principles.map((node) => [`${node.attrs.id}.principle`, line(node)]),
    ]),
  };
}

const LATER = "9999";
const byDay = (key) => (a, b) => (a[key] ?? LATER).localeCompare(b[key] ?? LATER);

export function read({ attrs, children, state }, seen) {
  const today = attrs?.["data-today"] ?? "";
  const { mails, principles, facts } = written(children);
  const mine = (key) => state?.set?.units?.[key]?.detail;
  // What they last accepted, on a page that has moved on a day, is what it says now.
  const last = seen?.today === today ? seen.facts : facts;
  const shown = (key) => {
    const authored = facts[key] ?? null;
    const own = mine(key);
    if (!own) return { now: authored, was: key in last ? last[key] : null };
    if (own.over === authored) return { now: own.to, was: own.to };
    const now =
      key.endsWith(".draft") && own.to !== null && authored !== null
        ? own.over === null
          ? own.to
          : joined(own.over, own.to, authored)
        : own.over === null && key.endsWith(".draft")
          ? own.to
          : authored;
    return { now, was: own.to };
  };
  const fact = (key) => shown(key).now;
  const changes = [...new Set([...Object.keys(facts), ...Object.keys(last)])]
    .map((key) => ({ key, owner: key.split(".")[0], ...shown(key) }))
    .filter(
      ({ key, owner, now, was }) =>
        now !== was &&
        (last[key] ?? null) !== (facts[key] ?? null) &&
        // A mail that has just come, or gone, is no change to check.
        (key.endsWith(".principle") ||
          (`${owner}.when` in last && `${owner}.when` in facts)),
    );

  const agreed = state?.ok?.detail?.mails ?? {};
  // What went on an earlier day, the page has been written again since.
  const over = state?.handover?.detail;
  const handed = (over?.day === today && over.mails) || {};
  const all = mails.map((mail) => {
    const { id } = mail;
    const [when, chase] = ["when", "chase"].map((name) => {
      const [, day, why] = /^(\S+) ?(.*)$/.exec(fact(`${id}.${name}`) ?? "") ?? [];
      return { day, why };
    });
    const [invite, needs, draft] = ["invite", "needs", "draft"].map((name) =>
      fact(`${id}.${name}`),
    );
    const sent = handed[id];
    const put = when.day > today && when.day < "a";
    const group = sent
      ? chase.day && sent.how !== "archive"
        ? "back"
        : "gone"
      : when.day === "never"
        ? "nothing"
        : put
          ? "back"
          : !needs && (draft || invite)
            ? "ready"
            : "needs";
    const how = invite ?? (draft ? "send" : "archive");
    const sign = [how, draft, chase.day].join("\n");
    return {
      ...mail,
      from: mail.attrs["data-from"] ?? "",
      due: mail.attrs["data-due"],
      because: mail.attrs["data-because"],
      when,
      chase,
      invite,
      needs,
      draft,
      how,
      sign,
      sent,
      // A question is answered by its own options, so nothing else settles the mail.
      question:
        needs !== null &&
        [...walkSourceElements(mail.needs?.children)].some(
          ({ tag }) => tag === "lf-options",
        ),
      group,
      back: sent ? chase.day : put ? when.day : undefined,
      who: fact(`${id}.who`),
      // A yes is to exactly these words, so an edit since asks again.
      ok: !sent && agreed[id] === sign,
      // The words of the draft that rest on a moment, by that moment.
      rests: [...walkSourceElements(mail.draft?.children)]
        .filter(({ tag, attrs: at }) => tag === "a" && at.href?.startsWith("#"))
        .map((node) => ({ on: node.attrs.href.slice(1), words: line(node) })),
      past: [
        ...new Set(
          [...Object.keys(facts), ...Object.keys(state?.set?.units ?? {})].filter(
            (key) => key.startsWith(`${id}.past.`),
          ),
        ),
      ]
        .map((key) => ({ id: key.split(".")[2], ...JSON.parse(fact(key) ?? "null") }))
        .filter(({ on }) => on)
        .sort(byDay("on")),
      changed: changes.some(({ owner }) => owner === id),
    };
  });
  const grouped = (name) => all.filter(({ group }) => group === name);
  return {
    today,
    facts,
    mails: all,
    changes,
    handed,
    agreed: all.filter(({ ok }) => ok),
    principles: principles.map((node) => ({
      id: node.attrs.id,
      node,
      text: fact(`${node.attrs.id}.principle`),
    })),
    groups: {
      needs: grouped("needs").sort(byDay("due")),
      ready: grouped("ready").sort(byDay("due")),
      back: grouped("back").sort(byDay("back")),
      nothing: grouped("nothing"),
    },
    /** What `day` holds: what comes back, what waits on an answer, and what is due. */
    on: (day) =>
      all.flatMap((mail) => {
        if (mail.group === "gone" || mail.group === "nothing") return [];
        if (mail.back === day) return [{ mail, why: reason(mail) }];
        if (!mail.back && mail.chase.day === day && mail.group === "ready")
          return [{ mail, why: reason({ ...mail, sent: true }) }];
        return mail.due?.startsWith(day) ? [{ mail, why: "due" }] : [];
      }),
    authored: (key) => facts[key] ?? null,
  };
}

/** Why a mail comes back on its day. */
export const reason = ({ sent, chase, when }) =>
  sent ? chase.why || "if there’s no answer" : when.why;
