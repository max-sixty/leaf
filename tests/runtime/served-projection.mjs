/* Shared in-memory served-state projection helper for `tests/runtime/`.

   Composes registries through the live server `composeRegistry`, folds event logs through
   the live server `foldPage` (`admitEvent`, `replaced`, `workState`, `buildServedReading`),
   and adopts the resulting `ServedReading` alongside staged browser markup (`walkSource`,
   `stageAuthoredStates`, `stageWidgetDescriptors`, `prepareAuthoredMessage`). */
import { readdirSync, readFileSync } from "node:fs";
import { Result } from "effect";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { prepareAuthoredMessage } from "/runtime/records/thread/messages.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import { indexSource } from "/runtime/state/page-source.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { setMessageIndexes } from "/runtime/state/widget-output.js";
import { foldPage } from "../../server/records/fold-test-helpers.ts";
import { composeRegistry } from "../../server/source/registry.ts";
import { drawSettled } from "./mount-tree.mjs";

const BROWSER_DECLARATIONS = JSON.parse(
  readFileSync(new URL("../../browser/registry.json", import.meta.url), "utf8"),
);
const DEFAULT_DECLARATIONS = JSON.parse(
  readFileSync(
    new URL("../../packages/default/registry.json", import.meta.url),
    "utf8",
  ),
);
const BUILTIN_WIDGET_PATHS = [
  ...readdirSync(new URL("../../browser/widgets", import.meta.url))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => `widgets/${name.replace(/\.ts$/, ".js")}`),
  ...readdirSync(new URL("../../packages/default/widgets", import.meta.url))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => `widgets/${name.replace(/\.ts$/, ".js")}`),
];

let readings = 0;
let globalTaken = 0;
let globalSeq = 0;
let commandSeq = 0;

const wrapDocument = (html) =>
  `<!doctype html><html><head><title>Test</title></head><body>${html}</body></html>`;

/** Wait for `applicationState` adoption and Effect UI Seat draws to settle. */
export const settleProjection = async () => {
  await whenApplicationPresented();
  await drawSettled();
};

/** Parse authored HTML into `SourceNode[]` with deterministic keys for `mountTree`. */
function parseSource(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  let unnamed = 0;
  return walkSource(tpl.content, {
    keyOf: (el) => el.id || `${el.localName}-${++unnamed}`,
  });
}

/** Compose `declarations` over the shipped `default` package using the server's
 *  canonical `composeRegistry`. */
function composeTestRegistry(declarations, modules, layerId) {
  const extraPaths = (
    modules ?? Object.keys(declarations).filter((tag) => tag.startsWith("lf-"))
  ).map((tag) => `widgets/${tag}.js`);
  const composed = composeRegistry({
    layerDeclarations: [BROWSER_DECLARATIONS, DEFAULT_DECLARATIONS, declarations],
    packageNames: ["default"],
    widgetPaths: [...BUILTIN_WIDGET_PATHS, ...extraPaths],
    source: `test:${layerId}`,
  });
  if (Result.isFailure(composed)) {
    throw new Error(
      `composeRegistry failed: ${JSON.stringify(composed.failure, null, 2)}`,
    );
  }
  return {
    ...composed.success.registry,
    $layer: { ...composed.success.registry.$layer, identity: layerId },
  };
}

/** Stage authored markup against `declarations` (merged over `default`) and fold
 *  commands through the live server `foldPage` into `applicationState`. */
