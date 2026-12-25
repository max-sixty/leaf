"""The Effect UI ratchet counts remaining imperative bridges and anti-idioms and refuses
a total past the base revision's without requiring a committed inventory file."""

import subprocess

from click.testing import CliRunner

from leaf_dev.commands import effect_census

OWNER = """\
import { AtomRegistry, Effect, Layer, Mount } from "/vendor/effect-ui.js";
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
"""
MORE = (
    "export function pumpMore(atom) {\n"
    "  documentRuntime.registry.subscribe(atom, () => {});\n}\n"
)
PUMP = "  documentRuntime.registry.subscribe(atom, () => current(atom));\n"
VARIABLE = "let seen = 0;\nexport const seenNow = () => seen;\n"


def run(*args: str):
    return CliRunner().invoke(effect_census.effect_census, list(args))


def runtime(root, monkeypatch):
    """A minimal runtime committed as the base the census compares against."""
    monkeypatch.setattr(effect_census, "ROOT", root)
    monkeypatch.setenv("EFFECT_CENSUS_BASE", "HEAD")
    module = root / "browser/runtime/owner.ts"
    module.parent.mkdir(parents=True)
    module.write_text(OWNER)
    for arguments in (
        ("init", "-q"),
        ("add", "."),
        ("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"),
    ):
        subprocess.run(["git", "-C", root, *arguments], check=True, capture_output=True)
    return module


def test_census_ratchet_refuses_growth_and_allows_moves(tmp_path, monkeypatch):
    module = runtime(tmp_path, monkeypatch)
    # Subscriptions and reads inside a Mount, Layer, or named Effect yielding
    # `AtomRegistry.AtomRegistry` belong to that Effect owner and are not counted;
    # imperative helpers outside them are counted, including aliased imports, while
    # plain Maps and platform events are ignored.
    printed = run()
    assert printed.exit_code == 0
    assert printed.output.splitlines() == [
        "class\tfile\tdeclaration\tsites",
        "atom-pump\tbrowser/runtime/owner.ts\tcreateOwner\t1",
        "atom-pump\tbrowser/runtime/owner.ts\tshared\t1",
        "atom-read\tbrowser/runtime/owner.ts\tcreateOwner\t1",
    ]
    assert run("--check").exit_code == 0

    # Adding a new bridge site fails `--check` with the offending declaration.
    module.write_text(OWNER + MORE)
    added = run("--check")
    assert added.exit_code == 1
    assert "browser/runtime/owner.ts\tpumpMore\t+1" in added.output

    # Renaming or moving an entry passes while listing the added declaration for review.
    module.write_text(OWNER.replace("createOwner", "makeOwner"))
    moved = run("--check")
    assert moved.exit_code == 0
    assert moved.output.splitlines() == [
        "Total: +0",
        "  atom-pump: +0",
        "    browser/runtime/owner.ts\tmakeOwner\t+1",
        "  atom-read: +0",
        "    browser/runtime/owner.ts\tmakeOwner\t+1",
    ]

    # One class may grow where the others fall by as much, and no further.
    traded = OWNER.replace(PUMP, "") + VARIABLE
    module.write_text(traded)
    even = run("--check")
    assert even.exit_code == 0
    assert even.output.splitlines() == [
        "Total: +0",
        "  atom-pump: -1",
        "  atom-read: -1",
        "  module-read: +1",
        "    browser/runtime/owner.ts\tseenNow\t+1",
        "  module-state: +1",
        "    browser/runtime/owner.ts\tseen\t+1",
    ]
    module.write_text(traded + "export const seenAgain = () => seen;\n")
    assert run("--check").exit_code == 1


ENTRY = """\
import { readAtom } from "./runtime/base/state-atom.js";
import { focused } from "./runtime/dom/focus.js";
export const boot = (app) => {
  app.mountChrome();
  return focused(readAtom);
};
"""
BRIDGES = """\
import { Effect, Mount } from "/vendor/effect-ui.js";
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
"""
BOOT = """\
(function start() {
  const fault = () => {
    window.dispatchEvent(new CustomEvent("lf-startup-fault"));
    window.dispatchEvent(new CustomEvent("lf-error"));
  };
  const stored = () => document.dispatchEvent(new CustomEvent("lf-saved"));
  return [fault, stored];
})();
"""
WIDGET = """\
import { Html, Mount } from "/vendor/effect-ui.js";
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
"""


