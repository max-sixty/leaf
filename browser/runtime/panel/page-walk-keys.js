/* Compiled from page-walk-keys.ts by build/typescript.mjs; edit that file. */ /* The keys of the page's walks and reading steps, and the Command their presses run. A
   walk's letter names what it goes through, and Shift reverses it. Escape takes off the
   surface a walk reached through rather than undoing the walk.

   Changes is a mode: its keys stand while the user compares, and wait for the marks to
   match the version they chose. A finger needs none of them, since each change is marked
   where it stands. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents, registered } from "../lib/effect-helpers.js";

import { GO_TO_OPEN, KeyScope,             } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import {
  comparisonBaseAtom,
  comparisonChangesAtom,
  endComparison,
  selectedBaseAtom,
} from "../features/version.js";
import {
  NO_OPEN_THREADS,
  THREADS_OFFLINE,
  threadCollectionAtom,
} from "../records/thread/state.js";
import { Walks,           } from "../records/walks.js";
import { workListsAtom } from "../state/work-list-api.js";
import { emptyWorkList } from "../state/work-lists.js";
import { Notifications } from "../transport/notifications.js";
import { CHANGE_WALK } from "./change-walk.js";
import { alignTop, stepReading } from "./reading-steps.js";

const step = (
  command        ,
  key        ,
  title        ,
  does                 = "runs",
)         => ({
  command,
  title,
  keys: [key],
  does,
  repeat: true,
  travels: true,
});
const page = (...rows          )           => ({
  scope: "page",
  stands: "page",
  title: null,
  rows,
});

const scopes                           = {
  reading: page(
    step("thread.next", "t", "Next thread or draft"),
    step("thread.previous", "Shift+t", "Previous thread or draft"),
    step("page.down", "d", "page down"),
    step("page.up", "u", "page up"),
    step("scroll.down", "j", "scroll down"),
    step("scroll.up", "k", "scroll up"),
    {
      command: "reading.align.top",
      title: "Align current item at top",
      keys: [],
      through: { command: GO_TO_OPEN, binding: "z" },
      does: "runs",
      travels: true,
      touch: {
        words: "Align current item at top",
        group: "navigate",
        retains: true,
      },
    },
  ),
  questions: page(
    step("question.next", "q", "Next question"),
    step("question.previous", "Shift+q", "Previous question"),
  ),
};
const Scope = Schema.Literals(["reading", "questions", "changes"]);
const WalkScope = UiAtom.family(
  Atom.family((scope                   ) =>
    Atom.make((get)                  => {
      if (scope !== "changes") return scopes[scope] ;
      const chosen = get(selectedBaseAtom);
      if (chosen === null) return null;
      const does = chosen === get(comparisonBaseAtom) ? "runs" : "pending";
      return {
        scope: "changes",
        stands: "page",
        title: "In Changes",
        mode: { says: "Changes", exit: "changes.exit" },
        rows: [
          step("change.next", "h", "Next change", does),
          step("change.previous", "Shift+h", "Previous change", does),
          {
            command: "changes.exit",
            title: "hide changes",
            keys: ["Escape"],
            does: "runs",
          },
        ],
      };
    }).pipe(Atom.withEquality(Equal.equals)),
  ),
  { name: "WalkScope", schema: Schema.NullOr(KeyScope) },
);

class PressWalkKey extends Command.Service              ()("leaf/PressWalkKey", {
  args: { command: Schema.String },
}) {}
const WalkKeysMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String },
});
/** The keys of one of the walks' scopes, reported while the chrome draws them
 *  (document-root.ts, which also sets their order in the reference). */
export const WalkKeys = Html.component({
  name: "WalkKeys",
  props: Schema.Struct({ scope: Scope }),
  model: Schema.Null,
  message: WalkKeysMessage,
  reads: {
    scope: { provider: WalkScope, select: (_model, { scope }) => scope },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { command }) => $.run(PressWalkKey.make({ command })),
  },
  view: (h) =>
    contents(h, [
      h.reads.scope &&
        KeyScopeRows(h, {
          props: { scope: h.reads.scope },
          onEmit: {
            Pressed: ({ command }) => WalkKeysMessage.Pressed({ command }),
          },
        }),
    ]),
});

/** What the keys do, with the change walk at rest in the panel's field. */
export const walkKeysLayer = (threads      , questions      ) =>
  PressWalkKey.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const walks = yield* Walks;
      const { notice } = yield* Notifications;
      yield* registered(() => walks.rest(CHANGE_WALK));
      // A walk with no stops says so.
      const walk = (over      , dir      , none               ) =>
        registry.get(over.stops).length ? void walks.step(over, dir) : none();
      const walkThreads = (dir      ) =>
        walk(threads, dir, () =>
          notice(
            registry.get(threadCollectionAtom).phase === "offline"
              ? THREADS_OFFLINE
              : NO_OPEN_THREADS,
          ),
        );
      const walkQuestions = (dir      ) =>
        walk(questions, dir, () =>
          notice(emptyWorkList(registry.get(workListsAtom).phase, "user")),
        );
      const walkChanges = (dir      ) =>
        walk(CHANGE_WALK, dir, () =>
          notice("No changes marked", {
            stands: (get) => !get(comparisonChangesAtom).length,
          }),
        );
      const does                                = {
        "thread.next": () => walkThreads(1),
        "thread.previous": () => walkThreads(-1),
        "page.down": () => stepReading(0.6, "page"),
        "page.up": () => stepReading(-0.6, "page"),
        "scroll.down": () => stepReading(60, "pixel"),
        "scroll.up": () => stepReading(-60, "pixel"),
        "reading.align.top": alignTop,
        "question.next": () => walkQuestions(1),
        "question.previous": () => walkQuestions(-1),
        "change.next": () => walkChanges(1),
        "change.previous": () => walkChanges(-1),
        "changes.exit": endComparison,
      };
      return ({ command }) =>
        Effect.sync(() => {
          does[command]?.();
          return Component.noop;
        });
    }),
  );
