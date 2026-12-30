/* In-process single-tab & real-server-fold harness for runtime tests.

   Runs one real in-process tab at a time alongside server-side `peer()` helpers and
   simulated reloads. Executes the real server admission, projection, work-state,
   served-reading, and drafts CAS logic in memory, wired into `ServerClient` via Effect
   `HttpClient` DI (no `globalThis.fetch` patching). Tests drive deterministic
   interleavings with request holds, lost answers, peer writes, SSE freshness events,
   and Effect `TestClock`. */
import assert from "node:assert/strict";
import { Deferred, Result } from "effect";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import {
  Atom,
  Context,
  Effect,
  Exit,
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
  Layer,
  Scheduler,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { openDocumentLayer } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { PageWalk } from "/runtime/readings/passages.js";
import { markPagePresented } from "/runtime/readings/presentation.js";
import {
  AnchorTravel,
  Sending,
  Undo,
  WritingResume,
} from "/runtime/records/app-services.js";
import { AnchorPlacement } from "/runtime/records/thread/anchor-placement.js";
import {
  Drafts,
  activeDraft,
  activeDraftRecord,
  draftAtom,
  replyContext,
  rewriteContext,
  widgetDraft,
} from "/runtime/records/drafts.js";
import { sendDraft, sendMessage } from "/runtime/records/draft-delivery.js";
import { EditorSessions } from "/runtime/records/editor-sessions.js";
import { History } from "/runtime/records/history.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { undoLayer } from "/runtime/records/undo.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import { makeThreadActs } from "/runtime/records/thread/actions.js";
import { ServerClock, ago } from "/runtime/state/clock.js";
import {
  DocumentConfig,
  readDocumentConfig,
  runtimeAtoms,
} from "/runtime/state/context.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { pageSourceAtom } from "/runtime/state/page-source.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { PAGE_SCOPE } from "/runtime/state/storage.js";
import { Errors, errorsAtom } from "/runtime/transport/errors.js";
import { InteractionLog } from "/runtime/transport/interaction-log.js";
import {
  Notifications,
  announcementAtom,
  noticeReadingAtom,
} from "/runtime/transport/notifications.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { Traffic } from "/runtime/transport/traffic.js";
import { UserInputs } from "/runtime/dom/user-inputs.js";
import { Delivery, sendingLayer } from "/runtime/host/delivery.js";
import { StateApplication } from "/runtime/host/state-application.js";
import { StateFeed, readState } from "/runtime/host/state-feed.js";
import { Versions } from "/runtime/features/version.js";
import { UNCLAIMED } from "../../server/records/test-helpers.ts";
import { workState } from "../../server/records/activity.ts";
import {
  admitEvent,
  createMemoryPageView,
  matchingAttempt,
  onThisPage,
} from "../../server/records/admission.ts";
import { toEventRecord } from "../../server/records/events.ts";
import { pageReading, replaced } from "../../server/records/projection.ts";
import {
  applyDraftWrite,
  evictAdmitted,
  noDrafts,
} from "../../server/serving/drafts.ts";
import {
  eventRejection,
  prepareBrowserEvent,
  withState,
} from "../../server/serving/event-endpoint.ts";
import { buildServedReading, servedEvent } from "../../server/serving/served-page.ts";
import { parseSourceDocument } from "../../server/source/html.ts";
import { createSourceReading } from "../../server/source/reading.ts";
import {
  asksAgent,
  completeDeclarations,
  kernelEventKinds,
  stateDefinition,
} from "../../server/source/registry.ts";
import { servedRegistry } from "../served.mjs";

const NOW_ISO = "2026-09-19T12:00:00+00:00";
const DEFAULT_LAYER_IDENTITY = "0".repeat(16);
const utf8Encoder = new TextEncoder();
const utf8Decoder = new globalThis.TextDecoder();

const ensureCanonical = () => {
  if (!document.querySelector('link[rel="canonical"][data-lf-runtime]')) {
    const canonical = document.createElement("link");
    canonical.rel = "canonical";
    canonical.dataset.lfRuntime = "";
    canonical.href = "https://leaf.test/";
    document.head.append(canonical);
  }
};

const wrapHtml = (html) =>
  /^\s*<!doctype|^\s*<html\b/i.test(html)
    ? html
    : `<!doctype html><html><head><title>Test page</title></head><body>${html}</body></html>`;

const bodyMarkup = (html) => {
  const match = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  return match ? match[1] : html;
};

const randomHex = (len) => {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  return [...bytes]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, len);
};

const baseRegistry = servedRegistry();