def test_census_counts_bridges_and_anti_idioms_only(tmp_path):
    for module, source in {
        "browser/leaf.ts": ENTRY,
        "browser/runtime/bridges.ts": BRIDGES,
        "browser/runtime/boot.ts": BOOT,
        "packages/rows/widgets/lf-rows.ts": WIDGET,
    }.items():
        (tmp_path / module).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / module).write_text(source)
    # Counts imperative bridges and Effect UI anti-idioms across browser/ and
    # packages/*/widgets/, including `peek()` among atom reads, module-level `let`
    # state and its reads. DOM reads/writes, function-local `let`, stateful Mounts that use their
    # element, `invalidation()` calls, `app.mountChrome()` method calls, open events
    # (`lf-startup-fault`, `lf-error`), shadowed parameters, and `typeof` queries are
    # ignored.
    bridges = "browser/runtime/bridges.ts"
    assert effect_census.census(tmp_path) == {
        ("atom-read", "browser/leaf.ts", "boot"): 1,
        ("atom-read", bridges, "placed"): 1,
        ("atom-read", bridges, "shown"): 1,
        ("atom-read", bridges, "peeked"): 1,
        ("atom-read", bridges, "peekedByName"): 1,
        ("atom-pump", bridges, "handed"): 1,
        ("chrome-root", bridges, "mounted"): 1,
        ("stage", bridges, "staged"): 1,
        ("draw-wait", bridges, "waited"): 1,
        ("draw-wait", bridges, "waitedWhole"): 1,
        ("hand-runtime", bridges, "launched"): 1,
        ("headless-mount", bridges, "Parked"): 1,
        ("headless-mount", bridges, "NoParam"): 1,
        ("module-state", "packages/rows/widgets/lf-rows.ts", "made"): 1,
        ("module-read", "packages/rows/widgets/lf-rows.ts", "Rows"): 1,
        ("ref-escape", bridges, "RefSchema"): 1,
        ("ref-escape", bridges, "FnSchema"): 1,
        ("bus", "browser/runtime/boot.ts", "stored"): 1,
    }


MODULE_STATE_AND_SERVICES = """\
import { AtomRegistry, Command, Effect, Layer, Mount } from "/vendor/effect-ui.js";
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
"""
IIFE_STATE = """\
(() => {
  let bootFlag = false;
  const fixed = new Map();
  const helper = () => {
    let bootFlag = true;
    return [bootFlag, fixed];
  };
  return [bootFlag, helper];
})();
"""


def test_census_tracks_module_state_service_lookup_and_effect_atom_reads(tmp_path):
    for module, source in {
        "browser/runtime/state_and_services.ts": MODULE_STATE_AND_SERVICES,
        "browser/runtime/iife_state.ts": IIFE_STATE,
    }.items():
        (tmp_path / module).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / module).write_text(source)
    mod = "browser/runtime/state_and_services.ts"
    assert effect_census.census(tmp_path) == {
        ("module-state", mod, "first"): 1,
        ("module-state", mod, "second"): 1,
        ("module-state", mod, "exported"): 1,
        ("module-state", "browser/runtime/iife_state.ts", "bootFlag"): 1,
        ("module-read", "browser/runtime/iife_state.ts", "<module>"): 1,
        ("service-lookup", mod, "directLookup"): 1,
        ("service-lookup", mod, "aliasedLookup"): 1,
        ("service-lookup", mod, "SyncCommand"): 1,
        ("atom-read", mod, "SyncCommand"): 3,
        ("atom-read", mod, "plainRegistryHelper"): 1,
        ("atom-read", mod, "ImperativeLayer"): 3,
        ("atom-read", mod, "StreamMount"): 1,
    }
