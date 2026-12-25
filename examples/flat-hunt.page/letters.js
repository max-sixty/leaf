/* What each letting agent still has to be told.
 *
 * A handover carries `standing`: for every place an agent has been written to about, the
 * time the pair said they'd come, if any, and the questions already put. What the pair
 * want now is compared with that, so the next handover holds only what is new, moved or
 * called off, in one letter an agent. `compose` writes a letter from those changes.
 *
 * The pair can put a letter in their own words. Their version is kept with the letter it
 * was made from, so when Saturday changes under it, the change is merged into their words
 * (`merged`) rather than lost or left saying an old time. */
import { clock, dayName, FACTS, inWords, listed, longDate, money } from "./hunt.js";
import { diff3Merge } from "./vendor/node-diff3.js";

const FEE_LAW =
  "https://www.mass.gov/info-details/frequently-asked-questions-about-residential-rental-brokers-fees";
export { FEE_LAW };

/* A time however it's typed: "1:40 pm", "1.40", "1:40pm" or "2 pm". Without am or pm, an
 * hour before eight is the afternoon, as nobody shows an apartment at six in the morning. */
const TIME = /\b(\d{1,2})(?:[:.](\d\d)(?:\s?([ap])\.?m\b\.?)?|\s?([ap])\.?m\b\.?)/gi;
const minutesIn = ([, hour, minute = "0", early, alone]) => {
  const half = (early ?? alone)?.toLowerCase();
  const h = Number(hour) % 12;
  const late = half ? half === "p" : Number(hour) === 12 || Number(hour) < 8;
  return (h + (late ? 12 : 0)) * 60 + Number(minute);
};
/** The times a letter names, in minutes of the day. */
export const times = (text) => [...text.matchAll(TIME)].map(minutesIn);

/** The questions still open about a place that its agent has already been asked. */
export const askedBefore = ({ place, asks }, told) => {
  const before = new Set([
    ...(place.answer ? [] : (place.asked?.about ?? [])),
    ...(told?.[place.id]?.asks ?? []),
  ]);
  return asks.filter((key) => before.has(key));
};

/** The changes since the last handover, one entry a place, and what will stand once they
 *  are handed over. `stops` is the round, `asking` the places only asked about. */
export function changes(stops, asking, homes, told) {
  const about = [];
  const standing = { ...told };
  const visit = (home, stop) => {
    const { id } = home;
    const was = told[id];
    const before = askedBefore(home, told);
    const asks = home.asks.filter((key) => !before.includes(key));
    const upfrontOver =
      home.upfrontOver > 0 && !before.includes("upfront") && !asks.includes("upfront");
    const fee = home.asksFee && !was?.fee;
    // A few minutes don't matter to somebody holding a door open for an hour.
    const moved =
      stop && was?.at != null && Math.abs(was.at - stop.at) >= (stop.open ? 15 : 1);
    const at = stop && (was?.at == null || moved) ? stop.at : (was?.at ?? null);
    const what = stop
      ? was?.at == null
        ? "see"
        : moved
          ? "move"
          : "more"
      : was
        ? "more"
        : "ask";
    const allAsks = upfrontOver ? [...asks, "upfront"] : asks;
    if (what !== "more" || allAsks.length || fee)
      about.push({
        home,
        what,
        stop,
        was: was?.at ?? null,
        again: Boolean(was?.off),
        asks: allAsks,
        waiting: was ? [] : before,
        fee,
      });
    standing[id] = {
      at: stop ? at : null,
      asks: [...new Set([...(was?.asks ?? []), ...before, ...allAsks])],
      fee: Boolean(was?.fee || fee),
    };
  };
  const cancel = (home) => {
    about.push({
      home,
      what: "cancel",
      asks: [],
      waiting: [],
      was: told[home.id].at,
      still: asking.includes(home),
    });
    standing[home.id] = { ...told[home.id], at: null, off: true };
  };
  const coming = new Set(stops.map(({ home }) => home.id));
  for (const stop of stops) visit(stop.home, stop);
  for (const home of homes)
    if (told[home.id]?.at != null && !coming.has(home.id)) {
      if (!home.gone) cancel(home);
      else standing[home.id] = { ...told[home.id], at: null };
    }
  for (const home of asking) if (told[home.id]?.at == null) visit(home, null);
  // What an agent who hears of a change to one visit can still count on.
  const stays = stops.filter(
    ({ home }) => told[home.id]?.at != null && !about.some((one) => one.home === home),
  );
  return { about, standing, stays };
}

