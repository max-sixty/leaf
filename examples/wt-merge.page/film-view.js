// The desktop composition of one merge frame. SVG groups and terminal controls use
// the simulation's stable IDs, so a new frame keeps a part's node or a focused line.
import { Html } from "/vendor/effect-ui.js";
import { controlAttributes } from "/runtime/lib/controls.js";
import { FEAT_Y, GRAPH_X } from "./film.js";

const W = 1280;
const H = 720;
const TERM = { x: 760, y: 96, w: 480, h: 470, line: 21, rows: 19, cols: 54, inset: 12 };
const BOX = { x: 36, y: 98, w: 1214, h: 502 };
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
const SANS = "system-ui, -apple-system, 'Segoe UI', sans-serif";

const C = {
  bg: "var(--lf-card)",
  panel: "var(--lf-field)",
  panel2: "var(--lf-paper)",
  rule: "var(--lf-rule)",
  ink: "var(--lf-ink)",
  muted: "var(--lf-muted)",
  faint: "var(--lf-rule)",
  main: "var(--lf-accent)",
  feat: "var(--lf-warn)",
  squash: "var(--lf-series-4)",
  ok: "var(--lf-ok)",
  bad: "var(--lf-danger)",
  warn: "var(--lf-warn-ink)",
};
const T = {
  bg: "var(--lf-card)",
  rule: "var(--lf-rule)",
  ink: "var(--lf-ink)",
  muted: "var(--lf-muted)",
  ok: C.ok,
  bad: C.bad,
};
const tones = { ...C, ghost: C.faint };
const tone = (name) => (name && tones[name]) || C.ink;

export const shownPhoneTree = (tree) => tree.o >= 0.02 || Boolean(tree.gone);

export function parts({ world }, narrow) {
  const out = [];
  const add = (id, label, info, opacity) => {
    if (!id.includes("~") && opacity >= 0.3) out.push({ id, label, info });
  };
  for (const [key, node] of Object.entries(world.nodes))
    add(`commit:${key}`, `commit ${node.hash}`, node.info, node.o);
  for (const [key, ref] of Object.entries(world.refs))
    add(`ref:${key}`, `ref ${ref.label}`, ref.info, ref.o);
  for (const [key, chip] of Object.entries(world.chips))
    add(
      `hook:${key}`,
      narrow ? chip.label : chip.label.replace(/ ✓$/, ""),
      chip.info,
      chip.o,
    );
  for (const [key, tree] of Object.entries(world.trees))
    add(
      `tree:${key}`,
      `worktree ${tree.path}`,
      tree.info,
      narrow ? Number(shownPhoneTree(tree)) : tree.o,
    );
  return out;
}

export function partView(frame, narrow, inspected, actions) {
  const visible = new Map(parts(frame, narrow).map((part) => [part.id, part]));
  return (id) => {
    const part = visible.get(id);
    return {
      attrs: {
        "data-label": part?.label,
        "data-info": part?.info,
        "data-film-part": part?.id,
        "aria-label": part?.label,
      },
      picked: inspected === id ? "film-picked" : "",
      aim: ({ pointerType }) =>
        pointerType === "touch" ? undefined : actions.aim(part?.id ?? null),
      inspect: ({ alt }) => actions.inspect(part?.id ?? null, alt),
    };
  };
}

const terminalLine = Html.ref("terminalLine", "button");
export const lineWords = (line) => `${line.kind === "cmd" ? "$ " : ""}${line.text}`;

/**
 * @param {ReturnType<import("./film.js").frame>} frame
 * @param {"desktop" | "phone"} layout
 */
export function terminalLines(frame, layout) {
  return layout === "desktop" ? frame.lines.slice(-TERM.rows) : frame.lines;
}

export const terminalLineRef = (layout, at) => terminalLine.at(`${layout}:${at}`);

export function terminalButton(h, line, className, layout, actions) {
  return h.button
    .key(String(line.at))
    .ref(terminalLineRef(layout, line.at))
    .attrs(controlAttributes("button", className))
    .attr("data-line", String(line.at))
    .attr("data-at", String(line.seekAt))
    .attr("aria-label", lineWords(line))
    .on("click", () => actions.seek(line.seekAt))
    .on(
      "keydown",
      ({ key, ctrl, alt, meta, shift, composing }) => {
        if (ctrl || alt || meta || shift || composing) return;
        if (key === "ArrowLeft") return actions.step(-1, line.at, layout);
        if (key === "ArrowRight") return actions.step(1, line.at, layout);
      },
      { preventDefault: true },
    );
}

