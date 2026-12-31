/** Browser domain values. Kernel records derive from the admission registry;
 * these types describe the projections and local gestures the browser owns.
 */
import type {
  Event,
  EventMap,
  BrowserCommand,
  CompleteUnion,
  MessageKind,
  ServedReading,
  ServedState,
  ServedThread,
  ServedVerb,
  ServedWorkflow,
  WidgetKind,
  WidgetVerbs,
} from "./contract.js";
export type { Event, BrowserCommand };
import type { Immutable } from "../runtime/base/snapshot.js";
export type StateRecord = NonNullable<ServedVerb["record"]>;
export interface ActionSpec {
  unit: string;
  record?: StateRecord;
  writer?: "user" | "agent";
  text?: boolean;
  words?: boolean;
  detail?: object | boolean;
}
export type Command = BrowserCommand & { attempt: string };
type OptionalAttempt<T> = T extends unknown
  ? Omit<T, "attempt"> & { attempt?: string }
  : never;
export type PendingCommand = OptionalAttempt<Command>;
/** One piece of news a reading carries (host/live-announcements.js). */
export type PageAnnouncement =
  | { kind: "agent_content"; thread: string; message: Message }
  | { kind: "response_failure" }
  | { kind: "user_question"; message: string | null }
  | { kind: "questions_empty" };
/** A publication as `sourceReading` (server/source/data.ts) serves it, before widget
 * delivery. */
export type SourceReading = NonNullable<ServedReading["data"]["sources"]>[string];
/** Where a widget input's value came from: the page source, the revision of it that
 *  was read, and `value`, which names the value the reading holds (lib/digest.js). Each
 *  reading carries one beside its value (runtime/host/data.js, `InputReading`), and a
 *  widget draws it on each item it draws from the value (`itemMarks`,
 *  runtime/records/projection/data.js). */
export type DataOrigin = {
  readonly source: string;
  readonly revision: string;
  readonly value: string;
};
/** A workflow as the application state publishes it, local sends included before the
 * server can classify them: a `local` send waits on the agent, or is handed back where
 * the server refused it, and a widget move has no coordinate the server has read. A send
 * `launching` waits for the server to launch the page's agent first. A workflow marked
 * `unclaimed` stands on a local page no session holds, one marked `away` on a local page
 * whose session cannot be woken by new input, and a send `unsent` waits in this tab for
 * a server that can't be reached. */
export type Workflow = Published<ServedWorkflow>;
type Published<T> = T extends unknown
  ? Omit<T, "coordinate"> & {
      coordinate: readonly (string | null)[] | null;
      local?: boolean;
      launching?: boolean;
      unclaimed?: boolean;
      away?: boolean;
      unsent?: boolean;
    }
  : never;
export type Anchor = NonNullable<EventMap["comment"]["anchor"]>;
/** A comment's drawing as its draft holds it, with `at`, the matrix from its local frame
 * into its anchor's section when last drawn on (annotations/composing/drawing-record.js). */
export type DraftDrawing = NonNullable<EventMap["comment"]["drawing"]> & {
  at?: readonly [number, number, number, number, number, number];
};
export interface ContentVersion {
  message: string;
  version: string;
}
export type LocalMessage = Extract<Command, { kind: MessageKind }> & {
  id: string;
  content_version: string;
  author: string;
  ts: string;
  pending: boolean;
  plainText: string;
};
/** The user's rewrite of one of their messages, as this tab draws it before the log
 * has it. */
export type LocalEdit = Extract<Command, { kind: "edit" }> & {
  id: string;
  author: "user";
  ts: string;
  pending: boolean;
  plainText?: string;
};
/** What the ledger hands `foldThreads`: each message or rewrite as the thread draws it,
 * and each resolution. */
export type ThreadGesture = LocalMessage | LocalEdit | Resolution;
/** A message as a served thread holds it (`ServedMessage` in `served-state.ts`): a logged
 * comment or reply naming its current content version. Its `edited` joins a rewrite
 * this tab has not sent yet, which has no `seq`, and `withdrawing` marks one this tab
 * is taking back, until the log answers. */
type ServedMessage = Without<
  NonNullable<
    ServedState["browser"]
  >["views"][string]["thread"]["threads"][number]["msgs"][number],
  "edited"
>;
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Message = Without<
  CompleteUnion<ServedMessage | LocalMessage>,
  "plainText"
> & {
  agent?: string | null;
  pending?: boolean;
  edited?: { id: string; seq?: number; ts: string; was: string; pending?: true };
  withdrawing?: boolean;
  plainText?: string;
};
/** The id of the question or task that speaks for a thread (`standing.leading`), or
 * null where nobody owes a move there. */
export type Leading = string | null;
export interface Thread {
  id: string;
  /** In log order; the first is the comment that opened the thread. */
  msgs: readonly Message[];
  title: string | null;
  anchor: Anchor | null;
  /** The element the thread is about, where the latest revision doesn't hold it, as
   * the revision that placed the thread on it read it
   * (`served_state.thread.gone_element`). */
  gone_element: ServedThread["gone_element"];
  /** The version its drawing was made on, where the version shown doesn't show it. */
  drawn_on: ServedThread["drawn_on"];
  resolved: CompleteUnion<
    | NonNullable<
        ServedState["browser"]
      >["views"][string]["thread"]["threads"][number]["resolved"]
    | (Resolution & { author: "user" })
  > | null;
  outlet: string | null;
  summaries: readonly (Pick<
    EventMap["summary"],
    "id" | "seq" | "from" | "through" | "text" | "label"
  > & {
    covers: readonly string[];
  })[];
  unread: Readonly<Record<string, string>>;
  leading: Leading;
}
/** A resolution as this tab draws it before the log has it: under its pending id, with
 * the clock its gesture gave it. */