const what = ({ place }) =>
  `${["", "one", "two", "three"][place.beds] ?? place.beds}-bedroom on ${place.street} (${place.block}) at ${money(place.rent)}`;

const question = (key, home) => {
  const { facts, place } = home;
  if (key === "upfront" && home.upfrontOver > 0)
    return `The advert asks for ${facts.upfront.quote.toLowerCase()} (${money(home.upfront)}). Would the owner take two months up front (${money(place.rent * 2)}) instead?`;
  if (key === "heat" && facts.heat?.guess && facts.heat.value === "heatpump")
    return `The advert says "${facts.heat.quote.toLowerCase()}". Is that a heat pump / mini-splits, or electric baseboard?`;
  if (key === "rooms" && facts.rooms?.value === "interior")
    return `The advert says "${facts.rooms.quote.toLowerCase()}". Does that shut out sound for early calls, and fit a desk?`;
  if (key === "rooms" && facts.rooms?.value === "small")
    return `The advert says "${facts.rooms.quote.toLowerCase()}". Does the second bedroom have a solid door and fit a desk?`;
  return facts[key]?.guess
    ? `The advert says "${facts[key].quote.toLowerCase()}". ${FACTS[key].ask}`
    : FACTS[key].ask;
};

/** One letter to one agent, saying everything in `about`. `known` is true where they have
 *  been written to before. */
export function compose(about, hunt, known, stays = []) {
  const agent = about[0].home.place.agent.name.split(" ")[0];
  const day = `${dayName(hunt.viewing)}, ${longDate(hunt.viewing)}`;
  const say = [];
  const of = (kind) => about.filter((one) => one.what === kind);
  const streets = (list) => listed(list.map(({ home }) => home.place.street));
  const off = of("cancel");
  const without = off.filter(({ home }) => home.struck);
  const plain = off.filter(({ home, still }) => !home.struck && !still);
  const still = off.filter((one) => one.still && !one.home.struck);
  if (without.length)
    say.push(
      `We've decided against ${streets(without)}, so we won't be coming on ${day}. Thank you for offering to show it.`,
    );
  if (plain.length)
    say.push(
      `We won't be coming to see ${streets(plain)} on ${day} after all. Sorry for the change.`,
    );
  if (still.length)
    say.push(
      `We can't come to see ${streets(still)} on ${day} after all. We're still interested, and would be glad of your answers to our questions.`,
    );
  for (const { home, stop, was } of of("move"))
    say.push(
      stop.open
        ? `We'll now come to ${home.place.street} on ${day} at about ${clock(stop.at)}, not ${clock(was)}.`
        : `Could we change the time for ${home.place.street} on ${day}? We asked for ${clock(was)}, and ${clock(stop.at)} would now suit us better. If that doesn't work, tell us what does.`,
    );
  of("see").forEach(({ home, stop, again }, i) => {
    const at = clock(stop.at);
    if (again)
      say.push(
        stop.open
          ? `It turns out we can come to ${home.place.street} on ${day} after all, at about ${at}, while you have it open.`
          : `It turns out we could come to ${home.place.street} on ${day} after all. Would ${at} work?`,
      );
    else if (stop.open)
      say.push(
        `We'll ${i ? "also " : ""}come to see the ${what(home)} on ${day}, at about ${at}, while you have it open.`,
      );
    else
      say.push(
        i
          ? `Could we also see the ${what(home)} the same day, at ${at}?`
          : `Could we see the ${what(home)} on ${day}, at ${at}? If that doesn't suit, tell us what does.`,
      );
  });
  const kept = stays.filter(
    ({ home }) => home.place.agent.name === about[0].home.place.agent.name,
  );
  if (kept.length && (off.length || of("move").length))
    say.push(
      `We're still coming to ${listed(kept.map(({ home }) => `${home.place.street} at ${clock(home.toldAt)}`))}.`,
    );
  of("ask").forEach(({ home, asks, waiting }, i) =>
    say.push(
      `We're ${i || of("see").length ? "also " : ""}interested in the ${what(home)}.${asks.length || waiting.length ? "" : " When could we see it?"}`,
    ),
  );
  const asking = about.filter(({ asks }) => asks.length);
  for (const { home, asks } of asking)
    say.push(
      `${about.length > 1 || of("more").length ? `About ${home.place.street}` : asks.length === 1 ? "One question first" : "A few questions first"}:\n${asks.map((key) => `- ${question(key, home)}`).join("\n")}`,
    );
  for (const { home, waiting } of about)
    if (waiting.length)
      say.push(
        `We asked on ${dayName(home.place.asked.on)} about ${listed(waiting.map((key) => FACTS[key].topic))} at ${home.place.street}, and would still like to know.`,
      );
  const fees = about.filter(({ fee }) => fee);
  if (fees.length)
    say.push(
      `The advert for ${streets(fees)} asks us for a broker's fee. We haven't hired a broker, and in Massachusetts the person who hired the broker pays:\n${FEE_LAW}\nPlease confirm that there's no fee for us.`,
    );
  if (!known && about.some(({ what }) => what === "see" || what === "ask"))
    say.push(
      `There are two of us, both working, with one cat, and we'd like to move in on ${longDate(hunt.keys)}.`,
    );
  return `Hello ${agent},\n\n${say.join("\n\n")}\n\nThank you,\n${listed(hunt.people.map(({ name }) => name))}`;
}