// A commit and its ancestors along edges visible in this frame.
function lineage(world, id) {
  const seen = new Set([id]);
  for (const child of seen) {
    for (const edge of Object.values(world.edges))
      if (edge.b === child && edge.o > 0.5) seen.add(edge.a);
  }
  return seen;
}

const fit = (text, cols = TERM.cols) =>
  text.length > cols ? `${text.slice(0, cols - 1)}…` : text;

const refBox = (ref) => {
  const w = ref.label.length * 8.2 + 20;
  const y = ref.side < 0 ? ref.y - 58 : ref.y + 50 + (ref.side - 1) * 34;
  return { x: ref.x - w / 2, y, w, h: 24 };
};
const chipWords = ({ state, label }) =>
  `${state === "run" ? "◎ " : state === "bg" ? "◌ " : ""}${label}`;
const chipBox = (chip) => ({
  x: chip.x,
  y: chip.y,
  w: Math.max(250, chipWords(chip).length * 8.6 + 32),
  h: 40,
});
const treeBox = (tree) => ({
  x: GRAPH_X - 20 + tree.i * 350,
  y: 520 + (tree.gone ? 12 * (1 - tree.o) : 0),
  w: 330,
  h: 64,
});

// Callouts use the same boxes as the marks they point at. `up` is how far the mark
// reaches above its anchor.
function anchor(world, at) {
  const [kind, id] = at.split(":");
  if (!id) return { ...world.nodes[at], up: world.nodes[at].r };
  const ref = kind === "ref" ? world.refs[id] : undefined;
  const chip = kind === "chip" ? world.chips[id] : undefined;
  const tree = kind === "tree" ? world.trees[id] : undefined;
  const box = ref ? refBox(ref) : chip ? chipBox(chip) : tree ? treeBox(tree) : null;
  return box && { x: box.x + box.w, y: box.y + box.h / 2, r: 4, up: box.h / 2, box };
}

const NOTE_H = 26;
// The free row under the feature lane, its hashes and its branch label.
const NOTE_ROW = FEAT_Y + 86;

function noteGeometry(world, note) {
  const to = anchor(world, note.at);
  if (!to || note.o < 0.02) return null;
  if (note.from) {
    const from = anchor(world, note.from) ?? to;
    const mx = (from.x + to.x) / 2;
    const my = Math.min(from.y, to.y) - 64;
    const pad = to.r + 4;
    const angle = Math.atan2(to.y - my, to.x - mx);
    return {
      d: `M${from.x},${from.y - from.r - 3} Q${mx},${my} ${to.x - Math.cos(angle) * pad},${to.y - Math.sin(angle) * pad}`,
    };
  }
  const w = note.text.length * 7.4 + 20;
  const r = to.r + 4;
  const edge = TERM.x - 12 - w;
  const beside = Math.min(to.x + r + 16, edge);
  // Beside its mark where the terminal leaves room. Otherwise a branch label's callout
  // stands on its other side, and a commit's under the graph.
  const side =
    note.side === "right" && beside < to.x + r + 4
      ? to.box
        ? "left"
        : "down"
      : note.side;
  const within = (x) => Math.max(BOX.x + 12, Math.min(x, edge));
  const place = (x, y, d) => ({ x, y, w, d });
  if (side === "right")
    return place(beside, to.y - 13, `M${to.x + r - 2},${to.y} H${beside}`);
  if (side === "left") {
    const x = to.box.x - r - 16 - w;
    return place(x, to.y - 13, `M${to.box.x - r + 2},${to.y} H${x + w}`);
  }
  if (side === "up") {
    const y = to.y - to.up - 18 - NOTE_H;
    return place(
      within(to.x - w / 2),
      y,
      `M${to.x},${to.y - to.up - 2} V${y + NOTE_H}`,
    );
  }
  // Under its commit, past the hash and any branch label there.
  const foot = Object.values(world.refs)
    .filter((ref) => ref.o >= 0.3 && ref.side > 0 && ref.x === to.x)
    .reduce((y, ref) => Math.max(y, refBox(ref).y + 24), to.y + r + 23);
  const y = side === "down" ? NOTE_ROW : to.y + r + 34;
  return place(
    within(side === "down" ? to.x - w / 2 : to.x + 20 - w),
    y,
    `M${to.x},${foot + 2} V${y}`,
  );
}

