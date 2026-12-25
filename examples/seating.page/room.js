/* Draws the room: the barn, its tables, everybody on a chair, and what is wrong with it.
 * The same drawing is the whole room, the small map on a phone and one table up close. */
import { datumMarks } from "/runtime/effect-widget.js";
import { FLOOR, LABELS, waitingSpot } from "./floor.js";
import {
  ROOM,
  SHOWS,
  chairsOf,
  radiusOf,
  reachOf,
  tableName,
  capital,
  clashes,
} from "./plan.js";

const n = (value) => String(Math.round(value * 10) / 10);
const at = (x, y, turn = 0) => ({
  transform: `translate(${n(x)}px, ${n(y)}px)${turn ? ` rotate(${n(turn)}deg)` : ""}`,
});
export const lead = (guest) => ({
  key: `guest:${guest.id}`,
  marks: datumMarks(`guest:${guest.id}`, null, {
    identity: `guest:${guest.id}`,
    label: guest.name,
  }),
});

/** One guest from above, facing the table: shoulders, head, two hands on the cloth. */
export function figure(h, guest, facing) {
  const small = guest.age !== null && guest.age < 13;
  return h.g
    .class(`figure side-${guest.side}${guest.party === "couple" ? " couple" : ""}`)
    .attr(
      "style",
      `transform: rotate(${n((facing * 180) / Math.PI)}deg)${small ? " scale(.78)" : ""}`,
    )
    .children(
      guest.chair === "wheelchair"
        ? h.path.class("wheels").attr("d", "M-9 -11.5h15M-9 11.5h15M-10 -8v16")
        : null,
      guest.chair === "high"
        ? h.rect
            .class("tray")
            .attrs({ x: "5", y: "-8", width: "6", height: "16", rx: "2" })
        : null,
      h.path.class("arms").attr("d", "M1 -8q7 0 9 4M1 8q7 0 9 -4"),
      h.ellipse.class("body").attrs({ rx: "5.6", ry: "10" }),
      // The two of them wear flowers.
      guest.party === "couple"
        ? [0, 1, 2, 3, 4, 5, 6, 7].map((k) =>
            h.circle
              .key(`p${k}`)
              .class("petal")
              .attrs({
                cx: n(1 + Math.cos((k * Math.PI) / 4) * 5.6),
                cy: n(Math.sin((k * Math.PI) / 4) * 5.6),
                r: "1.7",
              }),
          )
        : null,
      h.circle.class("head").attrs({ cx: "1", r: "4.9" }),
    );
}

/* A name of two long words stands on two lines, so that tables can stand close. */
const WIDE = 5.6;
const linesOf = ({ call }, chair) =>
  call.length > 10 && call.includes(" ")
    ? [call.slice(0, call.lastIndexOf(" ")), call.slice(call.lastIndexOf(" ") + 1)]
    : [call];
const nameTop = (chair) =>
  chair.long ? 0 : Math.sign(chair.dy) * (Math.abs(chair.dy) > 30 ? 5 : 0);

// A wheelchair is wider than a chair, so its name starts further out.
const outBy = ({ chair }) => (chair === "wheelchair" ? 7 : 0);

function name(h, guest, chair, from, shift = 0) {
  const size = from + outBy(guest);
  const { dx, upright } = chair;
  if (!upright)
    return h.svgText
      .class("name")
      .attrs({
        x: n(size + 1),
        y: "4",
        "text-anchor": "start",
        transform: chair.dy > 0 ? "rotate(55)" : "rotate(-55)",
      })
      .children(guest.call);
  const right = dx >= 0;
  const lines = linesOf(guest, chair);
  const x = n(right ? size : -size);
  const y = 4 + shift + nameTop(chair) - (lines.length - 1) * 5.5;
  const text = h.svgText
    .class("name")
    .attrs({ x, y: n(y), "text-anchor": right ? "start" : "end" });
  return lines.length === 1
    ? text.children(guest.call)
    : text.children(
        lines.map((line, k) =>
          h.tspan
            .key(line)
            .attrs({ x, dy: k ? "11.5" : "0" })
            .children(line),
        ),
      );
}

/** The trades to draw: all of them while the lines stay apart, and otherwise the one
 *  pointed at, or the best. */
