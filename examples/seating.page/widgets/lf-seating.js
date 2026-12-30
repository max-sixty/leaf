/* lf-seating: the room, everybody in it, and what each of them asked for. The person
 * picks somebody up, sees where they would be glad and why, and puts them down; says or
 * strikes out a rule; and hands over what comes of it. plan.js reckons, reading.js lays
 * what the person did over the data, room.js and side.js draw.
 *
 * Every hand-made change is one `arrange` that holds the whole arrangement, so Undo takes
 * back one change and an older one can't come back in part. */
import {
  Atom,
  UiAtom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  defineWidget,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  RecordAction,
  UndoAction,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { ComposeThread, readThreads } from "/runtime/threads.js";
import { focusDestination } from "/runtime/widget-api.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { cancelRender, nextFrame } from "/runtime/lib/frame-pass.js";
import { hold } from "/runtime/lib/widget-events.js";
import {
  ROOM,
  SHOWS,
  METRE,
  better,
  breaks,
  clashes,
  difference,
  issues,
  leaving,
  list,
  makeRoom,
  offers,
  putDown,
  setOut,
  tableName,
  capital,
} from "../plan.js";
import {
  already,
  matching,
  moveWords,
  readingOf,
  ruleWords,
  subjects,
} from "../reading.js";
import { afterNotWith, understand } from "../say.js";
import { room } from "../room.js";
import { bar, handBar, side } from "../side.js";
import { paper } from "../sheets.js";

const { document, DOMPoint, matchMedia, navigator, window } = globalThis;
const Str = Schema.String;
const Picked = Schema.Struct({
  guest: Schema.optional(Str),
  table: Schema.optional(Str),
});
const Carry = Schema.Struct({
  who: Schema.Array(Str),
  hand: Schema.Boolean,
  over: Schema.NullOr(Str),
});
const Standing = Schema.Struct({ table: Str, x: Schema.Number, y: Schema.Number });
export const Msg = UiSchema.TaggedEnum({
  Sized: { narrow: Schema.Boolean },
  Viewed: { view: Str },
  Picked: { guest: Schema.optional(Str), table: Schema.optional(Str) },
  Seen: { guest: Str, rule: Str },
  Closed: {},
  Lifted: { guest: Str, alone: Schema.Boolean, hand: Schema.Boolean },
  Over: { chair: Schema.NullOr(Str) },
  Dropped: {},
  LetGo: {},
  Put: { who: Schema.Array(Str), chair: Str },
  Unseated: { who: Schema.Array(Str) },
  Took: { trade: Schema.Number },
  Eyed: { trade: Schema.NullOr(Schema.Number) },
  EyedMove: { id: Schema.NullOr(Str) },
  Commented: { item: Str },
  Dragged: { table: Str, x: Schema.Number, y: Schema.Number },
  Stood: {},
  Nudged: { table: Str, x: Schema.Number, y: Schema.Number },
  Turned: { table: Str },
  AddedTable: {},
  RemovedTable: { table: Str },
  Strode: { x: Schema.Number, y: Schema.Number },
  Entered: {},
  Grabbed: { alone: Schema.Boolean },
  Escaped: {},
  Finding: { value: Str },
  Found: { guest: Str },
  Saying: { value: Str },
  Meant: { word: Str, guest: Str },
  Ruled: {},
  Submitted: { field: Str },
  Opened: { rule: Schema.NullOr(Str) },
  Changed: { rule: Str, change: Schema.Record(Str, Schema.Unknown), did: Str },
  Corrected: { guest: Str, change: Schema.Record(Str, Schema.Unknown), did: Str },
  Naming: { guest: Str, value: Str },
  Brought: { guest: Str },
  TookBack: { verb: Str, unit: Schema.optional(Str) },
  Lettered: { letter: Str, text: Str },
  Sent: { paper: Str, text: Str, did: Str },
  Copied: { paper: Str, text: Str },
  Printed: {},
  Travelled: { id: Schema.Number, key: Str },
});

const Model = Schema.Struct({
  narrow: Schema.Boolean,
  picked: Schema.NullOr(Picked),
  near: Str,
  carry: Schema.NullOr(Carry),
  standing: Schema.NullOr(Standing),
  cursor: Schema.NullOr(Str),
  eyed: Schema.NullOr(Schema.Number),
  eyedMove: Schema.NullOr(Str),
  finding: Str,
  meant: Schema.Record(Str, Str),
  open: Schema.NullOr(Str),
  naming: Schema.Record(Str, Str),
  copied: Schema.NullOr(Str),
  // Where a link or a thread last asked to go, and whether it is there.
  shown: Schema.NullOr(Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Str) })),
  // The last change made here, which the line under the room takes back.
  last: Schema.NullOr(
    Schema.Struct({
      verb: Str,
      unit: Schema.optional(Str),
      did: Str,
      said: Schema.optional(Str),
    }),
  ),
});

const Spot = Html.ref("lf-seating/Spot", "button");
const Plan = Html.ref("lf-seating/Plan", "div");
const Near = Html.ref("lf-seating/Near", "div");
const Beside = Html.ref("lf-seating/Beside", "aside");

// ---- What the room shows just now ------------------------------------------------------

const readFor = (props) => readingOf(props.plan?.value ?? null, props.state);

// One answer each for what a press or a drag asks for over and over.
const once = (work) => {
  let last = null;
  return (...key) => {
    if (!last || key.some((part, n) => part !== last.key[n]))
      last = { key, value: work(...key) };
    return last.value;
  };
};
const offersFor = once((reading, who) =>
  offers(reading.out, reading.where, who.split(" ")),
);
const betterFor = once((reading, table) => better(reading.out, reading.where, [table]));
// What would mend one rule, or what is wrong for one guest.
const fixFor = once((reading, rule, guest) => {
  const wanted = reading.issues.filter((issue) =>
    rule ? issue.rule?.id === rule : issue.weight >= SHOWS && issue.who.includes(guest),
  );
  const tables = [
    ...new Set(
      wanted
        .flatMap(({ table, who }) => [table, ...who.map((id) => seated(reading, id))])
        .filter(Boolean),
    ),
  ];
  return tables.length
    ? better(reading.out, reading.where, tables.slice(0, 2), wanted)
    : [];
});
const roomFor = once((reading, who) =>
  makeRoom(reading.out, reading.where, who.split(" ")),
);
const issuesFor = once((reading, where) => issues(reading.out, where));
// What the words ask. Said in somebody's own card, "not with Colin" is about them.
const understood = once((reading, text, meant, about) => {
  const together = new Set(
    reading.out.rules.filter(({ kind }) => kind === "at").flatMap(({ who }) => who),
  );
  const read = (words) =>
    understand(words, reading.guests, reading.tables, meant, together);
  const guest = about && reading.byId.get(about);
  if (!guest) return read(text);
  const plain = read(text);
  if (plain && subjects(plain).includes(about)) return plain;
  return read(`${guest.name} ${afterNotWith(text)}`) ?? plain;
});

