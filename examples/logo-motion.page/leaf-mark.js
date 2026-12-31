// Exact anatomical decomposition of Leaf's mark and motion engine. Every coordinate
// matches the mark's 32×32 geometry (browser/runtime/shared/svg-shapes.ts) at rest.

const SVG_NS = "http://www.w3.org/2000/svg";

// The whole mark as one evenodd path, which the "whole" mode moves as a single shape.
const ORIGINAL_ICON_PATH =
  "M27.4 3.4 C13.0 1.6, 3.6 11.5, 6.4 25.9 C5.6 27.0, 4.7 28.15, 4.15 28.75 A0.5 0.5 0 0 0 4.95 29.35 C5.7 28.5, 6.7 27.6, 7.7 26.8 C18.4 30.2, 30.2 15.6, 27.4 3.4 Z M7.22 26.60 C10.62 21.0, 17.62 9.0, 28.02 3.40 L26.78 3.40 C16.38 9.0, 9.38 21.0, 5.98 26.60 Z M21.56 8.58 H24.54 A1.02 1.02 0 0 1 24.54 10.62 H21.56 A1.02 1.02 0 0 1 21.56 8.58 Z M17.76 12.73 H23.55 A1.02 1.02 0 0 1 23.55 14.77 H17.76 A1.02 1.02 0 0 1 17.76 12.73 Z M14.57 16.88 H21.63 A1.02 1.02 0 0 1 21.63 18.92 H14.57 A1.02 1.02 0 0 1 14.57 16.88 Z M11.77 21.03 H15.18 A1.02 1.02 0 0 1 15.18 23.07 H11.77 A1.02 1.02 0 0 1 11.77 21.03 Z";

// Anatomical parts derived verbatim from the cubic curves above.
const STEM_PATH =
  "M6.4 25.9 C5.6 27.0, 4.7 28.15, 4.15 28.75 A0.5 0.5 0 0 0 4.95 29.35 C5.7 28.5, 6.7 27.6, 7.7 26.8 L7.4 26.15 L6.2 25.75 Z";
const LOBE_LEFT_PATH =
  "M5.98 26.60 C9.38 21.00, 16.38 9.00, 26.78 3.40 C12.73 1.88, 3.64 11.71, 6.40 25.90 Z";
const LOBE_RIGHT_PATH =
  "M7.22 26.60 C10.56 21.10, 17.37 9.42, 27.47 3.70 C30.01 15.84, 18.31 30.17, 7.70 26.80 Z";
const BLADE_COMBINED_PATH =
  "M27.4 3.4 C13.0 1.6, 3.6 11.5, 6.4 25.9 L7.7 26.8 C18.4 30.2, 30.2 15.6, 27.4 3.4 Z M7.22 26.60 C10.62 21.0, 17.62 9.0, 28.02 3.40 L26.78 3.40 C16.38 9.0, 9.38 21.0, 5.98 26.60 Z";
const MIDRIB_CENTER_PATH = "M6.60 26.60 C10.00 21.00, 17.00 9.00, 27.40 3.40";
// Trimmed slightly inside the tip so round stroke caps never protrude past the blade apex.
const MIDRIB_INNER_PATH = "M7.15 25.70 C10.40 20.30, 17.05 9.15, 26.45 4.00";

const LINE_H = 2.04;
const LINES = [
  { id: "line-1", x: 20.54, y: 8.58, w: 5.02, cy: 9.6 },
  { id: "line-2", x: 16.74, y: 12.73, w: 7.83, cy: 13.75 },
  { id: "line-3", x: 13.55, y: 16.88, w: 9.1, cy: 17.9 },
  { id: "line-4", x: 10.75, y: 21.03, w: 5.45, cy: 22.05 },
];

const STEM_PIVOT = "4.55px 29.05px";
const JUNCTION_PIVOT = "6.6px 26.6px";
const CENTER_PIVOT = "16px 16px";
const MIDRIB_ANGLE = 41.7;

const svgEl = (tag, attrs = {}, children = []) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of children) node.append(child);
  return node;
};

let maskSeq = 0;

/**
 * Builds an anatomical Leaf `<svg>` element.
 * mode: "whole" | "stem" | "veins"
 * options: { guides?: boolean }
 */
