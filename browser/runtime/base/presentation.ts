/** The page's unfinished presentation work. An owner holds each piece of its work from the
 * step that makes it, such as the publication that changes what a seat reads, until the
 * draw that finishes it has committed. Only unfinished work is kept: a region is
 * presented while none on it stands. A replacement's work and its predecessor's are two
 * pieces, so ending one leaves the other standing.
 *
 * A wait reads the work a microtask after it starts and after each change. So it counts
 * work held later in the step that started it, as by another subscriber to the same
 * publication, and work begun in the step that ends the last piece. A caller naming a
 * region (`widget:id:render`) waits for that region and every region under it
 * (`widget:id:render:<drawing>`). */

type PresentationOutcome = "presented" | "superseded";
type Work = { readonly region: string };

const standing: Set<Work> = new Set();
// How many pieces of work stand on each region and on each region under it, by every
// prefix of a region's name that ends before a `:`. A wait asks about the regions it
// names, at a cost that doesn't grow with the work standing.
const covering: Map<string, number> = new Map();
const prefixes = (region: string) =>
  region.split(":").map((_, at, parts) => parts.slice(0, at + 1).join(":"));
const subscribers: Set<() => void> = new Set();
let wake: PromiseWithResolvers<void> = Promise.withResolvers();

const under = (region: string, wanted: readonly string[]) =>
  wanted.some((target) => region === target || region.startsWith(`${target}:`));

/** The regions with work standing, among `wanted` where given. */
export function pending(wanted?: Iterable<string>): readonly string[] {
  const list = wanted && [...wanted];
  const regions = new Set<string>();
  for (const { region } of standing)
    if (!list || under(region, list)) regions.add(region);
  return [...regions];
}

/** Whether no work stands on `wanted`, or on the page. */
export function presented(wanted?: Iterable<string>) {
  if (!wanted) return !standing.size;
  for (const region of wanted) if (covering.has(region)) return false;
  return true;
}

// Each change wakes the waiters. Subscribers hear once each time the page comes to be
// presented, a microtask later and only where it still is then.
let telling = false;
function changed() {
  const previous = wake;
  wake = Promise.withResolvers();
  previous.resolve();
  if (standing.size || telling) return;
  telling = true;
  queueMicrotask(() => {
    telling = false;
    if (standing.size) return;
    for (const entry of [...subscribers]) if (subscribers.has(entry)) entry();
  });
}

/** Holds `region` unfinished until the returned release, which ends this piece of work
 *  alone and does nothing a second time. */
export function hold(region: string): () => void {
  const work: Work = Object.freeze({ region });
  standing.add(work);
  for (const prefix of prefixes(region))
    covering.set(prefix, (covering.get(prefix) ?? 0) + 1);
  changed();
  return () => {
    if (!standing.delete(work)) return;
    for (const prefix of prefixes(region)) {
      const left = covering.get(prefix)! - 1;
      if (left) covering.set(prefix, left);
      else covering.delete(prefix);
    }
    changed();
  };
}

/** Waits until no work stands on `wanted` (read again at each wake, so a live
 *  collection names the regions wanted then), or until `current` says the wait no
 *  longer matters. */
export async function whenPresented(
  wanted?: Iterable<string>,
  current: () => boolean = () => true,
): Promise<PresentationOutcome> {
  await Promise.resolve();
  for (;;) {
    const next = wake.promise;
    if (!current()) return "superseded";
    if (presented(wanted)) return "presented";
    await next;
  }
}

/** The regions whose work stands, which a reader outside the page whose wait ran out
 *  names. */
export const read = () => Object.freeze({ pending: Object.freeze(pending()) });

/** Calls `callback` once now, with the page as it stands, and once each time the page
 *  comes to be presented, until the returned stop. */
export function subscribe(callback: () => void) {
  const entry = () => callback();
  entry();
  subscribers.add(entry);
  return () => {
    subscribers.delete(entry);
  };
}
