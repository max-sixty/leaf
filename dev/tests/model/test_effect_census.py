"""The census of the runtime's old architecture refuses growth in an enforced class,
against the committed census or a base revision's, reports growth in a reviewed one, and
records a retired or moved entry only once rewritten."""

import subprocess

from click.testing import CliRunner

from leaf_dev.commands import effect_census

OWNER = """\
import { Mount } from "/vendor/effect-ui.js";
import { readAtom as current } from "../base/state-atom.js";
export function createOwner(registry, atom) {
  registry.subscribe(atom, () => current(atom));
}
const follow = (registry, atom) => registry.subscribe(atom, () => {});
export const Follow = Mount.make("Follow", {}, follow);
"""
MORE = "export function pumpMore(registry, atom) {\n  registry.subscribe(atom, () => {});\n}\n"
LISTENERS = """\
const heard = new Set<() => void>();
export const hear = (listener: () => void) => {
  heard.add(listener);
  return () => heard.delete(listener);
};
export const tell = () => heard.forEach((listener) => listener());
"""


def run(option):
    return CliRunner().invoke(effect_census.effect_census, [option])


def runtime(root, monkeypatch):
    monkeypatch.setattr(effect_census, "ROOT", root)
    module = root / "browser/runtime/owner.ts"
    module.parent.mkdir(parents=True)
    (root / "notes").mkdir()
    module.write_text(OWNER)
    return module


def test_the_census_refuses_additions_and_records_retirements(tmp_path, monkeypatch):
    module = runtime(tmp_path, monkeypatch)
    assert run("--write").exit_code == 0
    # A subscription a Mount runs, inline or through a function it refers to, has the
    # Mount's lifetime, so it isn't one; a read under an import's alias is.
    assert (tmp_path / effect_census.INVENTORY).read_text().splitlines()[1:] == [
        "atom-pump\tbrowser/runtime/owner.ts\tcreateOwner\t1",
        "atom-read\tbrowser/runtime/owner.ts\tcreateOwner\t1",
    ]
    assert run("--check").exit_code == 0

    module.write_text(OWNER + MORE)
    for option in ("--check", "--write"):
        added = run(option)
        assert added.exit_code == 1
        assert "browser/runtime/owner.ts\tpumpMore\t+1" in added.output

    # Renaming the owner moves its entry, which the rewritten census records.
    module.write_text(OWNER.replace("createOwner", "makeOwner"))
    moved = run("--check")
    assert moved.exit_code == 1
    assert "effect-census --write" in moved.output
    assert run("--write").exit_code == 0
    assert run("--check").exit_code == 0

    # A reviewed class's growth is reported, not refused.
    module.write_text(OWNER.replace("createOwner", "makeOwner") + LISTENERS)
    heard = run("--write")
    assert heard.exit_code == 0
    assert "Check by review" in heard.output
    assert "browser/runtime/owner.ts\theard\t+1" in heard.output


def test_a_base_revision_refuses_an_addition_the_committed_census_admits(
    tmp_path, monkeypatch
):
    module = runtime(tmp_path, monkeypatch)
    assert run("--write").exit_code == 0

    def git(*arguments):
        subprocess.run(
            ["git", "-C", tmp_path, *arguments], check=True, capture_output=True
        )

    git("init", "-q")
    git("add", ".")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    monkeypatch.setenv("EFFECT_CENSUS_BASE", "HEAD")

    module.write_text(OWNER + MORE)
    inventory = tmp_path / effect_census.INVENTORY
    inventory.write_text(effect_census.render(effect_census.census(tmp_path)))
    added = run("--check")
    assert added.exit_code == 1
    assert "pumpMore\t+1" in added.output
