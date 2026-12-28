/**
 * What the eval executors share: how each is asked for a sample, what a sample cost, and
 * the page a sample's agent works on, read and written by the arm's own `server/`.
 *
 * An arm's modules load into this process (`loadArm`), where their bare imports resolve
 * to this checkout's packages: `eval run` links `node_modules` beside the directory that
 * holds its arms. Samples of several arms run here at once, so an arm's code reads its
 * environment from a config made for the one call, never from `process.env`, and shares
 * no service with another call.
 */
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Duration, Effect, Layer, Result, type Scope } from "effect";
import type * as ClaimsMod from "../../../../server/agents/claims.ts";
import type * as DeliveryMod from "../../../../server/agents/delivery.ts";
import type * as LiveLayerMod from "../../../../server/agents/live-layer.ts";
import type * as ThreadMod from "../../../../server/agents/thread.ts";
import type * as FileLockMod from "../../../../server/platform/file-lock.ts";
import type * as EventsMod from "../../../../server/records/events.ts";
import type * as ObservationsMod from "../../../../server/records/observations.ts";
import type * as ReaderMod from "../../../../server/records/reader.ts";
import type * as RenderReadingMod from "../../../../server/records/render-reading.ts";
import type * as TransactionMod from "../../../../server/records/transaction.ts";
import type * as EventEndpointMod from "../../../../server/serving/event-endpoint.ts";
import type * as ServicesMod from "../../../../server/serving/services.ts";
import type * as AnchorCaptureMod from "../../../../server/source/anchor-capture.ts";
import type * as HtmlMod from "../../../../server/source/html.ts";
import type * as RegistryMod from "../../../../server/source/registry.ts";
import type * as RevisionsMod from "../../../../server/source/revisions.ts";
import { loadArm } from "../../lib/arm-records.ts";
import { armEnvironment } from "../../lib/arms.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import type { JsonRecord } from "../../lib/harnesses/child.ts";
import type { EvalHarness } from "../../lib/harnesses/models.ts";
import type { WatchedPage } from "../../lib/harnesses/sessions.ts";
import type { tokenUsage } from "../../lib/harnesses/traces.ts";

/** Who authors a sample. Each executor adds the choices its cases offer. */
export interface ExecutorOptions {
  readonly harness?: EvalHarness;
  /** The author's model, or its harness's pinned one. */
  readonly model?: string;
}

/** How long a turn may take, which is evidence to read rather than a mark against it. */
export const TURN_LIMIT = Duration.hours(6);

/** Dollars to the sixth place, past which a sum holds only its own rounding. */
export const roundedCost = (cost: number | null | undefined): number | null =>
  cost == null ? null : Math.round(cost * 1e6) / 1e6;

/** A response's account of what its sample spent, without what no harness reported. */
export const spent = (
  cost: number | null,
  usage: ReturnType<typeof tokenUsage>,
): { readonly cost?: number; readonly tokenUsage?: typeof usage } => {
  const total = roundedCost(cost);
  return {
    ...(total === null ? {} : { cost: total }),
    ...(Object.keys(usage).length === 0 ? {} : { tokenUsage: usage }),
  };
};

// ============================================================================
// An arm's own code
// ============================================================================

export type ArmPage = Pick<WatchedPage, "arm" | "page">;

const load = <T>(arm: string, module: string) =>
  tryAsync(() => loadArm<T>(arm, module));

/** Run an arm's `program` on its `services`, built afresh under the state home `state`. */
export const underState = <A, E, R, LE>(
  state: string,
  services: Layer.Layer<R, LE, BunServices.BunServices>,
  program: Effect.Effect<A, E, R | BunServices.BunServices | Scope.Scope>,
) =>
  Effect.suspend(() => {
    const env = armEnvironment({ XDG_STATE_HOME: state });
    return program.pipe(
      Effect.scoped,
      Effect.provide(
        services.pipe(
          Layer.provideMerge(BunServices.layer),
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
        ),
        { local: true },
      ),
      Effect.mapError(asUserError),
    );
  });