/** The room with a table held over another spot. */
const standingRoom = once((reading, table, x, y) => {
  const tables = reading.tables.map((one) =>
    one.id === table ? { ...one, x, y } : one,
  );
  const out = setOut({ guests: reading.guests, tables, rules: [...reading.out.rules] });
  return { ...reading, out, tables, issues: issues(out, reading.where) };
});

const partyAt = (reading, id) => {
  const { out, where } = reading;
  const table = where.get(id) ? out.chairs.get(where.get(id)).table : null;
  const party = out.parties.get(out.guests.get(id).party).filter((other) => {
    const chair = where.get(other);
    return chair ? out.chairs.get(chair).table === table : table === null;
  });
  // In the order they sit, so that they sit down in it again.
  return table
    ? party.sort(
        (a, b) => out.chairs.get(where.get(a)).at - out.chairs.get(where.get(b)).at,
      )
    : party;
};

/** What an issue says, or only that a private rule is in it, unless that rule is open. */
const masked = ({ says, rule }, open, words) =>
  rule?.private && rule.id !== open ? words : says;

const brokenWords = (issue, open) =>
  issue.rule?.private && issue.rule.id !== open
    ? issue.rule.must
      ? "Breaks a private rule that must hold"
      : "Against a private wish"
    : issue.rule?.must
      ? `Breaks a rule: ${issue.says}`
      : issue.says;

/** Why `who` would or wouldn't be glad of an offer, worst first. `open` is the rule they
 *  have opened, whose reason may be shown though it is private. */
export function whys(reading, who, offer, open = null) {
  if (!offer?.put) return [{ bad: true, says: offer?.why ?? "No room" }];
  const name = (id) => reading.byId.get(id).call;
  const said = offer.theirs
    .filter(({ weight }) => weight >= 4)
    .map((issue) => ({
      bad: issue.weight >= SHOWS,
      says: brokenWords(issue, open),
      hard: breaks(issue),
      quote:
        issue.rule && !issue.rule.private
          ? (issue.rule.says ?? issue.rule.quote)
          : null,
    }));
  // What they asked for and would have here, in their own words.
  const against = new Set(offer.theirs.map(({ rule }) => rule?.id));
  for (const rule of reading.out.rules)
    if (
      !rule.private &&
      !["at", "apart", "notbeside"].includes(rule.kind) &&
      !against.has(rule.id) &&
      rule.who?.some((id) => who.includes(id)) &&
      rule.who.every((id) => offer.put.where.get(id))
    )
      said.push({
        good: true,
        says: ruleWords(rule, name),
        quote: rule.says ?? rule.quote,
      });
  const known = offer.known.map(name);
  if (known.length)
    said.push({
      good: true,
      says: known.length > 4 ? `Knows ${known.length} there` : `Knows ${list(known)}`,
    });
  for (const issue of offer.upset.filter(({ weight }) => weight >= 2))
    said.push({
      bad: issue.weight >= SHOWS,
      says:
        issue.kind === "seat"
          ? `Leaves ${name(issue.who[0])} without a chair`
          : brokenWords(issue, open),
      hard: breaks(issue),
    });
  for (const issue of difference(reading.issues, issues(reading.out, offer.put.where))
    .mends.filter(({ kind }) => kind !== "seat")
    .slice(0, 2))
    said.push(
      issue.rule?.private && issue.rule.id !== open
        ? { good: true, says: "Settles a private rule" }
        : { good: true, says: issue.says, mends: true },
    );
  for (const { says, table } of leaving(reading.out, reading.where, who)
    .filter(({ rule }) => !rule?.private)
    .slice(0, 2))
    if (
      offer.put.where.get(who[0]) &&
      reading.out.chairs.get(offer.put.where.get(who[0])).table !== table
    )
      said.push({
        says: `Left behind: ${table ? says.replace(/ here$/, ` at ${tableName(reading.out.tables.get(table))}`) : says}`,
      });
  said.sort(
    (a, b) =>
      Number(Boolean(b.hard)) - Number(Boolean(a.hard)) ||
      Number(Boolean(b.bad)) - Number(Boolean(a.bad)) ||
      Number(Boolean(b.good)) - Number(Boolean(a.good)),
  );
  if (offer.put.moved.length)
    said.push({
      says: `${list(offer.put.moved.map(name))} ${offer.put.moved.length > 1 ? "change" : "changes"} places`,
    });
  return said;
}
const toneOf = (offer) =>
  !offer.put || offer.glad < 0 || offer.worst >= SHOWS
    ? "bad"
    : offer.glad > 0 && offer.worst < 4
      ? "good"
      : "";

const SHORT = {
  party: "splits a family",
  talk: "a language apart",
  table: "no room there",
};
const rankOf = (offer) =>
  !offer.put || offer.hard ? 3 : ["good", "", "bad"].indexOf(toneOf(offer));