export function buildLeafSvg(mode = "veins", { guides = false } = {}) {
  const uid = `lm-${++maskSeq}`;
  const svg = svgEl("svg", {
    viewBox: "0 0 32 32",
    "aria-hidden": "true",
    class: "lm-svg",
    "data-lm-mode": mode,
  });

  if (mode === "whole") {
    const whole = svgEl("g", { "data-lm-part": "whole" }, [
      svgEl("path", {
        class: "lm-tone",
        "fill-rule": "evenodd",
        d: ORIGINAL_ICON_PATH,
      }),
    ]);
    whole.style.transformBox = "view-box";
    whole.style.transformOrigin = CENTER_PIVOT;
    svg.append(whole);
  } else if (mode === "stem") {
    const root = svgEl("g", { "data-lm-part": "leaf" });
    root.style.transformBox = "view-box";
    root.style.transformOrigin = STEM_PIVOT;

    const stem = svgEl("path", {
      class: "lm-tone",
      "data-lm-part": "stem",
      d: STEM_PATH,
    });
    const blade = svgEl("g", { "data-lm-part": "blade" }, [
      svgEl("path", {
        class: "lm-tone",
        "fill-rule": "evenodd",
        d:
          BLADE_COMBINED_PATH +
          " " +
          LINES.map(
            (l) =>
              `M${(l.x + 1.02).toFixed(2)} ${l.y.toFixed(2)} H${(l.x + l.w - 1.02).toFixed(2)} A1.02 1.02 0 0 1 ${(l.x + l.w - 1.02).toFixed(2)} ${(l.y + LINE_H).toFixed(2)} H${(l.x + 1.02).toFixed(2)} A1.02 1.02 0 0 1 ${(l.x + 1.02).toFixed(2)} ${l.y.toFixed(2)} Z`,
          ).join(" "),
      }),
    ]);
    blade.style.transformBox = "view-box";
    blade.style.transformOrigin = JUNCTION_PIVOT;

    root.append(stem, blade);
    svg.append(root);
  } else {
    // Full anatomical mode: stem + left lobe + right lobe (with true alpha-transparent
    // masked paragraph lines) + optional midrib/line highlight channels (opacity 0 at rest).
    const maskId = `${uid}-lines`;
    const maskRects = LINES.map((l) => {
      const rect = svgEl("rect", {
        x: l.x,
        y: l.y,
        width: l.w,
        height: LINE_H,
        rx: 1.02,
        fill: "#000",
        "data-lm-part": l.id,
      });
      rect.style.transformBox = "view-box";
      rect.style.transformOrigin = `${l.x}px ${l.cy}px`;
      return rect;
    });

    const mask = svgEl(
      "mask",
      {
        id: maskId,
        maskUnits: "userSpaceOnUse",
        x: -10,
        y: -10,
        width: 52,
        height: 52,
      },
      [
        svgEl("rect", { x: -10, y: -10, width: 52, height: 52, fill: "#fff" }),
        ...maskRects,
      ],
    );

    const defs = svgEl("defs", {}, [mask]);

    const root = svgEl("g", { "data-lm-part": "leaf" });
    root.style.transformBox = "view-box";
    root.style.transformOrigin = STEM_PIVOT;

    const stem = svgEl("path", {
      class: "lm-tone",
      "data-lm-part": "stem",
      d: STEM_PATH,
    });
    stem.style.transformBox = "view-box";
    stem.style.transformOrigin = STEM_PIVOT;

    const blade = svgEl("g", { "data-lm-part": "blade" });
    blade.style.transformBox = "view-box";
    blade.style.transformOrigin = JUNCTION_PIVOT;

    // Left lobe folds cleanly around the diagonal midrib axis.
    const lobeLeftFold = svgEl("g", { "data-lm-part": "lobe-left" }, [
      svgEl("g", { transform: `rotate(${-MIDRIB_ANGLE}) translate(-6.6 -26.6)` }, [
        svgEl("path", { class: "lm-tone", d: LOBE_LEFT_PATH }),
      ]),
    ]);
    lobeLeftFold.style.transformBox = "view-box";
    lobeLeftFold.style.transformOrigin = "0px 0px";
    const lobeLeftAxis = svgEl(
      "g",
      { transform: `translate(6.6 26.6) rotate(${MIDRIB_ANGLE})` },
      [lobeLeftFold],
    );

    // Right lobe folds cleanly around the same axis, wearing the negative-space line mask.
    const lineGlints = LINES.map((l) => {
      const glint = svgEl("rect", {
        x: l.x,
        y: l.y,
        width: l.w,
        height: LINE_H,
        rx: 1.02,
        "data-lm-part": `glint-${l.id}`,
        opacity: "0",
      });
      glint.style.transformBox = "view-box";
      glint.style.transformOrigin = `${l.x}px ${l.cy}px`;
      return glint;
    });

    const lobeRightFold = svgEl("g", { "data-lm-part": "lobe-right" }, [
      svgEl("g", { transform: `rotate(${-MIDRIB_ANGLE}) translate(-6.6 -26.6)` }, [
        svgEl("path", {
          class: "lm-tone",
          d: LOBE_RIGHT_PATH,
          mask: `url(#${maskId})`,
        }),
        ...lineGlints,
      ]),
    ]);
    lobeRightFold.style.transformBox = "view-box";
    lobeRightFold.style.transformOrigin = "0px 0px";
    const lobeRightAxis = svgEl(
      "g",
      { transform: `translate(6.6 26.6) rotate(${MIDRIB_ANGLE})` },
      [lobeRightFold],
    );

    // Midrib highlight vein (invisible at rest; sits inside the blade tip so caps never poke out).
    const midribGlint = svgEl("path", {
      d: MIDRIB_INNER_PATH,
      fill: "none",
      "stroke-width": "1.32",
      "stroke-linecap": "round",
      pathLength: "100",
      "stroke-dasharray": "38 120",
      "stroke-dashoffset": "42",
      opacity: "0",
      "data-lm-part": "midrib-glint",
    });

    blade.append(lobeLeftAxis, lobeRightAxis, midribGlint);
    root.append(stem, blade);
    svg.append(defs, root);
  }

  if (guides) {
    svg.append(buildGuidesOverlay());
  }
  return svg;
}

function buildGuidesOverlay() {
  return svgEl("g", { class: "lm-guides", "aria-hidden": "true" }, [
    svgEl("path", {
      d: MIDRIB_CENTER_PATH,
      fill: "none",
      stroke: "var(--lf-accent)",
      "stroke-width": "0.35",
      "stroke-dasharray": "1.1 0.9",
    }),
    ...LINES.map((l) =>
      svgEl("rect", {
        x: l.x - 0.15,
        y: l.y - 0.15,
        width: l.w + 0.3,
        height: LINE_H + 0.3,
        rx: 1.15,
        fill: "none",
        stroke: "var(--lf-ok)",
        "stroke-width": "0.28",
        "stroke-dasharray": "0.8 0.7",
      }),
    ),
    svgEl("circle", {
      cx: "4.55",
      cy: "29.05",
      r: "1.1",
      fill: "var(--lf-danger)",
      stroke: "var(--lf-paper)",
      "stroke-width": "0.35",
    }),
    svgEl("circle", {
      cx: "6.6",
      cy: "26.6",
      r: "0.75",
      fill: "var(--lf-warn)",
      stroke: "var(--lf-paper)",
      "stroke-width": "0.25",
    }),
  ]);
}

