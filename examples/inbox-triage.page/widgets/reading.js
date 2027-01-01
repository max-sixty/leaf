/* The morning as it stands: the agent's markup, what the person has set on top of it, and
 * what the agent has changed since they last looked.
 *
 * Each thing the person sets records what the markup said then (`over`). While the markup
 * still says that, theirs stands. Once the agent changes it, the newer edit shows, as a
 * change with the person's own beside it to put back. Words they typed are never replaced
 * whole: the agent's edit is made to them (`joined`). */
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { draftText, joined, line } from "./words.js";

export const PLACES = [
  ["today", "Today"],
  ["week", "This week"],
  ["unsure", "Not sure"],
  ["archive", "Archive"],
];
export const placeName = (place) => PLACES.find(([key]) => key === place)?.[1] ?? place;

const NOTHING = { places: {}, invites: {}, texts: {}, ready: {} };
export const isMail = (node) => typeof node !== "string" && node.tag === "article";
export const classed = (node, name) =>
  elementChildren(node.children).find(({ attrs }) =>
    (attrs.class ?? "").split(" ").includes(name),
  );

/** The mails and rules as the agent wrote them. */
const written = (children) => {
  const nodes = elementChildren(children);
  const list = nodes.find(({ attrs }) => attrs.id === "likes");
  return {
    list,
    rules: elementChildren(list?.children).map((node, index) => ({
      id: node.attrs.id ?? `like-${index + 1}`,
      node,
      text: line(node),
    })),
    mails: nodes.filter(isMail).map((node) => {
      const { id, ...attrs } = node.attrs;
      const title = elementChildren(node.children).find(({ tag }) => /^h\d$/.test(tag));
      const gist = classed(node, "gist");
      return {
        id,
        node,
        from: attrs["data-from"] ?? "",
        address: attrs["data-address"] ?? "",
        at: attrs["data-at"] ?? "",
        date: attrs["data-date"] ?? "",
        rule: attrs["data-because"],
        subject: title ? line(title) : "",
        gist: gist ? line(gist) : "",
        place: attrs["data-place"] ?? "today",
        invite: attrs["data-invite"] ?? "",
        text: draftText(classed(node, "draft")),
      };
    }),
  };
};

/** What the person accepts by saying the page looks right: the markup's own facts. */
export const snapshot = (children) => {
  const { rules, mails } = written(children);
  return {
    rules: Object.fromEntries(rules.map(({ id, text }) => [id, text])),
    mails: Object.fromEntries(
      mails.map(({ id, place, invite, text, gist }) => [
        id,
        { place, invite, text, gist },
      ]),
    ),
  };
};

export function read({ children, state }, seen) {
  const { list, rules, mails } = written(children);
  const set = { ...NOTHING, ...state?.set?.detail };
  const typed = state?.words?.units ?? {};
  const handed = state?.handover?.detail?.send ? state.handover.detail : null;
  const gone = new Map(
    handed
      ? [
          ...handed.send.map(({ mail }) => [mail, "send"]),
          ...["accept", "decline", "archive"].flatMap((how) =>
            handed[how].map((id) => [id, how]),
          ),
        ]
      : [],
  );

  // One fact the person can set: what shows, and what showed before the agent's edit.
  const choice = (authored, mine, was = authored) => {
    const now = mine?.over === authored ? mine.to : authored;
    return { now, was: mine ? mine.to : was };
  };
  const words = (id, authored, was = authored) => {
    const own = [set.texts[id], typed[id]?.detail]
      .filter(Boolean)
      .sort((a, b) => b.n - a.n)[0];
    if (!own) return { now: authored, was, own: false };
    if ((own.over ?? "") === (authored ?? ""))
      return { now: own.text, was: own.text, own: true };
    // A reply they wrote where there was none is theirs, whatever the agent drafts since.
    const now = !own.over
      ? own.text
      : own.text && authored
        ? joined(own.over, own.text, authored)
        : authored;
    return { now, was: own.text, own: true };
  };

  const shownRules = rules.map((rule) => {
    const was = seen ? (seen.rules[rule.id] ?? null) : rule.text;
    return { ...rule, authored: rule.text, ...words(rule.id, rule.text, was) };
  });
  const shownMails = mails.map((mail) => {
    const last = seen?.mails[mail.id] ?? mail;
    const place = choice(mail.place, set.places[mail.id], last.place);
    const invite = choice(mail.invite, set.invites[mail.id], last.invite);
    const text = words(mail.id, mail.text, last.text);
    // An invitation's answer goes with its reply, where it has one.
    const act = (mail.invite && invite.now) || (text.now ? "send" : "archive");
    // A yes is to exactly these words and this answer, so an edit since asks again.
    const yes = `${act}: ${text.now ?? ""}`;
    const own = set.places[mail.id];
    return {
      ...mail,
      authored: mail,
      place,
      invite,
      text,
      act,
      yes,
      ready: set.ready[mail.id] === yes,
      gone: gone.get(mail.id),
      moved: own?.over === mail.place && own.to !== mail.place ? own.over : null,
      reworded: mail.gist !== last.gist,
      changes: [
        place.now !== place.was && "place",
        invite.now !== invite.was && "invite",
        text.now !== text.was && "text",
      ].filter(Boolean),
    };
  });
  const inPlace = (key) =>
    shownMails.filter(({ place, gone }) => !gone && place.now === key);
  const groups = PLACES.map(([key, name]) => ({ key, name, mails: inPlace(key) }));
  return {
    list,
    set,
    rules: shownRules.filter(({ now }) => now !== null),
    mails: shownMails,
    groups,
    handed,
    gone: shownMails.filter(({ gone }) => gone),
    order: [
      ...groups.flatMap(({ mails }) => mails),
      ...shownMails.filter((m) => m.gone),
    ],
    ready: shownMails.filter(({ ready, gone }) => ready && !gone),
    changedRules: shownRules.filter(({ now, was }) => now !== was),
    changedMails: groups
      .flatMap(({ mails }) => mails)
      .filter(({ changes }) => changes.length),
    last: Math.max(
      0,
      ...Object.values(set.texts).map(({ n }) => n),
      ...Object.values(typed).map(({ detail }) => detail?.n ?? 0),
    ),
  };
}