// The best chair at each table, and what the drawing says under it.
const tableOffers = once((reading, found, who, open) => {
  const tones = new Map();
  const words = new Map();
  const ids = who.split(" ");
  const home = new Set(
    ids
      .map((id) => reading.where.get(id))
      .filter(Boolean)
      .map((chair) => reading.out.chairs.get(chair).table),
  );
  for (const [id, offer] of found) tones.set(id, toneOf(offer));
  const best = [];
  for (const [table, chairs] of reading.out.idsAt) {
    const [first] = chairs
      .map((id) => ({ id, offer: found.get(id) }))
      .sort(
        (a, b) =>
          (toneOf(b.offer) === "good") - (toneOf(a.offer) === "good") ||
          a.offer.cost - b.offer.cost,
      );
    best.push({ table, ...first });
    const tone = toneOf(first.offer);
    const [issue] = first.offer.theirs ?? [];
    const upset = first.offer.upset?.find(({ weight }) => weight >= SHOWS);
    const known = first.offer.known?.length ?? 0;
    const text = !first.offer.put
      ? first.offer.why
      : issue && issue.weight >= 4 && tone === "bad"
        ? masked(issue, open, "a private rule")
        : upset
          ? upset.kind === "seat"
            ? `puts ${reading.byId.get(upset.who[0]).call} out`
            : masked(upset, open, "a private rule")
          : known
            ? `knows ${known > 2 ? known : list(first.offer.known.map((id) => reading.byId.get(id).call))}`
            : issue?.weight >= 4
              ? masked(issue, open, "")
              : "";
    tones.set(table, tone);
    // Whoever is in hand needs no name under fourteen tables, and what takes a sentence
    // is said at the hand.
    const call = (id) => reading.byId.get(id).call;
    const whole = [
      list(ids.map(call)),
      ...(ids.length === 1 ? [call(ids[0])] : []),
    ].find(
      (names) => text.startsWith(`${names} `) && !text.startsWith(`${names} and `),
    );
    const short = whole
      ? text
          .slice(whole.length + 1)
          .replace(/^(is|are) /, "")
          .replace(/ here$/, "")
      : text.length <= 30
        ? text
        : (first.offer.put && SHORT[(tone === "bad" && issue?.kind) || upset?.kind]) ||
          (tone === "bad" ? "breaks a rule" : "");
    words.set(table, {
      text: home.has(table) || short.length > 30 ? "" : short,
      good: tone === "good",
      tone,
    });
  }
  // What holds at most tables says nothing about any of them: the hand says it.
  const same = Map.groupBy([...words.values()], ({ text }) => text);
  for (const some of same.values())
    if (some.length > 5) for (const one of some) if (!one.tone) one.text = "";
  return {
    tones,
    words,
    best: best.sort(
      (a, b) => rankOf(a.offer) - rankOf(b.offer) || a.offer.cost - b.offer.cost,
    ),
  };
});

/** Everything the views draw from. */
function sceneOf(reading, model, talked = null, threads = []) {
  const live = model.standing
    ? standingRoom(reading, model.standing.table, model.standing.x, model.standing.y)
    : reading;
  const { carry, picked } = model;
  const found = carry ? offersFor(live, carry.who.join(" ")) : null;
  const best = found ? tableOffers(live, found, carry.who.join(" "), model.open) : null;
  const over = carry?.over && carry.over !== "door" ? found.get(carry.over) : null;
  const where = over?.put?.where ?? live.where;
  const loose =
    picked?.guest &&
    !carry &&
    live.out.guests.has(picked.guest) &&
    !live.where.get(picked.guest);
  const open = live.rules.find(({ id, struck }) => id === model.open && !struck)?.id;
  const ways =
    carry || model.standing
      ? []
      : loose
        ? roomFor(live, partyAt(live, picked.guest).join(" "))
        : picked?.table && live.out.tables.has(picked.table)
          ? betterFor(live, picked.table)
          : open || (picked?.guest && live.out.guests.has(picked.guest))
            ? fixFor(live, open ?? null, picked?.guest ?? null)
            : [];
  const trades = ways.map((trade, n) => ({
    ...trade,
    n,
    on: model.eyed === n,
    moves: [...trade.put.where]
      .filter(([id, chair]) => live.where.get(id) !== chair)
      .map(([id, chair]) => [
        live.out.chairs.get(live.where.get(id)) ?? {
          table: "door",
          x: 60,
          y: 740,
        },
        live.out.chairs.get(chair),
      ]),
  }));
  const guest =
    picked?.guest && live.out.guests.has(picked.guest) ? picked.guest : null;
  const moved = (live.value.moved ?? []).filter(
    ({ from, to, who }) =>
      live.out.tables.has(from) &&
      live.out.tables.has(to) &&
      who.some((id) => live.where.get(id)?.startsWith(`${to}.`)),
  );
  return {
    reading: live,
    out: live.out,
    people: live.guests,
    where,
    issues: over ? issuesFor(live, where) : live.issues,
    carry,
    offer: over,
    open: model.open,
    talked,
    threads,
    moved,
    eyedMove: model.eyedMove,
    best: best?.best ?? null,
    tones: best?.tones ?? null,
    words: best?.words ?? null,
    trades,
    picked: guest
      ? { guest, party: partyAt(live, guest) }
      : picked?.table && live.out.tables.has(picked.table)
        ? { table: picked.table }
        : picked?.guest && live.byId.get(picked.guest)?.gone
          ? { gone: picked.guest }
          : null,
    cursor:
      model.cursor ??
      live.issues.find(({ table }) => table)?.who[0] ??
      live.guests[0]?.id,
  };
}

// ---- The hand on the room --------------------------------------------------------------

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/* A press on a guest picks them; a drag lifts them with whoever came with them, or alone
 * with Shift. Those in hand hang a little behind the pointer and swing (`--x`, `--y`,
 * `--swing`, which the view never writes). A table drags by its cloth. */