// Baseline whole-mark motions (pre-anatomical wobbles).
const EXISTING_MOTIONS = {
  nod: {
    duration: 320,
    frames: [
      { transform: "none", easing: "ease-out" },
      { transform: "rotate(-12deg) scale(1.15)", offset: 0.35, easing: "ease-out" },
      { transform: "rotate(6deg)", offset: 0.7, easing: "ease-out" },
      { transform: "none" },
    ],
  },
  shake: {
    duration: 360,
    frames: [
      { transform: "none", easing: "ease-in-out" },
      {
        transform: "translateX(-3px) rotate(-5deg)",
        offset: 0.14,
        easing: "ease-in-out",
      },
      {
        transform: "translateX(3px) rotate(5deg)",
        offset: 0.36,
        easing: "ease-in-out",
      },
      {
        transform: "translateX(-2px) rotate(-3deg)",
        offset: 0.58,
        easing: "ease-in-out",
      },
      { transform: "translateX(1px) rotate(1deg)", offset: 0.8, easing: "ease-in-out" },
      { transform: "none" },
    ],
  },
  perk: {
    duration: 320,
    frames: [
      { transform: "none", easing: "ease-out" },
      { transform: "translateY(-3px) scale(1.14)", offset: 0.4, easing: "ease-out" },
      { transform: "translateY(0.5px) scale(0.98)", offset: 0.75, easing: "ease-out" },
      { transform: "none" },
    ],
  },
  sway: {
    duration: 420,
    frames: [
      { transform: "none", easing: "ease-in-out" },
      { transform: "rotate(10deg)", offset: 0.22, easing: "ease-in-out" },
      { transform: "rotate(-6deg)", offset: 0.55, easing: "ease-in-out" },
      { transform: "rotate(2.5deg)", offset: 0.82, easing: "ease-in-out" },
      { transform: "none" },
    ],
  },
  twirl: {
    duration: 420,
    frames: [
      { transform: "rotate(0deg)", easing: "ease-in" },
      { transform: "rotate(180deg) scale(1.15)", offset: 0.5, easing: "ease-out" },
      { transform: "rotate(360deg)" },
    ],
  },
  beckon: {
    duration: 400,
    frames: [
      { transform: "none", easing: "ease-in-out" },
      {
        transform: "rotate(14deg) translateX(1px)",
        offset: 0.2,
        easing: "ease-in-out",
      },
      { transform: "none", offset: 0.45, easing: "ease-in-out" },
      {
        transform: "rotate(14deg) translateX(1px)",
        offset: 0.7,
        easing: "ease-in-out",
      },
      { transform: "none" },
    ],
  },
};

const EXISTING_MAP = {
  notice: "nod",
  walk: "nod",
  error: "shake",
  miss: "shake",
  delivery: "perk",
  version: "sway",
  reply: "sway",
  "new-question": "beckon",
  "questions-empty": "twirl",
  send: "nod",
  resolve: "nod",
};

const FULL_ONLY_MOMENTS = new Set([
  "delivered",
  "awaiting-user",
  "draft-kept",
  "press",
]);

const INK_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const LEAF_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const SOFT_EASE = "cubic-bezier(0.42, 0, 0.2, 1)";

const FEEL = {
  existing: { amp: 1.0, time: 1.0, bounce: false },
  quiet: { amp: 0.52, time: 0.85, bounce: false },
  living: { amp: 1.0, time: 1.0, bounce: true },
  expressive: { amp: 1.45, time: 1.08, bounce: true },
};

const TONE_BY_MOMENT = {
  delivery: "working",
  version: "ready",
  reply: "ready",
  "new-question": "ready",
  "questions-empty": "ready",
  notice: "ready",
  walk: "ready",
  error: "blocked",
  miss: "ready",
  send: "ready",
  resolve: "ready",
  delivered: "ready",
  "draft-kept": "ready",
  "awaiting-user": "working",
  working: "working",
  away: "away",
  blocked: "blocked",
  press: "ready",
};

export function toneForMoment(moment) {
  return TONE_BY_MOMENT[moment] ?? "ready";
}

function getPart(svg, name) {
  return svg.querySelector(`[data-lm-part="${name}"]`);
}

/**
 * Plays a gesture on `svg` according to the active 5-axis configuration.
 * Returns { animations, duration, label, loop } so the UI can scrub/replay cleanly.
 */
