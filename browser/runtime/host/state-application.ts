/* Prepare asynchronously, adopt one semantic root synchronously, and let the page draw
   it.

   Complete readings are ordered by transaction time, event sequence, and active
   revision. Preparation may overlap; the adoption boundary judges the candidate
   again and folds it with the latest local attempts. Adoption publishes the reading, and
   each surface draws it from there: the document's root in its flush, which holds the
   user's place across what it draws (readings/user-place.js, `ReadingPlace`), and a
   package's reader in its own Mount, which holds it across its paint and reports its
   own failure (threads.js, `PrimaryReader`). So nothing here names a renderer or waits
   for one, and accepted truth never rolls back when a view fails. A revision's install
   returns its immutable document capture, the draw that follows adoption, and a
   mechanical landing, which follows the draw and the optional interface installation;
   declining stale focus never retracts accepted truth. The reading's data reaches its
   widgets before it counts as applied, and the gestures it logs are accounted
   (`accountPending`). */
import {
  AtomRegistry,
  Context,
  Effect,
  FiberSet,
  Layer,
  Semaphore,
} from "/vendor/effect-ui.js";
import {
  applicationState,
  readApplication,
  stateApplying,
} from "../state/semantic-state.js";
import { runtime } from "../state/context.js";
import {
  ServerClient,
  type CompletedState,
  type ServerClientService,
} from "../transport/server-client.js";
import { afterOwedFrame } from "../base/rendering.js";
import { Traffic, type TrafficService } from "../transport/traffic.js";
import { ServerClock, type ServerClockService } from "../state/clock.js";
import {
  Notifications,
  type NotificationsService,
} from "../transport/notifications.js";
import { markStateApplied, announcePageInterface } from "../readings/presentation.js";
import {
  authoredChange,
  prepareAuthoredMessage,
  type MessagePreparation,
  messageText,
} from "../records/thread/messages.js";
import { acceptData, deliverData } from "./data.js";
import {
  newsMoment,
  observeSemanticNews,
  semanticNewsReading,
  semanticNewsWords,
} from "./semantic-news.js";
import type { CapturedBody } from "../state/thread/model.js";
import type { createVersionController } from "../features/version.js";
import type { Event } from "../../types/domain.js";
import type { ObservedNews } from "./semantic-news.js";

// A message's captured words: an authored message's are its prepared wording's, and any
// other's its words as a label reads them, each with the content version they were read from.
const capturedBody = (body: CapturedBody, version: string | undefined): CapturedBody =>
  version === undefined ? body : { ...body, version };

// The map a reading writes: the prior document's copied on the reading's first change
// to it, and that copy after, so a reading that changes nothing keeps the prior map.
const writable = <K, V>(map: ReadonlyMap<K, V>, prior: ReadonlyMap<K, V>) =>
  map === prior ? new Map(map) : (map as Map<K, V>);

export type StateApplicationOptions = Readonly<{
  prepareActivation: ReturnType<typeof createVersionController>["prepareActivation"];
  accountPending: (events: readonly Event[]) => void;
}>;

export type StateApplicationService = Readonly<{
  stateInHand: () => CompletedState | null;
  receiveState: (state: CompletedState) => Promise<void>;
  runSerialized: <T>(operation: () => Promise<T>) => Promise<T>;
}>;

