/* The pointer on a stretch of time: a drag across the plot sets one, a drag on either
 * end moves that end, a drag inside moves the whole, and a press outside brings it there
 * at the length it has. Emits each new stretch as `[from, to]` in minutes along the plot. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { holdRevisions } from "/runtime/lib/widget-events.js";
import { clamp } from "/runtime/lib/rect.js";

const Stretch = { from: Schema.Number, to: Schema.Number, length: Schema.Number };

export const Brush = (message) =>
  Mount.makeStream("Brush", { args: Stretch }, (plot, initial, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        let now = initial;
        const listening = new AbortController();
        yield* Effect.addFinalizer(() => Effect.sync(() => listening.abort()));
        const on = (type, heard) =>
          plot.addEventListener(type, heard, { signal: listening.signal });

        let drag = null;
        const minutes = ({ clientX }) => {
          const box = plot.getBoundingClientRect();
          return clamp(((clientX - box.left) / box.width) * now.length, 0, now.length);
        };
        const show = (from, to) =>
          Queue.offerUnsafe(
            queue,
            message({ from: Math.round(from), to: Math.round(to) }),
          );
        const moveTo = (from, size) => {
          const start = clamp(Math.round(from), 0, now.length - size);
          show(start, start + size);
        };
        const across = (anchor, at) => {
          const [low, high] = [Math.min(anchor, at), Math.max(anchor, at)];
          // A minute at least, on the side the hand went.
          if (Math.round(high) > Math.round(low)) show(low, high);
          else show(Math.floor(low), Math.floor(low) + 1);
        };

        on("pointerdown", (event) => {
          if (event.button !== 0 || event.altKey || !event.isPrimary) return;
          const at = minutes(event);
          const { from, to } = now;
          const reach =
            ((event.pointerType === "touch" ? 20 : 8) / plot.clientWidth) * now.length;
          const near = Math.abs(at - from) < Math.abs(at - to) ? from : to;
          const on =
            Math.abs(at - near) <= reach
              ? "end"
              : at > from && at < to
                ? "whole"
                : "new";
          drag = {
            x: event.clientX,
            moved: false,
            at,
            from,
            size: to - from,
            on,
            anchor: on === "end" ? (near === from ? to : from) : at,
            release: holdRevisions(plot),
          };
          plot.setPointerCapture(event.pointerId);
        });
        on("pointermove", (event) => {
          if (!drag) return;
          drag.moved ||= Math.abs(event.clientX - drag.x) > 3;
          if (!drag.moved) return;
          const at = minutes(event);
          if (drag.on === "whole") moveTo(drag.from + at - drag.at, drag.size);
          else across(drag.anchor, at);
        });
        const end = (event) => {
          if (!drag) return;
          if (event.type === "pointerup" && !drag.moved && drag.on === "new")
            moveTo(drag.at - drag.size / 2, drag.size);
          drag.release();
          drag = null;
        };
        on("pointerup", end);
        on("pointercancel", end);
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => void (now = next)),
        );
      }),
    ),
  );
