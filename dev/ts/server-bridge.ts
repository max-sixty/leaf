/**
 * Small Bun CLI bridge letting Python `leaf_dev` modules cross the selected arm's
 * live TypeScript `server/` boundaries (transaction admission, delivery/thread
 * actions, fork prompts, anchor capture, sample event selection, media-ref discovery,
 * and working data readings) without importing `src/leaf/`.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, Result } from "effect";
import type * as ClaimsMod from "../../server/agents/claims.ts";
import type * as DeliveryMod from "../../server/agents/delivery.ts";
import type * as ForksMod from "../../server/agents/forks.ts";
import type * as InferenceTypesMod from "../../server/agents/inference/types.ts";
import type * as LiveLayerMod from "../../server/agents/live-layer.ts";
import type * as PageOpsMod from "../../server/agents/page-ops.ts";
import type * as PageRepairMod from "../../server/agents/page-repair.ts";
import type * as PresenceMod from "../../server/agents/presence.ts";
import type * as SummaryForkMod from "../../server/agents/summary-fork.ts";
import type * as ThreadTitlesMod from "../../server/agents/thread-titles.ts";
import type * as ThreadMod from "../../server/agents/thread.ts";
import type * as TurnEndCheckMod from "../../server/agents/turn-end-check.ts";
import type * as FileLockMod from "../../server/platform/file-lock.ts";
import type * as EventsMod from "../../server/records/events.ts";
import type * as PageDataMod from "../../server/records/page-data.ts";
import type * as ThreadsMod from "../../server/records/threads.ts";
import type * as TransactionMod from "../../server/records/transaction.ts";
import type * as EventEndpointMod from "../../server/serving/event-endpoint.ts";
import type * as ServicesMod from "../../server/serving/services.ts";
import type * as AnchorCaptureMod from "../../server/source/anchor-capture.ts";
import type * as CssMod from "../../server/source/css.ts";
import type * as DataMod from "../../server/source/data.ts";
import type * as HtmlMod from "../../server/source/html.ts";
import type * as LayerMod from "../../server/source/layer.ts";
import type * as RegistryMod from "../../server/source/registry.ts";
import type * as RevisionsMod from "../../server/source/revisions.ts";
import type * as UrlsMod from "../../server/source/urls.ts";

const readStdinJson = async <T>(): Promise<T> => {
  const text = await Bun.stdin.text();
  return JSON.parse(text) as T;
};

const isFile = (filePath: string): boolean => {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
};

const loadArm = <T>(arm: string, rel: string): Promise<T> =>
  import(path.join(arm, "server", rel)) as Promise<T>;

const main = async (): Promise<void> => {
  const [action, arm, ...rest] = process.argv.slice(2);
  if (!action || !arm) {
    process.stderr.write("usage: server-bridge.ts <action> <arm> [args...]\n");
    process.exit(2);
  }

  switch (action) {
    case "admit": {
      const [pageDir, stampedFlag, acknowledgeFlag] = rest;
      if (!pageDir) throw new Error("admit requires <pageDir>");
      const stamped = stampedFlag === "1";
      const acknowledge = acknowledgeFlag === "1";
      const events = await readStdinJson<Array<Record<string, unknown>>>();
      const [liveLayerMod, transactionMod, revisionsMod, deliveryMod] =
        await Promise.all([
          loadArm<typeof LiveLayerMod>(arm, "agents/live-layer.ts"),
          loadArm<typeof TransactionMod>(arm, "records/transaction.ts"),
          loadArm<typeof RevisionsMod>(arm, "source/revisions.ts"),
          loadArm<typeof DeliveryMod>(arm, "agents/delivery.ts"),
        ]);
      const agentsLayer = Layer.provideMerge(
        liveLayerMod.LiveAgentsLayer,
        BunServices.layer,
      );
      const admitted = await Effect.runPromise(
        Effect.gen(function* () {
          const delivery = yield* deliveryMod.Delivery;
          return yield* transactionMod.withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const newest = revisionsMod.latestRevision(txn.events);
              if (newest === null) {
                throw new Error(`no revisions stamped in ${pageDir}`);
              }
              let count = 0;
              for (const event of events) {
                const rev =
                  typeof event["revision"] === "number" ? event["revision"] : newest;
                if (stamped && rev > newest) break;
                const outcome = yield* txn.appendAdmitted(event).pipe(Effect.result);
                if (Result.isFailure(outcome)) {
                  const id = JSON.stringify(event["id"] ?? null);
                  throw new Error(`event ${id} refused: ${outcome.failure.message}`);
                }
                count += 1;
              }
              if (acknowledge && txn.events.length > 0) {
                const lastSeq = txn.events[txn.events.length - 1]!.seq;
                yield* delivery.recordAck(txn, lastSeq);
              }
              return count;
            }),
          );
        }).pipe(Effect.scoped, Effect.provide(agentsLayer)),
      );
      process.stdout.write(`${JSON.stringify(admitted)}\n`);
      return;
    }

    case "admit-event": {
      const [pageDir] = rest;
      if (!pageDir) throw new Error("admit-event requires <pageDir>");
      const rawEvent = await readStdinJson<Record<string, unknown>>();
      const [eventEndpointMod, servicesMod, fileLockMod, revisionsMod] =
        await Promise.all([
          loadArm<typeof EventEndpointMod>(arm, "serving/event-endpoint.ts"),
          loadArm<typeof ServicesMod>(arm, "serving/services.ts"),
          loadArm<typeof FileLockMod>(arm, "platform/file-lock.ts"),
          loadArm<typeof RevisionsMod>(arm, "source/revisions.ts"),
        ]);
      const noopWake = Layer.succeed(servicesMod.WakeNotifier, {
        wakePage: () => Effect.void,
        wakeInterrupted: () => Effect.void,
        wakeRetryAt: () => Effect.succeed(null),
        nameAdmittedThread: () => Effect.void,
        titleUntitledThreads: () => Effect.succeed(false),
      });
      const endpointLayer = Layer.provideMerge(
        Layer.mergeAll(
          fileLockMod.FileLock.layer,
          revisionsMod.RevisionCache.layer,
          noopWake,
        ),
        BunServices.layer,
      );
      const response = await Effect.runPromise(
        eventEndpointMod
          .acceptEvent(pageDir, rawEvent)
          .pipe(Effect.scoped, Effect.provide(endpointLayer)),
      );
      process.stdout.write(`${JSON.stringify(response)}\n`);
      return;
    }

    case "answer": {
      const [pageDir, eventId] = rest;
      if (!pageDir || !eventId) {
        throw new Error("answer requires <pageDir> <eventId>");
      }
      const { text } = await readStdinJson<{ text: string }>();
      const [liveLayerMod, transactionMod, deliveryMod, threadMod] = await Promise.all([
        loadArm<typeof LiveLayerMod>(arm, "agents/live-layer.ts"),
        loadArm<typeof TransactionMod>(arm, "records/transaction.ts"),
        loadArm<typeof DeliveryMod>(arm, "agents/delivery.ts"),
        loadArm<typeof ThreadMod>(arm, "agents/thread.ts"),
      ]);
      const agentsLayer = Layer.provideMerge(
        liveLayerMod.LiveAgentsLayer,
        BunServices.layer,
      );
      await Effect.runPromise(
        Effect.gen(function* () {
          const delivery = yield* deliveryMod.Delivery;
          const thread = yield* threadMod.Thread;
          const batch = yield* transactionMod.withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const event = txn.events.find((item) => item.id === eventId);
              if (event === undefined) {
                throw new Error(`event ${eventId} not found in ${pageDir}`);
              }
              return yield* delivery.batchData(pageDir, txn, [event]);
            }),
          );
          const payload = yield* delivery.recordDelivery([batch]);
          const firstEvent = payload.batches[0]?.events[0] as
            | { answer?: { ref?: string } }
            | undefined;
          const ref = firstEvent?.answer?.ref;
          if (!ref) {
            throw new Error(`no answer ref for event ${eventId}`);
          }
          yield* thread.postAnswer(ref, { text });
        }).pipe(Effect.scoped, Effect.provide(agentsLayer)),
      );
      process.stdout.write(`${JSON.stringify({ ok: true })}\n`);
      return;
    }

    case "history": {
      const [pageDir] = rest;
      if (!pageDir) throw new Error("history requires <pageDir>");
      const [texts, anchor, revision] =
        await readStdinJson<[Array<string>, Record<string, unknown>, number]>();
      const [liveLayerMod, transactionMod, deliveryMod, claimsMod, eventsMod] =
        await Promise.all([
          loadArm<typeof LiveLayerMod>(arm, "agents/live-layer.ts"),
          loadArm<typeof TransactionMod>(arm, "records/transaction.ts"),
          loadArm<typeof DeliveryMod>(arm, "agents/delivery.ts"),
          loadArm<typeof ClaimsMod>(arm, "agents/claims.ts"),
          loadArm<typeof EventsMod>(arm, "records/events.ts"),
        ]);
      const agentsLayer = Layer.provideMerge(
        liveLayerMod.LiveAgentsLayer,
        BunServices.layer,
      );
      await Effect.runPromise(
        Effect.gen(function* () {
          const delivery = yield* deliveryMod.Delivery;
          const claims = yield* claimsMod.Claims;
          yield* transactionMod.withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const first = (yield* txn.appendAdmitted({
                kind: "comment",
                author: "user",
                revision,
                anchor,
                text: texts[0],
              })).record;
              let latest = first;
              for (let idx = 0; idx < texts.length - 1; idx += 1) {
                latest = (yield* txn.appendAdmitted({
                  kind: "reply",
                  author: idx % 2 === 0 ? "agent" : "user",
                  parent: latest.id,
                  text: texts[idx + 1],
                  revision,
                })).record;
              }
              yield* txn.appendAdmitted({
                kind: "resolve",
                author: "user",
                thread: first.id,
              });
              const pending = eventsMod.unacknowledged(txn.events, txn.cursor);
              const batch = yield* delivery.batchData(pageDir, txn, pending);
              const batchRefs = {
                events: batch.events.map((ev) => ({
                  id: String(ev["id"]),
                  seq: Number(ev["seq"]),
                })),
              };
              const holder = yield* claims.holder(pageDir);
              const sessionId = holder?.claim.id ?? null;
              yield* delivery.receiveBatch(txn, batchRefs, sessionId, true, (events) =>
                delivery.recordPickup(txn, events, { session: sessionId }),
              );
            }),
          );
        }).pipe(Effect.scoped, Effect.provide(agentsLayer)),
      );
      process.stdout.write(`${JSON.stringify({ ok: true })}\n`);
      return;
    }

    case "look": {
      const [pageDir, sessionId] = rest;
      if (!pageDir || !sessionId) {
        throw new Error("look requires <pageDir> <sessionId>");
      }
      const waiting = await readStdinJson<Array<Record<string, unknown>>>();
      const [liveLayerMod, transactionMod, forksMod] = await Promise.all([
        loadArm<typeof LiveLayerMod>(arm, "agents/live-layer.ts"),
        loadArm<typeof TransactionMod>(arm, "records/transaction.ts"),
        loadArm<typeof ForksMod>(arm, "agents/forks.ts"),
      ]);
      const agentsLayer = Layer.provideMerge(
        liveLayerMod.LiveAgentsLayer,
        BunServices.layer,
      );
      const listed = await Effect.runPromise(
        Effect.gen(function* () {
          const [, after] = yield* forksMod.lineLook(sessionId, pageDir, null);
          yield* transactionMod.withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              for (const event of waiting) {
                yield* txn.appendAdmitted(event);
              }
            }),
          );
          const [reports] = yield* forksMod.lineLook(sessionId, pageDir, after);
          return reports;
        }).pipe(Effect.scoped, Effect.provide(agentsLayer)),
      );
      process.stdout.write(`${JSON.stringify(listed)}\n`);
      return;
    }

    case "page-text": {
      const [sessionId] = rest;
      if (!sessionId) throw new Error("page-text requires <sessionId>");
      const [liveLayerMod, claimsMod, presenceMod, eventsMod, turnEndMod] =
        await Promise.all([
          loadArm<typeof LiveLayerMod>(arm, "agents/live-layer.ts"),
          loadArm<typeof ClaimsMod>(arm, "agents/claims.ts"),
          loadArm<typeof PresenceMod>(arm, "agents/presence.ts"),
          loadArm<typeof EventsMod>(arm, "records/events.ts"),
          loadArm<typeof TurnEndCheckMod>(arm, "agents/turn-end-check.ts"),
        ]);
      const agentsLayer = Layer.provideMerge(
        liveLayerMod.LiveAgentsLayer,
        BunServices.layer,
      );
      const text = await Effect.runPromise(
        Effect.gen(function* () {
          const claims = yield* claimsMod.Claims;
          const presence = yield* presenceMod.Presence;
          const held = yield* claims.held(sessionId);
          const texts: Array<string> = [];
          for (const resolved of held) {
            const pageDir = resolved.claim.page;
            const events = yield* eventsMod.readEvents(pageDir);
            const reading = yield* presence.readWork(pageDir, events);
            const facts = yield* turnEndMod.pageFacts(reading);
            texts.push(facts.text);
          }
          if (texts.length !== 1) {
            throw new Error(
              `expected 1 held page for session ${sessionId}, found ${texts.length}`,
            );
          }
          return texts[0]!;
        }).pipe(Effect.scoped, Effect.provide(agentsLayer)),
      );
      process.stdout.write(`${JSON.stringify(text)}\n`);
      return;
    }

    case "read-data": {
      const [pageDir] = rest;
      if (!pageDir) throw new Error("read-data requires <pageDir>");
      const [layerMod, dataMod, pageDataMod, eventsMod, fileLockMod, revisionsMod] =
        await Promise.all([
          loadArm<typeof LayerMod>(arm, "source/layer.ts"),
          loadArm<typeof DataMod>(arm, "source/data.ts"),
          loadArm<typeof PageDataMod>(arm, "records/page-data.ts"),
          loadArm<typeof EventsMod>(arm, "records/events.ts"),
          loadArm<typeof FileLockMod>(arm, "platform/file-lock.ts"),
          loadArm<typeof RevisionsMod>(arm, "source/revisions.ts"),
        ]);
      const dataLayer = Layer.provideMerge(
        Layer.mergeAll(fileLockMod.FileLock.layer, revisionsMod.RevisionCache.layer),
        BunServices.layer,
      );
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const composed = yield* layerMod.readPageCandidate(pageDir);
          if (composed === null) {
            throw new Error(`page candidate layer missing in ${pageDir}`);
          }
          const registry = composed.registry;
          const stored = yield* dataMod.readData(pageDir, registry);
          const events = yield* eventsMod
            .readEvents(pageDir)
            .pipe(Effect.orElseSucceed(() => []));
          const inventory = yield* pageDataMod
            .pageDataBindingInventory(pageDir, registry, events)
            .pipe(Effect.orElseSucceed(() => ({})));
          const bindings: Record<string, string> = {};
          for (const [source, entry] of Object.entries(inventory)) {
            bindings[source] = entry.contract;
          }
          const authored = yield* dataMod
            .authoredReadings(pageDir, registry)
            .pipe(Effect.orElseSucceed(() => []));
          const merged = dataMod.mergeDataDocumentReadings(authored);
          for (const [source, contract] of merged.bindings) {
            bindings[source] = contract;
          }
          return { sources: stored.sources, bindings };
        }).pipe(Effect.scoped, Effect.provide(dataLayer)),
      );
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }

    case "media-refs": {
      const [pageDir] = rest;
      if (!pageDir) throw new Error("media-refs requires <pageDir>");
      const documents = await readStdinJson<Array<string>>();
      const [htmlMod, cssMod, urlsMod] = await Promise.all([
        loadArm<typeof HtmlMod>(arm, "source/html.ts"),
        loadArm<typeof CssMod>(arm, "source/css.ts"),
        loadArm<typeof UrlsMod>(arm, "source/urls.ts"),
      ]);
      const emptyPublic: ReadonlySet<string> = new Set();
      const mediaRefs = new Set<string>();
      const visitedSheets = new Set<string>();
      const queue: Array<string> = [];
      const recordTarget = (specifier: string, base: string): void => {
        const resolved = urlsMod.resolveDependency(specifier, base, emptyPublic);
        if (Result.isFailure(resolved) || resolved.success === null) return;
        if (resolved.success.startsWith(`/${urlsMod.MEDIA_DIR}/`)) {
          mediaRefs.add(resolved.success.slice(urlsMod.MEDIA_DIR.length + 2));
        } else if (
          resolved.success.startsWith("/page/") &&
          resolved.success.endsWith(".css") &&
          !visitedSheets.has(resolved.success)
        ) {
          queue.push(resolved.success);
        }
      };
      const visitDoc = (doc: HtmlMod.SourceDocument): void => {
        for (const sample of doc.samples) visitDoc(sample.document);
        for (const ref of doc.resourceRefs) recordTarget(ref, "/index.html");
        for (const link of htmlMod.linksWithRel(doc.links, "stylesheet")) {
          if (link.attrs.href) recordTarget(link.attrs.href, "/index.html");
        }
        for (const sheet of doc.deliveredSheets()) {
          for (const ref of cssMod.analyzeCss(
            sheet.css,
            sheet.sheet,
            sheet.declarations,
          ).references) {
            recordTarget(ref, "/index.html");
          }
        }
      };
      for (const html of documents) visitDoc(htmlMod.parseSourceDocument(html));
      while (queue.length > 0) {
        const logical = queue.pop()!;
        if (visitedSheets.has(logical)) continue;
        visitedSheets.add(logical);
        const full = path.join(pageDir, logical.slice(1));
        if (!isFile(full)) continue;
        for (const ref of cssMod.analyzeCss(readFileSync(full, "utf8"), logical, false)
          .references) {
          recordTarget(ref, logical);
        }
      }
      process.stdout.write(`${JSON.stringify([...mediaRefs].sort())}\n`);
      return;
    }

    case "capture-anchor": {
      const { html, quote, element } = await readStdinJson<{
        html: string;
        quote: string;
        element: string | null;
      }>();
      const [htmlMod, anchorMod, registryMod] = await Promise.all([
        loadArm<typeof HtmlMod>(arm, "source/html.ts"),
        loadArm<typeof AnchorCaptureMod>(arm, "source/anchor-capture.ts"),
        loadArm<typeof RegistryMod>(arm, "source/registry.ts"),
      ]);
      const captured = anchorMod.captureAnchor(
        htmlMod.parseSourceDocument(html),
        registryMod.EMPTY_COMPOSED_REGISTRY,
        quote,
        element,
      );
      if (Result.isFailure(captured)) {
        throw new Error(captured.failure.message);
      }
      process.stdout.write(`${JSON.stringify(captured.success.anchor)}\n`);
      return;
    }

    case "sample-events": {
      const { html, events, selected } = await readStdinJson<{
        html: string;
        events: Array<EventsMod.EventRecord>;
        selected: Array<string>;
      }>();
      const [htmlMod, threadsMod] = await Promise.all([
        loadArm<typeof HtmlMod>(arm, "source/html.ts"),
        loadArm<typeof ThreadsMod>(arm, "records/threads.ts"),
      ]);
      const result = threadsMod.sampleEvents(
        htmlMod.parseSourceDocument(html),
        events,
        new Set(selected),
      );
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }

    case "prompts": {
      const input = await readStdinJson<{
        journey: {
          line: {
            batch: DeliveryMod.DeliveryBatch;
            running: Array<Record<string, unknown>>;
          };
          delivery: { id: string; batch: DeliveryMod.DeliveryBatch };
        };
        folded: DeliveryMod.DeliveryBatch;
        summaryHint: { from: string; through: string };
        turnEndPages: Array<TurnEndCheckMod.PageFacts>;
        ask: { title: string; passage: string; text: string };
        repairPage: string;
        repairFindings: Array<PageRepairMod.RepairFindingItem>;
        titlePassage: string;
        titleOpening: string;
      }>();
      const [
        deliveryMod,
        forksMod,
        summaryMod,
        turnEndMod,
        repairMod,
        titlesMod,
        inferenceMod,
        pageOpsMod,
        registryMod,
      ] = await Promise.all([
        loadArm<typeof DeliveryMod>(arm, "agents/delivery.ts"),
        loadArm<typeof ForksMod>(arm, "agents/forks.ts"),
        loadArm<typeof SummaryForkMod>(arm, "agents/summary-fork.ts"),
        loadArm<typeof TurnEndCheckMod>(arm, "agents/turn-end-check.ts"),
        loadArm<typeof PageRepairMod>(arm, "agents/page-repair.ts"),
        loadArm<typeof ThreadTitlesMod>(arm, "agents/thread-titles.ts"),
        loadArm<typeof InferenceTypesMod>(arm, "agents/inference/types.ts"),
        loadArm<typeof PageOpsMod>(arm, "agents/page-ops.ts"),
        loadArm<typeof RegistryMod>(arm, "source/registry.ts"),
      ]);
      const threadBlock = (data: DeliveryMod.DeliveryBatch): string =>
        deliveryMod.jsonBlock({
          page: data.page,
          threads: data.threads,
          events: data.events.map((ev) => {
            const { answer: _a, handling: _h, ...cleaned } = ev;
            return cleaned;
          }),
        });
      const handledBatch = (
        batch: DeliveryMod.DeliveryBatch,
      ): Record<string, unknown> => {
        const digests = new Map<string, Readonly<Record<string, unknown>>>();
        for (const thread of batch.threads) {
          if (typeof thread["id"] === "string") digests.set(thread["id"], thread);
        }
        const clauseIds = new Map<string, string>();
        const outEvents = batch.events.map((event) => {
          const tids = Array.isArray(event["threads"])
            ? (event["threads"] as ReadonlyArray<string>)
            : [];
          const digest = tids
            .map((tid) => digests.get(tid))
            .find((entry) => entry !== undefined);
          const read: Record<string, unknown> = {
            ...event,
            ...(batch.on_hold !== undefined ? { on_hold: batch.on_hold } : {}),
            ...(digest !== undefined ? { thread: digest } : {}),
          };
          const clauses = pageOpsMod.eventClauses(
            read,
            registryMod.EMPTY_COMPOSED_REGISTRY,
          );
          const refs = clauses.map((clause) => {
            let id = clauseIds.get(clause.text);
            if (id === undefined) {
              id = `h${clauseIds.size + 1}`;
              clauseIds.set(clause.text, id);
            }
            return id;
          });
          return refs.length > 0 ? { ...event, handling: refs } : event;
        });
        const handling: Record<string, string> = {};
        for (const [text, id] of clauseIds) handling[id] = text;
        return { ...batch, handling, events: outEvents };
      };

      const rendered = await Effect.runPromise(
        Effect.gen(function* () {
          const summary = yield* summaryMod.summaryPrompt(
            threadBlock(input.folded),
            input.summaryHint,
          );
          const turnEnd = yield* turnEndMod.forkPrompt(input.turnEndPages);
          const writer = yield* turnEndMod.writerInstruction(
            {
              asks: [
                {
                  page: input.repairPage,
                  title: input.ask.title,
                  text: input.ask.text,
                  passage: input.ask.passage,
                  again: "",
                  quote: "",
                },
              ],
              findings: [],
            },
            null,
            {},
          );
          if (writer.do !== "complete") {
            throw new Error(`expected complete instruction, got ${writer.do}`);
          }
          const writerRequest = writer.request as {
            system?: string;
            prompt?: string;
          };
          return {
            line: forksMod.linePrompt(
              threadBlock(input.journey.line.batch),
              input.journey.line.running,
            ),
            delivery: deliveryMod.inlineContext({
              id: input.journey.delivery.id,
              batches: [handledBatch(input.journey.delivery.batch)],
            }),
            summary,
            "turn-end": turnEnd,
            "turn-end-writer-system": writerRequest.system ?? "",
            "turn-end-writer-request": writerRequest.prompt ?? "",
            repair: repairMod.repairPrompt(input.repairPage, input.repairFindings),
            "title-system": inferenceMod.answering(
              titlesMod.TITLE_INSTRUCTIONS,
              titlesMod.TITLE_OUTPUT_SCHEMA,
            ),
            "title-request": titlesMod.titleText(
              input.titlePassage,
              input.titleOpening,
            ),
          };
        }).pipe(Effect.provide(BunServices.layer)),
      );
      process.stdout.write(`${JSON.stringify(rendered)}\n`);
      return;
    }

    default:
      throw new Error(`unknown server-bridge action: ${action}`);
  }
};

await main();
