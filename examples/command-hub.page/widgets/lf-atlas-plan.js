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

const ElementNode = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);
const Counts = Schema.Struct({
  progress: Schema.String,
  running: Schema.Number,
  workers: Schema.Number,
  quiet: Schema.Number,
  stopped: Schema.Number,
});
const Stopped = Schema.Array(Schema.Tuple([Schema.String, Schema.String]));
const decodeStopped = Schema.decodeUnknownSync(Schema.fromJsonString(Stopped));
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

const Message = UiSchema.TaggedEnum({
  OverviewChanged: {},
  ChildrenChanged: {},
  PressedLatest: {},
});

/** @param {HTMLElement} host @param {HTMLElement} button @param {boolean} pending */
function setLatestButton(host, button, pending) {
  button.toggleAttribute(
    "disabled",
    !pending && !host.querySelector("[data-atlas-pending]"),
  );
}

const LatestButton = Command.make(
  "SetAtlasLatestButton",
  { args: { host: ElementNode, button: ElementNode, pending: Schema.Boolean } },
  ({ host, button, pending }) =>
    Effect.sync(() => {
      setLatestButton(host, button, pending);
      return Component.noop;
    }),
);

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

// This list is inside the author's disclosure, outside the component's root. Effect UI has no portal
// from the component's view to that list. Reuse the links by destination so a reorder retains
// the link the reader is on.
const WriteOverview = Command.make(
  "WriteAtlasOverview",
  { args: Props },
  ({ host, label, overview }) =>
    Effect.sync(() => {
      keeps(host, "role", "group");
      keeps(host, "aria-label", label);
      if (!overview) return Component.noop;
      const { region, list, button, counts, stopped, pending } = overview;
      setLatestButton(host, button, pending);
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
      return Component.noop;
    }),
);

const WatchOverview = Mount.makeStream(
  "WatchAtlasOverview",
  { args: Props },
  (_marker, { host }, changes) =>
    Stream.merge(
      changes.pipe(Stream.map(() => Message.OverviewChanged())),
      Stream.merge(
        changes.pipe(
          Stream.map(({ overview }) => overview?.button),
          Stream.changesWith((a, b) => a === b),
          Stream.switchMap((button) =>
            button
              ? Stream.fromEventListener(button, "click").pipe(
                  Stream.map(() => Message.PressedLatest()),
                )
              : Stream.empty,
          ),
        ),
        Stream.fromEventListener(host, "atlas-reading").pipe(
          Stream.map(() => Message.ChildrenChanged()),
        ),
      ),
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
    OverviewChanged: ($) => $.run(WriteOverview.make($.props)),
    ChildrenChanged: ($) => {
      const { host, overview } = $.props;
      return overview
        ? $.run(
            LatestButton.make({
              host,
              button: overview.button,
              pending: overview.pending,
            }),
          )
        : $;
    },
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
    return {
      host,
      label,
      overview: {
        region,
        list,
        button,
        counts,
        stopped: decodeStopped(shown),
        pending: latest !== shown,
      },
    };
  },
});
