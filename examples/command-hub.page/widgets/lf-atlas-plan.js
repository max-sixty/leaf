/* Atlas projects live counts and a held list into the authored overview, which
 * stands outside the plan. Leaf supplies the work reading, and the browser owns
 * the stopped-work disclosure. Show latest releases the plan's reading and asks
 * each worker and worktree to release its own. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { ShowHeld } from "/runtime/widget-services.js";
import {
  elementById,
  HeldReading,
  readWork,
  setChildren,
} from "/runtime/widget-api.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";

const ElementNode = Schema.instanceOf(HTMLElement);
const Counts = Schema.Struct({
  progress: Schema.String,
  running: Schema.Number,
  workers: Schema.Number,
  quiet: Schema.Number,
  stopped: Schema.Number,
});
const Stopped = Schema.Array(Schema.Tuple([Schema.String, Schema.String]));
const Props = Schema.Struct({
  host: ElementNode,
  label: Schema.String,
  overview: Schema.NullOr(
    Schema.Struct({
      region: ElementNode,
      list: ElementNode,
      button: ElementNode,
      counts: Counts,
      stopped: Stopped,
    }),
  ),
});

const Message = UiSchema.TaggedEnum({ PressedLatest: {} });

export const ShowAtlasChildren = Command.make(
  "ShowAtlasChildren",
  { args: { host: ElementNode } },
  ({ host }) =>
    Effect.sync(() => {
      for (const child of host.querySelectorAll("lf-atlas-worker, lf-atlas-tree"))
        child.dispatchEvent(new Event("atlas-show-latest"));
      return Component.noop;
    }),
);

// The list sits inside the authored disclosure, which needs a portal from this
// component's view. Retain links by destination so they keep focus on reorder.
/** @param {typeof Props.Type} reading @param {HeldReading<string>} held */
function writeOverview({ host, label, overview }, held) {
  keeps(host, "role", "group");
  keeps(host, "aria-label", label);
  if (!overview) return false;
  const { region, list, counts, stopped } = overview;
  for (const [name, value] of Object.entries(counts)) {
    const count = region.querySelector(`[data-atlas-count="${name}"]`);
    keeps(count, "data-lf-gen", "1");
    count?.toggleAttribute("data-lf-said", true);
    keepsText(count, value);
  }
  keeps(list, "data-lf-gen", "1");
  list.toggleAttribute("data-lf-echo", true);
  /** @type {Map<string, {row: Element, link: Element}>} */
  const existing = new Map();
  for (const row of list.children) {
    const link = row.querySelector("a[href]");
    const href = link?.getAttribute("href");
    if (link && href) existing.set(href, { row, link });
  }
  const latest = JSON.stringify(stopped);
  const shown = held.hold(latest);
  /** @type {typeof Stopped.Type} */
  const rows = JSON.parse(shown);
  setChildren(
    list,
    rows.map(([id, title]) => {
      const href = `#${id}`;
      const row = existing.get(href);
      if (row) {
        keepsText(row.link, title);
        return row.row;
      }
      const li = list.ownerDocument.createElement("li");
      const link = list.ownerDocument.createElement("a");
      link.setAttribute("href", href);
      link.textContent = title;
      li.append(link);
      return li;
    }),
  );
  return shown !== latest;
}

const WatchOverview = Mount.makeStream(
  "WatchAtlasOverview",
  { args: Props },
  (_marker, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { host } = initial;
        const releases = yield* Queue.unbounded();
        /** @type {HTMLElement | null} */
        let disclosure = null;
        const held = new HeldReading(
          host,
          () => (disclosure ? [disclosure] : []),
          () => Queue.offerUnsafe(releases, undefined),
        );
        yield* Effect.addFinalizer(() => Effect.sync(held.dispose));
        const overview = Stream.zipLatestWith(
          changes,
          Stream.fromQueue(releases).pipe(Stream.prepend([undefined])),
          (next) => {
            disclosure = next.overview?.list.parentElement ?? null;
            return {
              button: next.overview?.button,
              pending: writeOverview(next, held),
            };
          },
        );
        const writes = Stream.zipLatestWith(
          overview,
          Stream.fromEventListener(host, "atlas-reading").pipe(
            Stream.prepend([undefined]),
          ),
          ({ button, pending }) =>
            button?.toggleAttribute(
              "disabled",
              !pending && !host.querySelector("[data-atlas-pending]"),
            ),
        ).pipe(Stream.drain);
        const presses = changes.pipe(
          Stream.map(({ overview }) => overview?.button),
          Stream.changesWith((a, b) => a === b),
          Stream.switchMap((button) =>
            button
              ? Stream.fromEventListener(button, "click").pipe(
                  Stream.as(Message.PressedLatest()),
                )
              : Stream.empty,
          ),
        );
        return Stream.merge(writes, presses);
      }),
    ),
);

export const AtlasPlan = Html.component({
  name: "AtlasPlan",
  props: Props,
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    PressedLatest: ($) =>
      $.run(ShowHeld.make()).run(ShowAtlasChildren.make({ host: $.props.host })),
  },
  view: (h) => h.span.attr("hidden", "").onMount(WatchOverview(h.props)),
});

defineWidget("lf-atlas-plan", AtlasPlan, {
  inputs: (host) => {
    const region = elementById(host.getAttribute("overview"), host);
    const list = region?.querySelector(".atlas-stopped > ul");
    const button = region?.querySelector(".atlas-refresh");
    const label = host.getAttribute("label") ?? "Plan";
    if (
      !(region instanceof HTMLElement) ||
      !(list instanceof HTMLElement) ||
      !(button instanceof HTMLElement)
    )
      return { host, label, overview: null };
    const { done, leaves, liveWorkers, running, quiet, stopped } = readWork(host);
    const counts = {
      progress: `${done} / ${leaves.length} complete`,
      running: running.length,
      workers: liveWorkers.length,
      quiet: quiet.length,
      stopped: stopped.length,
    };
    return {
      host,
      label,
      overview: {
        region,
        list,
        button,
        counts,
        stopped: stopped.map(({ element, title }) => [element.id, title]),
      },
    };
  },
});
