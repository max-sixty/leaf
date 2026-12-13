/* Prepare asynchronously, adopt one semantic root synchronously, then wait for the page
   to show it.

   Complete readings are ordered by transaction time, event sequence, and active
   revision. Preparation may overlap; the adoption boundary judges the candidate
   again and folds it with the latest local attempts. Adoption is also where every
   document region claims this epoch, so what remains here is to wait for their proof
   rather than to name renderers or order them. Accepted truth never rolls back when a
   view fails. Failed presentation reports visibly and leaves pending receipt accounting
   untouched, so another reading can retry from that same semantic root. A revision's
   install returns its immutable document capture, the draw that follows adoption, and a
   mechanical landing. After adoption, the draw, optional interface installation and the
   canonical document proof all finish before that landing; declining stale focus never
   retracts accepted truth. */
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
  whenDocumentPresented,
  readApplication,
} from "../state/semantic-state.js";
import { runtime } from "../state/context.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import {
  LayerClient,
  type CompletedState,
  type LayerClientService,
} from "../transport/layer-client.js";
import { afterOwedFrame } from "../base/rendering.js";
import { Traffic, type TrafficService } from "../transport/traffic.js";
import { holdUserPlace } from "../readings/user-place.js";
import { Presence, type PresenceService } from "../state/presence.js";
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
  combineSemanticNews,
  currentSemanticNews,
  newsMoment,
  observeSemanticNews,
  semanticNewsNotice,
  semanticNewsReading,
} from "./semantic-news.js";
import type { CapturedBody } from "../state/thread/model.js";
import type { createVersionController } from "../features/version.js";
import type { Event, SemanticNews } from "../../types/domain.js";
import type { NewsReading, ObservedNews } from "./semantic-news.js";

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
  isApplying: (get?: AtomRead) => boolean;
  /** Whether the adopted reading's own document pass is still owed, during which a
   *  second pass would supersede the one presenting it (application.js,
   *  `invalidateDom`). */
  holdsPasses: () => boolean;
  stateInHand: () => CompletedState | null;
  receiveState: (state: CompletedState) => Promise<void>;
  runSerialized: <T>(operation: () => Promise<T>) => Promise<T>;
}>;

function buildStateApplication({
  prepareActivation,
  accountPending,
  presence,
  notifications,
  traffic,
  layerClient,
  runPromise,
}: StateApplicationOptions & {
  presence: PresenceService;
  notifications: NotificationsService;
  traffic: TrafficService;
  layerClient: LayerClientService;
  runPromise: <A, E>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
  ) => Promise<A>;
}): StateApplicationService {
  type PresentedNews = { reading: NewsReading; observed: ObservedNews };
  let presentedNews: PresentedNews | null = null;
  // What a queued news notice says when it shows, against the latest presented reading.
  // Made here, not in `receiveState`, whose scope holds the activation and the document
  // it replaced: a notice waiting its turn would keep both alive.
  const newsFormat = (current: PresentedNews) => (value: readonly SemanticNews[]) =>
    semanticNewsNotice(currentSemanticNews(value, current.reading, current.observed));
  // Whether an adopted reading is still being presented, which Undo's key reads through
  // `get`, so the key follows it as the presentation ends.
  const stateApplying = createStateAtom(false);
  let holdsPasses = false;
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
    if (!layerClient.sameLayer(state.layer.generation)) return;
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
      // The user's place across the change this reading brings, kept once the page
      // shows it (readings/user-place.js, `holdUserPlace`). A revision places the reader with its
      // own landing instead (features/version.js).
      const keepPlace = installed ? null : holdUserPlace();
      if (!applicationState.adopt(state, documentCapture)) {
        await notifyChangedData();
        return;
      }
      authoredChanges.commit();
      presence.observeServerNow(state.now, layerClient.reportCarried);
      stateApplying.set(true);
      holdsPasses = true;
      try {
        if (installed) await installed.draw();
        // Page scripts and widgets rebind to the installed revision when
        // `lf-page-interface` fires. Adoption already claimed every document region for
        // this epoch, and thread widgets joining the document reopen the ones they
        // change, so waiting for the document's presentation replaces naming the
        // renderers and the order they run in.
        if (installed) announcePageInterface();
        await whenDocumentPresented();
        // Version-owned mechanical landing follows proof and reports its own failures;
        // it cannot turn accepted truth into a refusal or strand proved receipts.
        if (installed) await installed.land();
        // A widget's paint from its new data can claim other regions, as a diff that
        // drops a commented line sends its thread to a margin card. The reading's own
        // pass is on the page, so those passes run as the widget draws, in the task that
        // takes its old drawing down, and the place is kept only once they have drawn
        // too.
        holdsPasses = false;
        await runPromise(deliverData);
        await whenDocumentPresented();
        keepPlace?.();
        markStateApplied(state);
        accountPending(state.events);
        // Only the accepted candidate that this full document just presented can
        // establish news. A queued notice formats against the latest such reading,
        // so a later answer does not repeat a superseded failure or edit.
        const newsReading = semanticNewsReading(readApplication());
        const reading = observeSemanticNews(
          presentedNews?.observed ?? null,
          newsReading,
        );
        if (presentedNews) {
          presentedNews.reading = newsReading;
          presentedNews.observed = reading.observed;
        } else presentedNews = { reading: newsReading, observed: reading.observed };
        // The agent's new words are heard, not shown: the leaf's dot and each
        // margin marker's already show unread news, so the seat keeps the agent's status.
        // The user chose this over a line counting the messages.
        if (reading.news.length)
          notifications.announce(semanticNewsNotice(reading.news));
        // The leaf answers news as it arrives, with the badge and dots, rather than when
        // a notice held behind the user's own command shows it.
        const moment = newsMoment(reading.news);
        if (moment) notifications.gesture(moment);
        const shown = reading.news.filter((item) => item.kind !== "agent_content");
        if (shown.length) {
          const format = newsFormat(presentedNews);
          notifications.notice(format(shown), {
            background: true,
            announce: false,
            group: {
              key: "semantic-news",
              value: shown,
              combine: combineSemanticNews,
              format,
            },
          });
        }
      } catch (error) {
        layerClient.reportCarried(error, `State presentation failed`);
        throw error;
      } finally {
        holdsPasses = false;
        stateApplying.set(false);
      }
    });
  }

  return {
    isApplying: (get: AtomRead = readAtom) => get(stateApplying.atom),
    holdsPasses: () => holdsPasses,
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
        const presence = yield* Presence;
        const notifications = yield* Notifications;
        const traffic = yield* Traffic;
        const layerClient = yield* LayerClient;
        const runPromise =
          yield* FiberSet.makeRuntimePromise<AtomRegistry.AtomRegistry>();
        return buildStateApplication({
          ...options,
          presence,
          notifications,
          traffic,
          layerClient,
          runPromise,
        });
      }),
    );
}