/** What reading and writing an arm's page files needs. */
export const pageServices = Effect.fnUntraced(function* (arm: string) {
  const [{ FileLock }, { RevisionCache }] = yield* Effect.all([
    load<typeof FileLockMod>(arm, "platform/file-lock.ts"),
    load<typeof RevisionsMod>(arm, "source/revisions.ts"),
  ]);
  return Layer.merge(FileLock.layer, RevisionCache.layer);
});

const agentServices = (arm: string) =>
  load<typeof LiveLayerMod>(arm, "agents/live-layer.ts").pipe(
    Effect.map(({ LiveAgentsLayer }) => LiveAgentsLayer),
  );

// ============================================================================
// Reading a page
// ============================================================================

export const readArmEvents = ({ arm, page }: ArmPage) =>
  load<typeof EventsMod>(arm, "records/events.ts").pipe(
    Effect.flatMap(({ readEvents }) => readEvents(page)),
    Effect.mapError(asUserError),
  );

export const readArmObservations = (
  { arm, page }: ArmPage,
  types: ReadonlyArray<string>,
) =>
  load<typeof ObservationsMod>(arm, "records/observations.ts").pipe(
    Effect.flatMap(({ readObservations }) => readObservations(page, { types })),
    Effect.mapError(asUserError),
  );

/** The last human browser that showed the page, or null if none has. */
export const readArmReader = ({ arm, page }: ArmPage) =>
  load<typeof ReaderMod>(arm, "records/reader.ts").pipe(
    Effect.flatMap(({ readReader }) => readReader(page)),
    Effect.mapError(asUserError),
  );

/** What the page's server last found on drawing it, and in which version. */
export const readArmRendering = Effect.fnUntraced(function* ({
  arm,
  state,
  page,
}: WatchedPage) {
  const { readRenderReading } = yield* load<typeof RenderReadingMod>(
    arm,
    "records/render-reading.ts",
  );
  return yield* underState(state, Layer.empty, readRenderReading(page));
});

/** The anchor Leaf captures for a comment on `quote` in the element with id `element`. */
export const captureAnchor = Effect.fnUntraced(function* (
  arm: string,
  html: string,
  element: string,
  quote: string,
) {
  const [{ parseSourceDocument }, anchors, { EMPTY_COMPOSED_REGISTRY }] =
    yield* Effect.all([
      load<typeof HtmlMod>(arm, "source/html.ts"),
      load<typeof AnchorCaptureMod>(arm, "source/anchor-capture.ts"),
      load<typeof RegistryMod>(arm, "source/registry.ts"),
    ]);
  const captured = yield* tryUser(() =>
    anchors.captureAnchor(
      parseSourceDocument(html),
      EMPTY_COMPOSED_REGISTRY,
      quote,
      element,
    ),
  );
  return yield* Result.isSuccess(captured)
    ? Effect.succeed(captured.success.anchor)
    : Effect.fail(asUserError(captured.failure));
});

// ============================================================================
// Writing a page that no server holds
// ============================================================================

/** Admit one of the user's moves as the page's server would, waking no agent. */
export const admitEvent = Effect.fnUntraced(function* (
  { arm, state, page }: WatchedPage,
  event: JsonRecord,
) {
  const [{ acceptEvent }, { WakeNotifier }, services] = yield* Effect.all([
    load<typeof EventEndpointMod>(arm, "serving/event-endpoint.ts"),
    load<typeof ServicesMod>(arm, "serving/services.ts"),
    pageServices(arm),
  ]);
  const noWake = Layer.succeed(WakeNotifier, {
    wakePage: () => Effect.void,
    wakeInterrupted: () => Effect.void,
    wakeRetryAt: () => Effect.succeed(null),
    nameAdmittedThread: () => Effect.void,
    titleUntitledThreads: () => Effect.succeed(false),
  });
  const [status, body] = yield* underState(
    state,
    Layer.merge(services, noWake),
    acceptEvent(page, event),
  );
  if (status !== 200 || !("event" in body)) {
    return yield* userError(
      `${path.basename(page)} refused ${JSON.stringify(event)}: ${JSON.stringify(body)}`,
    );
  }
  return body.event;
});

