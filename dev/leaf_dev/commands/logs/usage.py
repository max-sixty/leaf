"""Count what the pages kept on this machine used: widgets, packages, commands and `leaf` commands.

    leaf-dev logs usage [--since ISO] [--json]

Regular maintenance asks who would notice a mechanism gone
(`.claude/skills/developing-leaf/references/removals.md`). This answers from the
record rather than from the tree: a
widget an example shows and no page ever held, a key nobody pressed in a month, a
`leaf` command no agent ran. It reads every non-preview page directory known to
the state home (`pages/` and `claims/`), so it counts the people and agents who
worked on this machine, and a feature they never needed here may still matter
elsewhere. Read a zero as a question to put to the maintainer, with what the
feature costs beside it.

- **Widgets**: each tag a bundled registry declares, with the pages whose current
  source holds it. A page that used a widget and later dropped it doesn't count.
- **Packages**: the packages each page's layer record selects, for the pages whose
  record this Leaf reads. A record at another shape, an older Leaf's or a newer
  one's, counts as none, where `page init` would refuse the newer one.
- **Commands**: each command a person ran, by key or by press, from the `command`
  observations a tab writes (`browser/runtime/transport/interaction-log.js`), with the tabs
  and pages it ran in. A tab whose browser calls itself headless is a check or a
  probe driving the page, not a person, and is left out. Only commands that ran are
  listed: the runtime registers them as each page's widgets load, so no file lists
  them all. A widget that registers a command per element, as `lf-options` does per
  option, shows as one row ending `-*`.
- **`leaf` commands**: each command the CLI declares, with the runs agents made
  against a page (`leaf.log.observation_log.record_command`). A command that names no
  page, such as `leaf wait` over a session's pages, records nothing.

`--since` bounds the observations and `leaf` commands by host time; widgets and
packages describe each page as it stands. Each table of runs names the first it counts,
since the two began on different days and a command may have run before either.
"""

import functools
import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path

import click

from leaf_dev import ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.docs import registries
from leaf_dev.page_io import (
    distinct_observations,
    is_element_name,
    is_preview,
    known_pages,
    layer_packages,
    observation_time,
    read_observations,
)


