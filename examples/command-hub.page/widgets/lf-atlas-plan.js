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
      pending: Schema.Boolean,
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
/** @param {typeof Props.Type} reading */
function writeOverview({ host, label, overview }) {
  keeps(host, "role", "group");
  keeps(host, "aria-label", label);
  if (!overview) return;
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
  setChildren(
    list,
    stopped.map(([id, title]) => {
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
}

const WatchOverview = Mount.makeStream(
  "WatchAtlasOverview",
  { args: Props },
  (_marker, initial, changes) => {
    const { host } = initial;
    let overview = initial.overview;
    const writes = Stream.merge(
      changes,
      Stream.fromEventListener(host, "atlas-reading").pipe(Stream.as(null)),
    ).pipe(
      Stream.tap((next) =>
        Effect.sync(() => {
          if (next) {
            overview = next.overview;
            writeOverview(next);
          }
          overview?.button.toggleAttribute(
            "disabled",
            !overview.pending && !host.querySelector("[data-atlas-pending]"),
          );
        }),
      ),
      Stream.drain,
    );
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
  },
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

// HeldReading follows the host across real departures. Keep one per host, like the
// activity feed, so a reconnection does not register another viewport watch.
/** @type {WeakMap<HTMLElement, HeldReading<string>>} */
const heldByPlan = new WeakMap();

defineWidget("lf-atlas-plan", AtlasPlan, {
  inputs: (host, reread) => {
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
    const latest = JSON.stringify(
      stopped.map(({ element, title }) => [element.id, title]),
    );
    let held = heldByPlan.get(host);
    if (!held) {
      held = new HeldReading(
        host,
        () => {
          const stoppedList = elementById(
            host.getAttribute("overview"),
            host,
          )?.querySelector(".atlas-stopped");
          return stoppedList ? [stoppedList] : [];
        },
        reread,
      );
      heldByPlan.set(host, held);
    }
    const shown = held.hold(latest);
    /** @type {typeof Stopped.Type} */
    const shownStopped = JSON.parse(shown);
    return {
      host,
      label,
      overview: {
        region,
        list,
        button,
        counts,
        stopped: shownStopped,
        pending: latest !== shown,
      },
    };
  },
});