/** Answer the user's message `eventId` as the agent it was delivered to, on the element
 *  that now shows what the message pointed at. */
export const postAnswer = Effect.fnUntraced(function* (
  { arm, state, page }: WatchedPage,
  eventId: string,
  answer: { readonly text: string; readonly element: string },
) {
  const [{ withPageTransaction }, { Delivery }, { Thread }, services] =
    yield* Effect.all([
      load<typeof TransactionMod>(arm, "records/transaction.ts"),
      load<typeof DeliveryMod>(arm, "agents/delivery.ts"),
      load<typeof ThreadMod>(arm, "agents/thread.ts"),
      agentServices(arm),
    ]);
  const post = Effect.gen(function* () {
    const delivery = yield* Delivery;
    const thread = yield* Thread;
    const batch = yield* withPageTransaction(page, {}, (txn) =>
      delivery.batchData(
        page,
        txn,
        txn.events.filter(({ id }) => id === eventId),
      ),
    );
    const { batches } = yield* delivery.recordDelivery([batch]);
    const [delivered] = (batches[0]?.events ?? []) as ReadonlyArray<{
      readonly answer?: { readonly ref?: string };
    }>;
    if (delivered?.answer?.ref === undefined) {
      return yield* userError(`${eventId} asks for no answer in ${page}`);
    }
    return yield* thread.postAnswer(delivered.answer.ref, answer);
  });
  return yield* underState(state, services, post);
});

/**
 * Write a resolved thread whose messages are `texts`, the user's first and the agent's
 * next in turn, and acknowledge it as the agent that holds the page.
 *
 * One transaction holds it all, so that a waiting agent can't be handed half of it.
 */
export const appendElidedHistory = Effect.fnUntraced(function* (
  { arm, state, page }: WatchedPage,
  texts: ReadonlyArray<string>,
  anchor: object,
  revision: number,
) {
  const [
    { withPageTransaction },
    { Delivery },
    { Claims },
    { unacknowledged },
    services,
  ] = yield* Effect.all([
    load<typeof TransactionMod>(arm, "records/transaction.ts"),
    load<typeof DeliveryMod>(arm, "agents/delivery.ts"),
    load<typeof ClaimsMod>(arm, "agents/claims.ts"),
    load<typeof EventsMod>(arm, "records/events.ts"),
    agentServices(arm),
  ]);
  const history = Effect.gen(function* () {
    const delivery = yield* Delivery;
    const session = (yield* (yield* Claims).holder(page))?.claim.id ?? null;
    const [opening, ...replies] = texts;
    yield* withPageTransaction(
      page,
      {},
      Effect.fnUntraced(function* (txn) {
        const comment = { kind: "comment", author: "user", revision, anchor };
        const { record: first } = yield* txn.appendAdmitted({
          ...comment,
          text: opening,
        });
        let parent = first.id;
        for (const [index, text] of replies.entries()) {
          const author = index % 2 === 0 ? "agent" : "user";
          const reply = { kind: "reply", author, parent, text, revision };
          parent = (yield* txn.appendAdmitted(reply)).record.id;
        }
        const resolve = { kind: "resolve", author: "user", thread: first.id };
        yield* txn.appendAdmitted(resolve);
        const pending = unacknowledged(txn.events, txn.cursor);
        yield* delivery.receiveBatch(
          txn,
          { events: pending },
          session,
          true,
          (events) => delivery.recordPickup(txn, events, { session }),
        );
      }),
    );
  });
  yield* underState(state, services, history);
});
