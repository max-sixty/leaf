/* The beacon: a mark at the window's edge, pointing toward the comment box the user's
   keys type into, while a scroll has carried that box out of the window.

   A comment box floating over the page, a thread card's reply or the anchored comment
   box, rides away with what it is about when the page scrolls, and keeps the caret: a
   letter typed there types into the box and brings it back (readings/off-flow.js), where on the
   page a letter is a command. Focus on any other control the user has scrolled away
   from lets go at the next key (panel/page-keys/controller.js), so a box holding the caret is
   the one place out of sight that a key acts on. The user asked for a mark there, so
   they see where their keys go before pressing one, and only there: they rejected a
   mark for every thread with news scrolled out of the window, which no key reaches. A
   box holds the caret whether or not it holds words, so an empty one keeps the keys
   and has the mark too. The user chose that over letting an empty box go at the next
   key like any other control: a stray letter in the box costs a backspace, while a
   sentence typed into a box that let go runs as page commands, `t` walking to another
   thread and `r` resolving it.
   The floating panel's comment field never leaves the window and needs none.

   The beacon stands while the user sees none of the box (dom/geometry.js, `seenRect`), as
   the surface holding it draws it (readings/off-flow.js, `floatingBox`), at the edge toward it,
   in the box's column, inside what the page shows of the window
   there: below a sticky strip at the head, and above the panel where it covers the
   column at the foot. It wears a thread entry's face at the target minimum, with an
   arrowhead toward the box, and says its word to a resting pointer. A press stands for a press in the
   box (dom/press.js, `standsFor`), so it puts nothing away and leaves the caret where it
   was, and brings the box back as typing would, so the user goes on typing there. It
   holds no keyboard stop, since typing is the keyboard's route to the box and Escape
   leaves it, and the accessibility tree leaves it out, since what it says is where the
   box stands on screen.

   The margin's chrome draws it (`WritingBeacon`, margin-card.js) while the user's keys
   type into a floating box (`Writing`): the view draws the beacon, shown toward the box
   or hidden, with its entry's face and attributes as every margin entry's are drawn
   (features/contribution-controls.js, `entryFace`, `entryAttributes`), and one Mount on
   it (`MountBeacon`) follows the caret from box to box, measures where the box stands,
   writes where the beacon stands as styles on it and tells the view which way it
   points.

   It is fixed at the window's edge rather than following content, so a script stands
   it: each rendering pass that a change in what the window shows (dom/geometry.js,
   `watchRoom`, a scroll included) or the box crossing the window asks for reads where
   the box stands and then writes the beacon, as `whenNone` (dom/geometry.js) reads its
   watches. Rejected: a sticky
   box, which the browser stands with no script but which needs the box's place in the
   document, which a card's news and the reply's own lines move; and a box anchored to
   the card and held at the edge by `max()`, which Firefox leaves where it was laid
   out, carrying it with the card through a scroll rather than placing it again. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { entryAttributes, entryFace } from "../../features/contribution-controls.js";
import { contributionEntry, KINDS } from "../../base/contribution-model.js";
import { focused, onLocationChange } from "../../dom/focus.js";
import { standsFor } from "../../dom/press.js";
import { deepFocus, typesText } from "../../dom/focus-targets.js";
import {
  bringBackSurfaceOf,
  floatingBox,
  floatingLanding,
} from "../../readings/off-flow.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { layoutPx } from "../../lib/dom-diff.js";
import { inlineStyle } from "../../shared/dom-diff.js";
import { offerAttributes } from "../../lib/controls.js";
import { keepsFocus } from "../../lib/effect-helpers.js";
import { clamp } from "../../lib/rect.js";
import { actionClass } from "../../shared/control-faces.js";
import { layoutWindow, seenRect, shownWindow, watchRoom } from "../../dom/geometry.js";

const Towards = Schema.Literals(["up", "down"]);
type Towards = typeof Towards.Type;

const WORDS = {
  up: "Comment box above",
  down: "Comment box below",
} as const;

// The text field holding the caret in a floating box, where `node` is one.
const writingField = (node: Element | null) =>
  node && typesText(node) && floatingBox(node) ? node : null;

/** Whether the user's keys type into a comment box floating over the page, while which
 *  the margin's chrome draws the beacon. */
export const Writing = UiAtom.share(
  Atom.make((get) => writingField(focused(get)) !== null),
  { name: "WritingBeacon.writing" },
);

