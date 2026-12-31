/* What is drawn by hand on the page: the cloth of code on its canvas, the threads between
 * the packages and the lines, and the stroke that puts several packages in one place. */
import { Mount } from "/vendor/effect-ui.js";
import { Focus, scrollIntoView } from "/runtime/leaf.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";

/* The cloth: a stroke for every four lines, as long as those lines are. A file that a
 * change touches is drawn in ink, on a ground of its own. */
export const drawCloth = (Msg) =>
  Mount.makeStream("lf-updates/Cloth", {}, (canvas) =>
    listenEvents((send, signal) => {
      const draw = () => {
        const box = canvas.getBoundingClientRect();
        const cloth = clothOf();
        if (!box.width || !cloth) return;
        // The files are laid out again for a window of another height.
        send(
          Msg.Sized({
            width: Math.round(box.width),
            height: Math.round(box.height),
            row: parseFloat(getComputedStyle(canvas).getPropertyValue("--row")),
          }),
        );
        const scale = Math.min(3, devicePixelRatio || 1);
        const w = Math.round(box.width * scale);
        const h = Math.round(box.height * scale);
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const pen = canvas.getContext("2d");
        pen.clearRect(0, 0, w, h);
        const style = getComputedStyle(canvas);
        const ground = style.getPropertyValue("border-top-color");
        const unit = w / cloth.width;
        const rows = Math.min(h, cloth.LONG);
        const tall = h / rows;
        const step = cloth.LONG / rows;
        for (const part of cloth.parts)
          for (const column of part.columns) {
            const wide = column.w * unit;
            for (const run of column.runs) {
              const top = (run.from / cloth.LONG) * h;
              if (run.on) {
                pen.globalAlpha = 1;
                pen.fillStyle = ground;
                pen.fillRect(
                  column.x * unit - scale,
                  top,
                  wide + 2 * scale,
                  (run.n / cloth.LONG) * h,
                );
              }
              pen.fillStyle = style.color;
              pen.globalAlpha = run.on ? 0.8 : column.wide ? 0.22 : 0.3;
              for (
                let r = Math.ceil(run.from / step);
                r * step < run.from + run.n;
                r += 1
              ) {
                const a = Math.max(0, Math.floor(r * step) - run.from);
                const b = Math.max(a + 1, Math.floor((r + 1) * step) - run.from);
                let sum = 0;
                let n = 0;
                for (let k = a; k < b && k < run.n; k += 1, n += 1)
                  sum += parseInt(run.f.cloth[run.of + k], 16);
                if (n)
                  pen.fillRect(
                    column.x * unit,
                    r * tall,
                    (sum / n / 15) * wide * (column.wide ? 0.96 : 1.1) + 0.3,
                    tall * (run.on ? 0.8 : 0.9),
                  );
              }
            }
          }
      };
      const watch = sizeObserver(draw);
      watch.observe(canvas);
      const again = new MutationObserver(draw);
      again.observe(canvas, { attributes: true, attributeFilter: ["data-laid"] });
      matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw, {
        signal,
      });
      signal.addEventListener("abort", () => {
        watch.disconnect();
        again.disconnect();
      });
    }),
  );
const held = { cloth: null };
const clothOf = () => held.cloth;
/* The view lays the cloth out, and the canvas draws what it laid. */
export const holdCloth = (cloth) => (held.cloth = cloth);