const Hand = Mount.makeStream("lf-seating/Hand", {}, (svg) =>
  listenEvents((send, signal) => {
    const host = svg.closest("lf-seating");
    const on = (type, act, node = svg, options = {}) =>
      node.addEventListener(type, act, { signal, ...options });
    let press = null;
    let spring = null;
    let frame = 0;
    let hovered = null;
    const spot = (event) => {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
        svg.getScreenCTM().inverse(),
      );
      return { x: point.x, y: point.y };
    };
    const chairAt = (event) => {
      const { x, y } = spot(event);
      const direct = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest?.("lf-seating [data-guest], lf-seating [data-chair]");
      let best = null;
      let least = 42;
      for (const node of svg.querySelectorAll("[data-chair]")) {
        const [, cx, cy] = node.style.transform
          .match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/)
          .map(Number);
        const off = Math.hypot(cx - x, cy - y);
        if (off < least) [least, best] = [off, node.dataset.chair];
      }
      // On the cloth, or between two chairs, the whole table is meant.
      const table = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((node) => svg.contains(node) && node.closest("[data-table]"))
        ?.closest("[data-table]")?.dataset.table;
      if (least > 19 && (table || best)) return `@${table ?? best.split(".")[0]}`;
      if (best) return best;
      if (direct?.dataset.chair) return direct.dataset.chair;
      return x < 220 && y > 590 ? "door" : null;
    };
    // The words hang to the right and below, and to the other side near an edge.
    const place = () => {
      host.style.setProperty("--x", `${spring.x}px`);
      host.style.setProperty("--y", `${spring.y}px`);
      host.style.setProperty(
        "--dx",
        spring.x > window.innerWidth - 360 ? "calc(-100% - 26px)" : "26px",
      );
      host.style.setProperty(
        "--dy",
        spring.y > window.innerHeight - 220 ? "calc(-100% - 22px)" : "24px",
      );
    };
    const swing = () => {
      const { x, y, tx, ty, v } = spring;
      spring.x += (tx - x) * 0.34;
      spring.y += (ty - y) * 0.34;
      spring.v = v * 0.86 + (tx - x) * 0.05;
      place();
      host.style.setProperty("--swing", `${Math.max(-16, Math.min(16, spring.v))}deg`);
      frame =
        Math.abs(tx - x) + Math.abs(ty - y) + Math.abs(v) > 0.2 ? nextFrame(swing) : 0;
    };
    const follow = (event) => {
      if (!spring || still()) {
        spring = {
          x: event.clientX,
          y: event.clientY,
          tx: event.clientX,
          ty: event.clientY,
          v: 0,
        };
        place();
        return;
      }
      spring.tx = event.clientX;
      spring.ty = event.clientY;
      if (!frame) frame = nextFrame(swing);
    };
    const end = () => {
      press?.release?.();
      press = null;
      spring = null;
      cancelRender(frame);
      frame = 0;
    };
    on("selectstart", (event) => event.preventDefault());
    on("pointerdown", (event) => {
      if (event.button !== 0) return;
      const guest = event.target.closest("[data-guest]")?.dataset.guest;
      const table = event.target.closest("[data-table]")?.dataset.table;
      press = {
        x: event.clientX,
        y: event.clientY,
        guest,
        table,
        chair: chairAt(event),
        touch: event.pointerType === "touch",
        from: spot(event),
        moved: false,
        carrying: svg.classList.contains("carrying"),
      };
    });
    on("pointermove", (event) => {
      if (!press) {
        // Somebody picked up by a press is shown at whatever chair the pointer is on.
        if (svg.classList.contains("carrying") && event.pointerType !== "touch") {
          const chair = chairAt(event);
          follow(event);
          if (chair !== hovered) send(Msg.Over({ chair }));
          hovered = chair;
        }
        return;
      }
      if (press.touch || press.carrying) return;
      if (!press.moved) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) return;
        if (!press.guest && !press.table) return;
        press.moved = true;
        svg.setPointerCapture(event.pointerId);
        press.release = hold(svg);
        if (press.guest) {
          follow(event);
          send(Msg.Lifted({ guest: press.guest, alone: event.shiftKey, hand: true }));
        } else {
          const [, x, y] = svg
            .querySelector(`[data-table="${press.table}"]`)
            .style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/)
            .map(Number);
          press.table = { id: press.table, x, y };
        }
      }
      if (press.guest) {
        follow(event);
        const chair = chairAt(event);
        if (chair !== press.over) send(Msg.Over({ chair }));
        press.over = chair;
      } else {
        const { x, y } = spot(event);
        send(
          Msg.Dragged({
            table: press.table.id,
            x: press.table.x + x - press.from.x,
            y: press.table.y + y - press.from.y,
          }),
        );
      }
    });
    on("pointerup", () => {
      if (!press) return;
      const { moved, guest, table, chair, carrying } = press;
      if (moved) send(guest ? Msg.Dropped() : Msg.Stood());
      else if (carrying) {
        if (chair) {
          send(Msg.Over({ chair }));
          send(Msg.Dropped());
        }
      } else if (guest) send(Msg.Picked({ guest }));
      else if (table) send(Msg.Picked({ table }));
      else if (chair && chair !== "door")
        send(Msg.Picked({ table: chair.replace("@", "").split(".")[0] }));
      else send(Msg.Closed());
      end();
    });
    on("pointerleave", () => {
      if (press) return;
      hovered = null;
      spring = null;
      cancelRender(frame);
      frame = 0;
      host.style.setProperty("--x", "-900px");
    });
    on("pointercancel", () => {
      if (press?.moved) send(Msg.LetGo());
      end();
    });
    on(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || !press?.moved) return;
        send(Msg.LetGo());
        end();
      },
      window,
      { capture: true },
    );
    return end;
  }),
);

/* On a phone the room is a map: a press takes the nearest table. */
const Map_ = Mount.makeStream("lf-seating/Map", {}, (svg) =>
  listenEvents((send, signal) => {
    svg.addEventListener(
      "click",
      (event) => {
        const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(
          svg.getScreenCTM().inverse(),
        );
        let best = null;
        let least = Infinity;
        for (const node of svg.querySelectorAll("[data-table]")) {
          const [, cx, cy] = node.style.transform
            .match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/)
            .map(Number);
          const off = Math.hypot(cx - x, cy - y);
          if (off < least) [least, best] = [off, node.dataset.table];
        }
        if (best) send(Msg.Picked({ table: best }));
      },
      { signal },
    );
  }),
);

/* Enter in the two fields of one line. */
const Enter = Mount.makeStream(
  "lf-seating/Enter",
  { args: { field: Str } },
  (input, { field }) =>
    listenEvents((send, signal) => {
      input.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          send(Msg.Submitted({ field }));
        },
        { signal },
      );
    }),
);

/* Escape takes a field away with its card, and Firefox sends no `change` from a field taken
 * away. So the press first moves from the field to the card, where it goes on to close it. */
const Leave = Mount.makeStream("lf-seating/Leave", {}, (input) =>
  listenEvents((_send, signal) => {
    input.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !event.isComposing)
          focusDestination(input.closest("aside"), "press");
      },
      { signal },
    );
  }),
);

const NARROW = "(width < 78.125rem)";
const Width = Mount.makeStream("lf-seating/Width", {}, () =>
  listenEvents((send, signal) => {
    const query = matchMedia(NARROW);
    // Paper is narrower than the window. Drawing the page again for it, once the browser has
    // counted the sheets, loses whatever no longer fits on them.
    const paper = matchMedia("print");
    query.addEventListener(
      "change",
      () => {
        if (!paper.matches) send(Msg.Sized({ narrow: query.matches }));
      },
      { signal },
    );
  }),
);

const Top = Mount.make("lf-seating/Top", {}, (node) =>
  Effect.sync(() => {
    const aside = node.closest("aside");
    if (aside && scrollMoves(aside, { top: 0 }))
      aside.scrollTo({ top: 0, behavior: "instant" });
    return Component.noop;
  }),
);
const Copy = Command.make("lf-seating/Copy", { args: { text: Str } }, ({ text }) =>
  Effect.promise(() => navigator.clipboard.writeText(text).then(noop, noop)),
);