function clear(trades) {
  const lines = trades.flatMap(({ moves }) => [
    ...new Set(
      moves
        .filter(([from, to]) => from.table !== to.table)
        .map(([from, to]) => [from.table, to.table].sort().join(" ")),
    ),
  ]);
  return lines.length > 3 ? [trades.find(({ on }) => on) ?? trades[0]] : trades;
}

/** The room each name takes. */
const nameBoxes = (people, where, out) =>
  people.flatMap((guest) => {
    const chair = out.chairs.get(where.get(guest.id));
    if (!chair?.upright) return [];
    const long = out.tables.get(chair.table).long;
    const wide =
      Math.max(...linesOf(guest, { long }).map(({ length }) => length)) * WIDE +
      14 +
      outBy(guest);
    const y = chair.y + nameTop({ ...chair, long });
    return [
      {
        id: guest.id,
        table: chair.table,
        l: chair.dx >= 0 ? chair.x : chair.x - wide,
        r: chair.dx >= 0 ? chair.x + wide : chair.x,
        y,
      },
    ];
  });

/** How far each name moves up or down to clear one it would run into. */
function shifts(boxes) {
  const moved = new Map();
  for (const [k, a] of boxes.entries())
    for (const b of boxes.slice(k + 1))
      if (a.table !== b.table && a.l < b.r && b.l < a.r && Math.abs(a.y - b.y) < 12) {
        const up = a.y <= b.y ? a : b;
        moved.set(up.id, -6);
        moved.set((up === a ? b : a).id, 6);
      }
  return moved;
}

const cloth = (h, table) => {
  const radius = radiusOf(table);
  if (!table.long) return h.circle.class("cloth").attr("r", String(radius));
  const length = (table.seats / 2) * 27 + 6;
  const [w, tall] = table.turn % 2 ? [length, 42] : [42, length];
  return h.rect
    .class("cloth")
    .attrs({ x: n(-w / 2), y: n(-tall / 2), width: n(w), height: n(tall), rx: "4" });
};

/** A caption in one line, or in two where it is long. */
function inTwo(text) {
  if (text.length <= 26) return [text];
  const middle = text.length / 2;
  const at = [...text.matchAll(/ /g)]
    .map(({ index }) => index)
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  return at ? [text.slice(0, at), text.slice(at + 1)] : [text];
}

/** An arrow from one table to another. It leaves and arrives by the gap between the chairs
 *  at the head or the foot of a table, on the curve that crosses least of what is
 *  `inWay`, which then holds the arrow too, so that the next one takes another way. */