type Resolution = Extract<Command, { kind: "resolve" | "reopen" }> & {
  id: string;
  ts: string;
};
type WidgetEvent = EventMap[WidgetKind];
type LocalAction = Extract<Command, { kind: "action" }> & {
  id: string;
  seq?: never;
  meaning: { state: unknown };
};
export interface ProjectionEntry {
  coordinate: string;
  e: WidgetEvent | LocalAction;
  unit: string;
  spec: ActionSpec;
  value: unknown;
  invalidated?: readonly string[];
  rank?: string | null;
  inForce?: boolean;
  scope?: string;
  localOrder?: number;
}
export interface ProjectionInput {
  entries?: readonly ProjectionEntry[];
  desiredIds?: string[];
  pendingEntries?: readonly ProjectionEntry[];
  undone?: ReadonlyMap<string, unknown>;
}
interface ActionValue<
  Value = unknown,
  Detail extends Readonly<Record<string, unknown>> = Record<string, unknown>,
> {
  action: string | null;
  value: Value;
  detail: Detail;
}
interface UnitValue<
  Detail extends Readonly<Record<string, unknown>> = Record<string, unknown>,
> {
  detail?: never;
  value: Record<string, string[]>;
  units: Record<string, ActionValue<unknown, Detail>>;
}
export interface PositionValue extends UnitValue {
  ranks: Record<string, string>;
}
export interface AuthoredWidget {
  tag: string;
  state: Record<string, ActionValue | UnitValue | PositionValue>;
  specs: ReadonlyMap<string, ActionSpec>;
}
export type AuthoredMap = ReadonlyMap<string, Immutable<AuthoredWidget>>;
type UndoableAction<
  Value = unknown,
  Detail extends Readonly<Record<string, unknown>> = Record<string, unknown>,
> = ActionValue<Value, Detail> & { undoable: boolean; event?: string | undefined };
type OfferedVerb = { available: boolean };
/** A whole-widget verb's reading in `WidgetState`. */
type ActionVerbState<
  Value = unknown,
  Detail extends Readonly<Record<string, unknown>> = Record<string, unknown>,
> = Immutable<UndoableAction<Value, Detail> & OfferedVerb & { delivered: boolean }>;
/** A per-unit verb's reading in `WidgetState`. */
type UnitVerbState<
  Detail extends Readonly<Record<string, unknown>> = Record<string, unknown>,
> = Immutable<
  Omit<UnitValue<Detail>, "units"> & {
    units: Record<string, UndoableAction<unknown, Detail>>;
  } & OfferedVerb
>;
/** A positional verb's reading in `WidgetState`. */
type PositionVerbState = Immutable<
  Omit<PositionValue, "units"> & {
    units: Record<string, UndoableAction>;
  } & OfferedVerb
>;
/** Any verb's reading in `WidgetState`. */
type VerbState = ActionVerbState | UnitVerbState | PositionVerbState;
/** A widget's reading as the `state` property Leaf sets on an element it drives
 * (state/widget-reading.js, `widgetState`): each declared verb's folded state, whether
 * the user may act on it now, whether Undo would take back the action in force, the
 * standing action's event id (`event`), on each unit of a verb that holds a state for
 * each, and whether the agent has the answer that action gives. */
export type WidgetState = Immutable<Partial<Record<string, VerbState>>>;

type VerbStateOf<Spec> = Spec extends { kind: "position" }
  ? PositionVerbState
  : Spec extends { kind: "unit"; detail: infer D extends Record<string, unknown> }
    ? UnitVerbState<D>
    : Spec extends { detail: infer D extends Record<string, unknown> }
      ? ActionVerbState<
          D extends { value: infer V } ? V : string | null,
          CompleteUnion<D>
        >
      : never;

/** The `state` of a widget whose verbs a generated type describes. */
export type StateOf<Verbs> = {
  readonly [Verb in keyof Verbs]?: VerbStateOf<Verbs[Verb]>;
};
/** The `state` of a shipped widget, from the verbs its `registry.json` declares. */
export type WidgetStateFor<Tag extends keyof WidgetVerbs> = StateOf<WidgetVerbs[Tag]>;
/** What the user may record with those verbs. */
export type ActionOf<Verbs> = {
  [Verb in keyof Verbs]: Verbs[Verb] extends { action: infer D }
    ? Readonly<{
        verb: Verb;
        detail: D;
        summary?: string | undefined;
        attempt?: string | undefined;
      }>
    : never;
}[keyof Verbs];

export interface Projection {
  desired: ReadonlyMap<string, ProjectionEntry>;
  classified: ReadonlyMap<string, ProjectionEntry>;
  pendingWithdrawals: ReadonlyMap<string, ProjectionEntry>;
}