export function playGesture(
  svg,
  moment,
  config,
  { speed = 1, reduced = false, walkStep = 0 } = {},
) {
  const animations = [];
  const scaleTime = (ms) => ms / speed;
  const run = (el, keyframes, opts) => {
    if (!el || !keyframes.length) return;
    const anim = el.animate(keyframes, {
      duration: scaleTime(opts.duration),
      delay: scaleTime(opts.delay ?? 0),
      easing: opts.easing ?? "linear",
      iterations: opts.iterations ?? 1,
      direction: opts.direction ?? "normal",
      fill: opts.fill ?? "none",
    });
    animations.push(anim);
    return anim;
  };

  if (reduced) {
    if (moment !== "working" && moment !== "away" && moment !== "blocked") {
      run(svg, [{ opacity: 0.72 }, { opacity: 1 }], {
        duration: 150,
        easing: "ease-out",
      });
    }
    return { animations, duration: 150, label: "reduced-motion fade", loop: false };
  }

  const { articulation, personality, coverage, glimmer } = config;
  const wholeTarget = getPart(svg, "whole");

  if (coverage !== "full" && FULL_ONLY_MOMENTS.has(moment)) {
    return { animations, duration: 0, label: "silent", loop: false };
  }

  const effectiveMoment = (() => {
    if (coverage === "current") {
      if (moment === "version") return "reply-same-as-version";
      if (moment === "walk" || moment === "send" || moment === "resolve")
        return "notice";
      if (moment === "miss") return "error";
    }
    return moment;
  })();

  if (effectiveMoment === "working") {
    return playWorkingLoop(svg, config, { run, animations });
  }
  if (effectiveMoment === "away" || effectiveMoment === "blocked") {
    return { animations, duration: 0, label: effectiveMoment, loop: false };
  }

  if (articulation === "whole" || personality === "existing") {
    const key = EXISTING_MAP[moment];
    if (!key) return { animations, duration: 0, label: "silent", loop: false };
    const def = EXISTING_MOTIONS[key];
    const target = wholeTarget ?? getPart(svg, "leaf") ?? svg;
    run(target, def.frames, { duration: def.duration, easing: "linear" });
    return { animations, duration: def.duration, label: `whole · ${key}`, loop: false };
  }

  const feel = FEEL[personality] ?? FEEL.living;
  const a = feel.amp;
  const t = feel.time;
  const useVeins = articulation === "veins";
  const useGlint = useVeins && glimmer === "channel";

  const leaf = getPart(svg, "leaf");
  const blade = getPart(svg, "blade");
  const lobeL = getPart(svg, "lobe-left");
  const lobeR = getPart(svg, "lobe-right");
  const lines = LINES.map((l) => getPart(svg, l.id));
  const glints = LINES.map((l) => getPart(svg, `glint-${l.id}`));
  const midribGlint = getPart(svg, "midrib-glint");

  // Keep color inside keyframes rather than inline styles so `fill: "none"` reverts cleanly.
  const pulseGlint = (index, delay, duration, color = "currentColor") => {
    if (!useGlint || !glints[index]) return;
    run(
      glints[index],
      [
        { opacity: 0, fill: color, transform: "scaleX(0.2)" },
        { opacity: 0.45, fill: color, transform: "scaleX(1)", offset: 0.3 },
        { opacity: 0, fill: color, transform: "scaleX(1)" },
      ],
      { duration, delay, easing: INK_EASE },
    );
  };

  const shootMidrib = (delay, duration, color = "currentColor", full = false) => {
    if (!useGlint || !midribGlint) return;
    run(
      midribGlint,
      full
        ? [
            {
              strokeDasharray: "100 120",
              strokeDashoffset: "100",
              opacity: 0,
              stroke: color,
            },
            {
              strokeDasharray: "100 120",
              strokeDashoffset: "0",
              opacity: 0.78,
              stroke: color,
              offset: 0.55,
            },
            {
              strokeDasharray: "100 120",
              strokeDashoffset: "0",
              opacity: 0,
              stroke: color,
            },
          ]
        : [
            {
              strokeDasharray: "38 120",
              strokeDashoffset: "38",
              opacity: 0,
              stroke: color,
            },
            {
              strokeDasharray: "38 120",
              strokeDashoffset: "-25",
              opacity: 0.9,
              stroke: color,
              offset: 0.32,
            },
            {
              strokeDasharray: "38 120",
              strokeDashoffset: "-105",
              opacity: 0,
              stroke: color,
            },
          ],
      { duration, delay, easing: full ? INK_EASE : LEAF_EASE },
    );
  };

  let total = 360;
  let label = moment;
  const key = effectiveMoment === "reply-same-as-version" ? "reply" : effectiveMoment;

  switch (key) {
    case "delivery": {
      total = Math.round(520 * t);
      label = useVeins ? "unfurl · wake" : "stem lift";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `rotate(${(-4.5 * a).toFixed(1)}deg)`,
            offset: 0.32,
            easing: SOFT_EASE,
          },
          ...(feel.bounce
            ? [
                {
                  transform: `rotate(${(1.8 * a).toFixed(1)}deg)`,
                  offset: 0.7,
                  easing: LEAF_EASE,
                },
              ]
            : []),
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      run(
        blade,
        [
          {
            transform: `rotate(${(7 * a).toFixed(1)}deg) scale(0.96)`,
            easing: LEAF_EASE,
          },
          {
            transform: `rotate(${(-6 * a).toFixed(1)}deg) scale(${(1 + 0.05 * a).toFixed(3)})`,
            offset: 0.38,
            easing: SOFT_EASE,
          },
          ...(feel.bounce
            ? [
                {
                  transform: `rotate(${(2.4 * a).toFixed(1)}deg) scale(0.99)`,
                  offset: 0.74,
                  easing: LEAF_EASE,
                },
              ]
            : []),
          { transform: "none" },
        ],
        { duration: total },
      );
      if (useVeins) {
        const lobeOpen = [
          {
            transform: `scaleX(${(1 - 0.14 * Math.min(a, 1.3)).toFixed(3)})`,
            easing: LEAF_EASE,
          },
          {
            transform: `scaleX(${(1 + 0.06 * a).toFixed(3)})`,
            offset: 0.45,
            easing: SOFT_EASE,
          },
          { transform: "scaleX(1)" },
        ];
        run(lobeL, lobeOpen, { duration: Math.round(440 * t) });
        run(lobeR, lobeOpen, { duration: Math.round(440 * t), delay: 25 });
        lines.forEach((line, i) => {
          run(
            line,
            [
              { transform: "scaleX(0.3)", easing: INK_EASE },
              {
                transform: `scaleX(${(1 + 0.08 * a).toFixed(3)})`,
                offset: 0.65,
                easing: SOFT_EASE,
              },
              { transform: "scaleX(1)" },
            ],
            { duration: Math.round(300 * t), delay: Math.round(40 + i * 48 * t) },
          );
          pulseGlint(
            i,
            Math.round(60 + i * 48 * t),
            Math.round(280 * t),
            "currentColor",
          );
        });
        shootMidrib(0, Math.round(460 * t), "currentColor");
      }
      break;
    }

    case "version": {
      total = Math.round(640 * t);
      label = useVeins ? "lines rewrite off margin" : "poised stem bow";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `rotate(${(-4.2 * a).toFixed(1)}deg)`,
            offset: 0.28,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(1.5 * a).toFixed(1)}deg)`,
            offset: 0.72,
            easing: LEAF_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        run(
          lobeL,
          [
            { transform: "scaleX(1)", easing: SOFT_EASE },
            {
              transform: `scaleX(${(1 - 0.08 * a).toFixed(3)})`,
              offset: 0.25,
              easing: LEAF_EASE,
            },
            { transform: "scaleX(1)" },
          ],
          { duration: Math.round(520 * t) },
        );
        lines.forEach((line, i) => {
          run(
            line,
            [
              { transform: "scaleX(1)", easing: "ease-in" },
              { transform: "scaleX(0.06)", offset: 0.24, easing: INK_EASE },
              {
                transform: `scaleX(${(1 + 0.06 * a).toFixed(3)})`,
                offset: 0.78,
                easing: SOFT_EASE,
              },
              { transform: "scaleX(1)" },
            ],
            { duration: Math.round(430 * t), delay: Math.round(i * 58 * t) },
          );
          pulseGlint(
            i,
            Math.round(115 + i * 58 * t),
            Math.round(290 * t),
            "currentColor",
          );
        });
        shootMidrib(0, Math.round(520 * t), "currentColor", true);
      } else {
        run(
          blade,
          [
            { transform: "none", easing: LEAF_EASE },
            {
              transform: `rotate(${(-5.5 * a).toFixed(1)}deg)`,
              offset: 0.35,
              easing: SOFT_EASE,
            },
            { transform: "none" },
          ],
          { duration: total },
        );
      }
      break;
    }

    case "reply": {
      total = Math.round(500 * t);
      label = useVeins ? "breeze sway + new line" : "stem breeze sway";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(8.5 * a).toFixed(1)}deg)`,
            offset: 0.25,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(-4.2 * a).toFixed(1)}deg)`,
            offset: 0.58,
            easing: SOFT_EASE,
          },
          ...(feel.bounce
            ? [
                {
                  transform: `rotate(${(1.6 * a).toFixed(1)}deg)`,
                  offset: 0.82,
                  easing: LEAF_EASE,
                },
              ]
            : []),
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      run(
        blade,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(4.5 * a).toFixed(1)}deg)`,
            offset: 0.33,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(-2.5 * a).toFixed(1)}deg)`,
            offset: 0.66,
            easing: LEAF_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total, delay: 20 },
      );
      if (useVeins) {
        run(
          lines[2],
          [
            { transform: "scaleX(0.05)", easing: INK_EASE },
            {
              transform: `scaleX(${(1 + 0.1 * a).toFixed(3)})`,
              offset: 0.72,
              easing: SOFT_EASE,
            },
            { transform: "scaleX(1)" },
          ],
          { duration: Math.round(350 * t), delay: Math.round(70 * t) },
        );
        pulseGlint(2, Math.round(90 * t), Math.round(330 * t), "currentColor");
        [0, 1, 3].forEach((idx, k) => {
          run(
            lines[idx],
            [
              { transform: "scaleX(1)", easing: SOFT_EASE },
              {
                transform: `scaleX(${(1 - 0.1 * a).toFixed(3)})`,
                offset: 0.4,
                easing: LEAF_EASE,
              },
              { transform: "scaleX(1)" },
            ],
            { duration: Math.round(280 * t), delay: Math.round(k * 32 * t) },
          );
        });
      }
      break;
    }

    case "new-question": {
      total = Math.round(580 * t);
      label = useVeins ? "double lean + prompt tap" : "double stem lean";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(9 * a).toFixed(1)}deg)`,
            offset: 0.2,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(1.5 * a).toFixed(1)}deg)`,
            offset: 0.44,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(8.5 * a).toFixed(1)}deg)`,
            offset: 0.68,
            easing: SOFT_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        run(
          lobeR,
          [
            { transform: "scaleX(1)", easing: SOFT_EASE },
            {
              transform: `scaleX(${(1 + 0.08 * a).toFixed(3)})`,
              offset: 0.22,
              easing: SOFT_EASE,
            },
            { transform: "scaleX(1)", offset: 0.46, easing: SOFT_EASE },
            {
              transform: `scaleX(${(1 + 0.08 * a).toFixed(3)})`,
              offset: 0.7,
              easing: SOFT_EASE,
            },
            { transform: "scaleX(1)" },
          ],
          { duration: total },
        );
        run(
          lines[3],
          [
            { transform: "scaleX(1) scaleY(1)", easing: LEAF_EASE },
            {
              transform: `scaleX(${(1 + 0.24 * a).toFixed(3)}) scaleY(1.25)`,
              offset: 0.2,
              easing: SOFT_EASE,
            },
            { transform: "scaleX(1) scaleY(1)", offset: 0.44, easing: LEAF_EASE },
            {
              transform: `scaleX(${(1 + 0.24 * a).toFixed(3)}) scaleY(1.25)`,
              offset: 0.68,
              easing: SOFT_EASE,
            },
            { transform: "scaleX(1) scaleY(1)" },
          ],
          { duration: total },
        );
        pulseGlint(3, Math.round(40 * t), Math.round(230 * t), "var(--lf-ok)");
        pulseGlint(3, Math.round(290 * t), Math.round(230 * t), "var(--lf-ok)");
        shootMidrib(0, Math.round(420 * t), "var(--lf-ok)");
      }
      break;
    }

    case "questions-empty": {
      if (personality === "expressive") {
        total = Math.round(720 * t);
        label = "joyful flutter-spin + unfurl";
        run(
          leaf,
          [
            {
              transform: "rotate(0deg) scale(1)",
              easing: "cubic-bezier(0.35, 0, 0.2, 1)",
            },
            { transform: "rotate(180deg) scale(1.1)", offset: 0.48, easing: LEAF_EASE },
            { transform: "rotate(360deg) scale(1)" },
          ],
          { duration: total },
        );
      } else if (personality === "quiet") {
        total = Math.round(520 * t);
        label = "calm vein align";
        run(
          leaf,
          [
            { transform: "scale(1)", easing: LEAF_EASE },
            { transform: "scale(1.04)", offset: 0.45, easing: SOFT_EASE },
            { transform: "scale(1)" },
          ],
          { duration: total },
        );
      } else {
        total = Math.round(680 * t);
        label = useVeins ? "unfurl + bottom-up check" : "tall stem unfurl";
        run(
          leaf,
          [
            { transform: "rotate(0deg) scale(1)", easing: LEAF_EASE },
            {
              transform: `rotate(${(-10 * a).toFixed(1)}deg) scale(${(1 + 0.08 * a).toFixed(3)})`,
              offset: 0.36,
              easing: SOFT_EASE,
            },
            {
              transform: `rotate(${(3.5 * a).toFixed(1)}deg) scale(1.02)`,
              offset: 0.72,
              easing: LEAF_EASE,
            },
            { transform: "rotate(0deg) scale(1)" },
          ],
          { duration: total },
        );
      }
      if (useVeins) {
        const openWide = [
          { transform: "scaleX(1)", easing: LEAF_EASE },
          {
            transform: `scaleX(${(1 + 0.1 * a).toFixed(3)})`,
            offset: 0.4,
            easing: SOFT_EASE,
          },
          { transform: "scaleX(1)" },
        ];
        run(lobeL, openWide, { duration: Math.round(580 * t) });
        run(lobeR, openWide, { duration: Math.round(580 * t) });
        [3, 2, 1, 0].forEach((idx, step) => {
          run(
            lines[idx],
            [
              { transform: "scaleX(1) scaleY(1)", easing: INK_EASE },
              {
                transform: `scaleX(${(1 + 0.12 * a).toFixed(3)}) scaleY(1.22)`,
                offset: 0.42,
                easing: SOFT_EASE,
              },
              { transform: "scaleX(1) scaleY(1)" },
            ],
            { duration: Math.round(300 * t), delay: Math.round(step * 62 * t) },
          );
          pulseGlint(
            idx,
            Math.round(step * 62 * t),
            Math.round(280 * t),
            "var(--lf-ok)",
          );
        });
        shootMidrib(0, Math.round(560 * t), "var(--lf-ok)", true);
      }
      break;
    }

    case "notice": {
      total = Math.round(260 * t);
      label = useVeins ? "stem nod + ink stamp" : "crisp stem nod";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `rotate(${(-6.2 * a).toFixed(1)}deg)`,
            offset: 0.36,
            easing: SOFT_EASE,
          },
          ...(feel.bounce
            ? [
                {
                  transform: `rotate(${(1.6 * a).toFixed(1)}deg)`,
                  offset: 0.74,
                  easing: LEAF_EASE,
                },
              ]
            : []),
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        lines.forEach((line, i) => {
          run(
            line,
            [
              { transform: "scaleY(1)", easing: LEAF_EASE },
              { transform: "scaleY(0.76)", offset: 0.35, easing: SOFT_EASE },
              { transform: "scaleY(1)" },
            ],
            { duration: Math.round(180 * t), delay: i * 16 },
          );
        });
      }
      break;
    }

    case "walk": {
      total = Math.round(240 * t);
      const activeIdx = walkStep % 4;
      label = useVeins ? `line ${activeIdx + 1} of 4 tick` : "tiny step nod";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `rotate(${(2.8 * a).toFixed(1)}deg)`,
            offset: 0.4,
            easing: LEAF_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        run(
          lines[activeIdx],
          [
            { transform: "scaleX(1) scaleY(1)", easing: INK_EASE },
            {
              transform: `scaleX(${(1 + 0.16 * a).toFixed(3)}) scaleY(1.36)`,
              offset: 0.36,
              easing: SOFT_EASE,
            },
            { transform: "scaleX(1) scaleY(1)" },
          ],
          { duration: total },
        );
        pulseGlint(activeIdx, 0, total, "var(--lf-ok)");
      }
      break;
    }

    case "error": {
      total = Math.round(440 * t);
      label = useVeins ? "stem recoil + line stagger" : "pivoted recoil";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(-8.5 * a).toFixed(1)}deg)`,
            offset: 0.18,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(7 * a).toFixed(1)}deg)`,
            offset: 0.42,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(-4 * a).toFixed(1)}deg)`,
            offset: 0.64,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(1.8 * a).toFixed(1)}deg)`,
            offset: 0.82,
            easing: SOFT_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        const pinch = [
          { transform: "scaleX(1)", easing: "ease-out" },
          {
            transform: `scaleX(${(1 - 0.12 * Math.min(a, 1.3)).toFixed(3)})`,
            offset: 0.25,
            easing: SOFT_EASE,
          },
          { transform: "scaleX(1)" },
        ];
        run(lobeL, pinch, { duration: Math.round(360 * t) });
        run(lobeR, pinch, { duration: Math.round(360 * t) });
        // Strong staggered margin displacement so lines visibly snap off-axis and recover.
        const offsets = [-2.6, 2.8, -2.3, 1.9];
        lines.forEach((line, i) => {
          const dx = (offsets[i] * a).toFixed(2);
          run(
            line,
            [
              { transform: "translateX(0px)" },
              { transform: `translateX(${dx}px)`, offset: 0.22 },
              { transform: `translateX(${(-dx * 0.72).toFixed(2)}px)`, offset: 0.5 },
              { transform: `translateX(${(dx * 0.35).toFixed(2)}px)`, offset: 0.76 },
              { transform: "translateX(0px)" },
            ],
            { duration: total, easing: "ease-in-out" },
          );
          pulseGlint(i, 0, Math.round(280 * t), "var(--lf-danger)");
        });
      }
      break;
    }

    case "miss": {
      total = Math.round(230 * t);
      label = "light tip flick";
      run(
        blade,
        [
          { transform: "rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `rotate(${(-7.5 * a).toFixed(1)}deg)`,
            offset: 0.28,
            easing: SOFT_EASE,
          },
          {
            transform: `rotate(${(4.5 * a).toFixed(1)}deg)`,
            offset: 0.64,
            easing: LEAF_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      break;
    }

    case "send": {
      total = Math.round(360 * t);
      label = useVeins ? "dispatch upward off blade" : "upward tip lift";
      run(
        leaf,
        [
          { transform: "translate(0px, 0px) rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `translate(${(0.9 * a).toFixed(2)}px, ${(-1.1 * a).toFixed(2)}px) rotate(${(-5 * a).toFixed(1)}deg)`,
            offset: 0.38,
            easing: SOFT_EASE,
          },
          { transform: "translate(0px, 0px) rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        [2, 3].forEach((idx, k) => {
          run(
            lines[idx],
            [
              { transform: "translateX(0px) scaleX(1)", opacity: 1, easing: "ease-in" },
              {
                transform: `translateX(${(2.6 * a).toFixed(2)}px) scaleX(0.35)`,
                opacity: 0.2,
                offset: 0.36,
                easing: INK_EASE,
              },
              {
                transform: "translateX(0px) scaleX(0.15)",
                opacity: 1,
                offset: 0.38,
                easing: INK_EASE,
              },
              { transform: "translateX(0px) scaleX(1)", opacity: 1 },
            ],
            { duration: Math.round(320 * t), delay: k * 35 },
          );
        });
        shootMidrib(0, Math.round(340 * t), "var(--lf-ok)");
      }
      break;
    }

    case "resolve": {
      total = Math.round(350 * t);
      label = useVeins ? "line tucks shut + calm bow" : "calm closing bow";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(4.8 * a).toFixed(1)}deg)`,
            offset: 0.42,
            easing: LEAF_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        run(
          lines[2],
          [
            { transform: "scaleX(1)", opacity: 1, easing: "ease-in" },
            { transform: "scaleX(0.08)", opacity: 0.3, offset: 0.44, easing: INK_EASE },
            { transform: "scaleX(1)", opacity: 1 },
          ],
          { duration: total },
        );
        const tuck = [
          { transform: "scaleX(1)", easing: SOFT_EASE },
          {
            transform: `scaleX(${(1 - 0.08 * a).toFixed(3)})`,
            offset: 0.4,
            easing: LEAF_EASE,
          },
          { transform: "scaleX(1)" },
        ];
        run(lobeL, tuck, { duration: total });
        run(lobeR, tuck, { duration: total });
      }
      break;
    }

    case "delivered": {
      total = Math.round(300 * t);
      label = useVeins ? "double-vein receipt" : "double micro-nod";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: LEAF_EASE },
          {
            transform: `rotate(${(-3.8 * a).toFixed(1)}deg)`,
            offset: 0.25,
            easing: SOFT_EASE,
          },
          { transform: "rotate(0deg)", offset: 0.5, easing: LEAF_EASE },
          {
            transform: `rotate(${(-2.6 * a).toFixed(1)}deg)`,
            offset: 0.75,
            easing: SOFT_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        pulseGlint(3, 0, Math.round(140 * t), "currentColor");
        pulseGlint(2, Math.round(110 * t), Math.round(160 * t), "currentColor");
      }
      break;
    }

    case "draft-kept": {
      total = Math.round(310 * t);
      label = "bookmark line tuck";
      if (useVeins) {
        run(
          lines[3],
          [
            { transform: "scaleX(1)", easing: SOFT_EASE },
            { transform: "scaleX(0.42)", offset: 0.45, easing: INK_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: total },
        );
      }
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(3.2 * a).toFixed(1)}deg)`,
            offset: 0.45,
            easing: LEAF_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      break;
    }

    case "awaiting-user": {
      total = Math.round(520 * t);
      label = "double margin knock";
      run(
        leaf,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          {
            transform: `rotate(${(6 * a).toFixed(1)}deg)`,
            offset: 0.18,
            easing: SOFT_EASE,
          },
          { transform: "rotate(0deg)", offset: 0.36, easing: SOFT_EASE },
          {
            transform: `rotate(${(6 * a).toFixed(1)}deg)`,
            offset: 0.56,
            easing: SOFT_EASE,
          },
          { transform: "rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        pulseGlint(0, 0, Math.round(210 * t), "var(--lf-warn)");
        pulseGlint(0, Math.round(190 * t), Math.round(210 * t), "var(--lf-warn)");
      }
      break;
    }

    case "press": {
      total = Math.round(240 * t);
      label = "tactile press + release";
      run(
        leaf,
        [
          { transform: "scale(1) rotate(0deg)", easing: "ease-out" },
          {
            transform: `scale(${(1 - 0.08 * Math.min(a, 1.2)).toFixed(3)}) rotate(${(3.5 * a).toFixed(1)}deg)`,
            offset: 0.25,
            easing: LEAF_EASE,
          },
          { transform: "scale(1.02) rotate(-1deg)", offset: 0.72, easing: SOFT_EASE },
          { transform: "scale(1) rotate(0deg)" },
        ],
        { duration: total },
      );
      if (useVeins) {
        const squeeze = [
          { transform: "scaleX(1)" },
          {
            transform: `scaleX(${(1 - 0.11 * Math.min(a, 1.2)).toFixed(3)})`,
            offset: 0.28,
          },
          { transform: "scaleX(1)" },
        ];
        run(lobeL, squeeze, { duration: total, easing: LEAF_EASE });
        run(lobeR, squeeze, { duration: total, easing: LEAF_EASE });
      }
      break;
    }
  }

  return { animations, duration: total, label, loop: false };
}

