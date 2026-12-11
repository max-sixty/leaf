"""The census of the runtime's old architecture refuses growth in an enforced class past
the base revision's runtime, reports growth in a reviewed one, and records a retired or
moved entry only once rewritten."""

import subprocess

from click.testing import CliRunner

from leaf_dev.commands import effect_census

OWNER = """\
import { Mount } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom as current } from "../base/state-atom.js";
export function createOwner(atom) {
  documentRuntime.registry.subscribe(atom, () => current(atom));
}
export const Follow = Mount.make("Follow", {}, () =>
  documentRuntime.registry.subscribe(1, () => {}),
);
const shared = (atom) => documentRuntime.registry.subscribe(atom, () => {});
export const Shared = Mount.make("Shared", {}, () => shared(1));
const cache = new Map();
export const cached = (key) => cache.get(key);
export const changed = (input) => input.dispatchEvent(new Event("change"));
"""
MORE = (
    "export function pumpMore(atom) {\n"
    "  documentRuntime.registry.subscribe(atom, () => {});\n}\n"
)
LISTENERS = """\
const heard = new Set<() => void>();
export const hear = (listener: () => void) => {
  heard.add(listener);
  return () => heard.delete(listener);
};
export const tell = () => heard.forEach((listener) => listener());
"""
BRIDGE = """\
import { getService as resolveService } from "./base/document-context.js";
export function bridgedRead(Svc) {
  return resolveService(Svc);
}
"""


def run(option):
    return CliRunner().invoke(effect_census.effect_census, [option])


def runtime(root, monkeypatch):
    """A runtime of one module, committed as the base the census compares with."""
    monkeypatch.setattr(effect_census, "ROOT", root)
    monkeypatch.delenv("EFFECT_CENSUS_BASE", raising=False)
    module = root / "browser/runtime/owner.ts"
    module.parent.mkdir(parents=True)
    (root / "notes").mkdir()
    module.write_text(OWNER)
    for arguments in (
        ("init", "-q"),
        ("add", "."),
        ("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"),
    ):
        subprocess.run(["git", "-C", root, *arguments], check=True, capture_output=True)
    return module


def test_the_census_refuses_additions_and_records_retirements(tmp_path, monkeypatch):
    module = runtime(tmp_path, monkeypatch)
    assert run("--write").exit_code == 0
    # A subscription inside a Mount's call has the Mount's lifetime, so it isn't one,
    # while a helper outside it is; a read under an import's alias is one, and a Map's
    # `get` and a platform event aren't.
    inventory = tmp_path / effect_census.INVENTORY
    assert inventory.read_text().splitlines()[1:] == [
        "atom-pump\tbrowser/runtime/owner.ts\tcreateOwner\t1",
        "atom-pump\tbrowser/runtime/owner.ts\tshared\t1",
        "atom-read\tbrowser/runtime/owner.ts\tcreateOwner\t1",
    ]
    assert run("--check").exit_code == 0

    # Growth past the base's runtime is refused, even once the census records it.
    module.write_text(OWNER + MORE)
    for option in ("--check", "--write"):
        added = run(option)
        assert added.exit_code == 1
        assert "browser/runtime/owner.ts\tpumpMore\t+1" in added.output
    inventory.write_text(effect_census.render(effect_census.census(tmp_path)))
    assert "pumpMore\t+1" in run("--check").output

    # Renaming the owner moves its entry, which the rewritten census records.
    module.write_text(OWNER.replace("createOwner", "makeOwner"))
    moved = run("--check")
    assert moved.exit_code == 1
    assert "effect-census --write" in moved.output
    assert run("--write").exit_code == 0
    assert run("--check").exit_code == 0

    # A reviewed class's growth is reported, not refused.
    module.write_text(OWNER.replace("createOwner", "makeOwner") + LISTENERS + BRIDGE)
    heard = run("--write")
    assert heard.exit_code == 0
    assert "Check by review" in heard.output
    assert "browser/runtime/owner.ts\theard\t+1" in heard.output
    assert "browser/runtime/owner.ts\tbridgedRead\t+1" in heard.output


