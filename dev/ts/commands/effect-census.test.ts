/**
 * The Effect UI ratchet counts remaining imperative bridges and anti-idioms and refuses
 * a total past the base revision's without requiring a committed inventory file.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { census, checkEffectCensus } from "./effect-census.ts";

const tempDirs: Array<string> = [];
const makeTempDir = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "leaf-census-test-"));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const OWNER = `import { AtomRegistry, Effect, Layer, Mount } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom as current } from "../base/state-atom.js";
export function createOwner(atom) {
  documentRuntime.registry.subscribe(atom, () => current(atom));
}
export const Follow = Mount.make("Follow", {}, (el) =>
  documentRuntime.registry.subscribe(1, () => el.setAttribute("data-seen", "1")),
);
const makeHost = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  registry.subscribe(1, () => {});
  const value = registry.get(1);
  const localState = new Map();
  localState.set("v", value);
  return localState;
});
export const HostLayer = Layer.effect(HostTag, makeHost);
const shared = (atom) => documentRuntime.registry.subscribe(atom, () => {});
export const Shared = Mount.make("Shared", {}, (el) => {
  void el;
  return shared(1);
});
const cache = new Map();
export const cached = (key) => cache.get(key);
export const changed = (input) => input.dispatchEvent(new Event("change"));
`;
const MORE =
  "export function pumpMore(atom) {\n  documentRuntime.registry.subscribe(atom, () => {});\n}\n";
const PUMP = "  documentRuntime.registry.subscribe(atom, () => current(atom));\n";
const VARIABLE = "let seen = 0;\nexport const seenNow = () => seen;\n";

const runCheck = (root: string) =>
  Effect.runPromiseExit(
    checkEffectCensus(root, "HEAD").pipe(Effect.provide(BunServices.layer)),
  );

describe("effect-census", () => {
  it("refuses growth and allows moves and equal trades against base", async () => {
    const root = makeTempDir();
    const modulePath = path.join(root, "browser/runtime/owner.ts");
    mkdirSync(path.dirname(modulePath), { recursive: true });
    writeFileSync(modulePath, OWNER);
    for (const args of [
      ["init", "-q"],
      ["add", "."],
      ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"],
    ]) {
      execFileSync("git", ["-C", root, ...args]);
    }

    expect(Object.fromEntries(census(root))).toEqual({
      "atom-pump\tbrowser/runtime/owner.ts\tcreateOwner": 1,
      "atom-pump\tbrowser/runtime/owner.ts\tshared": 1,
      "atom-read\tbrowser/runtime/owner.ts\tcreateOwner": 1,
    });
    expect(Exit.isSuccess(await runCheck(root))).toBe(true);

    // Planting a new bridge site fails `--check` with the offending declaration.
    writeFileSync(modulePath, OWNER + MORE);
    const added = await runCheck(root);
    expect(Exit.isFailure(added)).toBe(true);
    if (Exit.isFailure(added)) {
      const error = Cause.squash(added.cause) as { readonly message?: string };
      expect(error.message).toContain("browser/runtime/owner.ts\tpumpMore\t+1");
    }

    // Renaming or moving an entry passes while listing the added declaration for review.
    writeFileSync(modulePath, OWNER.replace("createOwner", "makeOwner"));
    const moved = await runCheck(root);
    expect(Exit.isSuccess(moved) && moved.value.split("\n")).toEqual([
      "Total: +0",
      "  atom-pump: +0",
      "    browser/runtime/owner.ts\tmakeOwner\t+1",
      "  atom-read: +0",
      "    browser/runtime/owner.ts\tmakeOwner\t+1",
    ]);

    // One class may grow where the others fall by as much, and no further.
    const traded = OWNER.replace(PUMP, "") + VARIABLE;
    writeFileSync(modulePath, traded);
    const even = await runCheck(root);
    expect(Exit.isSuccess(even) && even.value.split("\n")).toEqual([
      "Total: +0",
      "  atom-pump: -1",
      "  atom-read: -1",
      "  module-read: +1",
      "    browser/runtime/owner.ts\tseenNow\t+1",
      "  module-state: +1",
      "    browser/runtime/owner.ts\tseen\t+1",
    ]);
    writeFileSync(modulePath, `${traded}export const seenAgain = () => seen;\n`);
    expect(Exit.isFailure(await runCheck(root))).toBe(true);
  });

  it("counts bridges and anti-idioms only", () => {
    const ENTRY = `import { readAtom } from "./runtime/base/state-atom.js";
import { focused } from "./runtime/dom/focus.js";
export const boot = (app) => {
  app.mountChrome();
  return focused(readAtom);
};
`;
    const BRIDGES = `import { Effect, Mount } from "/vendor/effect-ui.js";
import { documentRuntime } from "./base/effect-runtime.js";
import { createStateAtom, invalidation, readAtom } from "./base/state-atom.js";
import { mountChrome } from "./readings/effect-root.js";
import { afterDraw } from "./base/presentation.js";
import { askWidget } from "./readings/widget-reveals.js";
import { attachApplicationPresentation } from "./state/semantic-state.js";
import { elementRef, strictRef } from "./lib/effect-helpers.js";

export const placed = (node) => place(readAtom, node);
export const shown = (get = readAtom) => get(1);
export const Placed = Mount.make("Placed", {}, (node) => place(readAtom, node));
export const Parked = Mount.make("Parked", {}, (_ignored) => Effect.void);
export const NoParam = Mount.makeStream("NoParam", {}, () => Stream.empty);
export const parsed = (readAtom = JSON.parse) => readAtom("1");
type Read = typeof readAtom;
export const handed = (registry = documentRuntime.registry) => watch(registry.subscribe);
export const fromMap = (registry: Map<string, number>) => registry.get("x");
export const shadowed = (documentRuntime) => documentRuntime.registry.get("x");
export const mounted = (el) => mountChrome(el, {});
export const staged = () => attachApplicationPresentation("x");
export const waited = () => afterDraw();
export const waitedWhole = (widget) => askWidget(widget, null);
export const askedPart = (widget) => askWidget(widget, "part");
export const launched = () => Effect.runSync(Effect.void);
export const bump = invalidation();
const held = createStateAtom(0);
export const peeked = () => held.peek();
const heldNow = held.peek;
export const peekedByName = () => heldNow();
export const PeekedInMount = Mount.make("PeekedInMount", {}, (node) => held.peek() + node.childElementCount);
export const RefSchema = elementRef();
export const FnSchema = strictRef((v): v is () => void => typeof v === "function");
`;
    const BOOT = `(function start() {
  const fault = () => {
    window.dispatchEvent(new CustomEvent("lf-startup-fault"));
    window.dispatchEvent(new CustomEvent("lf-error"));
  };
  const stored = () => document.dispatchEvent(new CustomEvent("lf-saved"));
  return [fault, stored];
})();
`;
    const WIDGET = `import { Html, Mount } from "/vendor/effect-ui.js";
let made = 0;
export const Follow = Mount.make("Follow", {}, (box: HTMLElement) => {
  let seen = 0;
  box.setAttribute("aria-label", "Rows");
  box.addEventListener("click", () => {
    seen += 1;
    box.querySelector("button")?.setAttribute("aria-pressed", String(seen > 0));
  });
});
export const Rows = Html.component({ name: "Rows" }).make({
  init: () => ({ id: ++made }),
  view: (h, model) => h.div.children(String(model.id)),
});
`;
    const root = makeTempDir();
    for (const [rel, source] of Object.entries({
      "browser/leaf.ts": ENTRY,
      "browser/runtime/bridges.ts": BRIDGES,
      "browser/runtime/boot.ts": BOOT,
      "packages/rows/widgets/lf-rows.ts": WIDGET,
    })) {
      const target = path.join(root, rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, source);
    }

    const bridges = "browser/runtime/bridges.ts";
    expect(Object.fromEntries(census(root))).toEqual({
      "atom-read\tbrowser/leaf.ts\tboot": 1,
      [`atom-read\t${bridges}\tplaced`]: 1,
      [`atom-read\t${bridges}\tshown`]: 1,
      [`atom-read\t${bridges}\tpeeked`]: 1,
      [`atom-read\t${bridges}\tpeekedByName`]: 1,
      [`atom-pump\t${bridges}\thanded`]: 1,
      [`chrome-root\t${bridges}\tmounted`]: 1,
      [`stage\t${bridges}\tstaged`]: 1,
      [`draw-wait\t${bridges}\twaited`]: 1,
      [`draw-wait\t${bridges}\twaitedWhole`]: 1,
      [`hand-runtime\t${bridges}\tlaunched`]: 1,
      [`headless-mount\t${bridges}\tParked`]: 1,
      [`headless-mount\t${bridges}\tNoParam`]: 1,
      "module-state\tpackages/rows/widgets/lf-rows.ts\tmade": 1,
      "module-read\tpackages/rows/widgets/lf-rows.ts\tRows": 1,
      [`ref-escape\t${bridges}\tRefSchema`]: 1,
      [`ref-escape\t${bridges}\tFnSchema`]: 1,
      "bus\tbrowser/runtime/boot.ts\tstored": 1,
    });
  });

  it("tracks module state, service lookup, and effect atom reads", () => {
    const MODULE_STATE_AND_SERVICES = `import { AtomRegistry, Command, Effect, Layer, Mount } from "/vendor/effect-ui.js";
import { documentRuntime } from "./base/effect-runtime.js";
import { getService } from "./base/document-context.js";
import { getService as lookupService } from "./base/document-context.js";
import { createStateAtom, readAtom } from "./base/state-atom.js";

let first = 0, second = 1;
export let exported = false;
const constantMap = new Map();
const held = createStateAtom(0);
export const shadowedLet = () => {
  let first = 2;
  {
    let inner = 3;
    return first + inner;
  }
};

type GetSvc = typeof getService;
export const directLookup = () => getService(Notifications);
export const aliasedLookup = () => lookupService(Notifications);
export const shadowedParam = (getService = () => null) => getService(Notifications);
export const methodCall = (obj) => obj.getService(Notifications);

export const SyncCommand = Command.make("SyncCommand", {}, () =>
  Effect.sync(() => {
    getService(Notifications);
    return [readAtom(1), held.peek(), documentRuntime.registry.get(1)];
  }),
);
class EffectCommand extends Command.Service<EffectCommand>()("EffectCommand", {}) {}
export const EffectCommandLayer = EffectCommand.toLayer(
  Effect.gen(function* () {
    const registry: AtomRegistry.AtomRegistry = yield* AtomRegistry.AtomRegistry;
    const readWith = (reg: AtomRegistry.AtomRegistry) => reg.get(1);
    return () => Effect.sync(() => [registry.get(1), readWith(registry)]);
  }),
);
export const plainRegistryHelper = (registry: AtomRegistry.AtomRegistry) =>
  registry.get(1);
export const ImperativeLayer = Layer.effect(
  HostTag,
  Effect.gen(function* () {
    const registry: AtomRegistry.AtomRegistry = yield* AtomRegistry.AtomRegistry;
    const imperative: AtomRegistry.AtomRegistry = documentRuntime.registry;
    documentRuntime.registry.subscribe(1, () => {});
    return [registry.get(1), imperative.get(1), readAtom(1), held.peek()];
  }),
);
export const StreamMount = Mount.makeStream("StreamMount", {}, (el) => {
  void el;
  return readAtom(1);
});
export const SyncMount = Mount.make("SyncMount", {}, (el) => {
  void el;
  return [readAtom(1), held.peek(), documentRuntime.registry.get(1)];
});
`;
    const IIFE_STATE = `(() => {
  let bootFlag = false;
  const fixed = new Map();
  const helper = () => {
    let bootFlag = true;
    return [bootFlag, fixed];
  };
  return [bootFlag, helper];
})();
`;
    const root = makeTempDir();
    for (const [rel, source] of Object.entries({
      "browser/runtime/state_and_services.ts": MODULE_STATE_AND_SERVICES,
      "browser/runtime/iife_state.ts": IIFE_STATE,
    })) {
      const target = path.join(root, rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, source);
    }

    const mod = "browser/runtime/state_and_services.ts";
    expect(Object.fromEntries(census(root))).toEqual({
      [`module-state\t${mod}\tfirst`]: 1,
      [`module-state\t${mod}\tsecond`]: 1,
      [`module-state\t${mod}\texported`]: 1,
      "module-state\tbrowser/runtime/iife_state.ts\tbootFlag": 1,
      "module-read\tbrowser/runtime/iife_state.ts\t<module>": 1,
      [`service-lookup\t${mod}\tdirectLookup`]: 1,
      [`service-lookup\t${mod}\taliasedLookup`]: 1,
      [`service-lookup\t${mod}\tSyncCommand`]: 1,
      [`atom-read\t${mod}\tSyncCommand`]: 3,
      [`atom-read\t${mod}\tplainRegistryHelper`]: 1,
      [`atom-read\t${mod}\tImperativeLayer`]: 3,
      [`atom-read\t${mod}\tStreamMount`]: 1,
    });
  });
});