// The beacon's entry each way, which wears a thread's face and says where the box stands.
const beaconEntry = (towards: Towards) =>
  contributionEntry({
    key: `beacon:${towards}`,
    symbol: KINDS.comment.symbol,
    label: WORDS[towards],
    behavior: "disclosure",
    rank: "reading",
  });
const ENTRIES = { up: beaconEntry("up"), down: beaconEntry("down") };

// Stands the beacon toward the box holding the caret while the user sees none of it
// (header), reporting which way it points, or null where it stands nowhere.
const MountBeacon = Mount.makeStream(
  "WritingBeacon.stand",
  { args: {} },
  (beacon: HTMLElement) =>
    Stream.callback<Towards | null, never, AtomRegistry.AtomRegistry>((queue) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        // The text field holding the caret in a floating box.
        let field: Element | null = null;
        let pending = 0;
        standsFor(beacon, () => field);
        // What moves the window over the box, as an on-screen keyboard does, can place
        // the box again too.
        const schedule = () => {
          pending ||= nextRender(() => {
            pending = 0;
            const landing = field && floatingLanding(field);
            if (landing) void landing.then(stand);
            else stand();
          });
        };
        // The box crossing the window by a change of layout, with no scroll.
        const crossing = new IntersectionObserver(schedule);
        const follow = (node: Element | null) => {
          const next = writingField(node);
          if (next === field) return;
          field = next;
          crossing.disconnect();
          if (next) crossing.observe(floatingBox(next)!);
          schedule();
        };
        const unwatch = watchRoom(schedule);
        const unfollow = onLocationChange(follow);
        follow(focused((atom) => registry.get(atom)));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            unfollow();
            unwatch();
            crossing.disconnect();
            cancelRender(pending);
          }),
        );

        function stand() {
          const frame = field && floatingBox(field);
          const box = frame?.getBoundingClientRect();
          if (!frame || !box?.width || seenRect(frame, new Map())) {
            Queue.offerUnsafe(queue, null);
            return;
          }
          const view = layoutWindow();
          const left = clamp(box.left, view.left, view.right);
          const shown = shownWindow({
            viewport: "layout",
            across: { left, right: left + beacon.offsetWidth },
          });
          const style = inlineStyle(beacon);
          style.setProperty("--lf-beacon-left", layoutPx(left));
          style.setProperty("--lf-beacon-head", layoutPx(shown.top - view.top));
          style.setProperty("--lf-beacon-foot", layoutPx(view.bottom - shown.bottom));
          Queue.offerUnsafe(
            queue,
            box.top + box.bottom < view.top + view.bottom ? "up" : "down",
          );
        }
      }),
    ).pipe(Stream.changes),
);

// A press brings back the box the user's keys type into, as typing would: the press
// takes no focus, so the caret is still in its field.
const BringBack = Command.make("WritingBeacon.bringBack", { args: {} }, () =>
  Effect.sync(() => {
    const field = writingField(deepFocus());
    if (field) bringBackSurfaceOf(field);
    return Component.noop;
  }),
);

const BeaconMessage = UiSchema.TaggedEnum({
  Stood: { towards: Schema.NullOr(Towards) },
  Pressed: {},
});

/** The beacon, which the margin's chrome draws while the user writes in a floating box
 *  (header). */
export const WritingBeacon = Html.component({
  name: "WritingBeacon",
  model: Schema.NullOr(Towards),
  message: BeaconMessage,
}).make({
  init: () => null,
  update: {
    Stood: (_, { towards }) => towards,
    Pressed: ($) => $.run(BringBack.make({})),
  },
  view: (h, towards) => {
    // Hidden, it keeps a face, which nobody sees.
    const way = towards ?? "up";
    return (
      h.span
        .attrs(
          offerAttributes(
            "span",
            actionClass("entry", "lf-writing-beacon lf-margin-entry"),
          ),
        )
        // It holds no keyboard stop, and the face says where it points, not what it opens.
        .attrs(
          entryAttributes(ENTRIES[way], {
            element: "span",
            relation: false,
            seat: false,
          }),
        )
        .attr("aria-hidden", "true")
        .attr("data-lf-kinds", "comment")
        .attr("data-lf-towards", towards ?? undefined)
        .attr("hidden", towards ? undefined : "")
        .on("mousedown", () => undefined, keepsFocus)
        .on("click", BeaconMessage.Pressed())
        .onMount(
          MountBeacon({}).pipe(
            Mount.map((towards) => BeaconMessage.Stood({ towards })),
          ),
        )
        .children(entryFace(h, ENTRIES[way]))
    );
  },
});
