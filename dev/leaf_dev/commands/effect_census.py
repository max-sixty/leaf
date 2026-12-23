"""Count remaining imperative bridges and Effect UI anti-idioms in browser runtime and
widget TypeScript (`notes/effect-ui-transition.md`), and refuse growth past the base
revision.

Each entry identifies a class, module path, and top-level declaration with its site
count across `browser/**/*.ts` and `packages/*/widgets/**/*.ts`.

Imperative bridges:

- `chrome-root`: `mountChrome(...)`, a separate Effect UI root mounted by an imperative
  owner.
- `stage`: a claim on the page's presentation (`attachApplicationPresentation`).
- `bus`: an internal `Event` or `CustomEvent` under an `lf-` name outside `OPEN_EVENTS`.
- `hand-runtime`: an Effect launched imperatively via `Effect.run*`,
  `Scope.makeUnsafe`, or `ManagedRuntime`.
- `atom-pump`: `subscribe` on an imperative atom registry or `applicationState`
  selection outside an Effect owner (`Html.component`, `Component.*`, `Mount.*`,
  `Command.*`, `Subscription.*`, `Layer.*`, `*.toLayer`). A registry yielded from
  `AtomRegistry.AtomRegistry` inside an `Effect` is excluded.
- `atom-read`: `readAtom`, `.get` on an imperative atom registry, a `.peek()` call
  (which in the runtime reads a state's value from the registry: a `createStateAtom` or
  `stateOf` handle, a `StateReading`, the application's state, or a store over an atom),
  or a reference to a name bound to such a `peek` itself (`readApplication`), anywhere
  outside `Mount.make`. A registry yielded from `AtomRegistry.AtomRegistry` inside an
  `Effect` is excluded.
- `service-lookup`: `getService(...)` (or another value reference to `getService`,
  including import aliases) outside `browser/runtime/base/document-context.ts`, fetching
  a service from the document's imperative context instead of yielding it in Effect.
- `draw-wait`: a wait or hold around a draw or presentation pass (`afterDraw`,
  `.committed()`, `when*Presented`, `holdFocus`, `keepAcross`, `holdRendering`,
  `askWidget(..., null)`).

Effect UI anti-idioms:

- `ref-escape`: `strictRef`, `elementRef`, or `callbackRef`, smuggling live DOM handles
  or callbacks through Schema-checked component/Mount data.
- `headless-mount`: `Mount.make` or `Mount.makeStream` whose callback ignores the
  element it stands on (a lifecycle parked on an unrelated sibling node instead of a
  `Layer.effect` host service).
- `module-state`: a top-level `let` declarator at module scope (or directly inside a
  classic script's top-level IIFE), counting each declarator in `let a, b` separately.
  `const` declarations and function- or block-local `let` declarations are ignored.

`effect_census.mjs` scans the TypeScript AST using the repository's Babel TypeScript
parser and ESLint scope analysis. Without `--check`, the command prints the current
table; `--check` compares each class's total against `EFFECT_CENSUS_BASE` on the fly
(and prints any added declarations offset by removals), with no committed inventory file. CI sets it to the pull request's base commit; by
default it is the merge base (`leaf_dev.arms.merge_base`), so a local check covers every
commit on the branch rather than only uncommitted changes.
"""

import json
import os
import subprocess
import tempfile
from collections import Counter
from pathlib import Path

import click

from leaf_dev import ROOT
from leaf_dev.arms import merge_base

HEADER = ("class", "file", "declaration", "sites")

Entry = tuple[str, str, str]


def census(root: Path) -> Counter[Entry]:
    """Count bridge and anti-idiom sites per `(class, file, declaration)` under `root`."""
    result = subprocess.run(
        ["node", str(Path(__file__).with_suffix(".mjs")), str(root)],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        raise click.ClickException(result.stderr.strip() or "effect_census.mjs failed")
    return Counter(
        (site["kind"], site["file"], site["declaration"])
        for site in json.loads(result.stdout)
    )


def render(entries: Counter[Entry]) -> str:
    """Format counts as a sorted TSV table."""
    rows = [(*entry, str(n)) for entry, n in sorted(entries.items())]
    return "".join("\t".join(row) + "\n" for row in [HEADER, *rows])


def census_at(revision: str) -> Counter[Entry]:
    """Scan TypeScript modules at `revision` using the current tree's scanner."""
    archive = subprocess.run(
        ["git", "-C", str(ROOT), "archive", revision, "--", "*.ts"],
        capture_output=True,
    )
    if archive.returncode:
        raise click.ClickException(
            f"No modules at EFFECT_CENSUS_BASE {revision}: {archive.stderr.decode()}"
        )
    with tempfile.TemporaryDirectory() as tree:
        subprocess.run(["tar", "-x", "-C", tree], input=archive.stdout, check=True)
        return census(Path(tree))


def additions(baseline: Counter[Entry], current: Counter[Entry]) -> str:
    """Return formatted lines for every declaration whose site count increased."""
    return "".join(
        f"  {kind}\t{file}\t{declaration}\t+{count - baseline[kind, file, declaration]}\n"
        for (kind, file, declaration), count in sorted(current.items())
        if count > baseline[kind, file, declaration]
    )


def growth(baseline: Counter[Entry], current: Counter[Entry]) -> str:
    """Return formatted growth lines for every tracked class whose total increased."""
    classes: Counter[str] = Counter()
    for (kind, *_), n in current.items():
        classes[kind] += n
    for (kind, *_), n in baseline.items():
        classes[kind] -= n
    return "".join(
        f"  {kind}: {n} more site{'s' if n > 1 else ''}\n"
        + "".join(
            f"    {file}\t{declaration}\t+{current[kind, file, declaration] - baseline[kind, file, declaration]}\n"
            for (entry_kind, file, declaration) in sorted(current)
            if entry_kind == kind
            and current[kind, file, declaration] > baseline[kind, file, declaration]
        )
        for kind, n in sorted(classes.items())
        if n > 0
    )


@click.command()
@click.option(
    "--check",
    is_flag=True,
    help="Refuse a change that adds bridge or anti-idiom sites past EFFECT_CENSUS_BASE.",
)
def effect_census(check: bool) -> None:
    """Print remaining imperative bridges and anti-idioms, or refuse growth past base."""
    current = census(ROOT)
    if not check:
        click.echo(render(current), nl=False)
        return
    baseline = census_at(os.environ.get("EFFECT_CENSUS_BASE") or merge_base())
    grown = growth(baseline, current)
    if grown:
        raise click.ClickException(
            "Imperative bridges and Effect UI anti-idioms cannot grow, and this "
            "change adds:\n\n"
            + grown
            + "\nFix an unported surface in its existing owner without adding a new "
            "bridge, or place the work in an Effect UI view or a `Layer.effect` host "
            'service (`browser/AGENTS.md`, "Renderers").'
        )
    added = additions(baseline, current)
    if added:
        click.echo(
            "Added declarations (offset by removals in the same class):\n" + added,
            nl=False,
        )