function playWorkingLoop(svg, config, { run, animations }) {
  const { working, articulation, glimmer } = config;
  const leaf = getPart(svg, "leaf");
  const lobeL = getPart(svg, "lobe-left");
  const lobeR = getPart(svg, "lobe-right");
  const lines = LINES.map((l) => getPart(svg, l.id));
  const glints = LINES.map((l) => getPart(svg, `glint-${l.id}`));
  const midribGlint = getPart(svg, "midrib-glint");

  if (working === "still" || articulation === "whole") {
    return { animations, duration: 0, label: "still (sheen on words)", loop: false };
  }
  if (working === "sap" && articulation === "veins") {
    if (glimmer === "channel" && midribGlint) {
      run(
        midribGlint,
        [
          {
            strokeDasharray: "38 120",
            strokeDashoffset: "42",
            opacity: 0.92,
            stroke: "currentColor",
          },
          {
            strokeDasharray: "38 120",
            strokeDashoffset: "-115",
            opacity: 0.92,
            stroke: "currentColor",
          },
        ],
        { duration: 2200, iterations: Infinity, easing: "steps(24)" },
      );
      return { animations, duration: 2200, label: "midrib sap pulse", loop: true };
    }
    const purePulse = [{ opacity: 1 }, { opacity: 0.72 }, { opacity: 1 }];
    run(lobeL, purePulse, {
      duration: 2200,
      iterations: Infinity,
      easing: "ease-in-out",
    });
    run(lobeR, purePulse, {
      duration: 2200,
      delay: 140,
      iterations: Infinity,
      easing: "ease-in-out",
    });
    return { animations, duration: 2200, label: "pure-mask vein pulse", loop: true };
  }
  if (working === "scan" && articulation === "veins") {
    lines.forEach((line, i) => {
      run(
        line,
        [
          { transform: "scaleX(1) scaleY(1)", offset: 0 },
          { transform: "scaleX(1.1) scaleY(1.26)", offset: 0.14 },
          { transform: "scaleX(1) scaleY(1)", offset: 0.3 },
          { transform: "scaleX(1) scaleY(1)", offset: 1 },
        ],
        { duration: 2400, delay: i * 320, iterations: Infinity, easing: SOFT_EASE },
      );
      if (glimmer === "channel" && glints[i]) {
        run(
          glints[i],
          [
            { opacity: 0, fill: "currentColor", offset: 0 },
            { opacity: 0.45, fill: "currentColor", offset: 0.14 },
            { opacity: 0, fill: "currentColor", offset: 0.32 },
            { opacity: 0, fill: "currentColor", offset: 1 },
          ],
          { duration: 2400, delay: i * 320, iterations: Infinity, easing: SOFT_EASE },
        );
      }
    });
    return { animations, duration: 2400, label: "reading lines 1→4", loop: true };
  }
  const target = leaf ?? svg;
  run(target, [{ transform: "rotate(-2.2deg)" }, { transform: "rotate(2.2deg)" }], {
    duration: 1900,
    iterations: Infinity,
    direction: "alternate",
    easing: "ease-in-out",
  });
  if (articulation === "veins") {
    const breath = [{ transform: "scaleX(0.95)" }, { transform: "scaleX(1.03)" }];
    run(lobeL, breath, {
      duration: 2300,
      iterations: Infinity,
      direction: "alternate",
      easing: "ease-in-out",
    });
    run(lobeR, breath, {
      duration: 2300,
      iterations: Infinity,
      direction: "alternate",
      easing: "ease-in-out",
    });
  }
  return { animations, duration: 2300, label: "soft stem breathe", loop: true };
}