const mergeExtraRegistry = (extraRegistry) => {
  const reg = structuredClone(baseRegistry);
  reg.$layer = { ...reg.$layer, identity: DEFAULT_LAYER_IDENTITY };
  if (!extraRegistry) return reg;
  const completed = completeDeclarations(structuredClone(extraRegistry));
  for (const [tag, decl] of Object.entries(completed)) {
    reg[tag] = decl;
    if (decl?.verbs) {
      const states = {};
      for (const [verb, spec] of Object.entries(decl.verbs)) {
        states[verb] = {
          writer: spec.writer ?? "user",
          definition: stateDefinition(tag, decl, spec),
        };
      }
      reg.$states = { ...reg.$states, [tag]: states };
    }
  }
  return reg;
};

const decodeRequestBody = (request) => {
  const { body } = request;
  if (!body || body._tag === "Empty") return null;
  if (body._tag === "Uint8Array") {
    const text = utf8Decoder.decode(body.body);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (body._tag === "Raw") {
    const raw = body.body;
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    return raw;
  }
  return null;
};

const KNOWN_ENDPOINTS = new Set([
  "/api/stream",
  "/api/state",
  "/api/drafts",
  "/api/draft",
  "/api/event",
  "/api/**",
]);

const assertEndpoint = (matcher) => {
  assert.ok(
    KNOWN_ENDPOINTS.has(matcher),
    `unknown endpoint matcher "${matcher}" — update to a real API path`,
  );
};

const matchesPath = (matcher, path) =>
  matcher.endsWith("/**") ? path.startsWith(matcher.slice(0, -3)) : path === matcher;

/** Build an in-memory Leaf page server using the real admission, projection, work-state,
 *  and drafts CAS logic, exposing programmable `HttpClient` DI and peer helpers. */
export function createPageServer({
  html = '<p id="p">First paragraph.</p>',
  extraRegistry,
  release,
  passive = false,
} = {}) {
  const registry = mergeExtraRegistry(extraRegistry);
  const revisions = new Map();
  const readings = new Map();
  const loadedRevisions = new Map();
  const events = [];
  let activeRevision = 1;
  let taken = 1;
  let sessionMode = passive ? "passive" : "active";

  let draftsStore = noDrafts();
  const sseClients = new Set();
  const stateCache = new Map();

  const invalidateStateCache = () => {
    stateCache.clear();
  };

  const addRevisionHtml = (rev, rawHtml) => {
    const full = wrapHtml(rawHtml);
    const reading = createSourceReading(parseSourceDocument(full), registry);
    const name = `r${rev}-${"0".repeat(16)}`;
    revisions.set(rev, { full, body: bodyMarkup(full) });
    readings.set(rev, reading);
    loadedRevisions.set(rev, {
      revision: rev,
      name,
      activatedAt: NOW_ISO,
      htmlRelPath: `revisions/${name}.html`,
      reloadDigest: "0".repeat(64),
      artifact: {
        html: utf8Encoder.encode(full),
        resources: new Map(),
        packages: registry.$layer.packages,
        hasLayerPackages: true,
        manifestBytes: new Uint8Array(),
        digest: `sha256:${"0".repeat(64)}`,
      },
      reading,
    });
  };

  addRevisionHtml(1, html);

  const admittedAttempts = () =>
    new Set(events.map((event) => event.attempt).filter(Boolean));

  const currentReading = () => `r-${taken}-${events.length}`;

  const broadcastFreshness = () => {
    const payload = JSON.stringify({
      reading: currentReading(),
      drafts: { store: draftsStore.store, version: draftsStore.version },
    });
    const chunk = utf8Encoder.encode(`event: freshness\ndata: ${payload}\n\n`);
    for (const client of [...sseClients]) {
      try {
        client.controller.enqueue(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const sendKeepalive = () => {
    const chunk = utf8Encoder.encode(":\n\n");
    for (const client of [...sseClients]) {
      try {
        client.controller.enqueue(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const dropStreams = () => {
    for (const client of [...sseClients]) {
      try {
        client.controller.error(new TypeError("stream closed"));
      } catch {
        // already closed
      }
      sseClients.delete(client);
    }
  };

  const state = ({ viewRevision } = {}) => {
    const key = `${events.length}:${activeRevision}:${viewRevision ?? ""}:${taken}`;
    const cached = stateCache.get(key);
    if (cached) return structuredClone(cached);
    const work = workState(
      "/tmp/in-process-page",
      events,
      readings.get(activeRevision),
      activeRevision,
      UNCLAIMED,
      NOW_ISO,
    );
    const built = buildServedReading({
      now: NOW_ISO,
      taken,
      activeRevision,
      events,
      allRevisions: new Set(readings.keys()),
      revisions: loadedRevisions,
      work,
      data: { version: "0".repeat(16), sources: {} },
      files: {},
      presence: UNCLAIMED,
      ...(viewRevision !== undefined ? { viewRevision } : {}),
    });
    const served = {
      layer: {
        packages: registry.$layer.packages,
        identity: DEFAULT_LAYER_IDENTITY,
        producer: {},
      },
      ...built,
      reading: currentReading(),
    };
    stateCache.set(key, served);
    return structuredClone(served);
  };

  // A published page on leaf.page serves its frozen initial reading while the
  // visitor's session is still passive, until `/api/drafts` or a write promotes it.
  const frozenPassiveState = passive ? state() : null;

  const readDrafts = () => {
    if (Object.keys(draftsStore.drafts).length > 0) {
      evictAdmitted(draftsStore, admittedAttempts());
    }
    return structuredClone({
      store: draftsStore.store,
      version: draftsStore.version,
      drafts: draftsStore.drafts,
    });
  };

  const writeDraft = (payload, { broadcast = true } = {}) => {
    const [changed, answer] = applyDraftWrite(
      draftsStore,
      structuredClone(payload),
      admittedAttempts(),
    );
    if (changed && broadcast) broadcastFreshness();
    return structuredClone(answer);
  };

  const replaceDraftsStore = ({ broadcast = true } = {}) => {
    draftsStore = noDrafts();
    if (broadcast) broadcastFreshness();
    return draftsStore.store;
  };

  const contracts = kernelEventKinds();

  const admitBrowserEvent = (rawEvent, { broadcast = true, viewRevision } = {}) => {
    const checked = prepareBrowserEvent(rawEvent ?? {}, NOW_ISO);
    if (!checked.ok) {
      const [status, body] = checked.rejection;
      const whole = state({ viewRevision });
      return [status, withState(body, whole, whole)];
    }
    const cleaned = checked.event;

    const revList = [...readings.keys()].sort((a, b) => a - b);
    const prepared = onThisPage(revList, events, cleaned);
    const matched = matchingAttempt(events, prepared);
    if (Result.isFailure(matched)) {
      const err = matched.failure;
      const conflicts = err.findings?.[0]?.code === "attempt-conflict";
      const [status, body] = eventRejection(cleaned, err, conflicts ? 409 : 400);
      const whole = state({ viewRevision });
      return [status, withState(body, whole, whole)];
    }

    let admittedRecord;
    let appended = false;
    if (matched.success !== null) {
      admittedRecord = matched.success;
    } else {
      const view = createMemoryPageView({ revisions: readings });
      const id = `e${events.length + 1}`;
      const admitted = admitEvent(
        view,
        events,
        { id, ts: NOW_ISO, ...prepared },
        {
          now: NOW_ISO,
        },
      );
      if (Result.isFailure(admitted)) {
        const err = admitted.failure;
        const conflicts = err.findings?.[0]?.code === "attempt-conflict";
        const [status, body] = eventRejection(cleaned, err, conflicts ? 409 : 400);
        const whole = state({ viewRevision });
        return [status, withState(body, whole, whole)];
      }
      admittedRecord = admitted.success;
      events.push(admittedRecord);
      appended = true;
      taken += 1;
      invalidateStateCache();
      if (admittedRecord.attempt) {
        evictAdmitted(draftsStore, new Set([admittedRecord.attempt]));
      }
    }

    const asks =
      admittedRecord.kind === "action" ? asksAgent(registry, admittedRecord) : false;
    const whole = state({ viewRevision });
    const body = withState(
      { ok: true, event: servedEvent(admittedRecord), needs_reply: asks },
      whole,
      whole,
    );
    if (appended && broadcast) broadcastFreshness();
    return [200, body];
  };

  /** Append any valid event directly (user, agent, or page record). Throws if refused. */
  const append = (rawEvent, { broadcast = true } = {}) => {
    const revList = [...readings.keys()].sort((a, b) => a - b);
    const kind = rawEvent.kind;
    const props = contracts[kind]?.record?.properties;
    const carriesRevision = props !== undefined && Object.hasOwn(props, "revision");
    const stamped = {
      id: `e${events.length + 1}`,
      ts: NOW_ISO,
      author: "user",
      ...(carriesRevision && rawEvent.revision === undefined
        ? { revision: activeRevision }
        : {}),
      ...rawEvent,
    };
    const prepared =
      stamped.author === "user" ? onThisPage(revList, events, stamped) : stamped;
    const view = createMemoryPageView({ revisions: readings });
    const admitted = admitEvent(view, events, prepared, { now: NOW_ISO });
    if (Result.isFailure(admitted)) {
      const err = admitted.failure;
      throw new Error(
        `server.append(${kind}) refused: ${err.findings?.[0]?.text ?? err.reason}`,
      );
    }
    const record = admitted.success;
    events.push(record);
    taken += 1;
    invalidateStateCache();
    if (record.attempt) evictAdmitted(draftsStore, new Set([record.attempt]));
    if (broadcast) broadcastFreshness();
    return record;
  };

  const publish = (
    revision,
    nextHtml,
    { text = `Revision ${revision}`, broadcast = true } = {},
  ) => {
    const prev = activeRevision;
    addRevisionHtml(revision, nextHtml);
    if (text) {
      events.push(
        toEventRecord({
          id: `e${events.length + 1}`,
          seq: events.length + 1,
          ts: NOW_ISO,
          author: "agent",
          kind: "version",
          version: revision - 1,
          revision,
          text,
        }),
      );
    }
    events.push(
      toEventRecord({
        id: `r${revision}`,
        seq: events.length + 1,
        ts: NOW_ISO,
        author: "page",
        kind: "activation",
        attention: false,
        revision,
        activation: `r${revision}-${"0".repeat(16)}`,
        replaced: replaced(
          pageReading(readings.get(prev), events, prev),
          readings.get(revision),
        ),
      }),
    );
    activeRevision = revision;
    taken += 1;
    invalidateStateCache();
    if (broadcast) broadcastFreshness();
    return revision;
  };

  const peer = (browserId = randomHex(32)) => {
    const nextAttempt = () => `${browserId}${randomHex(16)}`;
    return {
      attempt: nextAttempt,
      comment: (text, extra = {}) =>
        admitBrowserEvent({
          kind: "comment",
          revision: activeRevision,
          text,
          attempt: nextAttempt(),
          ...extra,
        }),
      reply: (parent, text, extra = {}) =>
        admitBrowserEvent({
          kind: "reply",
          revision: activeRevision,
          parent,
          text,
          attempt: nextAttempt(),
          ...extra,
        }),
      edit: (message, text, base, extra = {}) =>
        admitBrowserEvent({
          kind: "edit",
          message,
          text,
          ...(base !== undefined ? { base } : {}),
          attempt: nextAttempt(),
          ...extra,
        }),
      resolve: (thread, extra = {}) =>
        admitBrowserEvent({
          kind: "resolve",
          thread,
          attempt: nextAttempt(),
          ...extra,
        }),
      action: (widget, verb, detail, extra = {}) =>
        admitBrowserEvent({
          kind: "action",
          revision: activeRevision,
          widget,
          verb,
          detail,
          attempt: nextAttempt(),
          ...extra,
        }),
      undo: (undoes, extra = {}) =>
        admitBrowserEvent({ kind: "undo", undoes, attempt: nextAttempt(), ...extra }),
      writeDraft: (
        context,
        text,
        {
          attempt = nextAttempt(),
          expect,
          unanswered = [],
          payload,
          broadcast = true,
        } = {},
      ) => {
        const current = draftsStore.drafts[context];
        const resolvedExpect = expect ?? (current ? [current.attempt] : []);
        const record = {
          attempt,
          text,
          ...(payload !== undefined ? { payload } : {}),
        };
        return writeDraft(
          { context, expect: resolvedExpect, unanswered, record },
          { broadcast },
        );
      },
      clearDraft: (context, overAttempt, opts = {}) => {
        const current = draftsStore.drafts[context];
        const over = overAttempt ?? current?.attempt ?? nextAttempt();
        return writeDraft(
          {
            context,
            expect: [over],
            unanswered: [over],
            record: { attempt: nextAttempt(), settled: true },
          },
          opts,
        );
      },
    };
  };

  const baseHeaders = () => ({
    "leaf-layer": DEFAULT_LAYER_IDENTITY,
    "leaf-session": sessionMode,
    ...(release ? { "leaf-release": release } : {}),
  });

  /** Create an Effect `HttpClient` connected to this server with programmable holds,
   *  refusals, offline mode, and request recording. */
  const createHttp = () => {
    let offline = false;
    const requests = [];
    const refusals = [];
    const holds = [];
    const tabStreams = new Set();

    const transportFail = (request, message = "Failed to fetch") =>
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            request,
            cause: new TypeError(message),
          }),
        }),
      );

    const jsonResponse = (request, status, body, extraHeaders = {}) =>
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(body), {
          status,
          headers: {
            "content-type": "application/json",
            ...baseHeaders(),
            ...extraHeaders,
          },
        }),
      );

    const executeEndpoint = (request, url, signal, body) => {
      const path = url.pathname;
      if (path === "/api/stream") {
        let entry;
        const stream = new globalThis.ReadableStream({
          start(controller) {
            entry = { controller };
            sseClients.add(entry);
            tabStreams.add(entry);
            const initPayload = JSON.stringify({
              reading: currentReading(),
              drafts: { store: draftsStore.store, version: draftsStore.version },
            });
            controller.enqueue(
              utf8Encoder.encode(`event: freshness\ndata: ${initPayload}\n\n`),
            );
            signal?.addEventListener(
              "abort",
              () => {
                sseClients.delete(entry);
                tabStreams.delete(entry);
                try {
                  controller.close();
                } catch {
                  // already closed
                }
              },
              { once: true },
            );
          },
          cancel() {
            sseClients.delete(entry);
            tabStreams.delete(entry);
          },
        });
        return HttpClientResponse.fromWeb(
          request,
          new Response(stream, {
            status: 200,
            headers: {
              "content-type": "text/event-stream",
              ...baseHeaders(),
            },
          }),
        );
      }
      if (path === "/api/state") {
        if (sessionMode === "passive" && frozenPassiveState) {
          return jsonResponse(request, 200, structuredClone(frozenPassiveState));
        }
        const revHeader = request.headers["leaf-view-revision"];
        const viewRevision = revHeader ? Number(revHeader) : undefined;
        return jsonResponse(request, 200, state({ viewRevision }));
      }
      if (path === "/api/drafts") {
        if (sessionMode === "passive") sessionMode = "active";
        return jsonResponse(request, 200, readDrafts());
      }
      if (path === "/api/draft") {
        if (sessionMode === "passive") sessionMode = "active";
        return jsonResponse(request, 200, writeDraft(body));
      }
      if (path === "/api/event") {
        if (sessionMode === "passive") sessionMode = "active";
        const revHeader = request.headers["leaf-view-revision"];
        const viewRevision = revHeader ? Number(revHeader) : undefined;
        const [status, answer] = admitBrowserEvent(body, { viewRevision });
        return jsonResponse(request, status, answer);
      }
      return HttpClientResponse.fromWeb(
        request,
        new Response(null, { status: 204, headers: baseHeaders() }),
      );
    };

    const refuse = (matcher, response) => {
      assertEndpoint(matcher);
      const rule = { matcher, response };
      refusals.push(rule);
      return () => {
        const idx = refusals.indexOf(rule);
        if (idx >= 0) refusals.splice(idx, 1);
      };
    };

    const hold = (matcher, predicate) => {
      assertEndpoint(matcher);
      const queued = [];
      const waiters = [];
      let released = false;
      const rule = {
        matcher,
        predicate,
        enqueue(item) {
          if (released) {
            item.continue();
            return;
          }
          const waiter = waiters.shift();
          if (waiter) waiter(item);
          else queued.push(item);
        },
      };
      holds.push(rule);
      return {
        queued,
        next: () =>
          queued.length > 0
            ? Promise.resolve(queued.shift())
            : new Promise((resolve) => waiters.push(resolve)),
        release: () => {
          released = true;
          const idx = holds.indexOf(rule);
          if (idx >= 0) holds.splice(idx, 1);
          while (queued.length > 0) queued.shift().continue();
        },
      };
    };

    const setOffline = (value) => {
      offline = value;
      if (offline) {
        for (const entry of [...tabStreams]) {
          try {
            entry.controller.error(new TypeError("offline"));
          } catch {
            // already closed
          }
          sseClients.delete(entry);
          tabStreams.delete(entry);
        }
      }
    };

    const client = HttpClient.make((request, url, signal, fiber) => {
      const init = Context.getOrUndefined(fiber.context, FetchHttpClient.RequestInit);
      const keepalive = Boolean(init?.keepalive);
      const body = decodeRequestBody(request);
      const record = {
        method: request.method,
        path: url.pathname,
        body,
        keepalive,
      };
      requests.push(record);

      if (offline) return transportFail(request, "offline");

      for (const rule of refusals) {
        if (!matchesPath(rule.matcher, url.pathname)) continue;
        if (rule.response === undefined || rule.response === null) {
          return transportFail(request, "refused");
        }
        return Effect.succeed(
          jsonResponse(
            request,
            rule.response.status ?? 400,
            rule.response.body ?? { ok: false, error: "refused" },
            rule.response.headers,
          ),
        );
      }

      const matchedHold = holds.find(
        (rule) =>
          matchesPath(rule.matcher, url.pathname) &&
          (!rule.predicate || rule.predicate(record)),
      );
      if (matchedHold) {
        return Effect.gen(function* () {
          const deferred = yield* Deferred.make();
          let settled = false;
          const finish = (exit) => {
            if (settled) return;
            settled = true;
            Deferred.doneUnsafe(deferred, exit);
          };
          const handle = {
            ...record,
            continue: () =>
              finish(Exit.succeed(executeEndpoint(request, url, signal, body))),
            continueWithoutAnswer: () => {
              executeEndpoint(request, url, signal, body);
              finish(
                Exit.fail(
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({
                      request,
                      cause: new TypeError("answer lost"),
                    }),
                  }),
                ),
              );
            },
            fulfill: (status, json, headers = {}) =>
              finish(Exit.succeed(jsonResponse(request, status, json, headers))),
            fail: (message = "Failed to fetch") =>
              finish(
                Exit.fail(
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({
                      request,
                      cause: new TypeError(message),
                    }),
                  }),
                ),
              ),
          };
          signal?.addEventListener(
            "abort",
            () => finish(Exit.fail(new TypeError("aborted"))),
            { once: true },
          );
          matchedHold.enqueue(handle);
          return yield* Deferred.await(deferred);
        });
      }

      return Effect.succeed(executeEndpoint(request, url, signal, body));
    });

    return {
      client,
      requests,
      refuse,
      hold,
      setOffline,
      closeStreams: () => {
        for (const entry of [...tabStreams]) {
          try {
            entry.controller.close();
          } catch {
            // already closed
          }
          sseClients.delete(entry);
          tabStreams.delete(entry);
        }
      },
    };
  };

  return {
    registry,
    layerIdentity: DEFAULT_LAYER_IDENTITY,
    release,
    events,
    get activeRevision() {
      return activeRevision;
    },
    get drafts() {
      return draftsStore;
    },
    get sessionMode() {
      return sessionMode;
    },
    htmlOf: (rev = activeRevision) => revisions.get(rev)?.body ?? "",
    readDrafts,
    writeDraft,
    replaceDraftsStore,
    admit: admitBrowserEvent,
    append,
    publish,
    state,
    sendKeepalive,
    dropStreams,
    peer,
    createHttp,
  };
}