class _Tags(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.seen: Counter[str] = Counter()

    def handle_starttag(self, tag: str, attrs: list) -> None:
        self.seen[tag] += 1


def declared_widgets() -> dict[str, str]:
    """Each element a bundled registry declares, with the package that declares it.
    A registry also keys layer facts under `$` and idioms under a selector."""
    return {
        key: "kernel" if path.parent.name == "browser" else path.parent.name
        for path in registries()
        for key in json.loads(path.read_text())
        if is_element_name(key)
    }


def _help_subcommands(help_text: str) -> list[str]:
    names: list[str] = []
    in_section = False
    for line in help_text.splitlines():
        stripped = line.strip()
        if stripped == "Commands:":
            in_section = True
            continue
        if in_section:
            if not stripped:
                continue
            if not line.startswith("  "):
                break
            if match := re.match(r"^  ([a-z][a-z0-9-]*)(?:\s|$)", line):
                names.append(match.group(1))
    return names


@functools.cache
def declared_leaf_commands() -> list[str]:
    """Every command `bin/leaf` shows in its help, as an agent types it."""
    top = _help_subcommands(run_leaf(ROOT, None, "--help", check=True).stdout)
    names: list[str] = []
    for name in top:
        children = _help_subcommands(
            run_leaf(ROOT, None, name, "--help", check=True).stdout
        )
        names.extend(
            f"{name} {child}" for child in children
        ) if children else names.append(name)
    return sorted(names)


def families(ids: list[str]) -> dict[str, str]:
    """Each command id's row: its own, or `stem-*` where ten or more ids share the stem
    before the first hyphen of their last part, as ids minted per element do."""
    stems = {
        command: command[: command.index("-", command.rindex(".") + 1)]
        for command in ids
        if "." in command and "-" in command[command.rindex(".") :]
    }
    crowded = {stem for stem, n in Counter(stems.values()).items() if n >= 10}
    return {
        command: f"{stems[command]}-*" if stems.get(command) in crowded else command
        for command in ids
    }


def first_run(rows: list[dict]) -> str | None:
    """When the earliest of `rows` was recorded."""
    return min((row["ts"] for row in rows), key=observation_time, default=None)


def survey(pages: list[Path], since: datetime | None) -> dict:
    widgets = declared_widgets()
    held: dict[str, set[Path]] = defaultdict(set)
    uses: Counter[str] = Counter()
    selected: Counter[str] = Counter()
    layered = 0
    ran: dict[str, Counter[str]] = defaultdict(Counter)
    ran_on: dict[str, set[Path]] = defaultdict(set)
    cli_rows: list[dict] = []
    cli_pages: dict[str, set[Path]] = defaultdict(set)
    people = set()
    people_rows: list[dict] = []
    for page in pages:
        source = page / "index.html"
        if source.exists():
            tags = _Tags()
            tags.feed(source.read_text(errors="replace"))
            for tag, count in tags.seen.items():
                if tag in widgets:
                    held[tag].add(page)
                    uses[tag] += count
        if (packages := layer_packages(page)) is not None:
            layered += 1
            for package in packages:
                selected[Path(package).name] += 1
        rows = read_observations(
            page,
            since=since,
            types=("tab_start", "command", "leaf_command"),
        )
        headless = {
            row["tab"]
            for row in rows
            if row["type"] == "tab_start" and "Headless" in row.get("userAgent", "")
        }
        for row in rows:
            if row["type"] == "leaf_command" and row["source"] == "cli":
                cli_rows.append(row)
                cli_pages[row["command"]].add(page)
            elif row["type"] == "command" and row["tab"] not in headless:
                ran[row["id"]][row["tab"]] += 1
                ran_on[row["id"]].add(page)
                people.add(row["tab"])
                people_rows.append(row)
    cli_runs = Counter(row["command"] for row in distinct_observations(cli_rows))
    family = families(list(ran))
    grouped: dict[str, Counter[str]] = defaultdict(Counter)
    grouped_on: dict[str, set[Path]] = defaultdict(set)
    for command, tabs in ran.items():
        grouped[family[command]] += tabs
        grouped_on[family[command]] |= ran_on[command]
    ran, ran_on = grouped, grouped_on
    return {
        "pages": len(pages),
        "pages_with_layer_record": layered,
        "tabs": len(people),
        "widgets": [
            {
                "tag": tag,
                "package": package,
                "pages": len(held[tag]),
                "uses": uses[tag],
            }
            for tag, package in widgets.items()
        ],
        "packages": dict(selected),
        "commands_from": first_run(people_rows),
        "commands": [
            {
                "id": command,
                "runs": sum(tabs.values()),
                "tabs": len(tabs),
                "pages": len(ran_on[command]),
            }
            for command, tabs in ran.items()
        ],
        "leaf_commands_from": first_run(cli_rows),
        "leaf_commands": [
            {
                "command": command,
                "runs": cli_runs[command],
                "pages": len(cli_pages[command]),
            }
            for command in sorted(set(declared_leaf_commands()) | set(cli_runs))
        ],
    }


def _table(rows: list[tuple]) -> None:
    widths = [max(len(str(row[i])) for row in rows) for i in range(len(rows[0]))]
    for row in rows:
        click.echo(
            "  ".join(
                str(cell).rjust(width)
                if isinstance(cell, int)
                else str(cell).ljust(width)
                for cell, width in zip(row, widths, strict=True)
            ).rstrip()
        )


@click.command()
@click.option(
    "--since",
    help="Count observations and `leaf` commands from this timezone-qualified ISO time.",
)
@click.option("--json", "as_json", is_flag=True, help="Print the survey as JSON.")
def usage(since: str | None, as_json: bool) -> None:
    """Count what this machine's pages used: widgets, packages, commands, `leaf` commands."""
    pages = [page for page in known_pages() if not is_preview(page)]
    try:
        beginning = observation_time(since) if since else None
    except ValueError as error:
        raise click.ClickException(str(error)) from error
    result = survey(pages, beginning)
    if as_json:
        click.echo(json.dumps(result, indent=2))
        return
    click.echo(f"{result['pages']} pages, {result['tabs']} tabs that ran a command\n")
    click.echo("Widgets, by pages whose source holds them")
    _table(
        [("pages", "uses", "tag", "package")]
        + [
            (row["pages"], row["uses"], row["tag"], row["package"])
            for row in sorted(result["widgets"], key=lambda row: -row["pages"])
        ]
    )
    click.echo(
        f"\nPackages selected, of {result['pages_with_layer_record']} pages with a layer record"
    )
    _table(
        [("pages", "package")]
        + [(count, name) for name, count in Counter(result["packages"]).most_common()]
    )
    click.echo(f"\nCommands people ran, the first at {result['commands_from'] or '—'}")
    _table(
        [("runs", "tabs", "pages", "id")]
        + [
            (row["runs"], row["tabs"], row["pages"], row["id"])
            for row in sorted(result["commands"], key=lambda row: -row["runs"])
        ]
    )
    click.echo(
        "\n`leaf` commands agents ran against a page, the first at "
        f"{result['leaf_commands_from'] or '—'}"
    )
    _table(
        [("runs", "pages", "command")]
        + [
            (row["runs"], row["pages"], row["command"])
            for row in sorted(result["leaf_commands"], key=lambda row: -row["runs"])
        ]
    )
    click.echo(
        "A run that opens no page, such as `leaf package list`, `leaf page init` or a bare"
        " `leaf wait`, isn't recorded, so a low count may not mean little use."
    )
