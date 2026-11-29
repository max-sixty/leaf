// The desktop composition of one merge frame. SVG groups and terminal controls use
// the simulation's stable IDs, so a new frame keeps a part's node or a focused line.
import { Html } from "/vendor/effect-ui.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { GRAPH_X } from "./film.js";
import type { MergeFilm, MergeFrame, TerminalLine } from "./film.js";

type World = MergeFrame["world"];
export type FilmActions<M> = {
  seek: (time: number) => M;
  aim: (id: string | null) => M;
  inspect: (id: string | null, alt: boolean) => M;
};

const W = 1280;
const H = 720;
const TERM = { x: 790, y: 96, w: 450, h: 470, line: 21, rows: 19 };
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
  faint: "var(--lf-border)",
  main: "var(--lf-accent)",
  feat: "var(--lf-warn)",
  squash: "var(--lf-series-4)",
  ok: "var(--lf-ok)",
  bad: "var(--lf-danger)",
  warn: "var(--lf-warn-ink)",
};
const T: Record<string, string> = {
  bg: "var(--lf-pre-bg)",
  rule: "var(--lf-code-border)",
  ink: "var(--lf-code-ink)",
  muted: "var(--lf-code-muted)",
  ok: C.ok,
  bad: C.bad,
};
const tones: Record<string, string> = { ...C, ghost: C.faint };
const tone = (name: string | undefined) => (name && tones[name]) || C.ink;

export const shownPhoneTree = (tree: World["trees"][string]) =>
  tree.o >= 0.02 || Boolean(tree.gone);