export function createProjectedPage({ declarations = {}, modules, html }) {
  const layerId = `projected-${++readings}`;
  const initialRevision = applicationState.peek().authoritative?.active?.revision ?? 1;
  const registry = composeTestRegistry(declarations, modules, layerId);
  adoptRegistry(registry);

  let currentRevision = initialRevision;
  /** @type {Record<number, string>} */
  const documents = {};
  /** @type {Record<string, unknown>[]} */
  const commands = [];
  let nodes = [];
  let doc = null;
  let preparedByMessage = new Map();

  const stage = (nextHtml, rev = currentRevision) => {
    currentRevision = rev;
    documents[rev] = wrapDocument(nextHtml);
    const tpl = document.createElement("template");
    tpl.innerHTML = nextHtml;
    const authored = stageAuthoredStates(tpl.content, registry);
    const descriptors = stageWidgetDescriptors(tpl.content, registry);
    nodes = parseSource(nextHtml);
    doc = {
      revision: rev,
      layer: layerId,
      registry,
      authored,
      descriptors,
      sourceIndex: indexSource(nodes),
      messageBodies: new Map(),
    };
    applicationState.identify(rev, layerId);
    if (!applicationState.peek().authoritative) applicationState.captureDocument(doc);
    return doc;
  };

  stage(html, initialRevision);

  const push = (command) => {
    const id = command.id ?? `e-${++commandSeq}`;
    const stamped = { id, ...command };
    commands.push(stamped);
    return stamped;
  };

  return {
    get nodes() {
      return nodes;
    },
    get doc() {
      return doc;
    },
    get commands() {
      return commands;
    },
    stage,
    preparedMessage(messageId) {
      return preparedByMessage.get(messageId) ?? null;
    },
    comment(text, extra = {}) {
      return push({
        kind: "comment",
        author: "user",
        revision: currentRevision,
        text,
        ...extra,
      });
    },
    reply(parent, text, extra = {}) {
      return push({
        kind: "reply",
        author: "agent",
        agent: "Claude",
        parent,
        revision: currentRevision,
        text,
        ...extra,
      });
    },
    resolve(thread, extra = {}) {
      return push({ kind: "resolve", author: "user", thread, ...extra });
    },
    action(widget, verb, detail = {}, extra = {}) {
      return push({
        kind: "action",
        author: "user",
        revision: currentRevision,
        widget,
        verb,
        detail,
        ...extra,
      });
    },
    report(widget, verb, detail = {}, extra = {}) {
      return push({
        kind: "report",
        author: "agent",
        revision: currentRevision,
        widget,
        verb,
        detail,
        ...extra,
      });
    },
    withdraw(undoes, extra = {}) {
      return push({ kind: "undo", author: "user", undoes, ...extra });
    },
    /** Fold all staged revisions and commands through the live server `foldPage` and
     *  adopt the resulting `ServedReading` into `applicationState`. */
    adopt() {
      const folded = foldPage(documents, commands, { registry });
      if (Result.isFailure(folded)) {
        const { error, commandIndex, commandKind } = folded.failure;
        throw new Error(
          `foldPage refused command ${commandIndex} (${commandKind}): ${error.findings?.[0]?.text ?? error.message}`,
        );
      }
      const prior = applicationState.peek().authoritative;
      const baseTaken = Math.max(prior?.taken ?? 0, globalTaken) + 1;
      globalTaken = baseTaken;
      const rawReading = folded.success.reading;
      const rawThrough = rawReading.browser.basis.through_seq;
      const throughSeq = Math.max(
        prior?.browser.basis.through_seq ?? 0,
        globalSeq,
        rawThrough,
      );
      globalSeq = throughSeq;
      const views = Object.fromEntries(
        Object.entries(rawReading.browser.views).map(([k, v]) => [
          k,
          { ...v, basis: { ...v.basis, through_seq: throughSeq } },
        ]),
      );
      const reading = {
        ...rawReading,
        taken: baseTaken,
        reading: `${layerId}-${baseTaken}`,
        browser: {
          ...rawReading.browser,
          basis: { ...rawReading.browser.basis, through_seq: throughSeq },
          views,
        },
      };
      // Stage browser-side authored states, descriptors, and source indexes for any
      // server-folded HTML messages in threads.
      const view = reading.browser.views[String(currentRevision)];
      const authored = new Map(doc.authored);
      const descriptors = new Map(doc.descriptors);
      const messageBodies = new Map();
      const messageIndexes = [];
      preparedByMessage = new Map();
      for (const thread of view?.thread?.threads ?? []) {
        for (const message of thread.msgs ?? []) {
          if (!message.html) continue;
          const prepared = prepareAuthoredMessage(message, thread.id);
          preparedByMessage.set(message.id, prepared);
          let bodies = messageBodies.get(thread.id);
          if (!bodies) {
            bodies = new Map();
            messageBodies.set(thread.id, bodies);
          }
          bodies.set(message.id, {
            ...prepared.body,
            version: message.content_version,
          });
          for (const [k, v] of prepared.authored) authored.set(k, v);
          for (const [k, v] of prepared.descriptors) descriptors.set(k, v);
          messageIndexes.push([prepared.scope, indexSource(prepared.sourceNodes)]);
        }
      }
      doc = { ...doc, authored, descriptors, messageBodies };
      if (messageIndexes.length) setMessageIndexes(messageIndexes);
      const ok = applicationState.adopt(reading, doc);
      if (!ok) throw new Error(`served-projection adopt rejected ${reading.reading}`);
      return reading;
    },
  };
}
