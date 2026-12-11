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