const BENDS = [0, 0.1, -0.1, 0.2, -0.2, 0.32, -0.32, 0.45, -0.45, 0.6, -0.6, 0.8, -0.8];
const STEPS = 48;
function arrow(from, to, inWay, both, foot) {
  const gates = (table) =>
    table
      ? [-1, 1].map((side) =>
          table.long && table.turn % 2
            ? { x: table.x + side * (reachOf(table).x + 6), y: table.y }
            : {
                x: table.x,
                // Below the words at its foot, where it has any.
                y:
                  side > 0 && foot.has(table.id)
                    ? foot.get(table.id) + 5
                    : table.y + side * (reachOf(table).y + 4),
              },
        )
      : [
          { x: 100, y: 686 },
          { x: 160, y: 745 },
          { x: 100, y: 815 },
        ];
  let best = null;
  for (const a of gates(from))
    for (const b of gates(to)) {
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      for (const first of BENDS)
        for (const last of BENDS) {
          const c = { x: a.x + dx / 3 - dy * first, y: a.y + dy / 3 + dx * first };
          const d = { x: b.x - dx / 3 - dy * last, y: b.y - dy / 3 + dx * last };
          let cost =
            (Math.hypot(dx, dy) / 100) * (1 + (first * first + last * last) * 3) +
            Math.abs(first - last) * 8;
          for (let k = 0; k <= STEPS && (!best || cost < best.cost); k++) {
            const t = k / STEPS;
            const s = 1 - t;
            const [p, q, r, w] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
            const x = p * a.x + q * c.x + r * d.x + w * b.x;
            const y = p * a.y + q * c.y + r * d.y + w * b.y;
            if (x < 16 || y < 8 || x > ROOM.w - 16 || y > ROOM.h - 8) cost += 8;
            for (const box of inWay)
              if (x > box.l && x < box.r && y > box.t && y < box.b) cost += box.cost;
          }
          if (!best || cost < best.cost) best = { cost, a, b, c, d };
        }
    }
  const { a, b, c, d } = best;
  for (let k = 0; k <= STEPS; k++) {
    const t = k / STEPS;
    const s = 1 - t;
    const at = (axis) =>
      s * s * s * a[axis] +
      3 * s * s * t * c[axis] +
      3 * s * t * t * d[axis] +
      t * t * t * b[axis];
    const [x, y] = [at("x"), at("y")];
    inWay.push({ l: x - 9, r: x + 9, t: y - 9, b: y + 9, cost: 0.6 });
  }
  const head = (tip, by) => {
    const far = Math.hypot(tip.x - by.x, tip.y - by.y) || 1;
    const [ux, uy] = [(tip.x - by.x) / far, (tip.y - by.y) / far];
    const barb = (side) =>
      `${n(tip.x - ux * 8 - side * uy * 5)} ${n(tip.y - uy * 8 + side * ux * 5)}`;
    return `M${barb(1)}L${n(tip.x)} ${n(tip.y)}L${barb(-1)}`;
  };
  return {
    d: `M${n(a.x)} ${n(a.y)}C${n(c.x)} ${n(c.y)} ${n(d.x)} ${n(d.y)} ${n(b.x)} ${n(b.y)}${head(b, d)}${both ? head(a, c) : ""}`,
    mid: {
      x: 0.125 * a.x + 0.375 * c.x + 0.375 * d.x + 0.125 * b.x,
      y: 0.125 * a.y + 0.375 * c.y + 0.375 * d.y + 0.125 * b.y,
    },
  };
}

let drawnWays = { out: null, mark: "", ways: [] };
let drawnMoved = { out: null, mark: "", ways: [] };

/** `mode` is `full`, `map` or `near`; `scene` is what stands where just now:
 *  `{ out, where, issues, tones, words, carry, picked, trades, waiting }`. */