// Goes on as the press beside the field would.
const Again = Command.make("lf-seating/Again", { args: { guest: Str } }, ({ guest }) =>
  Effect.succeed(guest ? Msg.Found({ guest }) : Msg.Ruled()),
);
const Print = Command.make("lf-seating/Print", {}, () =>
  Effect.sync(() => {
    window.print();
    return Component.noop;
  }),
);

// ---- The widget ------------------------------------------------------------------------

const SEATING_KEPT = {
  view: Kept.atom({
    key: "view",
    schema: Schema.String,
    defaultValue: () => "room",
  }),
  sayings: Kept.atom({
    key: "sayings",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
  letters: Kept.atom({
    key: "letters",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
};

const keep = ($, name, value) => SEATING_KEPT[name].set($.props, value);
const record = (verb, detail) =>
  RecordAction.make({ verb, detail, summary: detail.did }).pipe(Command.asNoop);
const say = (words) => Announce.make({ words });
const focus = (id) => HtmlCommand.focus(Spot.at(id), noop, { preventScroll: true });

/** Focus on who or what is looked at, since the control pressed to open it may be gone. In a
 *  narrow window only the table up close can take it, so a guest without a chair leaves it
 *  to their card. */
const look = (reading, narrow, id) => {
  const drawn = narrow
    ? reading.out.tables.has(id) || seated(reading, id)
    : reading.out.tables.has(id) || reading.out.guests.has(id);
  return drawn
    ? focus(`${narrow ? "near" : "full"}:${id}`)
    : HtmlCommand.focus(Beside, noop, { preventScroll: true });
};

/** The room with somebody or some table looked at. */
const picking = (guest, table, near) => ({
  picked: guest ? { guest } : { table },
  open: null,
  near,
  cursor: guest ?? table,
  eyed: null,
});
const showRoom = ($) => ($.reads.view === "room" ? $ : $.run(keep($, "view", "room")));

/** Records the arrangement with `after` for who sits where, and `tables` where they changed. */
function arranged($, reading, after, did, tables = null) {
  const own = {};
  for (const id of reading.out.guests.keys()) {
    const [from, to] = [reading.value.seats[id] ?? "", after.get(id) ?? ""];
    if (from !== to) own[id] = to;
  }
  const standing = tables ?? reading.arranged?.tables;
  return $.evolve({ last: { verb: "arrange", did } })
    .run(
      record("arrange", {
        rev: reading.value.rev,
        seats: own,
        ...(standing && { tables: standing }),
        did,
      }),
    )
    .run(say(did));
}
/** The chair a spot stands for: itself, or for a whole table (`@t4`) the best one there. */
function chairMeant(reading, who, spot) {
  if (!spot?.startsWith("@")) return spot;
  const mark = who.join(" ");
  const { best } = tableOffers(reading, offersFor(reading, mark), mark, null);
  return best.find(({ table }) => table === spot.slice(1))?.id ?? null;
}
function seatThem($, who, chair, also = {}) {
  const reading = readFor($.props);
  const next = $.evolve({ carry: null, ...also });
  if (chair === "door") {
    const after = new Map(reading.where);
    for (const id of who) after.delete(id);
    return after.size === reading.where.size
      ? next
      : arranged(next, reading, after, moveWords(reading, after));
  }
  const put = putDown(reading.out, reading.where, who, chair);
  // A table too small keeps them in hand, with the reason still said.
  if (!put) return $.model.carry?.hand ? next : $;
  const did = moveWords(reading, put.where);
  const seated = did ? arranged(next, reading, put.where, did) : next;
  return $.model.narrow ? seated : seated.run(focus(`full:${who[0]}`));
}
const tablesWith = (reading, change) =>
  reading.tables.map((table) =>
    table.id === change.id ? { ...table, ...change } : table,
  );
// A table stands on the half metre, inside the walls.
const snapped = ({ x, y }) => ({
  x: Math.round(Math.min(ROOM.w - 60, Math.max(60, x)) / 5) * 5,
  y: Math.round(Math.min(ROOM.h - 70, Math.max(66, y)) / 5) * 5,
});

const seated = (reading, id) =>
  reading.where.get(id) && reading.out.chairs.get(reading.where.get(id)).table;

const stripWords = (text) =>
  (text ?? "")
    .replace(/<lf-[\s\S]*$/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

// The guests, tables, rules and letters somebody has a thread on, plus concise thread
// readings for the sidebar's open-exchange list.
const Talked = UiAtom.share(
  Atom.make((get) => {
    const all = readThreads(get).threads;
    const items = all
      .filter(({ anchor }) => anchor?.item)
      .map((thread) => {
        const msgs = (thread.msgs ?? []).filter((m) => !m.progress && !m.emoji);
        const userMsgs = msgs.filter((m) => m.author === "user");
        const agentMsgs = msgs.filter((m) => m.author === "agent");
        const latestUser = userMsgs.at(-1);
        const latestAgent = agentMsgs.at(-1);
        return {
          id: thread.id,
          item: thread.anchor.item,
          title: thread.title ?? "",
          resolved: Boolean(thread.resolved),
          waiting: thread.leading?.next_actor === "user",
          userText: stripWords(latestUser?.text ?? ""),
          agent: latestAgent?.agent ?? "",
          agentText: stripWords(latestAgent?.text ?? ""),
          count: msgs.length,
        };
      });
    return JSON.stringify(items);
  }),
  { name: "lf-seating/talked" },
);

// Words half typed belong to where they were typed: a guest's card, or the whole list.
const sayingOf = ({ picked }) => picked?.guest ?? "";
const said = ($, value) => {
  const saying = { ...$.reads.sayings, [sayingOf($.model)]: value };
  return $.run(keep($, "sayings", saying));
};

const Seating = Html.component({
  name: "lf-seating",
  props: Schema.Struct({
    ...widgetProps,
    plan: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    view: { provider: SEATING_KEPT.view, select: (_model, props) => props },
    sayings: { provider: SEATING_KEPT.sayings, select: (_model, props) => props },
    letters: { provider: SEATING_KEPT.letters, select: (_model, props) => props },
    talked: { provider: Talked },
    // A narrow window draws a guest or a table only once it is picked.
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: () => ({
    narrow: matchMedia(NARROW).matches,
    picked: null,
    near: "",
    carry: null,
    standing: null,
    cursor: null,
    eyed: null,
    eyedMove: null,
    finding: "",
    meant: {},
    open: null,
    naming: {},
    copied: null,
    shown: null,
    last: null,
  }),
  update: {
    Sized: ($, { narrow }) => $.evolve({ narrow, carry: null }),
    Viewed: ($, { view }) =>
      $.evolve({ carry: null, copied: null }).run(keep($, "view", view)),
    Picked: ($, { guest, table }) => {
      const reading = readFor($.props);
      const near = table ?? seated(reading, guest) ?? "";
      if ($.model.carry && !guest)
        return $.evolve({
          near,
          carry: {
            ...$.model.carry,
            over: chairMeant(reading, $.model.carry.who, `@${table}`),
          },
        });
      return showRoom($.evolve({ ...picking(guest, table, near), finding: "" })).run(
        look(reading, $.model.narrow, guest ?? table),
      );
    },
    Travelled: ($, { id, key }) => {
      const reading = readFor($.props);
      const [kind, who] = key.split(":");
      const [guest, table] =
        kind === "guest" && reading?.out.guests.has(who)
          ? [who]
          : kind === "table" && reading?.out.tables.has(who)
            ? [undefined, who]
            : [];
      if (!guest && !table) return $.evolve({ shown: () => ({ id, at: null }) });
      const near = table ?? seated(reading, guest) ?? "";
      return showRoom(
        $.evolve({
          ...picking(guest, table, near),
          shown: () => ({ id, at: key }),
        }),
      );
    },
    Seen: ($, { guest, rule }) => {
      const reading = readFor($.props);
      const near = seated(reading, guest) ?? "";
      return showRoom(
        $.evolve({
          picked: { guest },
          cursor: guest,
          near,
          open: rule,
        }),
      ).run(look(reading, $.model.narrow, guest));
    },
    Closed: ($) => $.evolve({ picked: null, eyed: null, open: null }),
    Lifted: ($, { guest, alone, hand }) => {
      const reading = readFor($.props);
      const who = alone ? [guest] : partyAt(reading, guest);
      const next = $.evolve({
        carry: { who, hand, over: null },
        cursor: guest,
        picked: { guest },
        eyed: null,
      }).run(say(`${list(who.map((id) => reading.byId.get(id).call))} in hand`));
      return $.model.narrow
        ? next.run(HtmlCommand.scrollIntoView(Plan, noop, { block: "start" }))
        : hand
          ? next
          : next.run(focus(`full:${guest}`));
    },
    Over: ($, { chair }) => {
      const { carry } = $.model;
      if (!carry) return $;
      const over = chairMeant(readFor($.props), carry.who, chair);
      return carry.over === over ? $ : $.evolve({ carry: { ...carry, over } });
    },
    Dropped: ($) => {
      const { carry } = $.model;
      if (!carry) return $;
      return carry.over
        ? seatThem($, carry.who, carry.over)
        : $.evolve({ carry: null });
    },
    LetGo: ($) => {
      const { picked, narrow } = $.model;
      const next = $.evolve({ carry: null, standing: null });
      return picked
        ? next.run(look(readFor($.props), narrow, picked.guest ?? picked.table))
        : next;
    },
    Put: ($, { who, chair }) => {
      const near = chair === "door" ? $.model.near : chair.split(".")[0];
      return seatThem($, who, chair, { near });
    },
    Unseated: ($, { who }) => seatThem($, who, "door"),
    Took: ($, { trade }) => {
      const reading = readFor($.props);
      const chosen = sceneOf(reading, $.model).trades[trade];
      if (!chosen) return $;
      const { picked, narrow } = $.model;
      const next = arranged(
        $.evolve({ eyed: null }),
        reading,
        chosen.put.where,
        moveWords(reading, chosen.put.where),
      );
      return picked
        ? next.run(look(reading, narrow, picked.guest ?? picked.table))
        : next;
    },
    Eyed: ($, { trade }) => ($.model.eyed === trade ? $ : $.evolve({ eyed: trade })),
    EyedMove: ($, { id }) => ($.model.eyedMove === id ? $ : $.evolve({ eyedMove: id })),
    Commented: ($, { item }) =>
      $.run(ComposeThread.make({ item }).pipe(Command.asNoop)),
    Dragged: ($, { table, x, y }) =>
      $.evolve({
        standing: { table, ...snapped({ x, y }) },
        picked: { table },
        cursor: table,
      }),
    Stood: ($) => {
      const { standing } = $.model;
      const reading = readFor($.props);
      const table = standing && reading.out.tables.get(standing.table);
      const next = $.evolve({ standing: null });
      if (!table || (table.x === standing.x && table.y === standing.y)) return next;
      return arranged(
        next,
        reading,
        reading.where,
        `Moved ${tableName(table)} ${(Math.hypot(standing.x - table.x, standing.y - table.y) / METRE).toFixed(1)} m`,
        tablesWith(reading, { id: table.id, x: standing.x, y: standing.y }),
      );
    },
    Nudged: ($, { table: id, x, y }) => {
      const reading = readFor($.props);
      const table = reading.out.tables.get(id);
      const to = snapped({ x: table.x + x, y: table.y + y });
      return arranged(
        $,
        reading,
        reading.where,
        `Moved ${tableName(table)} half a metre`,
        tablesWith(reading, { id, ...to }),
      );
    },
    Turned: ($, { table: id }) => {
      const reading = readFor($.props);
      const table = reading.out.tables.get(id);
      return arranged(
        $,
        reading,
        reading.where,
        table.long
          ? "Turned the long table a quarter"
          : `Turned ${tableName(table)} by one chair`,
        tablesWith(reading, { id, turn: (table.turn ?? 0) + 1 }),
      );
    },
    AddedTable: ($) => {
      const reading = readFor($.props);
      const number =
        Math.max(
          0,
          ...(reading.arranged?.tables ?? reading.value.tables).map(
            (table) => table.number ?? 0,
          ),
        ) + 1;
      const table = { id: `t${number}`, number, seats: 8 };
      let place = null;
      for (let y = 90; y <= ROOM.h - 70 && !place; y += 15)
        for (let x = 90; x <= ROOM.w - 70 && !place; x += 15)
          if (!(x < 250 && y > 540) && !clashes({ ...table, x, y }, reading.tables))
            place = { x, y };
      // Nowhere is clear: it stands on the dance floor until somebody moves something.
      const added = { ...table, ...(place ?? { x: 805, y: 378 }) };
      return arranged(
        $.evolve({ picked: { table: added.id }, near: added.id, cursor: added.id }),
        reading,
        reading.where,
        `Added table ${number}, a round of 8`,
        [...(reading.arranged?.tables ?? reading.value.tables), added],
      );
    },
    RemovedTable: ($, { table: id }) => {
      const reading = readFor($.props);
      const table = reading.out.tables.get(id);
      const after = new Map(
        [...reading.where].filter(
          ([, chair]) => reading.out.chairs.get(chair).table !== id,
        ),
      );
      return arranged(
        $.evolve({ picked: null, near: "long", cursor: null }),
        reading,
        after,
        `Took away ${tableName(table)}`,
        tablesWith(reading, { id, gone: true }),
      );
    },
    Strode: ($, { x, y }) => {
      const reading = readFor($.props);
      const { carry, narrow } = $.model;
      const scene = sceneOf(reading, $.model);
      const sat = new Map([...reading.where].map(([guest, chair]) => [chair, guest]));
      const spots = [...reading.out.chairs.values()].map((chair) => ({
        id: chair.id,
        x: chair.x,
        y: chair.y,
      }));
      if (!carry)
        for (const table of reading.tables)
          spots.push({ id: table.id, x: table.x, y: table.y });
      const from = carry
        ? (carry.over ?? reading.where.get(carry.who[0]))
        : (reading.where.get(scene.cursor) ?? scene.cursor);
      const here = spots.find(({ id }) => id === from) ?? { x: 60, y: 640 };
      let best = null;
      let least = Infinity;
      for (const spot of spots) {
        const [dx, dy] = [spot.x - here.x, spot.y - here.y];
        const along = dx * x + dy * y;
        if (along < 6) continue;
        const off = along + 2.4 * Math.abs(dx * y - dy * x);
        if (off < least) [least, best] = [off, spot];
      }
      if (!best) return $;
      const table = best.id.split(".")[0];
      if (carry) {
        const offer = offersFor(reading, carry.who.join(" ")).get(best.id);
        const [why] = whys(reading, carry.who, offer, $.model.open);
        return $.evolve({
          carry: { ...carry, hand: false, over: best.id },
          near: table,
        }).run(
          say(
            `${capital(tableName(reading.out.tables.get(table)))}${why ? `. ${why.says}` : ""}`,
          ),
        );
      }
      const id = sat.get(best.id) ?? best.id;
      return $.evolve({ cursor: id, near: table }).run(
        focus(`${narrow ? "near" : "full"}:${id}`),
      );
    },
    Entered: ($) => {
      const reading = readFor($.props);
      if ($.model.carry)
        return $.model.carry.over
          ? seatThem($, $.model.carry.who, $.model.carry.over)
          : $;
      const { cursor } = sceneOf(reading, $.model);
      if (reading.out.guests.has(cursor))
        return $.evolve({ picked: { guest: cursor }, eyed: null });
      return $.evolve({ picked: { table: cursor.split(".")[0] }, eyed: null });
    },
    Grabbed: ($, { alone }) => {
      const reading = readFor($.props);
      const { carry } = $.model;
      if (carry)
        return carry.over
          ? seatThem($, carry.who, carry.over)
          : $.evolve({ carry: null });
      const { cursor } = sceneOf(reading, $.model);
      if (!reading.out.guests.has(cursor))
        return $.evolve({ picked: { table: cursor.split(".")[0] } });
      const who = alone ? [cursor] : partyAt(reading, cursor);
      return $.evolve({
        carry: { who, hand: false, over: null },
        picked: { guest: cursor },
      }).run(
        Announce.make({
          words: `${list(who.map((id) => reading.byId.get(id).call))} in hand`,
          keys: true,
        }),
      );
    },
    Escaped: ($) =>
      $.evolve(
        $.model.carry ? { carry: null } : { picked: null, eyed: null, open: null },
      ),
    Finding: ($, { value }) => $.evolve({ finding: value }),
    Found: ($, { guest }) => {
      const reading = readFor($.props);
      const near = seated(reading, guest) ?? "";
      const next = showRoom(
        $.evolve({
          finding: "",
          picked: { guest },
          cursor: guest,
          near,
          carry: null,
        }),
      );
      return $.model.narrow
        ? next
            .run(
              HtmlCommand.scrollIntoView(near ? Near : Plan, noop, { block: "start" }),
            )
            .run(look(reading, true, guest))
        : next.run(focus(`full:${guest}`));
    },
    Submitted: ($, { field }) => {
      if (field === "say") return $.run(Again.make({ guest: "" }));
      const [first] = matching(readFor($.props), $.model.finding);
      return first ? $.run(Again.make({ guest: first.id })) : $;
    },
    Saying: ($, { value }) => said($, value),
    Meant: ($, { word, guest }) =>
      $.evolve({ meant: { ...$.model.meant, [word]: guest } }),
    Ruled: ($) => {
      const about = sayingOf($.model);
      const typed = ($.reads.sayings[about] ?? "").trim();
      if (!typed) return $;
      const text = about ? afterNotWith(typed) : typed;
      const reading = readFor($.props);
      const known = understood(reading, typed, $.model.meant, about);
      const { doubts, ...rule } = known ?? { kind: "note" };
      const same = known && already(reading, rule);
      if (same) return said($, "").evolve({ meant: {}, open: same.id });
      const name = (id) => reading.byId.get(id).name;
      const id = `own-${Object.keys($.props.state?.rule?.units ?? {}).filter((one) => one.startsWith("own-")).length + 1}`;
      const did = known
        ? `New rule: ${ruleWords(rule, name)}`
        : `New note${about ? ` about ${name(about)}` : ""}, not yet a rule: “${text}”`;
      return said($, "")
        .evolve({ meant: {}, open: null, last: { verb: "rule", unit: id, did } })
        .run(
          record("rule", {
            rule: id,
            ...rule,
            ...(!known && about && { who: [about] }),
            text,
            must: true,
            did,
          }),
        )
        .run(say(did));
    },
    Opened: ($, { rule }) => $.evolve({ open: $.model.open === rule ? null : rule }),
    Changed: ($, { rule, change, did }) => {
      const before = $.props.state?.rule?.units?.[rule]?.detail ?? {};
      const { private: closed } = readFor($.props).rules.find(({ id }) => id === rule);
      return $.evolve({
        last: {
          verb: "rule",
          unit: rule,
          did: closed ? "Changed a private rule" : did,
          said: did,
        },
      })
        .run(record("rule", { ...before, rule, ...change, did }))
        .run(say(did));
    },
    Naming: ($, { guest, value }) =>
      $.evolve({ naming: { ...$.model.naming, [guest]: value } }),
    Corrected: ($, { guest, change, did }) => {
      const before = $.props.state?.correct?.units?.[guest]?.detail ?? {};
      return $.evolve({ last: { verb: "correct", unit: guest, did } })
        .run(record("correct", { ...before, guest, ...change, did }))
        .run(say(did));
    },
    Brought: ($, { guest }) => {
      const reading = readFor($.props);
      const host = reading.byId.get(guest);
      // Past the largest number among guests brought, those marked not coming included.
      const mine = Math.max(
        0,
        ...Object.keys($.props.state?.correct?.units ?? {})
          .filter((id) => id.startsWith(`${guest}-and-`))
          .map((id) => Number(id.slice(`${guest}-and-`.length)) || 0),
      );
      const id = `${guest}-and-${mine + 1}`;
      return $.evolve({ picked: { guest: id }, cursor: id, near: "" }).run(
        record("correct", {
          guest: id,
          with: guest,
          name: `${host.call}’s guest${mine ? ` ${mine + 1}` : ""}`,
          call: `${host.call}’s guest${mine ? ` ${mine + 1}` : ""}`,
          did: `${host.name} is bringing somebody`,
        }),
      );
    },
    TookBack: ($, { verb, unit }) =>
      $.evolve({ last: null }).run(
        UndoAction.make({ verb, ...(unit && { unit }) }).pipe(Command.asNoop),
      ),
    Lettered: ($, { letter, text }) => {
      const letters = { ...$.reads.letters, [letter]: text };
      return $.run(keep($, "letters", letters));
    },
    Sent: ($, { paper: id, text, did }) => {
      const on = readFor($.props).value.read;
      return $.run(record("send", { paper: id, text, did, on })).run(say(did));
    },
    Printed: ($) => $.run(Print.make({})),
    Copied: ($, { paper: id, text }) => {
      return $.evolve({ copied: id }).run(Copy.make({ text }));
    },
  },
  view: (h, model) => {
    const reading = readFor(h.props);
    if (!reading)
      return drawRoot(h, (root) =>
        root.children((h.props.children ?? []).map((child) => drawSource(h, child))),
      );
    const { view, sayings: saying, letters } = h.reads;
    const viewModel = { ...model, view, saying, letters };
    const threads = h.reads.talked ? JSON.parse(h.reads.talked) : [];
    const talked = new Set(threads.map(({ item }) => item));
    const scene = sceneOf(reading, model, talked, threads);
    const live = scene.reading;
    const refs = Spot;
    const inRoom = view === "room";
    const { carry } = scene;
    // The table up close: the one last pressed, or where whoever is looked at sits, and at
    // first one that isn't right. A guest without a chair has none.
    const guest = scene.picked?.guest;
    const near =
      model.near ||
      (guest
        ? live.where.get(guest) && live.out.chairs.get(live.where.get(guest)).table
        : (live.issues.find(({ table }) => table)?.table ?? "long"));
    const why = (at, who, offer) => whys(at, who, offer, model.open);
    const rows = [
      ...[
        ["Up", "ArrowUp", 0, -1],
        ["Down", "ArrowDown", 0, 1],
        ["Left", "ArrowLeft", -1, 0],
        ["Right", "ArrowRight", 1, 0],
      ].map(([title, key, x, y]) => ({
        id: `seating.${title.toLowerCase()}`,
        title,
        keys: [key],
        repeat: true,
        message: Msg.Strode({ x, y }),
      })),
      {
        id: "seating.pick",
        title: carry ? "Put down here" : "Look at this one",
        keys: ["Enter"],
        message: Msg.Entered(),
      },
      {
        id: "seating.lift",
        title: carry ? "Put down here" : "Pick up, with who came along",
        keys: [" "],
        message: Msg.Grabbed({ alone: false }),
      },
      {
        id: "seating.lift-one",
        title: "Pick up alone",
        keys: ["Shift+Enter"],
        when: !carry,
        message: Msg.Grabbed({ alone: true }),
      },
      {
        id: "seating.away",
        title: carry ? "Put back" : "Close",
        keys: ["Escape"],
        when: Boolean(carry || model.picked),
        message: Msg.Escaped(),
      },
    ];
    return drawRoot(h, (root) =>
      root
        .onMount(Width())
        .class(
          `view-${view}${model.narrow ? " narrow" : ""}${scene.picked || carry ? " looking" : ""}`,
        )
        .children(
          bar(h, Msg, { model: viewModel, scene, enter: Enter }),
          inRoom
            ? h.div
                .key("floorplan")
                .ref(Plan)
                .class("floorplan")
                .children(
                  withKeys(h, { title: "In the room", rows }, (keys) => [
                    model.narrow
                      ? h.div
                          .key("map")
                          .class("map-box")
                          .children(
                            room(h, Msg, {
                              mode: "map",
                              scene,
                              near,
                              mount: Map_(),
                              refs,
                            }),
                          )
                      : h.div
                          .key("full")
                          .class("room-box")
                          .children(
                            room(h, Msg, {
                              mode: "full",
                              scene,
                              mount: Hand(),
                              keys,
                              refs,
                            }),
                          ),
                    model.narrow && live.out.tables.has(near)
                      ? h.div
                          .key("near")
                          .ref(Near)
                          .class("near-box")
                          .children(
                            room(h, Msg, {
                              mode: "near",
                              scene,
                              near,
                              mount: Hand(),
                              keys,
                              refs,
                            }),
                          )
                      : null,
                  ]),
                  handBar(h, Msg, { model, scene, whys: why }),
                )
            : paper(h, Msg, { model: viewModel, scene }),
          inRoom
            ? withKeys(
                h,
                {
                  title: "Beside the room",
                  rows: rows
                    .filter(({ id }) => id === "seating.away")
                    .map((row) => ({ ...row, id: "seating.close" })),
                },
                (keys) =>
                  keys.scope(
                    side(h, Msg, {
                      model: viewModel,
                      scene,
                      whys: why,
                      understood,
                      enter: Enter,
                      leave: Leave,
                      top: Top,
                    })
                      .ref(Beside)
                      .attr("tabindex", "-1"),
                  ),
              )
            : null,
        ),
    );
  },
});

export default defineWidget("lf-seating", Seating);
