/* What a copy control says once each copy settles (transport/copy-control.ts, `COPIED`
   and `COPY_FAILED`), heard on the control with the label it shows as it says it. */
import { COPIED, COPY_FAILED } from "/runtime/check-api.js";

let heard: (string | null)[] | null = null;

/** Hear each copy `control` says settled from here on, forgetting any heard. */
export function hear(control: Element): void {
  const list: (string | null)[] = (heard = []);
  for (const outcome of [COPIED, COPY_FAILED])
    control.addEventListener(outcome, () =>
      list.push(control.getAttribute("aria-label")),
    );
}

const outcomes = () => {
  if (!heard) throw new Error("nothing hears a copy control");
  return heard;
};

/** How many copies the control has said settled since `hear`. */
export function count(): number {
  return outcomes().length;
}

/** The label the control showed as it said each copy settled, in order. */
export function labels(): (string | null)[] {
  return [...outcomes()];
}