export function room(h, Msg, { mode, scene, near, mount, keys, refs }) {
  const {
    out,
    where,
    issues,
    tones,
    words,
    carry,
    picked,
    trades,
    moved,
    eyedMove,
    cursor,
    people,
    open,
    talked,
  } = scene;
  const map = mode === "map";
  const close = mode === "near";
  const tables = close
    ? [out.tables.get(near)].filter(Boolean)
    : [...out.tables.values()];
  const held = new Set(carry?.who ?? []);
  const sat = new Map([...where].map(([guest, chair]) => [chair, guest]));
  const wrong = new Map();
  for (const issue of issues)
    if (issue.table && issue.weight >= SHOWS)
      wrong.set(issue.table, [...(wrong.get(issue.table) ?? []), issue]);
  // Why a private rule isn't kept shows on the room only while the person has opened it.
  const shown = ({ rule }) => !rule?.private || open === rule.id;
  const troubled = new Set(
    [...wrong.values()]
      .flat()
      .filter(shown)
      .flatMap(({ who }) => who),
  );
  const box = close
    ? (() => {
        const reach = reachOf(tables[0]);
        const [w, tall] = [
          tables[0].long && tables[0].turn % 2 ? 300 : 214,
          (reach.y + 26) * 2,
        ];
        return [tables[0].x - w / 2, tables[0].y - reach.y - 14, w, tall - 10];
      })()
    : map
      ? [-14, -14, ROOM.w + 28, ROOM.h + 28]
      : [-56, -16, ROOM.w + 72, ROOM.h + 32];

  const seats = tables.flatMap((table) =>
    out.byTable.get(table.id).map((chair) => {
      const guest = sat.get(chair.id);
      const tone =
        carry && !(carry.hand && held.has(guest)) ? tones?.get(chair.id) : null;
      const free = !guest || held.has(guest);
      return h.g
        .key(chair.id)
        .class(
          `chair${free ? " free" : ""}${tone ? ` ${tone}` : ""}${carry?.over === chair.id ? " over" : ""}`,
        )
        .style(at(chair.x, chair.y))
        .attrs({
          "data-chair": chair.id,
          ...(free && !map
            ? {
                role: "button",
                "data-lf-focus-face": "control",
                tabindex: cursor === chair.id ? "0" : "-1",
                "aria-label": `Empty chair at ${tableName(table)}`,
              }
            : { "aria-hidden": "true" }),
        })
        .ref(refs.at(`${mode}:${chair.id}`))
        .children(
          h.circle.class("spot").attr("r", "13"),
          h.rect.class("seat").attrs({
            x: "-7",
            y: "-7",
            width: "14",
            height: "14",
            rx: "4",
            transform: `rotate(${n((chair.angle * 180) / Math.PI)})`,
          }),
        );
    }),
  );

  const drawn = people.filter((guest) => {
    const chair = where.get(guest.id);
    return chair ? !close || out.chairs.get(chair).table === near : !close;
  });
  let line = 0;
  const loose = drawn.filter(({ id }) => !where.get(id)).length;
  const boxes = map ? [] : nameBoxes(drawn, where, out);
  const nudged = shifts(boxes);
  const moving = new Set([
    ...clear(map ? [] : (trades ?? [])).flatMap(({ who, moves }) =>
      [...(who ?? []), ...moves.map(([from]) => sat.get(from.id))].filter(Boolean),
    ),
    ...(eyedMove
      ? (moved ?? [])
          .filter((item) => item.id === eyedMove || item.datum === eyedMove)
          .flatMap(({ who }) => who)
      : []),
    ...(eyedMove?.startsWith("guest:") ? [eyedMove.slice(6)] : []),
  ]);
  const figures = drawn.map((guest) => {
    const chair = out.chairs.get(where.get(guest.id));
    const spot = chair ?? {
      ...waitingSpot(line++, map ? loose : 0),
      dx: 1,
      dy: 0,
      upright: true,
    };
    const facing = chair
      ? out.tables.get(chair.table).long
        ? chair.upright
          ? chair.dx > 0
            ? Math.PI
            : 0
          : chair.dy > 0
            ? -Math.PI / 2
            : Math.PI / 2
        : chair.angle + Math.PI
      : -0.5;
    const cls = [
      "guest",
      held.has(guest.id) && (carry.over ? "landing" : "held"),
      picked?.guest === guest.id && "picked",
      picked?.party?.includes(guest.id) && "party",
      troubled.has(guest.id) && !carry && "troubled",
      moving.has(guest.id) && "moving",
      !chair && "waiting",
      guest.silent && "pencil",
      guest.party === "couple" && `couple-${guest.side}`,
    ]
      .filter(Boolean)
      .join(" ");
    const view = h.g.key(guest.id).class(cls).style(at(spot.x, spot.y));
    if (map)
      return view
        .attr("aria-hidden", "true")
        .children(
          figure(h, guest, facing),
          !chair && spot.named
            ? h.svgText
                .class("at-door")
                .attrs({ x: "22", y: "11" })
                .children(guest.call)
            : null,
        );
    return view
      .attrs({
        ...lead(guest).marks,
        "data-guest": guest.id,
        role: "button",
        "data-lf-focus-face": "control",
        tabindex: cursor === guest.id ? "0" : "-1",
        "aria-pressed": String(picked?.guest === guest.id),
        "aria-label": `${guest.name.startsWith(guest.call) ? "" : `${guest.call}, `}${guest.name}, ${chair ? tableName(out.tables.get(chair.table)) : "no chair yet"}`,
      })
      .ref(refs.at(`${mode}:${guest.id}`))
      .children(
        h.rect.class("hit").attrs({
          x: spot.dx >= 0 ? "-13" : n(-15 - guest.call.length * 5.6),
          y: "-11",
          width: n(28 + guest.call.length * 5.6),
          height: "22",
        }),
        h.circle.class("ring").attr("r", "12.8"),
        figure(h, guest, facing),
        talked?.has(`guest:${guest.id}`)
          ? h.path
              .key("talked")
              .class("talked")
              // Above whoever sits at the head of a table, below at its foot, clear of all.
              .attr(
                "d",
                spot.dy > 30
                  ? "M-6 27h12v-8h-7l-3 -3v3h-2z"
                  : spot.dy < -30
                    ? "M-6 -27h12v8h-7l-3 3v-3h-2z"
                    : spot.dx >= 0
                      ? "M8 -18h11v8h-6l-3 3v-3h-2z"
                      : "M-19 -18h11v8h-2v3l-3 -3h-6z",
              )
          : null,
        name(
          h,
          guest,
          { ...spot, long: chair && out.tables.get(chair.table).long },
          close ? 15 : 14,
          close ? 0 : nudged.get(guest.id),
        ),
      );
  });

  const discs = tables.map((table) => {
    const some = wrong.get(table.id);
    const label = capital(tableName(table));
    const own = out.byTable.get(table.id);
    const marks = map
      ? {}
      : datumMarks(`table:${table.id}`, null, { identity: `table:${table.id}`, label });
    return h.g
      .key(table.id)
      .class(
        `table${some ? " wrong" : ""}${tones?.get(table.id) ? ` ${tones.get(table.id)}` : ""}${picked?.table === table.id || (map && near === table.id) ? " picked" : ""}${clashes(table, [...out.tables.values()]) ? " clash" : ""}`,
      )
      .style(at(table.x, table.y))
      .attrs({
        ...marks,
        "data-table": table.id,
        "data-lf-focus-face": "control",
        role: "button",
        tabindex: cursor === table.id || (map && near === table.id) ? "0" : "-1",
        "aria-label": `${label}, ${own.filter(({ id }) => sat.has(id)).length} of ${own.length} chairs taken${some ? `, ${some.map(({ says }) => says).join(", ")}` : ""}`,
      })
      .ref(refs.at(`${mode}:${table.id}`))
      .children(
        map ? h.circle.class("reach").attr("r", table.long ? "40" : "62") : null,
        cloth(h, table),
        map
          ? null
          : h.g
              .key("plates")
              .class("plates")
              .children(
                own
                  .filter(({ id }) => sat.has(id))
                  .map((chair) => {
                    const inward = table.long
                      ? [
                          chair.upright ? chair.dx * 0.42 : chair.dx,
                          chair.upright ? chair.dy : chair.dy * 0.42,
                        ]
                      : [chair.dx * 0.57, chair.dy * 0.57];
                    return h.circle
                      .key(chair.id)
                      .attrs({ cx: n(inward[0]), cy: n(inward[1]), r: "5.4" });
                  }),
              ),
        table.long
          ? null
          : h.svgText
              .key("number")
              .class("number")
              .attrs({ y: map ? "14" : "7", "text-anchor": "middle" })
              .children(String(table.number)),
        !map && talked?.has(`table:${table.id}`)
          ? h.path
              .key("talked")
              .class("talked")
              .attr(
                "d",
                table.long
                  ? "M-6 -12h12v8h-7l-3 3v-3h-2z"
                  : "M11 -26h12v8h-7l-3 3v-3h-2z",
              )
          : null,
      );
  });

  // What is wrong at a table, or how the people in hand would find it, under its foot.
  const captions = [];
  const feet = map
    ? []
    : tables.map((table) => {
        const said =
          words?.get(table.id) ??
          (carry
            ? null
            : wrong.get(table.id) && {
                bad: true,
                text: troubleWords(wrong.get(table.id), shown, table),
              });
        if (!said?.text) return null;
        const y = table.y + reachOf(table).y + (table.long ? 12 : 14);
        const rows = inTwo(said.text);
        const half = Math.max(...rows.map(({ length }) => length)) * 3.1;
        const x =
          Math.min(ROOM.w - half, Math.max(table.x, half)) + (said.tone ? 7 : 0);
        captions.push({
          table: table.id,
          l: x - half,
          r: x + half,
          t: y - 11,
          b: y + rows.length * 13 - 9,
        });
        const label = h.svgText
          .key(table.id)
          .class(`foot${said.bad ? " bad" : said.good ? " good" : ""}`)
          .attrs({ x: n(x), y: n(y), "text-anchor": "middle" })
          .children(
            rows.length === 1
              ? said.text
              : rows.map((row, k) =>
                  h.tspan
                    .key(String(k))
                    .attrs({ x: n(x), dy: k ? "13" : "0" })
                    .children(row),
                ),
          );
        // While somebody is in hand the words take the colour of the chairs they are about.
        return said.tone
          ? h.g.key(table.id).children(
              h.circle.class(`swatch ${said.tone}`).attrs({
                cx: n(x - rows[0].length * 3 - 14),
                cy: n(y - 4.5),
                r: "4.5",
              }),
              label,
            )
          : label;
      });

  // A red thread between two who shouldn't share the cloth they share.
  const threads =
    carry || map
      ? []
      : [...wrong].flatMap(([id, some]) =>
          out.tables.has(id) && (!close || id === near)
            ? some
                .filter(
                  (issue) =>
                    ["apart", "notbeside"].includes(issue.rule?.kind) && shown(issue),
                )
                .map((issue) => {
                  const table = out.tables.get(id);
                  const [first, ...rest] = issue.who
                    .map((guest) => out.chairs.get(where.get(guest)))
                    .filter((chair) => chair?.table === id);
                  return (
                    first &&
                    h.path
                      .key(`${id}${issue.who.join()}`)
                      .class("thread")
                      .attr(
                        "d",
                        rest
                          .map(
                            (to) =>
                              `M${n(first.x)} ${n(first.y)}Q${n(table.x)} ${n(table.y)} ${n(to.x)} ${n(to.y)}`,
                          )
                          .join(""),
                      )
                  );
                })
            : [],
        );

  // Those who go the same way go along one line, which keeps clear of every name.
  const lines = map ? [] : clear(trades ?? []);
  const obstacles = () => [
    ...boxes.map(({ l, r, y }) => ({
      l: l - 3,
      r: r + 3,
      t: y - 10,
      b: y + 10,
      cost: 12,
    })),
    ...captions.map((box) => ({ ...box, cost: 12 })),
    ...tables.map((table) => {
      const reach = table.long ? reachOf(table) : { x: 40, y: 40 };
      return {
        l: table.x - reach.x,
        r: table.x + reach.x,
        t: table.y - reach.y,
        b: table.y + reach.y,
        cost: 40,
      };
    }),
    ...tables.flatMap(({ id }) =>
      out.byTable.get(id).map(({ x, y }) => ({
        l: x - 11,
        r: x + 11,
        t: y - 11,
        b: y + 11,
        cost: 8,
      })),
    ),
  ];
  // Found once for a plan and what is offered on it, however often it is pointed at.
  const mark = lines.length
    ? `${mode}|${lines.map(({ n }) => n).join()}|${captions.map(({ l, b }) => l + b).join()}|${lines.flatMap(({ moves }) => moves.map(([a, b]) => `${a.id}>${b.id}`)).join()}`
    : "";
  if (lines.length && (drawnWays.out !== out || drawnWays.mark !== mark)) {
    const inWay = obstacles();
    const foot = new Map(captions.map(({ table, b }) => [table, b]));
    drawnWays = {
      out,
      mark,
      ways: lines.map(({ moves }) =>
        [
          ...Map.groupBy(
            moves.filter(([from, to]) => from.table !== to.table),
            ([from, to]) => [from.table, to.table].sort().join(" "),
          ).values(),
        ].map((some) => {
          const [[from, to]] = some;
          // A swap is one line with a head at each end.
          const both = some.some(([other]) => other.table === to.table);
          return arrow(
            out.tables.get(from.table),
            out.tables.get(to.table),
            inWay,
            both,
            foot,
          ).d;
        }),
      ),
    };
  }
  const arcs = lines.map(({ on, n: number }, at) =>
    h.g
      .key(`trade${number}`)
      .class(`trade${on ? " on" : ""}`)
      .children(drawnWays.ways[at].map((d, k) => h.path.key(String(k)).attr("d", d))),
  );
  // Subtle dashed traces for people the agent moved, shown at rest until trades or a drag take the floor.
  const shownMoves = map || close || carry || lines.length ? [] : (moved ?? []);
  const movedMark = shownMoves.length
    ? `${mode}|${captions.map(({ l, b }) => l + b).join()}|${shownMoves.map(({ from, to }) => `${from}>${to}`).join()}`
    : "";
  if (shownMoves.length && (drawnMoved.out !== out || drawnMoved.mark !== movedMark)) {
    const inWay = obstacles();
    const foot = new Map(captions.map(({ table, b }) => [table, b]));
    drawnMoved = {
      out,
      mark: movedMark,
      ways: shownMoves.map(({ from, to }) =>
        arrow(out.tables.get(from), out.tables.get(to), inWay, false, foot),
      ),
    };
  }
  const movedArcs = shownMoves.map((item, at) => {
    const active =
      eyedMove === item.id ||
      eyedMove === item.datum ||
      (picked?.guest && item.who.includes(picked.guest)) ||
      (picked?.table && (picked.table === item.from || picked.table === item.to));
    const way = drawnMoved.ways[at];
    const who = item.who
      .map((id) => out.guests.get(id)?.call)
      .filter(Boolean)
      .join(" & ");
    return h.g
      .key(`moved-${item.id}`)
      .class(`moved-arc${active ? " on" : ""}`)
      .children(
        h.path.key("p").attr("d", way.d),
        who
          ? h.svgText
              .key("label")
              .class("moved-label")
              .attrs({
                x: n(way.mid.x),
                y: n(way.mid.y - 7),
                "text-anchor": "middle",
              })
              .children(who)
          : null,
      );
  });

  const svg = (keys ? keys.scope(h.svg) : h.svg)
    .key(mode)
    .class(`room ${mode}${carry ? " carrying" : ""}${trades?.length ? " trading" : ""}`)
    .attrs({
      viewBox: box.map(n).join(" "),
      role: "group",
      "aria-label": close ? capital(tableName(tables[0])) : "The room",
    });
  return (mount ? svg.onMount(mount) : svg).children(
    close
      ? null
      : h.g
          .key("floor")
          .class("floor")
          .attr("aria-hidden", "true")
          .children(
            FLOOR.map(([tag, cls, attrs], k) =>
              h[tag]
                .key(String(k))
                .class(cls)
                .attrs(
                  Object.fromEntries(
                    Object.entries(attrs).map(([key, value]) => [key, String(value)]),
                  ),
                ),
            ),
            map
              ? null
              : LABELS.map(([text, x, y]) =>
                  h.svgText
                    .key(text)
                    .class("place")
                    .attrs({ x: String(x), y: String(y), "text-anchor": "middle" })
                    .children(text),
                ),
          ),
    h.g
      .key("lamps")
      .attr("aria-hidden", "true")
      .children(
        tables.map((table) =>
          (table.long
            ? h.rect.attrs({
                x: "-52",
                y: "-138",
                width: "104",
                height: "276",
                rx: "50",
                ...(table.turn % 2 && { transform: "rotate(90)" }),
              })
            : h.circle.attr("r", n(radiusOf(table) + 34))
          )
            .key(table.id)
            .class("lamp")
            .style(at(table.x, table.y)),
        ),
      ),
    h.g.key("arcs").attr("aria-hidden", "true").children(arcs, movedArcs),
    h.g.key("tables").children(discs),
    h.g.key("seats").children(seats),
    h.g.key("threads").attr("aria-hidden", "true").children(threads),
    h.g.key("people").children(figures),
    h.g.key("feet").attr("aria-hidden", "true").children(feet),
  );
}

