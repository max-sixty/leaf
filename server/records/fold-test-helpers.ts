/**
 * Pure in-memory fold harness for `server/records/` contract tests, over
 * the live TypeScript admission, projection, and
 * served-state pipeline (`admitEvent`, `replaced`, `workState`, `buildServedReading`).
 */
import { Result } from "effect";
import type { PagePresence } from "../agents/presence";
import type { RefusedError } from "../platform/refusals";
import { buildServedReading } from "../serving/served-page";
import type {
  ServedBrowser,
  ServedProjection,
  ServedReading,
  ServedThread,
} from "../serving/served-state";
import type { StoredData } from "../source/data";
import { parseSourceDocument } from "../source/html";
import { type SourceReading, createSourceReading } from "../source/reading";
import type { ComposedRegistry } from "../source/registry";
import type { LoadedRevision } from "../source/revisions";
import { workState } from "./activity";
import { admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, toEventRecord } from "./events";
import { pageReading, replaced } from "./projection";
import { UNCLAIMED, loadComposedRegistry } from "./test-helpers";

export const FOLD_NOW = "2026-09-19T12:00:00+00:00";

const utf8Encoder = new TextEncoder();

/** Compose the real shipped package registry for `packages` (plus `default`). */
export const modelLayer = (
  ...packages: ReadonlyArray<string>
): Promise<ComposedRegistry> =>
  loadComposedRegistry(packages.length > 0 ? ["default", ...packages] : ["default"]);

export interface FoldPageOptions {
  readonly registry: ComposedRegistry;
  readonly viewRevision?: number | undefined;
  readonly presence?: PagePresence | undefined;
  readonly data?: StoredData | undefined;
}

export interface FoldPageResult {
  readonly reading: ServedReading;
  readonly registry: ComposedRegistry;
  readonly presence: PagePresence;
  readonly eventCount: number;
}

interface FoldPageFailure {
  readonly error: RefusedError;
  readonly commandIndex: number;
  readonly commandKind: string;
}

/**
 * Admit `commands` in order against `documentsInput` (auto-inserting `activation`
 * records with `replaced(...)` across revisions) and fold into a `ServedReading`.
 */
export const foldPage = (
  documentsInput: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options: FoldPageOptions,
): Result.Result<FoldPageResult, FoldPageFailure> => {
  const { registry } = options;
  const presence = options.presence ?? UNCLAIMED;
  const data: StoredData = options.data ?? { version: "0".repeat(16), sources: {} };
  const documents: Record<number, string> =
    typeof documentsInput === "string" ? { 1: documentsInput } : { ...documentsInput };
  const revNumbers = Object.keys(documents)
    .map(Number)
    .sort((a, b) => a - b);

  const readings = new Map<number, SourceReading>();
  for (const rev of revNumbers) {
    readings.set(
      rev,
      createSourceReading(parseSourceDocument(documents[rev]!), registry),
    );
  }

  const view = createMemoryPageView({ revisions: readings });
  const kinds = registry.$events.kinds as Readonly<
    Record<
      string,
      { readonly record?: { readonly properties?: Record<string, unknown> } }
    >
  >;

  const log: Array<EventRecord> = [];
  const pending = revNumbers.slice(1);

  const activateThrough = (through: number): void => {
    while (pending.length > 0 && pending[0]! <= through) {
      const revision = pending.shift()!;
      const previous = Math.max(...revNumbers.filter((n) => n < revision));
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
          replaced: replaced(
            pageReading(readings.get(previous)!, log, previous),
            readings.get(revision)!,
          ),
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

    const props = kinds[kind]?.record?.properties;
    const carriesRevision = props !== undefined && Object.hasOwn(props, "revision");
    const stamped: Record<string, unknown> = {
      id: `e${i + 1}`,
      ts: FOLD_NOW,
      author: "user",
      ...(carriesRevision ? { revision: 1 } : {}),
      ...command,
    };

    const admitted = admitEvent(view, log, stamped, { now: FOLD_NOW });
    if (Result.isFailure(admitted)) {
      return Result.fail({
        error: admitted.failure,
        commandIndex: i + 1,
        commandKind: kind,
      });
    }
    log.push(admitted.success);
  }

  const activeRevision = revNumbers[revNumbers.length - 1]!;
  activateThrough(activeRevision);

  const loadedRevisions = new Map<number, LoadedRevision>();
  for (const rev of revNumbers) {
    const name = `r${rev}-${"0".repeat(16)}`;
    loadedRevisions.set(rev, {
      revision: rev,
      name,
      activatedAt: FOLD_NOW,
      htmlRelPath: `revisions/${name}.html`,
      reloadDigest: "0".repeat(64),
      artifact: {
        html: utf8Encoder.encode(documents[rev]!),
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
    presence,
    FOLD_NOW,
  );
  return Result.succeed({
    reading: buildServedReading({
      now: FOLD_NOW,
      taken: log.length + 1,
      activeRevision,
      events: log,
      allRevisions: new Set(revNumbers),
      revisions: loadedRevisions,
      work,
      data,
      files: {},
      presence,
      ...(options.viewRevision !== undefined
        ? { viewRevision: options.viewRevision }
        : {}),
    }),
    registry,
    presence,
    eventCount: log.length,
  });
};

/**
 * Admit `commands` in order against `documents` (auto-inserting `activation`
 * records with `replaced(...)` across revisions) and return the served browser
 * reading (`buildServedReading(...).browser`).
 */
export const foldReading = (
  documentsInput: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  registry: ComposedRegistry,
  viewRevision?: number,
): ServedBrowser => {
  const folded = foldPage(documentsInput, commands, { registry, viewRevision });
  if (Result.isFailure(folded)) {
    const { error, commandIndex, commandKind } = folded.failure;
    throw new Error(
      `Command ${commandIndex} (${commandKind}) refused [${error.findings?.[0]?.code ?? "refused"}]: ${error.findings?.[0]?.text ?? error.message}`,
    );
  }
  return folded.success.reading.browser!;
};

export const projected = (browser: ServedBrowser, revision: number): ServedProjection =>
  browser.views[String(revision)]!.document.projection;

export const servedThreads = (
  browser: ServedBrowser,
): Readonly<Record<string, ServedThread>> => {
  const revKeys = Object.keys(browser.views)
    .map(Number)
    .sort((a, b) => a - b);
  const view = browser.views[String(revKeys[revKeys.length - 1]!)]!;
  return Object.fromEntries(view.thread.threads.map((t) => [t.id, t]));
};
