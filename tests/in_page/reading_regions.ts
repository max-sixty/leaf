/* Where the page reads an element: the reading region it stands in and the box that
   scrolls it (readings/reading-regions.ts), in the words a test asserts. */
import {
  readingRegion,
  readingRegionFor,
  readingRegions,
  regionScrollBehavior,
  unconcealedReadingRegions,
} from "/runtime/check-api.js";
import { scrollerFor } from "/runtime/widget-api.js";

/** Where `target` is read: the id of the reading region it stands in (null outside
 *  any), whether that region scrolls its own body (`bounded`) or flows with the box
 *  that carries it (`flow`), whether the regions a reading of the screen samples list
 *  it (`listed`, which leaves out one nothing shows, as in a closed popover), and the
 *  box that scrolls `target` (`scrollerFor`): `own` where it scrolls itself, `page` for
 *  the document's scroller, else `ancestor` or `unrelated`, with that box's id where
 *  it has one. */
export function readingOf(target: Element): {
  region: string | null;
  behavior: "bounded" | "flow";
  listed: boolean;
  scroller: "own" | "page" | "ancestor" | "unrelated";
  scrollerId: string | null;
} {
  const scroller = scrollerFor(target);
  const region = readingRegionFor(target);
  return {
    region: region?.id ?? null,
    behavior: regionScrollBehavior(target),
    listed: unconcealedReadingRegions().some(
      ({ id, body }) => id === region?.id && body === region.body,
    ),
    scroller:
      scroller === target
        ? "own"
        : scroller === document.scrollingElement
          ? "page"
          : scroller.contains(target)
            ? "ancestor"
            : "unrelated",
    scrollerId: scroller.id || null,
  };
}

/** The id of the body the region `id` reads, or null where the page holds no such
 *  region. */
export function regionBody(id: string): string | null {
  return readingRegion(id)?.body.id ?? null;
}

/** The id of the body each region whose host is one of `hosts` reads, by the host's
 *  id, or null for a host that holds no region. */
export function regionBodies(hosts: readonly string[]): Record<string, string | null> {
  const regions = readingRegions();
  return Object.fromEntries(
    hosts.map((host) => [
      host,
      regions.find((region) => region.host.id === host)?.body.id ?? null,
    ]),
  );
}

/** Whether the regions read the bodies `expected` names for their hosts. */
export function regionBodiesAre(expected: Record<string, string | null>): boolean {
  const read = regionBodies(Object.keys(expected));
  return Object.entries(expected).every(([host, body]) => read[host] === body);
}

/** The id of each region the page holds, and of those it samples where the reader
 *  stands, which leaves out a region nothing shows, as one in a closed disclosure. */
export function regionIds(): { registered: string[]; sampled: string[] } {
  return {
    registered: readingRegions().map(({ id }) => id),
    sampled: unconcealedReadingRegions().map(({ id }) => id),
  };
}
