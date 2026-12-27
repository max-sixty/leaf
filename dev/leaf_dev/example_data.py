"""Read the authored pages and their companions."""

import json
import re
import subprocess
from pathlib import Path
from typing import NamedTuple

from jsonschema import Draft202012Validator

from leaf_dev import ROOT
from leaf_dev.leaf_assets import assets_checkout, pinned_assets, pinned_copy

# Captures are live authored inputs: an intermediate JSON save must fail through
# the preview's refusal path, rather than a missing key stopping its watcher.
_DATA_COMPANION = Draft202012Validator(
    {
        "type": "object",
        "properties": {
            "$captures": {
                "type": "object",
                "additionalProperties": {
                    "type": "object",
                    "properties": {
                        "file": {"type": "string"},
                        "asset": {"type": "string"},
                        "lines": {"type": "string"},
                        "format": {"type": "string"},
                    },
                    "anyOf": [{"required": ["file"]}, {"required": ["asset"]}],
                },
            },
        },
    }
)


# Where authored pages live in a checkout: the worked examples and the developer
# galleries, which the public site publishes, and the full-page regression fixtures.
# A command line or a test names a page by its file's stem.
WORKED_EXAMPLES = Path("examples")
DEVELOPER_GALLERIES = WORKED_EXAMPLES / "developer"
SOURCE_DIRS = (WORKED_EXAMPLES, DEVELOPER_GALLERIES, Path("tests/fixtures/pages"))

# `leaf-dev generate corpus` composes every authored page into this ignored path among the
# worked examples, so it is a source a name picks but never an authored page.
CORPUS = WORKED_EXAMPLES / "corpus.html"


def authored_sources(
    root: Path = ROOT, directories: tuple[Path, ...] = SOURCE_DIRS
) -> list[Path]:
    """Every authored page in `directories`, by directory and then name."""
    return [
        path
        for directory in directories
        for path in sorted((root / directory).glob("*.html"))
        if path != root / CORPUS
    ]


