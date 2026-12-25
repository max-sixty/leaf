/**
 * Pure in-memory fold harness for `server/records/` contract tests, matching
 * `tests/model_folds.py` against the live TypeScript admission, projection, and
 * served-state pipeline (`admitEvent`, `replaced`, `workState`, `buildServedReading`).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Result } from "effect";
import type {
  ServedBrowser,
  ServedProjection,
  ServedThread,
} from "../../browser/types/contract";
import type { PagePresence } from "../agents/presence";
import { buildServedReading } from "../serving/served-page";
import { parseSourceDocument } from "../source/html";
import { composePageFromSnapshots, readLayerPackages } from "../source/layer";
import { type SourceReading, createSourceReading } from "../source/reading";
import type { ComposedRegistry } from "../source/registry";
import type { LoadedRevision } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { workState } from "./activity";
import { admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, toEventRecord } from "./events";
import { pageReading, replaced } from "./projection";
import { withdrawnIds } from "./threads";

export const FOLD_NOW = "2026-09-19T12:00:00+00:00";

const UNCLAIMED_PRESENCE: PagePresence = {
  handover: {},
  listening: false,
  unanswered_wake: null,
  cursor: 0,
  user_unacknowledged: 0,
  agent: "Agent",
  session_alive: null,
  live_turn: null,
  claim_session: null,
  session_name: null,
  turn: null,
  turn_closed: null,
  turn_opened: null,
  session_began: null,
  claimed_at: null,
  turn_takes_input: false,
  input_wakes: false,
  session_cwd: null,
};

const layerCache = new Map<string, ComposedRegistry>();

/**
 * Compose the real shipped package registry for `packages` (plus `default`),
 * cached in memory for the test process.
 */
