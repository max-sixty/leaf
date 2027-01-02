/* The hands on the drawing. One Mount owns both canvases, the camera and every drag, so
 * that a frame of a drag costs one paint and no round trip; what a hand settles goes back
 * to the widget as a message. What to draw comes from the widget as `data-look` on its
 * root (`lookOf`), and each label it lays over the drawing carries the time it stands at
 * as `data-ms`, which the stage places. */
import { Mount } from "/vendor/effect-ui.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import {
  cancelRender,
  nextFrame,
  nextRender,
  sizeObserver,
} from "/runtime/lib/frame-pass.js";
import { holdRevisions } from "/runtime/lib/widget-events.js";
import { DAY, HOUR } from "./clock.js";
import { derive } from "./look.js";
import { RANGE } from "./shore.js";
import { CLOCK, inksOf, paintStrip, paintYear, scaleOf } from "./strip.js";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/* A canvas takes a new width or height only where it differs. */
const resize = (canvas, width, height) => {
  const [wide, tall] = [Math.round(width), Math.round(height)];
  if (canvas.width !== wide) canvas.width = wide;
  if (canvas.height !== tall) canvas.height = tall;
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const makeStage = (Msg) =>
  Mount.makeStream("lf-low-water/Stage", {}, (root) =>
    listenEvents((send, signal) => {
      const $ = (selector) => root.querySelector(selector);
      const on = (target, type, act, options) =>
        target.addEventListener(type, act, { signal, ...options });
      let scene = null;
      let raw = null;
      let cam = null; // px of the drawing at the strip's left edge
      let opens = []; // the opened moments, each with how far it stands open, 0 to 1
      let frame = 0;
      let yearKey = "";
      let inks = null;
      let glide = 0;

      const strip = () => $(".strip");
      const size = () => {
        const { clientWidth: width, clientHeight: height } = strip();
        const narrow = width < 900;
        return {
          width,
          height,
          narrow,
          day: narrow ? 58 : 92,
          wide: narrow ? 236 : 430,
          shore: $(".ledges").offsetWidth,
        };
      };
      const levels = (height, narrow) => {
        const top = narrow ? 92 : 96;
        const foot = narrow ? 152 : 96;
        const each = (height - top - foot) / (6.9 + 1.9);
        return {
          yAt: (v) => top + (6.9 - v) * each,
          vAt: (y) => 6.9 - (y - top) / each,
        };
      };
      const scaleNow = (box, list = opens) => {
        const parts = list.map(({ ms, wide }) =>
          scaleOf({
            from: scene.known.from,
            day: box.day,
            open: ms,
            wide: box.wide * wide,
          }),
        );
        if (parts.length === 1) return parts[0];
        const flat = (ms) => ((ms - scene.known.from) / DAY) * box.day;
        const xAt = (ms) => parts.reduce((x, p) => x + p.xAt(ms) - flat(ms), flat(ms));
        const spare = box.wide * 2;
        return {
          xAt,
          msAt: (x) => {
            let a = scene.known.from + ((x - spare) / box.day) * DAY;
            let b = scene.known.from + ((x + spare) / box.day) * DAY;
            for (let i = 0; i < 40; i++) {
              const mid = (a + b) / 2;
              if (xAt(mid) < x) a = mid;
              else b = mid;
            }
            return (a + b) / 2;
          },
        };
      };
      const middle = (box) => box.shore + (box.width - box.shore) * 0.52;
      const bounds = (box, scale) => [
        scale.xAt(scene.known.from) - box.shore,
        scale.xAt(scene.known.until) - box.width,
      ];

      const paint = () => {
        frame = 0;
        if (!scene || !strip()) return;
        const box = size();
        if (!box.width) return;
        inks ??= inksOf(root);
        const dpr = Math.min(3, devicePixelRatio || 1);
        const { yAt } = levels(box.height, box.narrow);
        const scale = scaleNow(box);
        cam ??= scale.xAt(scene.centre) - middle(box);
        const canvas = $(".strip canvas");
        resize(canvas, box.width * dpr, box.height * dpr);
        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintStrip(ctx, {
          ...box,
          cam,
          scale,
          yAt,
          inks,
          moonY: box.narrow ? 74 : 78,
          known: scene.known,
          place: scene.settled.place,
          ledges: scene.settled.ledges.map((l) =>
            l.id === "path" && scene.chosen?.path !== undefined
              ? { ...l, ft: scene.chosen.path }
              : l,
          ),
          height0: scene.settled.height,
          views: scene.views,
          plans: scene.plans,
          chosen: scene.chosen,
        });
        placeLabels(box, scale, yAt);
        paintPrint(box, scale, dpr);
      };
      const draw = () => {
        if (!frame) frame = nextRender(paint);
      };

      /* Every label over the strip stands at its time, or past the edge out of sight. */
      const placeLabels = (box, scale, yAt) => {
        const right = box.width;
        for (const label of root.querySelectorAll(".strip [data-ms]")) {
          const x = scale.xAt(Number(label.dataset.ms)) - cam;
          const seen = x > -160 && x < right + 160;
          // A day's flag shows whole or not at all.
          const cut =
            seen &&
            label.classList.contains("flag") &&
            (x < 80 || x > right - 80) &&
            (x < label.offsetWidth / 2 + 4 || x > right - label.offsetWidth / 2 - 4);
          label.style.visibility = seen && !cut ? "" : "hidden";
          if (!seen) continue;
          let y = 0;
          if (label.dataset.at === "sea")
            y = yAt(scene.settled.place.curve.at(Number(label.dataset.ms)));
          label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
          if (label.dataset.at === "sea")
            label.style.setProperty("--drop", `${(box.height - y).toFixed(1)}px`);
        }
        // Where the shore's foot ends (strip.js, `paintShore`).
        const foot = box.shore * 1.12 + 22;
        // A date gives way to the shore, and to the words of the open day.
        const turnAt = root.querySelector(".mark.turn");
        const turnX = turnAt ? scale.xAt(Number(turnAt.dataset.ms)) - cam : -Infinity;
        for (const day of root.querySelectorAll(".days .day")) {
          const x = scale.xAt(Number(day.dataset.ms)) - cam;
          const half = day.classList.contains("first") ? 28 : 9;
          const clear = x - half > foot + 8 && x + half < right - 4;
          day.style.opacity = !clear || Math.abs(x - turnX) < 74 ? "0" : "";
        }
        // The arrival's words stand before its line, or after it where the shore is there.
        // Its words turn to the other side of its line only where they have room there: a
        // drag that carries them off the edge otherwise takes them off whole.
        const spotOf = (selector) => {
          const mark = root.querySelector(`.mark.${selector}`);
          return mark ? scale.xAt(Number(mark.dataset.ms)) - cam : null;
        };
        const at = {
          before: spotOf("before"),
          after: spotOf("after"),
          turn: spotOf("turn"),
          path: spotOf("path"),
        };
        if (at.before !== null) {
          const ends = [at.after, at.turn].filter((x) => x > at.before);
          root
            .querySelector(".mark.before")
            .classList.toggle(
              "inside",
              at.before < box.shore + 84 && ends.every((x) => x - at.before > 78),
            );
        }
        if (at.path !== null)
          root
            .querySelector(".mark.path")
            .classList.toggle(
              "ahead",
              !box.narrow && at.path > right - 180 && at.path - at.turn > 230,
            );
        // Where a forecast ends is said only where the open day's words leave room.
        const spots0 = [...root.querySelectorAll(".marks [data-ms]")].map(
          (mark) => scale.xAt(Number(mark.dataset.ms)) - cam,
        );
        for (const end of root.querySelectorAll(".ends > span")) {
          const x = scale.xAt(Number(end.dataset.ms)) - cam;
          const wide = end.firstElementChild?.offsetWidth ?? 0;
          const free = spots0.every((at) => x < at - 86 || x - wide > at + 176);
          end.style.opacity = free && x - wide > foot + 8 && x < right ? "" : "0";
        }
        // The ledges' names keep clear of one another.
        const names = [...root.querySelectorAll(".ledges [data-ft]")];
        const need = box.narrow ? 25 : 24;
        const spots = names.map((name) => yAt(Number(name.dataset.ft)));
        for (let i = 1; i < spots.length; i++)
          spots[i] = Math.max(spots[i], spots[i - 1] + need);
        names.forEach(
          (name, i) => (name.style.transform = `translateY(${spots[i].toFixed(1)}px)`),
        );
        root.style.setProperty("--shore", `${box.shore}px`);
        root.style.setProperty("--line", `${yAt(scene.settled.height).toFixed(1)}px`);
      };

      const paintPrint = (box, scale, dpr) => {
        const canvas = $(".year canvas");
        const { clientWidth: w, clientHeight: h } = canvas;
        const tall = getComputedStyle(canvas).getPropertyValue("--tall").trim() === "1";
        const key = [scene.key, w, h, dpr, tall, inks.sky].join();
        if (key !== yearKey) {
          yearKey = key;
          resize(canvas, w * dpr, h * dpr);
          paintYear(canvas.getContext("2d"), {
            across: tall ? w : h,
            along: tall ? h : w,
            dpr,
            tall,
            known: scene.known,
            settled: scene.settled,
            views: scene.views,
            plans: scene.plans,
            inks,
          });
        }
        const { from, until } = scene.known;
        const share = (ms) => clamp((ms - from) / (until - from), 0, 1);
        const print = $(".year .print").style;
        const a = share(scale.msAt(cam + box.shore));
        const b = share(scale.msAt(cam + box.width));
        print.setProperty("--a", a.toFixed(4));
        print.setProperty("--b", b.toFixed(4));
      };

      // ---- Moving --------------------------------------------------------------------

      const travel = (ms, instant) => {
        cancelRender(glide);
        const box = size();
        const target = { ms, wide: 1 };
        const old = opens.filter((open) => open.ms !== ms);
        if (instant || calm() || !old.length || cam === null) {
          opens = [target];
          cam = scaleNow(box).xAt(ms) - middle(box);
          paint();
          return;
        }
        const starts = old.map(({ ms: at, wide }) => ({ ms: at, wide }));
        const begun = opens.find((open) => open.ms === ms)?.wide ?? 0;
        const fromX = scaleNow(box).xAt(ms) - cam;
        const toX = middle(box);
        const far = Math.abs(fromX - toX);
        const long = clamp(260 + far * 0.18, 300, 620);
        let t0 = null;
        const step = (now) => {
          t0 ??= now;
          const u = clamp((now - t0) / long, 0, 1);
          const e = 1 - (1 - u) ** 3;
          opens = [
            ...(u < 1
              ? starts.map((open) => ({ ms: open.ms, wide: open.wide * (1 - e) }))
              : []),
            { ms, wide: begun + (1 - begun) * e },
          ];
          cam = scaleNow(box).xAt(ms) - (fromX + (toX - fromX) * e);
          paint();
          if (u < 1) glide = nextFrame(step);
        };
        glide = nextFrame(step);
      };

      const slide = (to) => {
        const box = size();
        const [a, b] = bounds(box, scaleNow(box));
        cam = clamp(to, a, b);
        draw();
      };
      const coast = (speed) => {
        cancelRender(glide);
        if (calm()) return arrive();
        let last = performance.now();
        const step = (now) => {
          const dt = Math.min(40, now - last);
          last = now;
          speed *= Math.exp(-dt / 325);
          slide(cam + speed * dt);
          if (Math.abs(speed) > 0.02) glide = nextFrame(step);
          else arrive();
        };
        glide = nextFrame(step);
      };

      // ---- Hands ---------------------------------------------------------------------

      let drag = null;
      const begin = (event, act) => {
        cancelRender(glide);
        drag = {
          act,
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: false,
          trail: [],
        };
        drag.release = holdRevisions(root);
      };
      const end = () => {
        drag?.release();
        drag = null;
      };
      const levelAt = (event) => {
        const box = size();
        const rect = strip().getBoundingClientRect();
        const { vAt } = levels(box.height, box.narrow);
        const v = clamp(vAt(event.clientY - rect.top), RANGE.low, RANGE.high);
        // It settles into a ledge she knows when it comes near one.
        const near = scene.settled.ledges.find(
          ({ id, ft }) => id !== "path" && Math.abs(ft - v) < 0.075,
        );
        return near ? near.id : Math.round(v * 10) / 10;
      };
      const minutesAt = (event) => {
        const canvas = $(".year canvas");
        const rect = canvas.getBoundingClientRect();
        const tall = getComputedStyle(canvas).getPropertyValue("--tall").trim() === "1";
        const share = tall
          ? (event.clientX - rect.left) / rect.width
          : (event.clientY - rect.top) / rect.height;
        return clamp(
          Math.round((CLOCK.from + share * (CLOCK.to - CLOCK.from)) / 15) * 15,
          CLOCK.from,
          CLOCK.to,
        );
      };
      const yearAt = (event) => {
        const canvas = $(".year canvas");
        const rect = canvas.getBoundingClientRect();
        const tall = getComputedStyle(canvas).getPropertyValue("--tall").trim() === "1";
        const share = tall
          ? (event.clientY - rect.top) / rect.height
          : (event.clientX - rect.left) / rect.width;
        const { from, until } = scene.known;
        return from + clamp(share, 0, 1) * (until - from);
      };
      /* The low water at a spot on the year: the good one of that day, or the one nearest
       * the hour pointed at. A finger covers several days, so it finds a good one first. */
      const lowAt = (event) => {
        const day = Math.floor((yearAt(event) - scene.known.from) / DAY);
        const reach = event.pointerType === "touch" ? 2.6 : 0.6;
        const good = nearest(
          yearAt(event),
          reach * DAY,
          scene.views.filter(({ ok, low }) => ok || scene.held.has(low.id)),
        );
        if (good) return good;
        const start =
          scene.known.days[Math.min(day, scene.known.days.length - 1)].start;
        return nearest(start + minutesAt(event) * 60_000, DAY);
      };
      /* A slide that has carried the open day out of sight opens the good day nearest the
       * middle of what is in sight, so that the words above are about what she sees. */
      const arrive = () => {
        const box = size();
        const scale = scaleNow(box);
        const x = scale.xAt(scene.centre) - cam;
        if (x > box.shore + 24 && x < box.width - 24) return;
        const middleAt = scale.msAt(cam + middle(box));
        const view =
          nearest(
            middleAt,
            5 * DAY,
            scene.views.filter(
              ({ ok, low, off }) =>
                low !== scene.chosen.low &&
                (ok || scene.held.has(low.id)) &&
                (off ?? low.ms) > scene.known.now,
            ),
          ) ?? nearest(middleAt, DAY);
        if (view) send(Msg.Chose({ id: view.low.id }));
      };
      const nearest = (ms, reach, among = scene.views) => {
        let best = null;
        for (const view of among) {
          const off = Math.abs(view.low.ms - ms);
          if (off < reach && (!best || off < Math.abs(best.low.ms - ms))) best = view;
        }
        return best;
      };

      /* A press on the day already open brings it back into view. */
      const again = (id) => {
        if (id === scene.chosen.low.id) travel(scene.centre);
        else send(Msg.Chose({ id }));
      };
      on(root, "click", (event) => {
        if (event.target.closest(".flag.on, .go[aria-pressed=true]"))
          travel(scene.centre);
      });
      let rest = 0;

      on(root, "pointerdown", (event) => {
        if (event.button !== 0 || !scene) return;
        const { target } = event;
        const handle = target.closest(".handle");
        const hour = target.closest(".hour");
        if (handle) {
          begin(event, "pull");
          drag.grip =
            event.clientY -
            handle.getBoundingClientRect().top -
            handle.offsetHeight / 2;
        } else if (hour) {
          begin(event, "hour");
          drag.which = hour.dataset.which;
          drag.edge = Number(hour.dataset.edge);
        } else if (target.closest(".strip") && !target.closest(".ledges")) {
          begin(event, "slide");
          drag.cam = cam;
          drag.flag = target.closest("button");
        } else if (target.closest(".year .print")) {
          begin(event, "scrub");
        } else return;
        if (!drag.flag) {
          // A press here starts a drag, not a selection of words.
          if (event.pointerType === "mouse" && !handle && !hour) event.preventDefault();
        }
      });
      on(window, "pointermove", (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < (event.pointerType === "touch" ? 8 : 4)) return;
          drag.moved = true;
          root.dataset.drag = drag.act;
          try {
            root.setPointerCapture(event.pointerId);
          } catch {
            // The pointer has gone already.
          }
        }
        if (drag.act === "slide") {
          drag.trail.push([event.timeStamp, event.clientX]);
          drag.trail = drag.trail.filter(([t]) => event.timeStamp - t < 90);
          slide(drag.cam - dx);
        } else if (drag.act === "pull")
          send(Msg.Pulled({ to: levelAt(event), done: false }));
        else if (drag.act === "hour")
          send(
            Msg.Hours({
              which: drag.which,
              edge: drag.edge,
              to: minutesAt(event),
              done: false,
            }),
          );
        else if (drag.act === "scrub") {
          const box = size();
          slide(scaleNow(box).xAt(yearAt(event)) - middle(box));
        }
      });
      on(window, "pointerup", (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const { act, moved, trail, flag } = drag;
        if (moved) {
          root.dataset.dragged = "1";
          setTimeout(() => delete root.dataset.dragged, 0);
          if (act === "pull") send(Msg.Pulled({ to: levelAt(event), done: true }));
          if (act === "hour")
            send(
              Msg.Hours({
                which: drag.which,
                edge: drag.edge,
                to: minutesAt(event),
                done: true,
              }),
            );
          if (act === "slide") {
            const [t0, x0] = trail[0] ?? [0, 0];
            const [t1, x1] = trail.at(-1) ?? [0, 0];
            if (event.timeStamp - t1 < 60 && t1 > t0) coast(-(x1 - x0) / (t1 - t0));
            else arrive();
          }
          if (act === "scrub") arrive();
        } else if (act === "slide" && !flag) {
          const box = size();
          const rect = strip().getBoundingClientRect();
          const view = nearest(
            scaleNow(box).msAt(event.clientX - rect.left + cam),
            9 * HOUR,
          );
          if (view) again(view.low.id);
        } else if (act === "scrub") {
          const view = lowAt(event);
          if (view) again(view.low.id);
        }
        delete root.dataset.drag;
        end();
      });
      on(window, "pointercancel", (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        if (drag.act === "pull" || drag.act === "hour") send(Msg.Dropped());
        if (drag.act === "slide" && drag.moved) arrive();
        delete root.dataset.drag;
        end();
      });
      // A drag that ends over a day doesn't press it.
      on(
        root,
        "click",
        (event) => {
          if (root.dataset.dragged) {
            event.preventDefault();
            event.stopPropagation();
          }
        },
        { capture: true },
      );
      on(root, "selectstart", (event) => {
        if (drag) event.preventDefault();
      });
      on(
        root,
        "wheel",
        (event) => {
          if (!event.target.closest(".strip")) return;
          const across = event.shiftKey ? event.deltaY : event.deltaX;
          if (Math.abs(across) <= Math.abs(event.shiftKey ? 0 : event.deltaY)) return;
          event.preventDefault();
          cancelRender(glide);
          slide(cam + across);
          clearTimeout(rest);
          rest = setTimeout(arrive, 350);
        },
        { passive: false },
      );
      // A day reached by Tab comes into view.
      on(root, "focusin", (event) => {
        const flag = event.target.closest?.(".strip [data-ms]");
        if (!flag || drag || !event.target.matches(":focus-visible")) return;
        const box = size();
        const x = scaleNow(box).xAt(Number(flag.dataset.ms)) - cam;
        if (x < box.shore + 40 || x > box.width - 60) slide(cam + x - middle(box));
      });

      // ---- What to draw --------------------------------------------------------------

      const read = () => {
        const next = root.dataset.look;
        if (!next || next === raw) return;
        const first = raw === null;
        raw = next;
        const was = scene;
        scene = derive(next);
        if (!scene) return;
        if (!was || was.centre !== scene.centre) travel(scene.centre, first);
        else draw();
      };
      const looks = new MutationObserver(read);
      looks.observe(root, { attributes: true, attributeFilter: ["data-look"] });
      const labels = new MutationObserver(draw);
      labels.observe(root, { childList: true, subtree: true });
      const sizes = sizeObserver(() => {
        cam = null;
        draw();
      });
      sizes.observe($(".strip"));
      sizes.observe($(".year canvas"));
      const repaint = () => {
        inks = null;
        yearKey = "";
        draw();
      };
      on(matchMedia("(prefers-color-scheme: dark)"), "change", repaint);
      const scheme = new MutationObserver(repaint);
      scheme.observe(document.documentElement, { attributes: true });
      document.fonts?.ready.then(() => signal.aborted || draw());
      read();
      return () => {
        looks.disconnect();
        labels.disconnect();
        sizes.disconnect();
        scheme.disconnect();
        cancelRender(frame);
        cancelRender(glide);
        clearTimeout(rest);
        drag?.release();
      };
    }),
  );