type Part = { id: string; label: string; info: string };
export function parts({ world }: MergeFrame, narrow: boolean): Part[] {
  const out: Part[] = [];
  const add = (id: string, label: string, info: string, opacity: number) => {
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

export function partView<M>(
  frame: MergeFrame,
  narrow: boolean,
  inspected: string | null,
  actions: FilmActions<M>,
) {
  const visible = new Map(parts(frame, narrow).map((part) => [part.id, part]));
  return (id: string) => {
    const part = visible.get(id);
    return {
      attrs: {
        "data-label": part?.label,
        "data-info": part?.info,
        "data-lf-part": part?.id,
        "aria-label": part?.label,
      },
      picked: inspected === id ? "film-picked" : "",
      aim: ({ pointerType }: { pointerType: string }) =>
        pointerType === "touch" ? undefined : actions.aim(part?.id ?? null),
      inspect: ({ alt }: { alt: boolean }) => actions.inspect(part?.id ?? null, alt),
    };
  };
}

export const terminalLine = Html.ref("terminalLine", "button");
export const lineWords = (line: TerminalLine) =>
  `${line.kind === "cmd" ? "$ " : ""}${line.text}`;

export function terminalButton<M>(
  h: Html.H<M>,
  line: TerminalLine,
  className: string,
  seek: FilmActions<M>["seek"],
) {
  return h.button
    .key(String(line.at))
    .ref(terminalLine.at(String(line.at)))
    .attrs(offerAttributes("button", className))
    .attr("data-line", String(line.at))
    .attr("data-at", String(line.seekAt))
    .attr("aria-label", lineWords(line))
    .on("click", () => seek(line.seekAt));
}

// A commit and its ancestors along edges visible in this frame.
function lineage(world: World, id: string) {
  const seen = new Set([id]);
  for (const child of seen) {
    for (const edge of Object.values(world.edges))
      if (edge.b === child && edge.o > 0.5) seen.add(edge.a);
  }
  return seen;
}

const fit = (text: string, cols = 48) =>
  text.length > cols ? `${text.slice(0, cols - 1)}…` : text;

const refBox = (ref: World["refs"][string]) => {
  const w = ref.label.length * 8.2 + 20;
  const y = ref.side < 0 ? ref.y - 58 : ref.y + 50 + (ref.side - 1) * 34;
  return { x: ref.x - w / 2, y, w, h: 24 };
};
const chipBox = (chip: World["chips"][string]) => ({
  x: chip.x,
  y: chip.y,
  w: Math.max(250, chip.label.length * 8.6 + 32),
  h: 40,
});
const treeBox = (tree: World["trees"][string]) => ({
  x: GRAPH_X - 20 + tree.i * 350,
  y: 520 + (tree.gone ? 12 * (1 - tree.o) : 0),
  w: 330,
  h: 64,
});

// Callouts use the same boxes as the marks they point at.
function anchor(world: World, at: World["notes"][string]["at"]) {
  if (typeof at === "object") return { ...at, r: 13 };
  const [kind, id] = at.split(":");
  if (!id) return world.nodes[at];
  const ref = kind === "ref" ? world.refs[id] : undefined;
  const chip = kind === "chip" ? world.chips[id] : undefined;
  const tree = kind === "tree" ? world.trees[id] : undefined;
  const box = ref ? refBox(ref) : chip ? chipBox(chip) : tree ? treeBox(tree) : null;
  return box && { x: box.x + box.w, y: box.y + box.h / 2, r: 4 };
}

function noteGeometry(world: World, note: World["notes"][string]) {
  const to = anchor(world, note.at);
  if (!to || note.o < 0.02) return null;
  const w = note.text.length * 7.4 + 20;
  if (note.from) {
    const from = anchor(world, note.from) ?? to;
    const dir = note.below ? 1 : -1;
    const mx = (from.x + to.x) / 2;
    const my = (dir > 0 ? Math.max(from.y, to.y) : Math.min(from.y, to.y)) + dir * 64;
    const pad = to.r + 4;
    const angle = Math.atan2(to.y - my, to.x - mx);
    return {
      d: `M${from.x},${from.y + dir * (from.r + 3)} Q${mx},${my} ${to.x - Math.cos(angle) * pad},${to.y - Math.sin(angle) * pad}`,
      x: mx - w / 2,
      y: dir > 0 ? my - 18 : my - 8,
      w,
    };
  }
  const r = to.r + 4;
  const offsets: Record<typeof note.side, [number, number]> = {
    up: [-w / 2, -r - 40],
    right: [r + 16, -13],
    "down-left": [-w / 2 - 10, r + 34],
  };
  const [dx, dy] = offsets[note.side];
  const x = to.x + dx;
  const y = to.y + dy;
  const ex = Math.max(x, Math.min(to.x, x + w));
  const ey = Math.max(y, Math.min(to.y, y + 26));
  const sx = to.x + Math.sign(ex - to.x) * (note.side === "up" ? 0 : r - 2);
  const sy =
    to.y + (note.side === "up" ? -r + 2 : note.side === "down-left" ? r - 2 : 0);
  return { d: `M${sx},${sy} L${ex},${ey}`, x, y, w };
}

export function desktopFilm<M>(
  h: Html.H<M>,
  film: MergeFilm,
  frame: MergeFrame,
  inspected: string | null,
  id: string,
  actions: FilmActions<M>,
) {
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
            "font-size": "12",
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
          .children(
            (chip.state === "run" ? "◎ " : chip.state === "bg" ? "◌ " : "") +
              chip.label,
          ),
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
            "font-size": "12",
            fill: tree.note ? C.bad : tree.dirty > 0.5 ? C.warn : C.muted,
          })
          .children(`[${tree.branch}]  ${meta}${here ? "  ← you are here" : ""}`),
      );
  });

  const notes = Object.entries(world.notes).map(([key, note]) => {
    const geometry = noteGeometry(world, note);
    if (!geometry) return null;
    const { d, x: left, y, w } = geometry;
    const x = Math.max(BOX.x + 12, Math.min(left, TERM.x - w - 12));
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
              height: "26",
              rx: "6",
              fill: C.bg,
              stroke: color,
            })
          : null,
        h.svgText
          .attrs({ x: String(x + 10), y: String(y + 18), fill: color })
          .children(note.text),
      );
  });

  const terminal = frame.lines.slice(-TERM.rows).map((line, i) => {
    const command = fit(line.text, 46);
    const text =
      line.kind === "cmd"
        ? `$ ${command.slice(0, Math.round(command.length * line.shown))}${line.shown < 1 ? "▍" : ""}`
        : fit(line.text);
    return h.foreignObject
      .key(String(line.at))
      .attrs({
        x: String(TERM.x + 18),
        y: String(TERM.y + 41 + i * TERM.line),
        width: String(TERM.w - 36),
        height: String(TERM.line),
      })
      .children(
        terminalButton(h, line, "film-terminal-line", actions.seek)
          .attr("style", `color: ${T[line.tone] ?? T.ink}`)
          .children(text),
      );
  });

  return h.svg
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
          ...["#ff5f57", "#febc2e", "#28c840"].map((color, i) =>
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
          .children(...terminal),
      ),
      h.g
        .attrs({ fill: "none", "stroke-width": "3", "stroke-linecap": "round" })
        .children(...edges),
      h.g.children(...commits),
      h.g.attrs({ "font-family": MONO, "font-size": "13" }).children(...refs),
      h.g.attrs({ "font-family": MONO, "font-size": "14" }).children(...chips),
      h.g.attrs({ "font-family": MONO, "font-size": "14" }).children(...trees),
      h.g
        .attrs({ "font-family": SANS, "font-size": "14", "pointer-events": "none" })
        .children(...notes),
      h.rect.attrs({
        width: String(W),
        height: String(H),
        fill: C.bad,
        opacity: String(0.14 * frame.flash),
        "pointer-events": "none",
      }),
    );
}