WIDGET = """\
import { Html, Mount, Stream } from "/vendor/effect-ui.js";
import { declare } from "/runtime/effect-widget.js";
let made = 0;
const rows = new Map();
const names = new Set(["row"]);
const remember = (id) => rows.set(id, names.size);
const drawn = [];
const fragment = () => location.hash;
const reset = { keys: [] };
class Light {
  #on = false;
  constructor(node) {
    this.node = node;
  }
  toggle() {
    this.#on = !this.#on;
  }
}
export const placed = (location) => location.x;
export const Follow = Mount.makeStream("Follow", {}, (node, _args, changes) => {
  let seen = 0;
  const count = () => {
    let step = 0;
    step += 1;
    return step;
  };
  node.addEventListener("click", () => (seen += count()));
  node.setAttribute("aria-label", "Rows");
  declare(node, { lfParts: { read: () => [] } });
  node.lfPreview = () => null;
  node.dataset.lfMark = "";
  drawn.push(node);
  const light = new Light(node);
  node.addEventListener("keydown", () => light.toggle());
  return Stream.empty;
});
export const Rows = Html.component({ name: "Rows" }).make({
  init: () => ({ id: ++made, at: fragment() }),
  update: { Pressed: ($) => $.run(() => document.title) },
  view: (h, model) => {
    const rows = new Map();
    rows.set(model.id, 0);
    remember(model.id);
    return h.div
      .prop("lfPreview", () => null)
      .children(document.title, String(Array.append([], 1).length));
  },
});
export const labelOf = (node) => node.closest("[role=row]")?.getAttribute("aria-label");
export const folded = () => {
  const attrs = {};
  attrs.hidden = "until-found";
  return attrs;
};
export const hide = (button) => {
  const reset = button;
  reset.hidden = true;
};
"""
# A helper a widget module keeps in a folder of its own.
HELPER = """\
export let pending = 0;
export const label = (node) => node.getAttribute("aria-label");
"""


def test_the_census_reads_widget_modules_and_their_base(tmp_path, monkeypatch):
    runtime(tmp_path, monkeypatch)
    widget = tmp_path / "packages/rows/widgets/lf-rows.ts"
    widget.parent.mkdir(parents=True)
    widget.write_text(WIDGET)
    helper = widget.parent / "internal/queue.ts"
    helper.parent.mkdir()
    helper.write_text(HELPER)
    subprocess.run(["git", "-C", tmp_path, "add", "."], check=True)
    subprocess.run(
        ["git", "-C", tmp_path, "-c", "user.name=t", "-c", "user.email=t@t"]
        + ["commit", "-qm", "widget"],
        check=True,
    )
    # The base holds the widget modules too, so their sites are no growth. A capital
    # receiver such as Effect's `Array` is a module, a function's own `let` that only it
    # changes holds nothing between calls, a collection the module never changes is no
    # state, and an instance of a class that changes its fields is. A helper's reach for
    # `location` makes `init` impure though a parameter elsewhere is named `location`,
    # while a callback `update` makes for later and a view's own Map named as a module
    # Map don't; a field of a record is no element's, though a name bound to a record
    # elsewhere may be one.
    written = run("--write")
    assert written.exit_code == 0
    assert "Check by review" not in written.output
    inventory = (tmp_path / effect_census.INVENTORY).read_text().splitlines()
    assert [line for line in inventory if "packages/" in line] == [
        f"{kind}\tpackages/rows/widgets/{module}.ts\t{declaration}\t{sites}"
        for kind, module, declaration, sites in [
            ("dom-read", "internal/queue", "label", 1),
            ("dom-read", "lf-rows", "labelOf", 2),
            ("dom-write", "lf-rows", "Follow", 2),
            ("dom-write", "lf-rows", "hide", 1),
            ("element-channel", "lf-rows", "Follow", 2),
            ("element-channel", "lf-rows", "Rows", 1),
            ("impure-component", "lf-rows", "Rows", 4),
            ("module-state", "internal/queue", "pending", 1),
            ("module-state", "lf-rows", "drawn", 1),
            ("module-state", "lf-rows", "made", 1),
            ("module-state", "lf-rows", "rows", 1),
            ("stateful-mount", "lf-rows", "Follow", 2),
        ]
    ]
    widget.write_text(WIDGET + "let more = 0;\n")
    grown = run("--write")
    assert grown.exit_code == 0
    assert "packages/rows/widgets/lf-rows.ts\tmore\t+1" in grown.output
