/**
 * Contract tests for the layer's `$` contract: idioms, doc-vs-schema parity
 * (`events.md`, `$keys`, `$verbs`, `$awaits`), project-layer merging/refusals,
 * snapshotted event-handling clauses, and live delivery routes.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path, Predicate, Result } from "effect";
import { transform as transformCss } from "lightningcss";
import { describe, expect, it } from "vitest";
import browserRegistryJson from "../../browser/registry.json";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import {
  composeDefaultLayer,
  makeServingTestLayer,
} from "../records/contract-test-helpers";
import { readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { startPageServer } from "../serving/page-server";
import { readPageCandidate } from "../source/layer";
import {
  ElementDeclarationSchema,
  type RegistryObject,
  VerbSpecSchema,
  kernelRegistry,
  leafIdioms,
  mergeLayerDeclarations,
  validateRegistry,
} from "../source/registry";
import { canonicalPath } from "../storage/files";
import { Claims } from "./claims";
import {
  CUT_SHORT,
  Delivery,
  deliveryPointerXml,
  inlineDelivery,
  pointedDeliveryId,
  presented,
} from "./delivery";
import { Harnesses } from "./harnesses/index";
import { Hooks } from "./hooks";
import { eventClauses } from "./page-ops";
import { Reconnect } from "./reconnect";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { cmdWait, watchBetweenTurns } from "./watch";

const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const UTF8 = new TextEncoder();

const makeRouteLayer = (
  stateHome: string,
  env: Readonly<Record<string, string | undefined>> = {},
) => {
  const base = Layer.merge(
    makeServingTestLayer(stateHome, env),
    Layer.succeed(
      ServerControl,
      ServerControl.of({
        revive: () => Effect.undefined,
        moveServer: () => Effect.void,
      }),
    ),
  );
  return Hooks.layer.pipe(
    Layer.provideMerge(Reconnect.layer),
    Layer.provideMerge(base),
  );
};

const WALKTHROUGH_PAGE =
  '<!doctype html><html lang="en"><head><title>Backfill</title></head><body><main>' +
  '<section id="plan"><h2>Plan</h2><p>The nightly backfill moves to Tuesdays so it stops colliding with the report run.</p></section>' +
  "</main></body></html>\n";

const fieldsNamed = (schema: Readonly<Record<string, unknown>>): Set<string> => {
  const named = new Set<string>();
  if (Array.isArray(schema["required"])) {
    for (const k of schema["required"]) if (typeof k === "string") named.add(k);
  }
  if (Predicate.isObject(schema["properties"])) {
    for (const k of Object.keys(schema["properties"])) named.add(k);
  }
  if (Predicate.isObject(schema["not"])) {
    for (const k of fieldsNamed(schema["not"])) named.add(k);
  }
  for (const key of ["anyOf", "allOf"] as const) {
    if (Array.isArray(schema[key])) {
      for (const p of schema[key]) {
        if (Predicate.isObject(p)) {
          for (const k of fieldsNamed(p)) named.add(k);
        }
      }
    }
  }
  return named;
};

describe("Layer contract, docs parity, handling clauses & delivery routes", () => {
  it("validates idiom selectors, per-fact and missing-fact reporting, $keys/$verbs/$awaits schema parity, and events.md anchors", async () => {
    const idioms = leafIdioms();
    expect(".lf-lede" in idioms).toBe(true);
    const allowedKeys = new Set(["description", "example", "instructions"]);
    for (const [selector, entry] of Object.entries(idioms)) {
      expect(
        () =>
          transformCss({
            filename: "idiom.css",
            code: UTF8.encode(`${selector} { color: inherit; }`),
            errorRecovery: false,
          }),
        selector,
      ).not.toThrow();
      expect("description" in entry && "example" in entry, selector).toBe(true);
      for (const [k, v] of Object.entries(entry)) {
        expect(
          allowedKeys.has(k) && typeof v === "string" && v.trim().length > 0,
          `${selector}.${k}`,
        ).toBe(true);
      }
    }

    const twoBad = structuredClone(composeDefaultLayer()) as unknown as RegistryObject;
    const named = { description: "Build facts.", schema: {} };
    twoBad["$data"] = {
      ...(twoBad["$data"] as RegistryObject),
      contracts: { "a\n": named, "b\n": named },
    };
    twoBad["$reactions"] = {
      ...(twoBad["$reactions"] as RegistryObject),
      emoji: [" "],
    };
    const factErr = validateRegistry(twoBad, "kernel");
    expect(
      Result.isFailure(factErr) && factErr.failure.map((f) => f.values?.["path"]),
    ).toEqual([
      ["$data", "contracts", "a\n"],
      ["$data", "contracts", "b\n"],
      ["$reactions", "emoji", 0],
    ]);

    const twoMissing = structuredClone(
      composeDefaultLayer(),
    ) as unknown as RegistryObject;
    delete twoMissing["$languages"];
    delete twoMissing["$tones"];
    const missingErr = validateRegistry(twoMissing, "kernel");
    expect(
      Result.isFailure(missingErr) && missingErr.failure.map((f) => f.values?.["path"]),
    ).toEqual([["$languages"], ["$tones"]]);

    const core = composeDefaultLayer() as unknown as RegistryObject;
    const awaitsField = ElementDeclarationSchema.fields.awaits as unknown as {
      readonly schema: { readonly fields: Record<string, unknown> };
    };
    for (const [fact, admitted] of [
      [
        "$keys",
        Object.keys(ElementDeclarationSchema.fields).filter((k) => k !== "description"),
      ],
      ["$verbs", Object.keys(VerbSpecSchema.fields)],
      ["$awaits", Object.keys(awaitsField.schema.fields)],
    ] as const) {
      const members = { ...(core[fact] as Record<string, unknown>) };
      expect(typeof members["description"]).toBe("string");
      delete members["description"];
      expect(Object.keys(members).sort()).toEqual([...admitted].sort());
      expect(
        Object.values(members).every((t) => typeof t === "string" && t.length > 0),
      ).toBe(true);
    }

    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const text = yield* fs.readFileString(`${REPO_ROOT}/src/leaf/events.md`);
        const namedKinds = Array.from(
          text.matchAll(/<a id="kind-([a-z_]+)"><\/a>\*\*`([a-z_]+)`\*\*/g),
          (m) => [m[1]!, m[2]!] as const,
        ).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        const declaredKinds = Object.keys(
          (kernelRegistry()["$events"] as RegistryObject)["kinds"] as RegistryObject,
        )
          .sort()
          .map((k) => [k, k] as const);
        expect(namedKinds).toEqual(declaredKinds);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("merges project-layer overrides via cmdInit, protects kernel facts and $events invariants, composes shared members, and refuses malformed overlays", async () => {
    const board = { role: "holder", state: "status" };
    const lane = { role: "holder", state: "phase" };
    const shared: RegistryObject = { $workflow: { widgets: { "lf-board": board } } };
    mergeLayerDeclarations(shared, { $workflow: { widgets: { "lf-lane": lane } } });
    expect((shared["$workflow"] as RegistryObject)["widgets"]).toEqual({
      "lf-board": board,
      "lf-lane": lane,
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* canonicalPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-layer-" }),
          );
          const pageDir = path.join(dir, "page");
          const overlay = path.join(dir, "overlay");
          yield* fs.makeDirectory(overlay, { recursive: true });
          const rel = path.relative(process.cwd(), overlay);
          const overlayArg = rel.startsWith(".") ? rel : `./${rel}`;

          yield* Effect.gen(function* () {
            const initWith = (reg: RegistryObject) =>
              fs
                .writeFileString(
                  path.join(overlay, "registry.json"),
                  JSON.stringify(reg),
                )
                .pipe(Effect.andThen(cmdInit(pageDir, { selected: [overlayArg] })));
            const shipped = composeDefaultLayer() as unknown as RegistryObject;
            const shippedEvents = kernelRegistry()["$events"] as RegistryObject;

            for (const section of ["$events", "$languages", "$tones"] as const) {
              yield* initWith({ [section]: {} });
              expect(
                (
                  (yield* readPageCandidate(pageDir))!
                    .registry as unknown as RegistryObject
                )[section],
              ).toEqual(shipped[section]);
            }

            yield* initWith({
              $events: {
                handling: { comment: [{ text: "Reply in French." }], reply: null },
              },
            });
            const mergedHandling = (yield* readPageCandidate(pageDir))!.registry.$events
              .handling;
            expect([
              mergedHandling["comment"],
              "reply" in mergedHandling,
              mergedHandling["resolve"],
            ]).toEqual([
              [{ text: "Reply in French." }],
              false,
              ((shipped["$events"] as RegistryObject)["handling"] as RegistryObject)[
                "resolve"
              ],
            ]);

            yield* initWith({ $keys: { space: "wider, in this project" } });
            const keys = (
              (yield* readPageCandidate(pageDir))!.registry as unknown as RegistryObject
            )["$keys"] as Record<string, string>;
            expect([keys["space"], Boolean(keys["verbatim"])]).toEqual([
              "wider, in this project",
              true,
            ]);

            for (const fact of ["$passages", "$names", "$marks"] as const) {
              const shippedFact = shipped[fact] as Record<string, unknown>;
              const member = Object.keys(shippedFact).find((k) => k !== "description")!;
              yield* initWith({ [fact]: { [member]: null } });
              expect(
                (
                  (yield* readPageCandidate(pageDir))!
                    .registry as unknown as RegistryObject
                )[fact],
              ).toEqual(shippedFact);
            }

            // Kernel `$events.{kinds, ownership, protocol}` cannot be extended or cleared.
            for (const [key, mutated] of [
              [
                "kinds",
                {
                  ...(shippedEvents["kinds"] as RegistryObject),
                  signal: (shippedEvents["kinds"] as RegistryObject)["error"],
                },
              ],
              [
                "ownership",
                {
                  ...(shippedEvents["ownership"] as RegistryObject),
                  browser_discard: [],
                },
              ],
              ["protocol", true],
            ] as const) {
              yield* initWith({ $events: { [key]: mutated } });
              expect(
                (
                  (yield* readPageCandidate(pageDir))!.registry
                    .$events as unknown as RegistryObject
                )[key],
              ).toEqual(shippedEvents[key]);
              yield* initWith({ $events: { [key]: null } });
              expect(
                (
                  (yield* readPageCandidate(pageDir))!.registry
                    .$events as unknown as RegistryObject
                )[key],
              ).toEqual(shippedEvents[key]);
            }

            for (const [eventsPatch, code] of [
              [{ handling: { comment: [] } }, "layer-facts"],
              [{ handling: { comment: "Reply in French." } }, "layer-facts"],
              [{ handling: { comment: [{ text: "" }] } }, "layer-facts"],
              [
                { handling: { comment: [{ text: "Reply in French.", tone: "warm" }] } },
                "layer-facts",
              ],
              [
                {
                  handling: {
                    comment: [{ text: "Reply in French.", when: { type: 5 } }],
                  },
                },
                "invalid-when",
              ],
              [{ handling: "Reply in French." }, "layer-facts"],
              [{ handling: null }, "layer-facts"],
            ] as const) {
              const err = yield* initWith({ $events: eventsPatch }).pipe(Effect.flip);
              expect(err._tag === "RefusedError" && err.findings?.[0]?.code).toBe(code);
            }

            for (const names of ["ok", ["ok", "ok"], ["ok", 1]]) {
              const err = yield* initWith({ $tones: { names } }).pipe(Effect.flip);
              expect(
                err._tag === "RefusedError" && [
                  err.findings?.[0]?.code,
                  (err.findings?.[0]?.values["path"] as ReadonlyArray<unknown>).slice(
                    0,
                    2,
                  ),
                ],
              ).toEqual(["layer-facts", ["$tones", "names"]]);
            }

            const brokenSug = structuredClone(
              (browserRegistryJson as RegistryObject)[
                "lf-suggestion"
              ] as RegistryObject,
            );
            delete ((brokenSug["verbs"] as RegistryObject)["decide"] as RegistryObject)[
              "detail"
            ];
            const sugErr = yield* initWith({ "lf-suggestion": brokenSug }).pipe(
              Effect.flip,
            );
            expect(
              sugErr._tag === "RefusedError" &&
                JSON.stringify(sugErr.findings).includes("lf-suggestion"),
            ).toBe(true);
          }).pipe(Effect.provide(makeRouteLayer(path.join(dir, "state"))));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("snapshots every event-handling case against the shipped layer and matches live delivery routes", async () => {
    const registry = composeDefaultLayer();
    const onPage = { scope: "page" };
    const owes = (kind: string) => ({ answer: { kind } });
    const untitled = { thread: { title: null } };
    const titled = { thread: { title: "Tuesday backfill" } };
    const unsent = [
      {
        id: "u1",
        seq: 3,
        author: "user",
        widget: "card",
        verb: "tune",
        detail: { radius: 16 },
      },
    ];
    const onHold = [{ id: "t1", text: "Redo the top line", waiting_on: "Q1" }];

    const cases: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
      comment: { kind: "comment", ...untitled, ...owes("reply") },
      "comment on a decision": {
        kind: "comment",
        discussed: [{ id: "widget:w1", text: "Which store should own it?" }],
        ...untitled,
        ...owes("reply"),
      },
      "comment on the page, written while slides showed": {
        kind: "comment",
        viewing: ["results"],
        ...untitled,
        ...owes("reply"),
      },
      "comment with a drawing": {
        kind: "comment",
        drawing: {
          strokes: [
            [
              [0, 0],
              [9, 9],
            ],
          ],
          box: [640, 120],
          viewport: [1200, 900],
          scheme: "light",
        },
        ...untitled,
        ...owes("reply"),
      },
      "comment with a pasted image": {
        kind: "comment",
        text: "this looks off ![screenshot](/media/0a1b2c.png)",
        ...owes("reply"),
      },
      "comment on a page with a held task": {
        kind: "comment",
        ...untitled,
        on_hold: onHold,
        ...owes("reply"),
      },
      "comment a newer message answers through": { kind: "comment" },
      suggestion: { kind: "comment", suggestion: true, ...owes("reply") },
      "design comment": { kind: "comment", about: "design", ...owes("reply") },
      "comment with unsent widget work": {
        kind: "comment",
        unsent,
        ...untitled,
        ...owes("reply"),
      },
      "reaction on the page": {
        kind: "comment",
        emoji: "👍",
        ...untitled,
        ...owes("reply"),
      },
      reply: { kind: "reply", ...titled, ...owes("reply") },
      "reply in an untitled thread": { kind: "reply", ...untitled, ...owes("reply") },
      "reply with a pasted image": {
        kind: "reply",
        text: "like this ![sketch](/media/3d4e5f.png)",
        ...owes("reply"),
      },
      "reply in a long thread": {
        kind: "reply",
        thread: {
          title: "Tuesday backfill",
          summary_hint: { from: "m1", through: "m8" },
        },
        ...owes("reply"),
      },
      "reply in words to a choice the agent sent": {
        kind: "reply",
        ...titled,
        waiting: [{ id: "widget:w1", text: "Which store should own it?" }],
        ...owes("reply"),
      },
      "reply in words that answered the agent's question": {
        kind: "reply",
        ...titled,
        settled: [{ id: "message:m1", text: "Can you try the build?" }],
        ...owes("reply"),
      },
      "reply with unsent widget work": {
        kind: "reply",
        unsent,
        ...titled,
        ...owes("reply"),
      },
      "reaction on a message": {
        kind: "reply",
        emoji: "👍",
        ...titled,
        ...owes("reply"),
      },
      "rewritten message": {
        kind: "edit",
        text: "Tuesdays, after the report run",
        ...titled,
        ...owes("reply"),
      },
      "deleted message": { kind: "edit", text: "", ...titled, ...owes("reply") },
      "rewritten message in a summarized thread": {
        kind: "edit",
        text: "Tuesdays, after the report run",
        thread: { title: "Tuesday backfill", summaries: [{ covers: ["m1"] }] },
        ...owes("reply"),
      },
      "rewritten message with unsent widget work": {
        kind: "edit",
        text: "Still too sharp.",
        unsent,
        ...titled,
        ...owes("reply"),
      },
      "rewritten suggestion": {
        kind: "edit",
        text: "moves to Wednesdays",
        suggestion: true,
        ...titled,
        ...owes("reply"),
      },
      "deleted suggestion": {
        kind: "edit",
        text: "",
        suggestion: true,
        ...titled,
        ...owes("reply"),
      },
      "pick on the page": { kind: "action", meaning: onPage, ...owes("status") },
      "pick on a page with a held task": {
        kind: "action",
        meaning: onPage,
        on_hold: onHold,
        ...owes("status"),
      },
      "pick before Done": { kind: "action", meaning: onPage },
      "Done pressed with rows left": { kind: "action", meaning: onPage, command: true },
      "pick a thread's open question is about": {
        kind: "action",
        meaning: onPage,
        waiting: [{ id: "message:m1", text: "Try the previews first." }],
        ...owes("status"),
      },
      "decided suggestion": {
        kind: "action",
        verb: "decide",
        meaning: onPage,
        ...owes("status"),
      },
      "form sent on the page": {
        kind: "action",
        meaning: onPage,
        detail: { values: { worktop: "quartz" }, changed: ["worktop"] },
        ...owes("status"),
      },
      "pick inside a thread": {
        kind: "action",
        meaning: { scope: "thread" },
        ...owes("reply"),
      },
      resolve: { kind: "resolve" },
      reopen: { kind: "reopen" },
      undo: { kind: "undo" },
      report: { kind: "report" },
      error: { kind: "error" },
      render: { kind: "render" },
    };

    const { handling: declared, answering } = registry.$events;
    const clauseIds = new Map<object, string>();
    const allClauses: Record<string, string> = {};
    for (const [kind, list] of Object.entries(declared)) {
      list.forEach((clause, i) => {
        const id = `handling:${kind}#${i}`;
        clauseIds.set(clause, id);
        allClauses[id] = clause.text;
      });
    }
    for (const [kind, list] of Object.entries(answering)) {
      list.forEach((clause, i) => {
        const id = `answering:${kind}#${i}`;
        clauseIds.set(clause, id);
        allClauses[id] = clause.text;
      });
    }

    const told = Object.fromEntries(
      Object.entries(cases).map(([name, ev]) => [name, eventClauses(ev, registry)]),
    );
    const owedKind = (e: Readonly<Record<string, unknown>>) =>
      Predicate.isObject(e["answer"]) && typeof e["answer"]["kind"] === "string"
        ? e["answer"]["kind"]
        : undefined;

    expect(new Set(Object.values(cases).map((e) => e["kind"]))).toEqual(
      new Set(Object.keys(declared)),
    );
    expect(
      new Set(
        Object.values(cases)
          .map(owedKind)
          .filter((k): k is string => k !== undefined),
      ),
    ).toEqual(new Set(Object.keys(answering)));

    const readFields = new Set<string>();
    for (const clauses of [...Object.values(declared), ...Object.values(answering)]) {
      for (const clause of clauses) {
        if (Predicate.isObject(clause.when)) {
          for (const f of fieldsNamed(clause.when)) readFields.add(f);
        }
      }
    }
    for (const [name, ev] of Object.entries(cases)) {
      expect(
        Object.keys(ev).filter(
          (k) => k !== "kind" && k !== "answer" && !readFields.has(k),
        ),
        name,
      ).toEqual([]);
    }

    const recordedCases = Object.fromEntries(
      Object.entries(told).map(([name, list]) => [
        name,
        list.map((clause) => clauseIds.get(clause)!),
      ]),
    );
    const reachedIds = new Set(Object.values(recordedCases).flat());
    expect([...reachedIds].sort()).toEqual(Object.keys(allClauses).sort());
    expect({ clauses: allClauses, cases: recordedCases }).toMatchSnapshot();

    // Real HTTP POST + live delivery routes (leaf wait, Codex pointer/read, Claude Code hooks).
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* canonicalPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-routes-" }),
          );
          const stateHome = path.join(dir, "state");
          const pageDir = path.join(dir, "page");
          const session = "claude-route-session";

          const { canonPage, record, waitedDelivery } = yield* Effect.gen(function* () {
            yield* cmdInit(pageDir, { selected: [] });
            const canonPage = yield* canonicalPath(pageDir);
            yield* fs.writeFileString(
              path.join(canonPage, "index.html"),
              WALKTHROUGH_PAGE,
            );
            expect((yield* activateSource(canonPage)).error).toBeNull();
            const server = yield* startPageServer({ mode: "live", pageDir: canonPage });
            const res = yield* Effect.promise(() =>
              fetch(`${server.origin}${server.pageRoot}/api/event`, {
                method: "POST",
                headers: {
                  Cookie: `${server.cookieName}=${server.token}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  kind: "comment",
                  revision: 1,
                  text: "why here?",
                  anchor: { element: "plan", quote: "moves to Tuesdays" },
                  attempt: "9f86d081884c7d659a2feaa0c55ad015",
                }),
              }),
            );
            expect(res.status).toBe(200);
            const record = (yield* readEvents(canonPage)).at(-1)!;
            const waitRes = yield* cmdWait(canonPage, {
              emit: () => Effect.void,
              maxPasses: 1,
            });
            expect(waitRes.exitCode).toBe(0);
            return { canonPage, record, waitedDelivery: waitRes.delivery! };
          }).pipe(Effect.provide(makeRouteLayer(stateHome)));

          expect([waitedDelivery["ack"], waitedDelivery["cut_short"]]).toEqual([
            "required",
            CUT_SHORT,
          ]);
          expect(String(waitedDelivery["acknowledge"])).toContain(
            `leaf delivery ack ${String(waitedDelivery["id"])}`,
          );
          expect(String(waitedDelivery["acknowledge"])).toContain(
            `leaf wait ${canonPage}`,
          );

          const waitedBatch = (
            waitedDelivery["batches"] as ReadonlyArray<Record<string, unknown>>
          )[0]!;
          const [deliveredEvent] = waitedBatch["events"] as ReadonlyArray<
            Record<string, unknown>
          >;
          const [deliveredThread] = waitedBatch["threads"] as ReadonlyArray<
            Record<string, unknown>
          >;
          const batchHandling = waitedBatch["handling"] as Record<string, string>;
          expect(
            Object.keys(record)
              .filter((k) => !(k in deliveredEvent!))
              .sort(),
          ).toEqual(["attempt", "facts"]);

          const applying = eventClauses(
            { ...record, answer: deliveredEvent!["answer"], thread: deliveredThread },
            (yield* readPageCandidate(canonPage))!.registry,
          );
          expect(applying.map((c) => c.text)).toEqual(
            (deliveredEvent!["handling"] as ReadonlyArray<string>).map(
              (ref) => batchHandling[ref],
            ),
          );
          expect(applying).toEqual(told["comment"]);

          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const queued = yield* withPageTransaction(canonPage, {}, (tx) =>
              delivery.deliverable(tx).pipe(
                Effect.flatMap((items) => delivery.batchData(canonPage, tx, items)),
                Effect.flatMap((batch) => delivery.recordDelivery([batch])),
              ),
            );
            const pointer = deliveryPointerXml(queued.id);
            expect(pointer).toBe(
              `\`\`\`xml\n<leaf-delivery id="${queued.id}" operation="delivery read" />\n\`\`\``,
            );
            expect(pointedDeliveryId(pointer)).toBe(queued.id);

            const queuedPayload = {
              id: queued.id,
              batches: queued.batches.map((b) => ({ ...b })),
            };
            expect([
              presented(queuedPayload).ack,
              presented(queuedPayload).acknowledge,
              presented(queuedPayload).batches,
            ]).toEqual(["confirmed", null, queued.batches]);

            const readNoAck = yield* delivery.cmdDeliveryRead(queued.id, {
              noAck: true,
            });
            expect([readNoAck.batches, readNoAck.ack]).toEqual([
              queued.batches,
              "required",
            ]);
            expect(readNoAck.acknowledge).toContain(`leaf delivery ack ${queued.id}`);

            const harness = (yield* (yield* Harnesses).fromEnv)!;
            const claims = yield* Claims;
            const sessions = yield* Sessions;
            yield* claims.publish(
              canonPage,
              yield* claims.prepare(harness, canonPage, dir),
            );
            yield* sessions.recordHookSeen(session);
            yield* sessions.closeTurn(session);
            expect(
              yield* watchBetweenTurns(
                harness,
                { hook_event_name: "Stop", session_id: session },
                { maxPasses: 1 },
              ),
            ).toBe(
              `${canonPage} has new input, which arrives with this message. The user wrote “why here?”`,
            );

            const emitted: Array<string> = [];
            yield* (yield* Hooks).cmdHook(
              "claude-code",
              { hook_event_name: "UserPromptSubmit", session_id: session },
              { emit: (line) => Effect.sync(() => void emitted.push(line)) },
            );
            const ctx = (
              JSON.parse(emitted[0]!) as {
                hookSpecificOutput: { additionalContext: string };
              }
            ).hookSpecificOutput.additionalContext;
            expect(ctx.split("\n\n")[0]).toBe(
              "Leaf has new input for your turn. Read this complete delivery before answering.",
            );
            const [hookedDelivery, trailing] = inlineDelivery(ctx)!;
            expect([
              hookedDelivery["ack"],
              hookedDelivery["acknowledge"],
              trailing,
            ]).toEqual(["confirmed", null, ""]);
            const hookedBatch = (
              hookedDelivery["batches"] as ReadonlyArray<Record<string, unknown>>
            )[0]!;
            expect([hookedBatch["threads"], hookedBatch["handling"]]).toEqual([
              waitedBatch["threads"],
              waitedBatch["handling"],
            ]);

            yield* delivery.cmdDeliveryAck(String(waitedDelivery["id"]));
            expect(
              (yield* readEvents(canonPage)).some(
                (e) => e.kind === "ack" && e["through"] === record.seq,
              ),
            ).toBe(true);
          }).pipe(
            Effect.provide(
              makeRouteLayer(stateHome, {
                CLAUDE_CODE_SESSION_ID: session,
                CLAUDE_PID: String(process.pid),
              }),
            ),
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