/** What a letter does, in a few words, for the log and the list of letters. */
export const summary = ({ home, what, stop, was, asks, still }) => {
  const { street } = home.place;
  return {
    see: () => `see ${street} at ${clock(stop.at)}`,
    move: () => `move ${street} from ${clock(was)} to ${clock(stop.at)}`,
    cancel: () =>
      `call off ${street} at ${clock(was)}${still && !home.struck ? ", still interested" : ""}`,
    ask: () => `ask about ${street}`,
    more: () =>
      `ask ${asks.length ? `${inWords(asks.length)} more ${asks.length === 1 ? "thing" : "things"}` : "about the fee"} at ${street}`,
  }[what]();
};

/* The new time for each old one, where a letter has changed its times and nothing else
 * says which is which. */
const retiming = (basis, written) => {
  const [old, now] = [times(basis), times(written)];
  return new Map(old.length === now.length ? old.map((time, i) => [time, now[i]]) : []);
};
const retimed = (text, next) =>
  text.replace(TIME, (...match) => {
    const now = next.get(minutesIn(match));
    return now === undefined || now === minutesIn(match) ? match[0] : clock(now);
  });
// A line the letter has gained, such as a new question, beside one the pair reworded.
const added = (from, to) => {
  const bare = (line) => line.replace(TIME, "");
  const had = new Set(from.map(bare));
  return to.filter((line) => !had.has(bare(line)));
};
/** The pair's words, made from the letter `basis`, carried over to the letter `written`:
 *  each keeps its own changes, and an old time, however typed, becomes the new one. */
export function merged(text, basis, written) {
  if (basis === written) return text;
  const next = retiming(basis, written);
  return diff3Merge(
    retimed(text, next).split("\n"),
    retimed(basis, next).split("\n"),
    written.split("\n"),
  )
    .flatMap(
      ({ ok, conflict }) => ok ?? [...conflict.a, ...added(conflict.o, conflict.b)],
    )
    .join("\n");
}

/** What a reworded letter gets wrong about the day: the old times it still names, and
 *  the times of the visits in `about` that it leaves out. */
export function wrongTimes(text, basis, written, about) {
  const now = new Set(times(written));
  const old = new Set(times(basis).filter((time) => !now.has(time)));
  const said = times(text);
  return {
    stale: said.filter((time) => old.has(time)).map(clock),
    missing: about
      .filter(
        ({ what, stop }) =>
          (what === "see" || what === "move") && !said.includes(stop.at),
      )
      .map(({ stop }) => clock(stop.at)),
  };
}