export function applyPose(svg, moment, config) {
  const { articulation, coverage } = config;
  const isAway = moment === "away";
  const isBlocked =
    moment === "blocked" && coverage === "full" && articulation === "veins";

  if (articulation === "whole") {
    svg.style.rotate = isAway ? "18deg" : "";
    svg.style.scale = isAway ? "0.92" : "";
    return;
  }
  svg.style.rotate = "";
  svg.style.scale = "";
  const leaf = getPart(svg, "leaf");
  const lobeL = getPart(svg, "lobe-left");
  const lobeR = getPart(svg, "lobe-right");
  const lines = LINES.map((l) => getPart(svg, l.id));

  if (leaf) {
    leaf.style.transform = isAway
      ? "rotate(20deg) scale(0.96)"
      : isBlocked
        ? "rotate(-4deg)"
        : "";
  }
  if (lobeL) {
    lobeL.style.transform = isAway ? "scaleX(0.89)" : isBlocked ? "scaleX(0.93)" : "";
  }
  if (lobeR) {
    lobeR.style.transform = isAway ? "scaleX(0.89)" : isBlocked ? "scaleX(0.93)" : "";
  }
  lines.forEach((line, i) => {
    if (!line) return;
    if (isAway) line.style.transform = "scaleX(0.82)";
    else if (isBlocked) line.style.transform = `translateX(${i % 2 ? 0.7 : -0.7}px)`;
    else line.style.transform = "";
  });
}

