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

const NOTHING = { places: {}, invites: {}, texts: {}, ready: {}, offers: {} };
export const isMail = (node) => typeof node !== "string" && node.tag === "article";
export const classed = (node, name) =>
  elementChildren(node.children).find(({ attrs }) =>
    (attrs.class ?? "").split(" ").includes(name),
  );

/** The mails and rules as the agent wrote them. */
const written = (children) => {
  const nodes = elementChildren(children);
  const list = nodes.find(({ attrs }) => attrs.id === "likes");
  // A sentence the agent would add after something the person did, with what it changes.
  const offers = nodes
    .filter(({ attrs }) => attrs.class === "offer")
    .map(({ attrs, children: parts }) => {
      const [says, would] = ["p", "ul"].map((tag) =>
        elementChildren(parts).find((part) => part.tag === tag),
      );
      return {
        id: attrs.id,
        from: (attrs["data-from"] ?? "").split(" ").filter(Boolean),
        instead: attrs["data-instead"],
        text: says ? line(says) : "",
        would: elementChildren(would?.children).map((item) => ({
          id: item.attrs["data-mail"],
          place: item.attrs["data-place"],
          text: draftText(classed(item, "draft")),
        })),
      };
    });
  return {
    list,
    offers,
    rules: elementChildren(list?.children).map((node, index) => ({
      id: node.attrs.id ?? `like-${index + 1}`,
      node,
      text: line(node),
    })),
    mails: nodes.filter(isMail).map((node) => {
      const { id, ...attrs } = node.attrs;
      const title = elementChildren(node.children).find(({ tag }) => /^h\d$/.test(tag));
      const gist = classed(node, "gist");
      const warning = classed(node, "heads-up");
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
        // What the agent says against where the person put it, and where that holds.
        warning: warning && { at: warning.attrs["data-at"], text: line(warning) },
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
  const { list, offers, rules, mails } = written(children);
  const set = { ...NOTHING, ...state?.set?.detail };
  const typed = state?.words?.units ?? {};
  const moves = state?.move?.units ?? {};
  const latest = (...acts) => acts.filter(Boolean).sort((a, b) => b.n - a.n)[0];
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
    const own = latest(set.texts[id], typed[id]?.detail);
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

  const added = offers.filter(
    ({ id }) => set.offers[id] && !rules.some((r) => r.id === id),
  );
  const because = new Map(
    added.flatMap(({ id, from, would }) =>
      [...from, ...would.map((mail) => mail.id)].map((mail) => [mail, id]),
    ),
  );
  const shownRules = rules.map((rule) => {
    // A sentence they added is theirs before the agent writes it into the list.
    const was = seen ? (seen.rules[rule.id] ?? set.offers[rule.id] ?? null) : rule.text;
    return { ...rule, authored: rule.text, ...words(rule.id, rule.text, was) };
  });
  const shownMails = mails.map((mail) => {
    const last = seen?.mails[mail.id] ?? mail;
    const moved = moves[mail.id]?.detail;
    const put = latest(set.places[mail.id], moved);
    const place = choice(mail.place, put, last.place);
    const invite = choice(mail.invite, set.invites[mail.id], last.invite);
    const text = words(mail.id, mail.text, last.text);
    // An invitation's answer goes with its reply, where it has one.
    const act = (mail.invite && invite.now) || (text.now ? "send" : "archive");
    // A yes is to exactly these words and this answer, so an edit since asks again.
    const yes = `${act}: ${text.now ?? ""}`;
    return {
      ...mail,
      authored: mail,
      place,
      invite,
      text,
      act,
      yes,
      // Whether the agent has done what there was to do, so a yes is all it needs.
      settled: act !== "archive" || place.now === "archive",
      ready: set.ready[mail.id] === yes,
      gone: gone.get(mail.id),
      rule: because.get(mail.id) ?? mail.rule,
      typed: Boolean(typed[mail.id]),
      moved:
        put && put === moved && put.over === mail.place && put.to !== put.from
          ? put.from
          : null,
      // A line that came after the move already says why the mail stands there.
      explained: (because.get(mail.id) ?? mail.rule ?? "") !== (moved?.because ?? ""),
      warning:
        mail.warning?.at === place.now && set.ready[mail.id] !== yes
          ? mail.warning.text
          : null,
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
    rules: [
      ...shownRules.filter(
        ({ id, now }) => now !== null && !added.some(({ instead }) => instead === id),
      ),
      ...added.map((offer) => ({ ...offer, now: offer.text, authored: offer.text })),
    ],
    offers: offers.filter(
      ({ id }) => !(id in set.offers) && !rules.some((r) => r.id === id),
    ),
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
      ...[...Object.values(set.texts), ...Object.values(set.places)].map(({ n }) => n),
      ...[...Object.values(typed), ...Object.values(moves)].map(
        ({ detail }) => detail?.n ?? 0,
      ),
    ),
  };
}
