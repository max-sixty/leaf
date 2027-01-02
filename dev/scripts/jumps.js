/* Finds the changes a page makes by halves: one part of a row or a list travels, while
 * another part beside it jumps to its new place in a single frame (browser/AGENTS.md,
 * "Motion is brief and keeps the user oriented"). `leaf-dev probe --animations` prints
 * them as `jumps`, and tests/e2e/journeys/whole-motions.spec.ts looks for them across
 * whole pages.
 *
 * An animation log can't show such a jump, since the part that jumps plays no animation.
 * So once each frame has drawn (`frames.js`, loaded first), this reads where every element stands, less the scrolling
 * of the boxes around it, and which animations run. Under one input, a part jumped where
 * one frame made nearly all of its move, its parent didn't carry it there, and something
 * that shares its parent's layout was animating its own place, size or opacity. An
 * animation inside an `svg`, such as an icon's gesture, moves nothing beside the icon, so
 * it doesn't count, and neither does one that holds a value still.
 *
 * `lfJumps.end()` returns `{inputs, part, by, of, beside}` for each: how many inputs the
 * page had seen, the part, its jump in px as `[across, down]`, how many parts of that
 * parent made the same one, and what was animating.
 */
(() => {
  // How far a part moves, in px, before a user sees it jump rather than settle.
  const SEEN = 6;
  // How long a motion may run, in ms, between two frames and still show its way. A frame
  // later than that, as on a busy machine, draws most of a motion at once.
  const LATE = 40;
  const MOVES =
    /^(translate|transform|scale|left|top|right|bottom|inset|width|height|inlineSize|blockSize|margin|padding)/;
  const up = (el) =>
    el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;
  const name = (el) =>
    el.localName +
    (el.id ? `#${el.id}` : "") +
    [...el.classList].map((c) => `.${c}`).join("");
  const inFlow = (el) => !["absolute", "fixed"].includes(getComputedStyle(el).position);

  function* elements(root) {
    for (const el of root.querySelectorAll("*")) {
      yield el;
      if (el.shadowRoot) yield* elements(el.shadowRoot);
    }
  }
  // Where each element on screen stands, as if nothing had scrolled. A fixed box takes no
  // part in the scrolling around it.
  const fixed = new WeakMap();
  const isFixed = (el) => {
    if (!fixed.has(el)) fixed.set(el, getComputedStyle(el).position === "fixed");
    return fixed.get(el);
  };
  const places = () => {
    const scrolled = new Map([[null, [0, 0]]]);
    const offset = (el) => {
      if (!scrolled.has(el)) {
        const [x, y] = isFixed(el) ? [0, 0] : offset(up(el));
        scrolled.set(el, [x + el.scrollLeft, y + el.scrollTop]);
      }
      return scrolled.get(el);
    };
    const at = new Map();
    for (const el of elements(document)) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      if (box.bottom < 0 || box.top > innerHeight) continue;
      const [x, y] = isFixed(el) ? [0, 0] : offset(up(el));
      at.set(el, [box.left + x, box.top + y, box.right + x, box.bottom + y]);
    }
    return at;
  };
  // How far a part went, as `[across, down]`: where one edge stays, it only grew.
  const moved = (from, to) =>
    [0, 1].map((axis) => {
      const [start, end] = [to[axis] - from[axis], to[axis + 2] - from[axis + 2]];
      if (start * end <= 0) return 0;
      return Math.abs(start) < Math.abs(end) ? start : end;
    });
  const moving = ({ effect, playState, timeline }) => {
    if (playState !== "running" || !effect?.target || effect.target.closest("svg"))
      return [];
    // A scroll drives it, rather than time.
    if (timeline !== document.timeline) return [];
    if (effect.getComputedTiming().iterations === Infinity) return [];
    const frames = effect.getKeyframes();
    return Object.keys(frames[0] ?? {}).filter(
      (property) =>
        MOVES.test(property) &&
        frames.some((frame) => frame[property] !== frames[0][property]),
    );
  };

  let recording = null;
  window.lfJumps = {
    begin() {
      // For each input, and any that arrive before its motions end, such as the key being
      // let go: each element's moves, frame by frame, and what animated, with the ancestors
      // it had then, since what leaves the page has none by the end.
      const acts = [];
      let last = places();
      let running = new Map();
      let drawn = 0;
      // How far the motions under way ran since the last frame: none, for those that
      // begin in this one, and for one that has ended, the time between the two frames. A
      // busy page reads frames drawn far apart in quick succession, so that time is the
      // frames' own.
      const ran = (at) => {
        const was = running;
        const gap = at - drawn;
        drawn = at;
        running = new Map(
          document
            .getAnimations()
            .filter((animation) => moving(animation).length)
            .map((animation) => [animation, Number(animation.currentTime)]),
        );
        const ended = [...was.keys()].some((one) => !running.has(one));
        return Math.max(
          ended ? gap : 0,
          ...[...running].map(([one, time]) => time - (was.get(one) ?? 0)),
        );
      };
      const read = (at, inputs) => {
        if (!acts.length || (acts.at(-1).inputs !== inputs && !running.size))
          acts.push({ inputs, moves: new Map(), movers: new Map() });
        const { moves, movers } = acts.at(-1);
        const now = places();
        const late = ran(at) > LATE;
        const frame = new Map();
        for (const [el, place] of now) {
          const by = last.has(el) ? moved(last.get(el), place) : [0, 0];
          if (by[0] || by[1]) frame.set(el, by);
        }
        for (const [el, by] of frame) {
          const carried = frame.get(up(el)) ?? [0, 0];
          if (!moves.has(el)) moves.set(el, []);
          const alone = [by[0] - carried[0], by[1] - carried[1]];
          moves.get(el).push({ by, alone, late });
        }
        last = now;
        for (const [animation] of running) {
          const { target } = animation.effect;
          if (movers.has(target)) continue;
          const properties = moving(animation);
          const path = [];
          for (let el = target; el; el = up(el)) path.push(el);
          movers.set(target, { path, flows: path.map(inFlow), properties });
        }
      };
      recording?.stop();
      recording = { acts, stop: window.lfFrames.each(read) };
    },
    end() {
      const found = new Map();
      for (const { inputs, moves, movers } of recording?.acts ?? [])
        for (const [el, steps] of moves) {
          const parent = up(el);
          if (!parent || !el.isConnected || !inFlow(el)) continue;
          const jumped = [0, 1].map((axis) => {
            const path = steps.reduce((sum, { by }) => sum + Math.abs(by[axis]), 0);
            const step = steps.find(({ by }) => Math.abs(by[axis]) > 0.8 * path);
            return step &&
              !step.late &&
              Math.abs(step.by[axis]) >= SEEN &&
              Math.abs(step.alone[axis]) >= SEEN
              ? Math.round(step.by[axis])
              : 0;
          });
          if (!jumped[0] && !jumped[1]) continue;
          const beside = [...movers].flatMap(
            ([target, { path, flows, properties }]) => {
              const branch = path.indexOf(parent) - 1;
              return branch >= 0 && path[branch] !== el && flows[branch]
                ? [`${name(target)} {${properties.join(", ")}}`]
                : [];
            },
          );
          if (!beside.length) continue;
          const key = `${inputs} ${name(parent)} ${jumped}`;
          const same = found.get(key);
          if (same) same.of++;
          else
            found.set(key, {
              inputs,
              part: `${name(parent)} > ${name(el)}`,
              by: jumped,
              of: 1,
              beside: [...new Set(beside)],
            });
        }
      recording?.stop();
      recording = null;
      return [...found.values()];
    },
  };
})();