export const MOMENTS = [
  { id: "delivery", name: "Work starts", note: "Agent takes up work" },
  { id: "version", name: "Version", note: "New revision landed" },
  { id: "reply", name: "Reply", note: "Unread agent message" },
  { id: "new-question", name: "New question", note: "Waits on you + count" },
  { id: "questions-empty", name: "Questions empty", note: "Rare peak + green check" },
  { id: "notice", name: "Notice", note: "Copy, undo, saved" },
  { id: "walk", name: "Walk step", note: "q / n / j stepping stops" },
  { id: "send", name: "Send", note: "Comment posted" },
  { id: "resolve", name: "Resolve", note: "Thread closed" },
  { id: "miss", name: "Shortcut miss", note: "Unmatched key" },
  { id: "error", name: "Error", note: "Failed save / refused" },
  { id: "working", name: "Working", note: "Loop · pauses off-screen" },
  { id: "away", name: "Away / stalled", note: "Pose · droops on stem" },
  { id: "blocked", name: "Blocked", note: "Offline / refused pose" },
  { id: "delivered", name: "Delivered", note: "Full · two-tick receipt" },
  { id: "awaiting-user", name: "Awaiting you", note: "Full · held in terminal" },
  { id: "draft-kept", name: "Draft kept", note: "Full · bookmark line" },
  { id: "press", name: "Press", note: "Full · tactile tap" },
];

export const REEL_SEQUENCE = [
  { id: "working", hold: 1700 },
  { id: "delivery", hold: 850 },
  { id: "version", hold: 1000 },
  { id: "reply", hold: 850 },
  { id: "new-question", hold: 950 },
  { id: "walk", hold: 480 },
  { id: "walk", hold: 480 },
  { id: "send", hold: 700 },
  { id: "resolve", hold: 700 },
  { id: "questions-empty", hold: 1300 },
  { id: "miss", hold: 550 },
  { id: "error", hold: 900 },
];

export const NOT_ANIMATED = [
  { event: "Typing", why: "100+/min — never moves under your caret" },
  { event: "Scrolling", why: "Logo stays calm while you read" },
  { event: "Reconnect while working", why: "No fake wake gesture on dropped network" },
  { event: "Clock ticks", why: "Age updates carry zero news" },
  { event: "Unclaimed idle", why: "Still gray accurately means nobody home" },
];