/** Clear all Leaf browser storage (`localStorage` and `sessionStorage`) and notify
 *  storage-backed atoms (`tabEntry` / `pageEntry`). */
export function clearBrowserStorage() {
  localStorage.clear();
  window.dispatchEvent(new window.StorageEvent("storage", { key: null }));
  sessionStorage.clear();
  window.dispatchEvent(new window.StorageEvent("storage", { key: null }));
}

/** Read all raw `localStorage` entries matching a prefix (e.g. `lf-unsent:` or `lf-unsent-act:`). */
export function storageEntries(prefix) {
  const full = `${PAGE_SCOPE}${prefix}`;
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(full)) out[key] = localStorage.getItem(key);
  }
  return out;
}

/** Flush Effect fibers + microtasks deterministically (optionally advancing `TestClock`). */
const settleTab = (advanceMs = 0) =>
  Effect.gen(function* () {
    if (advanceMs > 0) yield* TestClock.adjust(advanceMs);
    for (let i = 0; i < 8; i++) {
      yield* Effect.yieldNow;
      yield* Effect.promise(() => Promise.resolve());
    }
  });

/** Open a full real-runtime tab against `server` inside an `effectTest` scope. */
export const openTab = (
  server,
  { viewRevision, release = server.release, initialDrafts, beforeStart } = {},
) =>
  Effect.gen(function* () {
    ensureCanonical();
    const http = server.createHttp();
    if (beforeStart) beforeStart(http);

    const rev = viewRevision ?? server.activeRevision;
    const live = viewRevision === undefined;

    const host = document.createElement("main");
    host.dataset.lfTestPage = "";
    document.body.append(host);

    let draftsScript = null;
    if (initialDrafts !== null && initialDrafts !== false) {
      const reading = initialDrafts === undefined ? server.readDrafts() : initialDrafts;
      draftsScript = document.createElement("script");
      draftsScript.id = "lf-drafts";
      draftsScript.type = "application/json";
      draftsScript.textContent = JSON.stringify(reading);
      document.head.append(draftsScript);
    }

    const mountRevisionDom = (revision) => {
      host.innerHTML = server.htmlOf(revision);
      adoptRegistry(server.registry);
      documentRuntime.registry.set(pageSourceAtom, walkSource(host));
      const authored = stageAuthoredStates(host);
      const descriptors = stageWidgetDescriptors(host, {
        kind: "page",
        revision,
      });
      return {
        revision,
        stamp: revision,
        live,
        registry: { ...server.registry },
        authored,
        descriptors,
      };
    };

    documentRuntime.registry.reset();
    // `createStateAtom` mounts once at module load; re-mount the atoms reset clears.
    documentRuntime.registry.mount(
      Atom.make((get) => [get(errorsAtom), ago(get, NOW_ISO)]),
    );
    applicationState.identify(rev, rev, live);
    applicationState.captureDocument(mountRevisionDom(rev));
    markPagePresented();

    const baseConfig = readDocumentConfig(document);
    const configLayer = Layer.succeed(DocumentConfig, {
      ...baseConfig,
      delivery: {
        ...baseConfig.delivery,
        layer: server.layerIdentity,
        release,
      },
    });

    const travel = {
      openedThreads: [],
      shownElements: [],
    };

    const versionsLayer = Layer.succeed(Versions, {
      prepareActivation: (incoming) =>
        Effect.sync(() => {
          const nextRev = incoming.active.revision;
          const currentRev = applicationState.peek().document.revision;
          if (!live || nextRev === currentRev) return null;
          return () => ({
            revision: nextRev,
            install: Effect.sync(() => ({
              document: mountRevisionDom(nextRev),
              draw: () => {},
              land: () => {},
            })),
          });
        }),
      rereads: Stream.empty,
    });

    const anchorTravelLayer = Layer.succeed(AnchorTravel, {
      openPageThread: async (id, opts) => {
        travel.openedThreads.push({ id, opts });
        return true;
      },
      showElement: async (place, intent) => {
        travel.shownElements.push({ place, intent });
        return true;
      },
      followLocation: async () => false,
    });

    const writingResumeLayer = Layer.succeed(WritingResume, {
      resumeDraft: async () => true,
      resumeWriting: async () => true,
    });

    const foundationLayer = Layer.mergeAll(
      Layer.succeed(HttpClient.HttpClient, http.client),
      configLayer,
      ServerClock.layer,
      Traffic.layer,
      UserInputs.layer,
    );
    const telemetryLayer = Layer.mergeAll(
      InteractionLog.layer,
      Notifications.layer(() => false),
    ).pipe(Layer.provideMerge(foundationLayer));
    const errorsLayer = Errors.layer.pipe(Layer.provideMerge(telemetryLayer));
    const clientLayer = ServerClient.layer.pipe(Layer.provideMerge(errorsLayer));
    const historyLayer = History.layer.pipe(Layer.provideMerge(clientLayer));
    const draftsLayer = Layer.mergeAll(
      Drafts.layer,
      EditorSessions.layer,
      PageWalk.layer,
    ).pipe(Layer.provideMerge(historyLayer));
    const placementLayer = AnchorPlacement.layer({
      pendingAnchor: () => null,
      placed: () => {},
    }).pipe(Layer.provideMerge(draftsLayer));
    const appLayer = StateApplication.layer({ accountPending: () => {} }).pipe(
      Layer.provideMerge(versionsLayer),
      Layer.provideMerge(placementLayer),
    );
    const feedAndDeliveryLayer = Layer.mergeAll(
      StateFeed.layer,
      Delivery.layer({ accountRefused: () => {} }),
    ).pipe(Layer.provideMerge(appLayer));
    const sendLayer = sendingLayer.pipe(Layer.provideMerge(feedAndDeliveryLayer));
    const fullLayer = undoLayer.pipe(
      Layer.provideMerge(anchorTravelLayer),
      Layer.provideMerge(writingResumeLayer),
      Layer.provideMerge(sendLayer),
    );

    const clocked = Context.pick(
      Clock.Clock,
      Scheduler.Scheduler,
    )(yield* Effect.context());

    // Build the document layer in its own child scope carrying the test's Clock &
    // Scheduler so `tab.close()` tears down cleanly before reload and `TestClock`
    // drives every timer and retry inside the runtime.
    const tabScope = yield* Scope.make();
    const scopedLayer = fullLayer.pipe(
      Layer.provideMerge(Layer.succeedContext(clocked)),
    );
    const tabContext = yield* openDocumentLayer(document, scopedLayer).pipe(
      Effect.provideService(Scope.Scope, tabScope),
    );

    const sending = Context.getUnsafe(tabContext, Sending);
    const undo = Context.getUnsafe(tabContext, Undo);
    const stateFeed = Context.getUnsafe(tabContext, StateFeed);
    const services = {
      serverClient: Context.getUnsafe(tabContext, ServerClient),
      drafts: Context.getUnsafe(tabContext, Drafts),
      stateApplication: Context.getUnsafe(tabContext, StateApplication),
    };
    const threadActions = yield* makeThreadActs.pipe(Effect.provideContext(tabContext));

    let closed = false;
    let hiddenOverridden = false;
    const setHidden = (isHidden) => {
      hiddenOverridden = true;
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (isHidden ? "hidden" : "visible"),
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };

    const close = ({ pagehide = false } = {}) =>
      Effect.gen(function* () {
        if (closed) return;
        if (pagehide) {
          window.dispatchEvent(new Event("pagehide"));
          yield* settleTab();
        }
        closed = true;
        http.closeStreams();
        yield* Scope.close(tabScope, Exit.void);
        host.remove();
        draftsScript?.remove();
        if (hiddenOverridden) {
          delete document.visibilityState;
          hiddenOverridden = false;
        }
        documentRuntime.registry.reset();
        documentRuntime.registry.set(pageSourceAtom, []);
      });

    yield* Effect.addFinalizer(() => close().pipe(Effect.ignore));

    const firstRead = yield* readState.pipe(Effect.provideContext(tabContext));
    yield* stateFeed
      .startFeed(firstRead)
      .pipe(Effect.provideContext(tabContext), Effect.ignore, Effect.forkIn(tabScope));
    yield* settleTab();

    const post = (event) => sending.post(event);
    const act = (widget, verb, detail, extra = {}) =>
      post({
        kind: "action",
        revision: readAtom(runtimeAtoms.revision),
        widget,
        verb,
        detail,
        ...extra,
      });

    return {
      host,
      context: tabContext,
      services,
      threadActions,
      travel,
      requests: http.requests,
      hold: http.hold,
      refuse: http.refuse,
      setOffline: http.setOffline,
      setHidden,
      close,
      settle: settleTab,
      advance: (ms) => settleTab(ms),
      post,
      act,
      sendComment: (ctx, { anchor, back = () => true } = {}) => {
        const rec = activeDraftRecord(ctx);
        assert.ok(rec, `expected active draft at ${ctx}`);
        return sendMessage(
          ctx,
          () => true,
          (attempt) =>
            post({
              kind: "comment",
              revision: readAtom(runtimeAtoms.revision),
              text: rec.text,
              ...(anchor ? { anchor } : {}),
              attempt,
            }),
          back,
        );
      },
      sendReply: (
        threadId,
        ctx = replyContext(threadId),
        { back = () => true } = {},
      ) => {
        const rec = activeDraftRecord(ctx);
        assert.ok(rec, `expected active reply draft at ${ctx}`);
        return sendMessage(
          ctx,
          () => true,
          (attempt) =>
            post({
              kind: "reply",
              revision: readAtom(runtimeAtoms.revision),
              parent: threadId,
              text: rec.text,
              attempt,
            }),
          back,
        );
      },
      sendEdit: (
        messageId,
        { base, ctx = rewriteContext(messageId), back = () => true } = {},
      ) => {
        const rec = activeDraftRecord(ctx);
        assert.ok(rec, `expected active edit draft at ${ctx}`);
        return sendDraft(
          ctx,
          () => true,
          (attempt) =>
            post({
              kind: "edit",
              message: messageId,
              text: rec.text,
              ...(base ? { base } : {}),
              attempt,
            }),
          { back, apart: false },
        );
      },
      sendWidgetEdit: (widgetId, { back = () => true } = {}) => {
        const ctx = widgetDraft(widgetId, "edit");
        const rec = activeDraftRecord(ctx);
        assert.ok(rec, `expected active widget draft at ${ctx}`);
        return sendDraft(
          ctx,
          () => true,
          (attempt) => act(widgetId, "edit", { value: rec.text }, { attempt }),
          { back, apart: false },
        );
      },
      sendOptionsWords: (widgetId, { value = [], back = () => true } = {}) => {
        const ctx = widgetDraft(widgetId, "choose");
        const rec = activeDraftRecord(ctx);
        assert.ok(rec, `expected active options words draft at ${ctx}`);
        return sendMessage(
          ctx,
          () => true,
          (attempt) =>
            act(widgetId, "choose", { value, words: [rec.text] }, { attempt }),
          back,
        );
      },
      undoLast: () => undo.undoLast,
      state: () => readAtom(runtimeAtoms.state),
      threads: () => applicationState.peek().effective.thread.collection.threads,
      widgetState: (id) =>
        applicationState.peek().effective.widgets.get(id)?.state ?? {},
      unresolved: () => applicationState.peek().unresolved,
      errors: () => readAtom(errorsAtom),
      notice: () => readAtom(noticeReadingAtom),
      announcement: () => readAtom(announcementAtom),
      draft: (ctx) => activeDraft(readAtom, ctx),
      rawDraft: (ctx) => readAtom(draftAtom(ctx)),
    };
  });