export function desktopFilm(h, film, frame, inspected, id, actions) {
  const { world } = frame;
  const lit = inspected?.startsWith("commit:")
    ? lineage(world, inspected.slice(7))
    : null;
  const part = partView(frame, false, inspected, actions);
  const clip = `${id}-film-term-clip`;
  const arrow = `${id}-film-arrow`;

  const edges = Object.entries(world.edges).map(([key, edge]) => {
    const a = world.nodes[edge.a];
    const b = world.nodes[edge.b];
    if (!a || !b) return null;
    const mid = (a.x + b.x) / 2;
    const opacity =
      lit && !(lit.has(edge.a) && lit.has(edge.b))
        ? 0.08 * edge.o
        : Math.min(edge.o, a.o + 0.2, b.o + 0.2);
    return h.path.key(key).attrs({
      d: `M${a.x},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x},${b.y}`,
      stroke: tone(edge.tone),
      opacity: String(opacity),
      "stroke-dasharray": edge.dash > 0.5 ? "6 7" : "none",
    });
  });

  const commits = Object.entries(world.nodes).map(([key, node]) => {
    const mark = part(`commit:${key}`);
    const color = tone(node.tone);
    const draft = (node.wip ?? 0) > 0.5;
    return h.g
      .key(key)
      .class(mark.picked)
      .attrs({
        ...mark.attrs,
        opacity: String(lit && !lit.has(key) ? node.o * 0.22 : node.o),
      })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(
        h.circle.attrs({
          cx: String(node.x),
          cy: String(node.y),
          r: String(node.r),
          fill: draft ? C.bg : color,
          stroke: node.merge ? C.ink : color,
          "stroke-width": draft ? "2.5" : node.merge ? "3" : "0",
          "stroke-dasharray": draft ? "4 4" : "none",
        }),
        h.svgText
          .attrs({
            x: String(node.x),
            y: String(node.y + 36),
            fill: C.muted,
            "text-anchor": "middle",
            "font-family": MONO,
            "font-size": "14",
          })
          .children(node.hash),
        h.svgText
          .attrs({
            x: String(node.x),
            y: String(node.y + 4),
            fill: C.bg,
            "text-anchor": "middle",
            "font-family": MONO,
            "font-size": "11",
            "font-weight": "700",
          })
          .children(node.msg?.includes("→") ? node.msg : ""),
      );
  });

  const refs = Object.entries(world.refs).map(([key, ref]) => {
    const mark = part(`ref:${key}`);
    const { x, y, w, h: height } = refBox(ref);
    const color = tone(ref.tone);
    return h.g
      .key(key)
      .class(mark.picked)
      .attrs({ ...mark.attrs, opacity: String(ref.o) })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(
        h.rect.attrs({
          x: String(x),
          y: String(y),
          width: String(w),
          height: String(height),
          rx: "5",
          fill: C.panel2,
          stroke: color,
        }),
        h.svgText
          .attrs({
            x: String(ref.x),
            y: String(y + 17),
            "text-anchor": "middle",
            fill: color,
          })
          .children(ref.label),
      );
  });

  const chips = Object.entries(world.chips).map(([key, chip]) => {
    const mark = part(`hook:${key}`);
    const { x, y, w, h: height } = chipBox(chip);
    const color =
      chip.state === "fail"
        ? C.bad
        : chip.state === "ok"
          ? C.ok
          : chip.state === "bg"
            ? C.muted
            : C.warn;
    return h.g
      .key(key)
      .class(mark.picked)
      .attrs({ ...mark.attrs, opacity: String(chip.o) })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(
        h.rect.attrs({
          x: String(x),
          y: String(y),
          width: String(w),
          height: String(height),
          rx: "8",
          fill: C.panel2,
          stroke: color,
        }),
        h.rect.attrs({
          x: String(x + 12),
          y: String(y + 30),
          width: String((w - 24) * chip.p),
          rx: "2",
          height: "4",
          fill: color,
        }),
        h.svgText
          .attrs({
            x: String(x + 16),
            y: String(y + 22),
            fill: color,
          })
          .children(chipWords(chip)),
      );
  });

  const trees = Object.entries(world.trees).map(([key, tree]) => {
    const mark = part(`tree:${key}`);
    const { x, y, w, h: height } = treeBox(tree);
    const here = (tree.here ?? 0) > 0.5;
    const meta = tree.note
      ? `⚠ ${tree.note}`
      : tree.dirty > 0.5
        ? `● ${Math.round(tree.dirty)} uncommitted`
        : "clean";
    return h.g
      .key(key)
      .class(mark.picked)
      .attrs({ ...mark.attrs, opacity: String(tree.o) })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(
        h.rect.attrs({
          x: String(x),
          y: String(y),
          width: String(w),
          height: String(height),
          rx: "10",
          fill: C.panel,
          stroke: here ? C.main : C.rule,
        }),
        h.svgText
          .attrs({ x: String(x + 16), y: String(y + 26), fill: C.ink })
          .children(`▣ ${tree.path}`),
        h.svgText
          .attrs({
            x: String(x + 16),
            y: String(y + 48),
            fill: tree.note ? C.bad : tree.dirty > 0.5 ? C.warn : C.muted,
          })
          .children(`[${tree.branch}]  ${meta}${here ? "  ← here" : ""}`),
      );
  });

  const notes = Object.entries(world.notes).map(([key, note]) => {
    const geometry = noteGeometry(world, note);
    if (!geometry) return null;
    const { d, x, y, w } = geometry;
    const color = tone(note.tone);
    return h.g
      .key(key)
      .attr("opacity", String(note.o))
      .children(
        h.path.attrs({
          d,
          stroke: color,
          fill: "none",
          "stroke-width": "1.5",
          "stroke-dasharray": note.from ? "none" : "3 3",
          "marker-end": note.from ? `url(#${arrow})` : undefined,
        }),
        note.text
          ? h.rect.attrs({
              x: String(x),
              y: String(y),
              width: String(w),
              height: String(NOTE_H),
              rx: "6",
              fill: C.bg,
              stroke: color,
            })
          : null,
        note.text
          ? h.svgText
              .attrs({ x: String(x + 10), y: String(y + 18), fill: color })
              .children(note.text)
          : null,
      );
  });

  const terminal = terminalLines(frame, "desktop").map((line, i) => {
    const command = fit(line.text, TERM.cols - 2);
    const text =
      line.kind === "cmd"
        ? `$ ${command.slice(0, Math.round(command.length * line.shown))}${line.shown < 1 ? "▍" : ""}`
        : fit(line.text);
    return h.foreignObject
      .key(String(line.at))
      .attrs({
        x: String(TERM.x + TERM.inset),
        y: String(TERM.y + 41 + i * TERM.line),
        width: String(TERM.w - 2 * TERM.inset),
        height: String(TERM.line),
      })
      .children(
        terminalButton(h, line, "film-terminal-line", "desktop", actions)
          .attr("style", `color: ${T[line.tone] ?? T.ink}`)
          .children(text),
      );
  });

  return h.svg
    .class("film-desktop")
    .attrs({
      role: "group",
      "aria-label": "wt merge, animated",
      viewBox: `${BOX.x} ${BOX.y} ${BOX.w} ${BOX.h}`,
    })
    .children(
      h.defs.children(
        h.clipPath.id(clip).children(
          h.rect.attrs({
            x: String(TERM.x),
            y: String(TERM.y + 32),
            width: String(TERM.w),
            height: String(TERM.h - 36),
          }),
        ),
        h.marker
          .attrs({
            id: arrow,
            viewBox: "0 0 10 10",
            refX: "9",
            refY: "5",
            markerWidth: "7",
            markerHeight: "7",
            orient: "auto-start-reverse",
          })
          .children(h.path.attrs({ d: "M0,0 L10,5 L0,10 z", fill: "context-stroke" })),
      ),
      h.rect.attrs({ width: String(W), height: String(H), fill: C.bg }),
      h.g.children(
        h.rect.attrs({
          x: String(TERM.x),
          y: String(TERM.y),
          width: String(TERM.w),
          height: String(TERM.h),
          rx: "10",
          fill: T.bg,
          stroke: T.rule,
        }),
        h.g.children(
          ["#ff5f57", "#febc2e", "#28c840"].map((color, i) =>
            h.circle.attrs({
              cx: String(TERM.x + 18 + i * 16),
              cy: String(TERM.y + 16),
              r: "5",
              fill: color,
              opacity: "0.8",
            }),
          ),
        ),
        h.svgText
          .attrs({
            x: String(TERM.x + TERM.w / 2),
            y: String(TERM.y + 20),
            "text-anchor": "middle",
            "font-family": MONO,
            "font-size": "12",
            fill: T.muted,
          })
          .children(`${film.scenario.worktree} — zsh`),
        h.g
          .attrs({
            "font-family": MONO,
            "font-size": "14",
            "clip-path": `url(#${clip})`,
          })
          .children(terminal),
      ),
      h.g
        .attrs({ fill: "none", "stroke-width": "3", "stroke-linecap": "round" })
        .children(edges),
      h.g.children(commits),
      h.g.attrs({ "font-family": MONO, "font-size": "13" }).children(refs),
      h.g.attrs({ "font-family": MONO, "font-size": "14" }).children(chips),
      h.g.attrs({ "font-family": MONO, "font-size": "14" }).children(trees),
      h.g
        .attrs({ "font-family": SANS, "font-size": "14", "pointer-events": "none" })
        .children(notes),
      h.rect.attrs({
        width: String(W),
        height: String(H),
        fill: C.bad,
        opacity: String(0.14 * frame.flash),
        "pointer-events": "none",
      }),
    );
}
