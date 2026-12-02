/* Compiled from roving.ts by build/typescript.mjs; edit that file. */ /* A group's one Tab stop: of a set of controls the user moves through with the group's
   own arrow keys, Tab reaches only the stop, and every other item leaves the tab order
   while staying focusable by script (the ARIA practice of a roving `tabindex`).

   ```js
   rove(rows, rows.find((row) => row.ariaSelected === "true") ?? rows[0]);
   ``` */
import { Effect, Mount } from "/vendor/effect-ui.js";
import { keeps } from "./keeps.js";
import { rowArrows } from "./keys.js";

// A null `stop` takes every item out of the tab order.
export function rove(items                   , stop                            ) {
  for (const item of items) keeps(item, "tabindex", item === stop ? 0 : -1);
}

/** Arrow-key navigation for a `[role="radiogroup"]` whose `[role="radio"]` buttons
 *  rove focus without scrolling (`focus({ preventScroll: true })`) and activate the
 *  landed radio with `.click()`. Respects text direction via `rowArrows`. */
function radioGroupKeydown(event               ) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const group = event.currentTarget;
  const target = event.target;
  if (!(group instanceof Element) || !(target instanceof HTMLElement)) return;
  const [back, ahead] = rowArrows(group);
  const step =
    event.key === ahead || event.key === "ArrowDown"
      ? 1
      : event.key === back || event.key === "ArrowUp"
        ? -1
        : 0;
  if (!step) return;
  const radios = [...group.querySelectorAll             ('[role="radio"]')].filter(
    (radio) => !radio.matches(":disabled, [aria-disabled='true'], [hidden]"),
  );
  const at = radios.indexOf(target);
  if (at === -1) return;
  event.preventDefault();
  if (radios.length < 2) return;
  const next = radios[(at + step + radios.length) % radios.length];
  if (!next) return;
  next.focus({ preventScroll: true });
  next.click();
}

/** Effect UI Mount wiring roving arrow-key navigation on a `[role="radiogroup"]`. */
export const RoveRadioGroup = Mount.make("RoveRadioGroup", {}, (group             ) =>
  Effect.gen(function* () {
    group.addEventListener("keydown", radioGroupKeydown);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => group.removeEventListener("keydown", radioGroupKeydown)),
    );
    return yield* Effect.never;
  }),
);