function buildStateApplication({
  prepareActivation,
  accountPending,
  serverClock,
  notifications,
  traffic,
  serverClient,
  runPromise,
}: StateApplicationOptions & {
  serverClock: ServerClockService;
  notifications: NotificationsService;
  traffic: TrafficService;
  serverClient: ServerClientService;
  runPromise: <A, E>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
  ) => Promise<A>;
}): StateApplicationService {
  let observedNews: ObservedNews | null = null;
  const admission = Semaphore.makeUnsafe(1);
  // Every answer handed in through any door, a state read or a gesture's POST, while
  // it is still being prepared or applied. Until one is adopted or dropped,
  // `runtime.state` is the state before it, so whoever asks what the page already
  // has asks `stateInHand`.
  const inHand = new Set<CompletedState>();

  const runSerialized = <T>(operation: () => Promise<T>): Promise<T> =>
    runPromise(
      admission.withPermit(
        Effect.tryPromise({
          try: operation,
          catch: (error) => error,
        }),
      ),
    );

  async function receiveState(state: CompletedState) {
    inHand.add(state);
    traffic.count("received");
    try {
      return await applyState(state);
    } finally {
      inHand.delete(state);
      traffic.count("applied");
    }
  }

  // The newest state, by when the server took it, of those the page has adopted or
  // has in hand.
  function stateInHand() {
    let newest = runtime.state;
    for (const state of inHand)
      if (!newest || state.taken > newest.taken) newest = state;
    return newest;
  }

  async function applyState(state: CompletedState) {
    if (!serverClient.sameLayer(state.layer.identity)) return;
    // Data is ordered by when the server took the reading, even in a crossed older log read.
    const dataChanged = acceptData(state.data, state.taken);
    const notifyChangedData = () => (dataChanged ? runPromise(deliverData) : undefined);
    if (applicationState.overtaken(state)) {
      await notifyChangedData();
      return;
    }

    // Every view holds the same messages, read under its own registry; the active
    // one is always served.
    const activeView = state.browser.views[state.active.revision];
    if (!activeView)
      throw new Error(`State has no view for active revision ${state.active.revision}`);
    const threads = activeView.thread.threads;
    const preparedMessages: MessagePreparation[] = [];
    const bodies = new Map<string, Map<string, CapturedBody>>();
    for (const thread of threads) {
      const messages = new Map<string, CapturedBody>();
      bodies.set(thread.id, messages);
      for (const message of thread.msgs) {
        const prepared =
          "html" in message ? prepareAuthoredMessage(message, thread.id) : null;
        preparedMessages.push({ message, prepared });
        messages.set(
          message.id,
          capturedBody(
            prepared?.body ?? { text: messageText(message) },
            message.content_version,
          ),
        );
      }
    }
    const activation = await prepareActivation(state);

    return runSerialized(async () => {
      // A reading that arrives while a gesture of the user's is unresolved, before the
      // frame painting what the gesture drew, waits for that frame, so the gesture's own
      // result paints before the reading's work (base/rendering.js, `afterOwedFrame`). With no
      // gesture in flight, as while the page loads, nothing on screen is owed first.
      if (readApplication().unresolved.length) await afterOwedFrame();
      // Pending deferral is rechecked by activates. An installation edits the user's
      // document and there is no putting it back, so the answer that would follow it is
      // judged first, against the revision the install would leave showing. A candidate
      // that could not be adopted, overtaken by a newer reading included, is dropped
      // here, with the page still whole.
      const following = activation?.activates() ? activation.revision : null;
      if (!applicationState.canAdopt(state, following)) {
        await notifyChangedData();
        return;
      }
      // A reload never returns to install this candidate in the old realm. A patch
      // does: it captures the document the revision leaves, adoption makes that document
      // and the state that speaks for it current in one reading, and only then does the
      // patch draw the revision, so what it inserts draws once, from that reading.
      const installed =
        following !== null && activation ? await activation.install() : null;
      const prior = installed?.document ?? readApplication().document;
      // Each message's widgets as this reading's wording authors them: an edit's
      // wording replaces what the wording before it captured, and the ids that wording
      // held and this one doesn't leave (messages.js, `authoredChange`).
      const authoredChanges = authoredChange(preparedMessages);
      let authored = prior.authored;
      let descriptors = prior.descriptors;
      for (const id of authoredChanges.retired) {
        if (!authored.has(id) && !descriptors.has(id)) continue;
        (authored = writable(authored, prior.authored)).delete(id);
        (descriptors = writable(descriptors, prior.descriptors)).delete(id);
      }
      for (const { prepared } of preparedMessages) {
        if (!prepared) continue;
        for (const [id, baseline] of prepared.authored) {
          if (authored.get(id) === baseline) continue;
          (authored = writable(authored, prior.authored)).set(id, baseline);
        }
        for (const [id, descriptor] of prepared.descriptors) {
          if (descriptors.get(id) === descriptor) continue;
          (descriptors = writable(descriptors, prior.descriptors)).set(id, descriptor);
        }
      }
      const documentCapture = {
        ...prior,
        authored,
        descriptors,
        messageBodies: bodies,
      };
      // The application stands before adoption publishes its reading, so no reader sees
      // the reading adopted while nothing applies it (page-startup.js, the first
      // presentation's wait).
      stateApplying.set(true);
      try {
        if (!applicationState.adopt(state, documentCapture)) {
          stateApplying.set(false);
          await notifyChangedData();
          return;
        }
        authoredChanges.commit();
        serverClock.observeServerNow(state.now, serverClient.reportCarried);
        // Page scripts and widgets rebind to the installed revision when
        // `lf-page-interface` fires, and the revision's mechanical landing follows its
        // draw and reports its own failures; it cannot turn accepted truth into a
        // refusal or strand the receipts below.
        if (installed) {
          await runPromise(installed.draw);
          announcePageInterface();
          await installed.land();
        }
        await runPromise(deliverData);
        markStateApplied(state);
        accountPending(state.events);
        // Only the accepted candidate this application adopted can establish news.
        const { observed, news } = observeSemanticNews(
          observedNews,
          semanticNewsReading(readApplication()),
        );
        observedNews = observed;
        if (news.length) notifications.announce(semanticNewsWords(news));
        const moment = newsMoment(news);
        if (moment) notifications.gesture(moment);
      } catch (error) {
        serverClient.reportCarried(error, `State presentation failed`);
        throw error;
      } finally {
        stateApplying.set(false);
      }
    });
  }

  return {
    stateInHand,
    receiveState,
    runSerialized,
  };
}

export class StateApplication extends Context.Service<
  StateApplication,
  StateApplicationService
>()("leaf/StateApplication") {
  static readonly layer = (options: StateApplicationOptions) =>
    Layer.effect(
      StateApplication,
      Effect.gen(function* () {
        const serverClock = yield* ServerClock;
        const notifications = yield* Notifications;
        const traffic = yield* Traffic;
        const serverClient = yield* ServerClient;
        const runPromise =
          yield* FiberSet.makeRuntimePromise<AtomRegistry.AtomRegistry>();
        return buildStateApplication({
          ...options,
          serverClock,
          notifications,
          traffic,
          serverClient,
          runPromise,
        });
      }),
    );
}