// Under a table: what is wrong there, or only that something is where the reason is private.
function troubleWords(some, shown, table) {
  const [first] = some.toSorted((a, b) => shown(b) - shown(a));
  const words = !shown(first)
    ? `Look at ${tableName(table)}`
    : first.kind === "talk"
      ? "Nobody they can talk to"
      : first.says;
  return some.length > 1 ? `${words}, +${some.length - 1}` : words;
}

/** Those in hand, as they hang under the pointer. */
export function inHand(h, guests) {
  const gap = Math.min(24, 120 / guests.length);
  return h.svg
    .class("them")
    .attrs({ viewBox: "-50 -24 100 48", "aria-hidden": "true" })
    .children(
      guests.map((guest, k) =>
        h.g
          .key(guest.id)
          .attr(
            "transform",
            `translate(${n((k - (guests.length - 1) / 2) * gap)} 0) scale(1.45)`,
          )
          .children(
            h.ellipse.class("shade").attrs({ cx: "3", cy: "9", rx: "10", ry: "7" }),
            figure(h, guest, -Math.PI / 2),
          ),
      ),
    );
}

/** The table as somebody on `chair` sees it: who is on either side and across. */
export function fromChair(h, out, sat, chairId) {
  const chair = out.chairs.get(chairId);
  const table = out.tables.get(chair.table);
  const own = out.byTable.get(chair.table);
  const [cx, cy, rx, ry] = [160, 106, 118, 46];
  const seats = table.long
    ? (() => {
        const side = own.length / 2;
        const row = chair.at < side ? 0 : 1;
        const place = chair.at % side;
        const spots = [];
        for (let k = -2; k <= 2; k++) {
          const beside = place + k;
          if (k && beside >= 0 && beside < side)
            spots.push({
              id: own[row * side + beside].id,
              x: cx - k * 62,
              y: 146 - Math.abs(k) * 2,
              scale: 1.25,
            });
          const across = own.length - 1 - (row * side + place) - k;
          if (across >= (1 - row) * side && across < (2 - row) * side)
            spots.push({ id: own[across].id, x: cx - k * 58, y: 68, scale: 0.9 });
        }
        return spots;
      })()
    : own
        .filter(({ id }) => id !== chairId)
        .map((other) => {
          const k = (other.at - chair.at + own.length) % own.length;
          const angle = Math.PI / 2 + (k * 2 * Math.PI) / own.length;
          const depth = Math.sin(angle);
          return {
            id: other.id,
            x: cx + Math.cos(angle) * rx,
            y: cy + depth * ry,
            scale: 1.02 + depth * 0.28,
            under: Math.abs(Math.cos(angle)) > 0.85 && depth > -0.1,
          };
        });
  seats.sort((a, b) => a.y - b.y);
  const near = new Set([...chair.beside, ...chair.across]);
  const bust = ({ id, x, y, scale, under }) => {
    const guest = out.guests.get(sat.get(id));
    return h.g
      .key(id)
      .class(
        `bust${guest ? ` side-${guest.side}` : " nobody"}${near.has(id) ? " close" : ""}`,
      )
      .children(
        guest
          ? h.g
              .attr(
                "transform",
                `translate(${n(x)} ${n(y)}) scale(${(scale * (guest.age !== null && guest.age < 13 ? 0.78 : 1)).toFixed(2)})`,
              )
              .children(
                h.path.class("body").attr("d", "M-15 14c0-13 6-17 15-17s15 4 15 17z"),
                h.circle.class("head").attrs({ cy: "-11", r: "8.5" }),
              )
          : h.path
              .class("seat")
              .attr("d", `M${n(x - 10)} ${n(y + 10)}v-18q10-7 20 0v18`),
        guest
          ? h.svgText
              .attrs({
                x: n(x),
                y: n(under ? y + 29 * scale : y - 24 * scale),
                "text-anchor": "middle",
              })
              .children(
                linesOf(guest, {}).map((line, k, all) =>
                  h.tspan
                    .key(line)
                    .attrs({
                      x: n(x),
                      dy: k ? "12" : String(under ? 0 : 12 - all.length * 12),
                    })
                    .children(line),
                ),
              )
          : null,
      );
  };
  const cloth = table.long
    ? h.path.class("cloth").attr("d", "M52 84H268L312 132H8Z")
    : h.ellipse
        .class("cloth")
        .attrs({ cx: String(cx), cy: String(cy + 12), rx: "96", ry: "31" });
  const back = seats.filter(({ y }) => y < cy + 8);
  return h.svg
    .class("from-chair")
    .attrs({
      viewBox: "0 14 320 162",
      role: "img",
      "aria-label": "The table from this chair",
    })
    .children(
      h.g.key("back").children(back.map(bust)),
      cloth,
      h.g
        .key("place")
        .children(
          h.ellipse
            .class("plate")
            .attrs({ cx: "160", cy: table.long ? "124" : "134", rx: "20", ry: "6.5" }),
          h.path
            .class("cutlery")
            .attr(
              "d",
              table.long ? "M132 119v10M188 119v10" : "M132 129v10M188 129v10",
            ),
        ),
      h.g.key("front").children(seats.filter((seat) => !back.includes(seat)).map(bust)),
    );
}
export { chairsOf };