def named_source(name: str, *, root: Path = ROOT) -> Path:
    """The one source a name picks out of the authored pages and the corpus; a
    ValueError says why a name picks none, or several. The corpus is generated on
    demand via `dev/leaf-dev generate corpus`."""
    name = name.removesuffix(".html")
    sources = [root / CORPUS, *authored_sources(root, SOURCE_DIRS)]
    found = [path for path in sources if path.stem == name]
    if len(found) > 1:
        raise ValueError(f"{name} names more than one source: {found}")
    if not found:
        names = sorted({path.stem for path in sources})
        raise ValueError(f"no source named {name}; available: {', '.join(names)}")
    if found[0] == root / CORPUS:
        if root.resolve() != ROOT.resolve():
            raise ValueError(
                f"corpus generation is only supported for {ROOT}, not {root}"
            )
        result = subprocess.run(
            [str(ROOT / "dev" / "leaf-dev"), "generate", "corpus"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode != 0:
            detail = (result.stderr or result.stdout).strip()
            raise RuntimeError(f"dev/leaf-dev generate corpus failed: {detail}")
        return root / CORPUS
    return found[0]


# An authored source's companions, named beside it whether or not it has each
# (examples/AGENTS.md): its seeded history, its data values, its page-owned files, and
# the files it binds for editing with the map naming each one's binding.
def seed_log(source: Path) -> Path:
    return source.with_suffix(".jsonl")


def data_file(source: Path) -> Path:
    return source.with_suffix(".data.json")


def page_files(source: Path) -> Path:
    return source.with_suffix(".page")


def page_file_trees(source: Path, assets: Path | None = None) -> list[Path]:
    """The directories a source's page-owned files come from, in the order a builder
    copies them: its `.page/` in the pinned assets, or in a build's draft `assets`,
    which holds what the tree can't, such as a typeface, then the one beside it."""
    companion = page_files(source)
    checkout = assets_checkout(companion)
    stored = checkout and (
        (assets or pinned_assets(checkout)) / companion.relative_to(checkout)
    )
    return [tree for tree in (stored, companion) if tree is not None and tree.is_dir()]


def bound_files(source: Path) -> Path:
    return source.with_suffix(".files")


def bindings_file(source: Path) -> Path:
    return source.with_suffix(".files.json")


class FileCompanions(NamedTuple):
    page: Path
    editable: Path
    bindings: Path


def file_companions(source: Path) -> FileCompanions:
    """A source's page modules, editable files and binding map, whether present or not."""
    return FileCompanions(
        page_files(source), bound_files(source), bindings_file(source)
    )


def file_bindings(source: Path) -> dict[str, str]:
    """Each binding the example's editors name, by its file's path under the
    `.files/` companion, from the `.files.json` beside it; nothing without one."""
    _, files, companion = file_companions(source)
    if not companion.exists():
        return {}
    bindings = json.loads(companion.read_text(encoding="utf-8"))
    for binding, path in bindings.items():
        if not (files / path).is_file():
            raise ValueError(f"{companion}: {binding} names {path}, not in {files}")
    return bindings


# A prior version ships under the source directory's versions/, so a builder's
# top-level `*.html` glob never reads one as a page of its own.
PRIOR_VERSION = re.compile(r"\.v([1-9][0-9]*)$")


def prior_version_files(source: Path) -> list[Path]:
    """The files under `versions/` named as one source's earlier versions, unchecked."""
    return list((source.parent / "versions").glob(f"{source.stem}.v*.html"))


def example_versions(source: Path) -> list[Path]:
    """Every authored version of one example, oldest first.

    The example's own file is its current version, and for most examples that is the
    whole list. One that was revised ships each earlier version as
    the source directory's `versions/<stem>.vN.html`; every builder stamps this list in
    order, so the page a user opens carries the version picker, the changes-since
    marks, and a thread opened against the document before the revision.
    """

    def number(path: Path) -> int:
        matched = PRIOR_VERSION.search(path.stem)
        assert matched is not None
        return int(matched.group(1))

    priors = sorted(prior_version_files(source), key=number)
    # The published number is the position in this list, so a gap in the file names
    # would renumber every later version without a word; refuse it instead.
    numbers = [number(path) for path in priors]
    if numbers != list(range(1, len(numbers) + 1)):
        raise ValueError(
            f"{source.name}: prior versions must run v1 to v{len(numbers)} without "
            f"a gap, found {numbers}"
        )
    return [*priors, source]


def patch_manifest(
    patch: str, *, runtime: Path = ROOT, env: dict[str, str] | None = None
) -> dict:
    """The `diff` package's producer script's manifest for one patch.

    The selected runtime's package runner owns the script and its declared
    dependencies, so a comparison cannot mix one arm's producer with another's
    environment or data contract. An older arm ships the script in Python, so its name
    comes from the arm. `env` carries the consumer's package lookup state. A failed run
    raises with the script's stderr.
    """
    (script,) = (runtime / "packages/diff/scripts").glob("patch_manifest.*")
    produced = subprocess.run(
        [str(runtime / "bin/leaf"), "package", "run", "diff", script.name],
        env=env,
        input=patch.encode("utf-8"),
        capture_output=True,
        check=False,
    )
    if produced.returncode != 0:
        raise ValueError(produced.stderr.decode("utf-8").strip())
    return json.loads(produced.stdout)


def captured_value(
    file: Path, spec: dict, *, runtime: Path = ROOT, env: dict[str, str] | None = None
):
    """One `$captures` entry's value: the file's text, an inclusive `lines` range of
    it, for `"format": "json"` the JSON value it holds, or, for
    `"format": "unified-diff"`, the whole patch's file manifest. A patch is captured
    whole, so a `lines` range beside that format is refused."""
    text = file.read_text(encoding="utf-8")
    if spec.get("format") == "json":
        return json.loads(text)
    if spec.get("format") == "unified-diff":
        if "lines" in spec:
            raise ValueError(
                f"{file}: a unified-diff capture takes the whole patch, not lines "
                f"{spec['lines']}"
            )
        return patch_manifest(text, runtime=runtime, env=env)
    if (lines := spec.get("lines")) is None:
        return text
    start, end = (int(bound) for bound in lines.split(":"))
    selected = text.splitlines(keepends=True)[start - 1 : end]
    if len(selected) != end - start + 1:
        raise ValueError(f"{file}: lines {lines} run past the file's end")
    return "".join(selected)


def data_companion(source: Path) -> dict:
    """The example's `.data.json` companion, or nothing when it has none."""
    companion = data_file(source)
    if not companion.exists():
        return {}
    document = json.loads(companion.read_text(encoding="utf-8"))
    if error := next(iter(_DATA_COMPANION.iter_errors(document)), None):
        raise ValueError(f"{companion}: {error.json_path}: {error.message}")
    return document


def capture_file(source: Path, spec: dict) -> Path:
    """Where one `$captures` entry's bytes are. `file` names a tracked file beside the
    source; `asset` names one the same way whose bytes are pinned in leaf-assets
    (`leaf_dev.leaf_assets`), for data too large for the tree, such as an imported
    Playwright trace."""
    if "asset" in spec:
        path = pinned_copy(source.parent / spec["asset"])
        assert path is not None
        return path
    return source.parent / spec["file"]


def data_operations(
    source: Path, *, runtime: Path = ROOT, env: dict[str, str] | None = None
) -> list[dict]:
    """Every source value an example sets, with captures distinguished from seeds.

    A capture remains authored input whose file a preview follows. A written
    value initializes the page once, after which the page owns its current data.
    """
    document = data_companion(source)
    captures = [
        {
            "kind": "capture",
            "source": name,
            "value": captured_value(
                capture_file(source, spec), spec, runtime=runtime, env=env
            ),
        }
        for name, spec in document.pop("$captures", {}).items()
    ]
    return [
        *captures,
        *(
            {"kind": "seed", "source": name, "value": value}
            for name, value in document.items()
        ),
    ]