/* A thread bends in the gap beside the names, and from there runs level to its line. */
const path = (a, b, bend) => {
  const x = Math.max(a.x + 18, Math.min(bend, b.x));
  const pull = (x - a.x) * 0.55;
  const curve = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}C${(a.x + pull).toFixed(1)} ${a.y.toFixed(1)} ${(x - pull).toFixed(1)} ${b.y.toFixed(1)} ${x.toFixed(1)} ${b.y.toFixed(1)}`;
  return `${curve}H${b.x.toFixed(1)}`;
};

/* The threads: `data-threads` lists each as [from, to, class], and the ends are elements
 * marked `data-end`. They are drawn again whenever an end may have moved. */
export const Threads = Mount.makeStream("lf-updates/Threads", {}, (svg) =>
  listenEvents((send, signal) => {
    const host = svg.closest("lf-updates");
    let asked = 0;
    let drawn = "";
    const draw = () => {
      asked = 0;
      const box = svg.getBoundingClientRect();
      const ends = new Map();
      for (const el of host.querySelectorAll("[data-end]"))
        // On a narrow window a row shows only its name, and its thread starts there.
        ends.set(
          el.dataset.end,
          el.checkVisibility()
            ? el
            : (el.closest(".name")?.querySelector(".pack") ?? el),
        );
      const pane = host.querySelector(".pane")?.getBoundingClientRect();
      const parts = [];
      const weave = host.querySelector(".weave")?.getBoundingClientRect();
      for (const [from, to, cls] of JSON.parse(svg.dataset.threads || "[]")) {
        const a = ends.get(from)?.getBoundingClientRect();
        const b = ends.get(to)?.getBoundingClientRect();
        if (!a?.height || !b?.height) continue;
        const start = { x: a.right - box.left, y: a.top + a.height / 2 - box.top };
        const end = { x: b.left - box.left, y: b.top + b.height / 2 - box.top };
        // An end scrolled out of the open package has no thread to it.
        if (pane && (b.top < pane.top - 2 || b.top > pane.bottom)) continue;
        parts.push(
          `<path class="${cls}" d="${path(start, end, weave ? weave.left - box.left - 4 : end.x)}"/>`,
        );
      }
      const next = parts.join("");
      if (next !== drawn) svg.innerHTML = drawn = next;
    };
    const ask = () => {
      asked ||= nextRender(draw);
    };
    const size = sizeObserver(ask);
    size.observe(host);
    size.observe(svg);
    const change = new MutationObserver((all) => {
      if (all.some((each) => !svg.contains(each.target) || each.type === "attributes"))
        draw();
    });
    change.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-threads", "data-end", "open"],
    });
    host.addEventListener("scroll", ask, { signal, capture: true, passive: true });
    addEventListener("scroll", ask, { signal, passive: true });
    document.fonts?.ready.then(ask);
    draw();
    signal.addEventListener("abort", () => {
      size.disconnect();
      change.disconnect();
      cancelRender(asked);
    });
  }),
);

/* A press anywhere outside an open list puts it away. */
export const outside = (message) =>
  Mount.makeStream("lf-updates/Outside", {}, (list) =>
    listenEvents((send, signal) =>
      document.addEventListener(
        "pointerdown",
        (event) => event.composedPath().includes(list) || send(message),
        { signal, capture: true },
      ),
    ),
  );

/* When keyboard placement moves a row into or out of Drop, keep focus on it. */
export const followRow = (message) =>
  Mount.makeStream("lf-updates/FollowRow", {}, (el) =>
    listenEvents((send) => {
      Focus.to(el, "move");
      scrollIntoView(el, { block: "nearest" });
      send(message);
    }),
  );

/* A press on one of a package's three places puts it there. Its block can be dragged
 * sideways to another place, and a stroke down the places puts every package from the first
 * to the one under the hand in the same one. Off the places the stroke holds nothing, and
 * letting go there changes nothing. */
export const strokes = (Msg) =>
  Mount.makeStream("lf-updates/Strokes", {}, (host) =>
    listenEvents((send, signal) => {
      let stroke = null;
      const on = (type, act) => host.addEventListener(type, act, { signal });
      const rows = () => [...host.querySelectorAll(".row[data-group]")];
      const say = () =>
        send(
          stroke.off
            ? Msg.StrokeDropped()
            : Msg.Stroked({ where: stroke.where, ids: stroke.ids }),
        );
      on("pointerdown", (event) => {
        const slot = event.button === 0 && event.target.closest?.(".slot");
        if (!slot) return;
        const row = slot.closest("[data-group]");
        stroke = {
          where: slot.dataset.where,
          ids: [row.dataset.group],
          row,
          id: event.pointerId,
        };
        if (event.pointerType !== "touch") {
          host.setPointerCapture(event.pointerId);
          // The keys follow the hand: what it pressed last is what they move next. It
          // is the hand’s focus, so it draws no ring.
          Focus.to(row.querySelector(".name"), "press");
        }
        say();
        event.preventDefault();
      });
      on("pointermove", (event) => {
        if (!stroke || event.pointerId !== stroke.id) return;
        const { clientX: x, clientY: y } = event;
        const places = stroke.row.querySelector(".slots");
        const box = places.getBoundingClientRect();
        const was = `${stroke.off} ${stroke.where} ${stroke.ids}`;
        stroke.off = x < box.left - 16 || x > box.right + 16;
        const all = rows();
        const from = all.indexOf(stroke.row);
        const under = all.findIndex((row) => {
          const { top, bottom } = row.getBoundingClientRect();
          return y >= top && y < bottom;
        });
        const to = under < 0 ? from : under;
        // Which place it is can change until the stroke has left its first package.
        if (to === from) {
          const at = [...places.children].find(
            (each) => x < each.getBoundingClientRect().right,
          );
          stroke.where = (at ?? places.lastElementChild).dataset.where;
        }
        stroke.ids = all
          .slice(Math.min(from, to), Math.max(from, to) + 1)
          .map((row) => row.dataset.group);
        if (`${stroke.off} ${stroke.where} ${stroke.ids}` !== was) say();
      });
      const end = (keep) => (event) => {
        if (!stroke || event.pointerId !== stroke.id) return;
        const done = keep && !stroke.off;
        stroke = null;
        send(done ? Msg.StrokeEnded() : Msg.StrokeDropped());
      };
      on("pointerup", end(true));
      on("pointercancel", end(false));
      on("selectstart", (event) => stroke && event.preventDefault());
    }),
  );