export const modelLayer = async (
  ...packages: ReadonlyArray<string>
): Promise<ComposedRegistry> => {
  const key = JSON.stringify(packages);
  const cached = layerCache.get(key);
  if (cached !== undefined) return cached;

  const composed = await Effect.runPromise(
    Effect.gen(function* () {
      const root = yield* pluginRoot();
      const packageNames = packages.length > 0 ? ["default", ...packages] : ["default"];
      const snapshots = yield* readLayerPackages({ packages: packageNames }, root);
      return yield* composePageFromSnapshots({
        packages: snapshots,
        packageNames,
        pageRegistryPath: "page/registry.json",
        pageWidgets: [],
        layerPath: "layer.json",
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );
  layerCache.set(key, composed.registry);
  return composed.registry;
};

export const leafPage = (
  title: string,
  body: string,
  options?: {
    readonly head?: string;
    readonly layout?: "column" | "workspace" | null;
  },
): string => {
  const layout = options?.layout === undefined ? "column" : options.layout;
  const extraHead = options?.head ? `${options.head}\n` : "";
  const main = layout !== null ? `<main class="layout-${layout}">` : "<main>";
  return `<!doctype html>
<html lang="en">
<head>
<title>${title}</title>
${extraHead}
</head>
<body>
${main}${body}</main>
</body>
</html>
`;
};

const overCurrentWords = (
  events: ReadonlyArray<EventRecord>,
  command: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  if (
    command["kind"] !== "edit" ||
    (command["author"] ?? "user") !== "user" ||
    "base" in command
  ) {
    return command;
  }
  const withdrawn = withdrawnIds(events);
  const messageId = String(command["message"]);
  const versions = events
    .filter(
      (event) =>
        event.kind === "edit" &&
        event.message === messageId &&
        !withdrawn.has(event.id),
    )
    .map((event) => event.id);
  const base = versions.length > 0 ? versions[versions.length - 1]! : messageId;
  return { ...command, base };
};

export interface FoldReadingOptions {
  readonly registry?: ComposedRegistry | undefined;
  readonly viewRevision?: number | undefined;
}

/**
 * Admit `commands` in order against `documents` (auto-inserting `activation`
 * records with `replaced(...)` across revisions) and return the served browser
 * reading (`buildServedReading(...).browser`).
 */
export const foldReading = (
  documentsInput: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options?: FoldReadingOptions,
): ServedBrowser => {
  const registry = options?.registry;
  if (registry === undefined) {
    throw new Error("foldReading requires a composed registry (call modelLayer())");
  }
  const documents: Record<number, string> =
    typeof documentsInput === "string" ? { 1: documentsInput } : { ...documentsInput };
  const revNumbers = Object.keys(documents)
    .map((k) => Number(k))
    .sort((a, b) => a - b);

  const parsedDocs = new Map<number, ReturnType<typeof parseSourceDocument>>();
  const readings = new Map<number, SourceReading>();
  const revisionsForView = new Map<
    number,
    {
      readonly document: ReturnType<typeof parseSourceDocument>;
      readonly registry: ComposedRegistry;
    }
  >();

  for (const rev of revNumbers) {
    const doc = parseSourceDocument(documents[rev]!);
    parsedDocs.set(rev, doc);
    readings.set(rev, createSourceReading(doc, registry));
    revisionsForView.set(rev, { document: doc, registry });
  }

  const view = createMemoryPageView({ revisions: revisionsForView });
  const kinds = registry.$events.kinds as Readonly<
    Record<string, { readonly record?: { readonly properties?: Record<string, unknown> } }>
  >;

  const log: Array<EventRecord> = [];
  const pending = revNumbers.slice(1);
  const explicitActivations = new Set<number>(
    commands
      .filter((cmd) => cmd["kind"] === "activation" && typeof cmd["revision"] === "number")
      .map((cmd) => cmd["revision"] as number),
  );

  const replacedRecord = (revision: number) => {
    const previous = Math.max(...revNumbers.filter((n) => n < revision));
    return replaced(
      pageReading(readings.get(previous)!, log, previous),
      readings.get(revision)!,
    );
  };

  const activateThrough = (through: number): void => {
    while (pending.length > 0 && pending[0]! <= through) {
      const revision = pending.shift()!;
      if (explicitActivations.has(revision)) continue;
      log.push(
        toEventRecord({
          id: `r${revision}`,
          seq: log.length + 1,
          ts: FOLD_NOW,
          author: "page",
          kind: "activation",
          attention: false,
          revision,
          activation: `r${revision}-${"0".repeat(16)}`,
          replaced: replacedRecord(revision),
        }),
      );
    }
  };

  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]!;
    const kind = typeof command["kind"] === "string" ? command["kind"] : "";
    const targetRevision =
      typeof command["revision"] === "number" ? command["revision"] : 1;
    activateThrough(targetRevision);

    const carriesRevision =
      kinds[kind]?.record?.properties !== undefined &&
      "revision" in kinds[kind]!.record!.properties!;
    const stamped: Record<string, unknown> = {
      id: `e${i + 1}`,
      seq: log.length + 1,
      ts: FOLD_NOW,
      author: "user",
      ...(carriesRevision ? { revision: 1 } : {}),
      ...command,
    };

    if (kind === "activation") {
      log.push(
        toEventRecord({
          attention: false,
          replaced: replacedRecord(targetRevision),
          ...stamped,
        }),
      );
      continue;
    }

    const admitted = admitEvent(view, log, overCurrentWords(log, stamped), {
      now: FOLD_NOW,
    });
    if (Result.isFailure(admitted)) {
      throw new Error(
        `Command ${i + 1} (${kind}) refused [${admitted.failure.finding.code}]: ${admitted.failure.finding.text}`,
      );
    }
    log.push(admitted.success);
  }

  const activeRevision = revNumbers[revNumbers.length - 1]!;
  activateThrough(activeRevision);

  const loadedRevisions = new Map<number, LoadedRevision>();
  const encoder = new TextEncoder();
  for (const rev of revNumbers) {
    const name = `r${rev}-${"0".repeat(16)}`;
    loadedRevisions.set(rev, {
      revision: rev,
      name,
      activatedAt: FOLD_NOW,
      htmlRelPath: `revisions/${name}.html`,
      executable: "0".repeat(64),
      artifact: {
        html: encoder.encode(documents[rev]!),
        resources: new Map(),
        packages: registry.$layer.packages,
        hasLayerPackages: true,
        manifestBytes: new Uint8Array(),
        digest: `sha256:${"0".repeat(64)}`,
      },
      reading: readings.get(rev)!,
    });
  }

  const work = workState(
    "/tmp/folded-page",
    log,
    readings.get(activeRevision)!,
    activeRevision,
    UNCLAIMED_PRESENCE,
    FOLD_NOW,
  );
  const state = buildServedReading({
    now: FOLD_NOW,
    taken: log.length + 1,
    activeRevision,
    events: log,
    allRevisions: new Set(revNumbers),
    revisions: loadedRevisions,
    work,
    data: { version: "0".repeat(16), sources: {} },
    files: {},
    presence: UNCLAIMED_PRESENCE,
    ...(options?.viewRevision !== undefined
      ? { viewRevision: options.viewRevision }
      : {}),
  });
  return state.browser!;
};

export const projected = (browser: ServedBrowser, revision: number): ServedProjection =>
  browser.views[String(revision)]!.document.projection;

export const servedThreads = (
  browser: ServedBrowser,
  revision?: number,
): Readonly<Record<string, ServedThread>> => {
  const revKeys = Object.keys(browser.views)
    .map(Number)
    .sort((a, b) => a - b);
  const rev = revision ?? revKeys[revKeys.length - 1]!;
  const view = browser.views[String(rev)]!;
  return Object.fromEntries(view.thread.threads.map((t) => [t.id, t]));
};
