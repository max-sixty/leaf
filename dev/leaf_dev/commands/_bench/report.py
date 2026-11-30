"""Growth-exponent fitting, round interleaving, lowest-value aggregation, and table
formatting shared by browser and server reads, plus browser page reporting (`report`).
"""

import math
import statistics
from collections.abc import Container, Hashable, Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path

import click

from leaf_dev.arms import Arm
from leaf_dev.commands._bench.inputs import INPUTS
from leaf_dev.commands._bench.profile import (
    inclusive_ms,
    owners,
    show_marks,
    show_profile,
)

# The page size whose costs stand for the runtime's fixed work. Each exponent fits a
# reading's growth above it, so it is a small fraction of the sizes fitted.
BASE = 8
# An exponent above this is superlinear growth. It stands halfway between linear and
# quadratic: above BASE, linear growth fits about 1.07 over 64-256, and n log n 1.25.
SUPERLINEAR = 1.5
# An exponent above this, halfway between constant and linear, is growth, where a
# reading shouldn't grow with the page at all (`held`).
GROWING = 0.5
# How many of the largest sizes the exponent is fitted over.
FITTED = 3
# Where a reading grows by less than its floor above BASE, what little it grew is the
# host's noise, and its exponent leaves that size out. A floor is a share of the BASE
# page's load CPU from the same run. A slower machine slows that reading as much as
# every other, so it fits the same sizes to the same exponent. Where the BASE page
# loads in about 200 ms, the shares put a floor near 10 ms of CPU and near 50 ms of
# elapsed time. Sizes and counts no machine's speed changes have
# floors of their own.
FLOOR_SHARES = {"cpu": 0.05, "elapsed": 0.25}
COUNT_FLOORS = {"KB": 10, "requests": 1}
# A held reading's floor is this share of its own reading on the BASE page, as a server
# path's is its own (`server_floors`), and a held count's is at least one. A
# keystroke's CPU is a few ms, less than the load's share, so a floor from the load
# would hide its doubling, and a POST's 4 KB answer growing to 20 KB stays under the
# fixed 10 KB.
HELD_FLOOR_SHARE = 0.25
# Root `AGENTS.md`, "Responsiveness": a gesture shows the server's reading within this
# many ms on the largest page.
BUDGET_MS = 100
# A function must take this long at the largest size to be listed as growing.
GROWTH_FLOOR_MS = 20


@dataclass
class Record:
    """One round's readings of one page at one size from one arm, with the elements
    the loaded page held, the inputs it lacked, and the paint pass's windows and what
    the page started while left alone."""

    page: str
    size: int | None
    arm: str
    round: int
    engine: str
    elements: int = 0
    readings: dict[str, float] = field(default_factory=dict)
    missing: list[str] = field(default_factory=list)
    windows: list[dict] = field(default_factory=list)
    alone: dict = field(default_factory=dict)


def held(reading: str, readings: Container[str]) -> bool:
    """Whether `reading`, one of a page's `readings`, is one root `AGENTS.md`,
    "Responsiveness", holds to what its input changes and what the window shows, so
    that it doesn't grow with the page: the requests and bytes an input causes, and
    the main-thread CPU of one the browser answers alone. An input that posted events
    on the page, which its `event` reading shows, or an agent's write, brings the
    server's reading of the page, and applying that may grow as computing it may. A
    `whole` input's result is made of the page, so any of its readings may grow. A
    reading names its input first, as `click event KB` does, the size of the answer
    to the click's POST."""
    words = reading.split()
    name, measure = words[0], words[-1]
    each = INPUTS.get(name)
    if each is None or each.whole:
        return False
    if measure in COUNT_FLOORS:
        return True
    return measure == "cpu" and not each.agent and f"{name} event" not in readings


def limit(reading: str, readings: Container[str]) -> float:
    """The exponent above which `reading`, one of a page's `readings`, grows faster
    than root `AGENTS.md`, "Responsiveness", allows."""
    return GROWING if held(reading, readings) else SUPERLINEAR


def floor(reading: str, base: dict[str, float], readings: Container[str]) -> float:
    """`reading`'s noise floor (`exponent`), from `base`, the BASE page's readings of
    the same run: a share of its own for a held one, at least one of a count, a fixed
    floor for any other size or count, and a share of the load's CPU for a time.
    Without the load's CPU, a time has no floor, and so no exponent."""
    measure = reading.rsplit(" ", 1)[-1]
    if held(reading, readings):
        own = HELD_FLOOR_SHARE * base[reading]
        return max(own, 1) if measure in COUNT_FLOORS else own
    if measure in COUNT_FLOORS:
        return COUNT_FLOORS[measure]
    share = FLOOR_SHARES["cpu" if measure == "cpu" else "elapsed"]
    return share * base["load cpu"] if "load cpu" in base else math.inf


def exponent(
    sizes: list[int], costs: list[float], floor: float, fitted: int = FITTED
) -> float | None:
    """The least-squares slope of log growth on log size over the `fitted` largest
    sizes, where a cost's growth is what it adds to its cost at the first size,
    BASE. A size whose growth is under `floor` is left out, its growth the host's
    noise, and so is one that didn't grow, which a held reading's floor lets through
    where the input cost nothing on the BASE page. With fewer than all but one of the
    fitted sizes left, or fewer than two, there is no exponent: the two largest of
    four server sizes stand 1.56 apart, and a slope across them reads a loaded host's
    noise as growth."""
    fixed = costs[0]
    pairs = [
        (math.log(n), math.log(c - fixed))
        for n, c in list(zip(sizes, costs, strict=True))[-fitted:]
        if c - fixed >= floor and c > fixed
    ]
    if len(pairs) < max(2, fitted - 1):
        return None
    return statistics.linear_regression(*zip(*pairs, strict=True)).slope


def interleaved[K](rounds: int, keys: Sequence[K]) -> Iterator[tuple[int, K]]:
    """Each round's number and each of `keys` once in it, for `rounds` rounds, the
    keys in order and then reversed in alternate rounds. A burst of load on the host
    lands on one reading of each key rather than on every reading of one, and no
    key always follows the same one, whose leftovers it would meet."""
    for number in range(rounds):
        for key in keys[:: 1 if number % 2 == 0 else -1]:
            yield number, key


def lowest[K: Hashable](readings: Iterable[tuple[K, dict[str, float]]]):
    """Each key's lowest reading of each cost, from `readings`, the rounds' readings
    by key. A busy host adds time to a reading and never takes it away, so the lowest
    is the nearest the host lets a reading come to the work alone."""
    least: dict[K, dict[str, float]] = {}
    for key, taken in readings:
        kept = least.setdefault(key, {})
        for cost, value in taken.items():
            kept[cost] = min(kept.get(cost, math.inf), value)
    return least


def label(reading: str) -> str:
    return (
        reading
        if reading.endswith(("KB", "requests", "elements", "events"))
        else f"{reading} ms"
    )


def table(
    title: str,
    columns: list[tuple[str, dict[str, float]]],
    readings: Sequence[str],
    fits: Sequence[tuple[str, dict[str, float | None], Container[str]]],
) -> str:
    """Each of `readings` a line under its label, with its value in each of `columns`,
    then its exponent in each of `fits`, marked `!` above its `limit` among the
    readings that fit's arm read."""
    width = max((len(label(reading)) for reading in readings), default=0) + 1
    lines = [
        title,
        " " * width + "".join(f"{head:>11}" for head, *_ in [*columns, *fits]),
    ]
    for reading in readings:
        cells = [
            f"{values[reading]:>11.1f}" if reading in values else f"{'-':>11}"
            for _, values in columns
        ]
        for _, slopes, read in fits:
            slope = slopes.get(reading)
            mark = "!" if slope is not None and slope > limit(reading, read) else " "
            cells.append(f"{'-' if slope is None else f'{slope:.2f}':>10}{mark}")
        lines.append(f"{label(reading):<{width}}" + "".join(cells))
    return "\n".join(lines)


def growth(
    before: dict[str, float], after: dict[str, float], ratio: float, bound: float
) -> list[str]:
    """The functions whose inclusive ms grew with an exponent above `bound` from
    `before` to `after`, profiles of the smallest and largest page, whose sizes stand
    at `ratio`."""
    grown = []
    for name, ms in after.items():
        if ms < GROWTH_FLOOR_MS or name.startswith(("(root)", "(program)", "(idle)")):
            continue
        was = before.get(name, 0)
        slope = math.log(ms / was) / math.log(ratio) if was else math.inf
        if slope > bound:
            grown.append((ms, was, slope, name))
    return [
        f"  {was:8.0f} -> {ms:8.0f} ms  exponent {slope:5.2f}  {name}"
        for ms, was, slope, name in sorted(grown, reverse=True)[:12]
    ]


def report_growth(
    title: str, profiles: dict, ratio: float, readings: Container[str] = ()
) -> None:
    """Echo the functions that grew past the `limit` of what was profiled in each of
    `profiles`, a pair of inclusive ms by function (smallest page, largest) by what
    was profiled, on a page of `readings`."""
    for name, (before, after) in profiles.items():
        bound = limit(f"{name} cpu", readings)
        if lines := growth(before, after, ratio, bound):
            click.echo(f"{title} {name}: functions growing with exponent over {bound}")
            click.echo("\n".join(lines) + "\n")


def report(records: list[Record], arms: dict[str, Arm], run: Path, profile: bool):
    """Echo one page's table, each reading's lowest over the rounds by size and arm,
    with each arm's exponents where there are sizes to fit, then what the readings
    leave out, and with `profile` where the time went."""
    name, engine = records[0].page, records[0].engine
    sizes = sorted({r.size for r in records}, key=lambda n: n or 0)
    least = lowest(((r.size, r.arm), r.readings) for r in records)
    for r in records:
        least[r.size, r.arm]["elements"] = r.elements
    readings = list(dict.fromkeys(r for values in least.values() for r in values))
    readings.sort(key=lambda reading: reading != "elements")
    if not any(r.elements for r in records):
        readings.remove("elements")
    columns = [
        (
            " ".join(str(part) for part in (n, len(arms) > 1 and arm) if part) or arm,
            least[n, arm],
        )
        for n in sizes
        for arm in arms
    ]
    # Each arm's readings at any size, which decide what its limits are (`held`).
    seen = {arm: {r for n in sizes for r in least[n, arm]} for arm in arms}
    fits = [
        (
            "exponent" if len(arms) == 1 else f"{arm} exp",
            {
                reading: exponent(
                    [n or 0 for n in sizes],
                    [least[n, arm][reading] for n in sizes],
                    floor(reading, least[sizes[0], arm], seen[arm]),
                )
                for reading in readings
                if reading != "elements"
                and all(reading in least[n, arm] for n in sizes)
            },
            seen[arm],
        )
        for arm in arms
        if len(sizes) > 2
    ]
    rounds = 1 + max(r.round for r in records)
    title = f"{name} ({engine}), lowest of {rounds} rounds"
    click.echo(table(title, columns, readings, fits))
    if missing := sorted({m for r in records for m in r.missing}):
        click.echo(
            f"  missing, with nothing on the page they need: {', '.join(missing)}"
        )
    for arm in arms:
        if over := [
            f"{reading.split()[0]} {value:.0f}"
            for reading, value in least[sizes[-1], arm].items()
            if reading.endswith(" shown") and value > BUDGET_MS
        ]:
            click.echo(
                f"  {arm} shows the server's reading in over {BUDGET_MS} ms at "
                f"{sizes[-1] or name}: {', '.join(over)}"
            )
    painted = list(dict.fromkeys(w["input"] for r in records for w in r.windows))
    for each in painted:
        taken = [w for r in records for w in r.windows if w["input"] == each]
        if reloads := sum(w["install"] == "reload" for w in taken):
            click.echo(
                f"  {each} reloaded the page in {reloads} of {len(taken)} windows"
            )
    if painted:
        click.echo("  requests the page started on its own, per second left alone:")
        for r in records:
            if r.round == 0:
                click.echo(
                    f"    {r.size or name} {r.arm}: {r.alone['requests']:.1f} "
                    f"requests, {r.alone['bytes'] / 1000:.1f} KB"
                )
        click.echo(
            "  main thread in long frames to the last painted goal at the largest "
            "size, mean ms per window:\n    script forced  owner"
        )
    for each in painted:
        for arm in arms:
            taken = [
                w
                for r in records
                if (r.size, r.arm) == (sizes[-1], arm)
                for w in r.windows
                if w["input"] == each
            ]
            if any(w["owners"] or w["render"] for w in taken):
                click.echo(f"  {each} {arm}\n" + "\n".join(owners(taken)))
    click.echo()
    if not profile:
        return
    if len(sizes) > 1:
        timed = ["load", *(r.split()[0] for r in readings if r.endswith(" cpu"))]
        for arm in arms:
            ends = [run / f"{name}-{arm}-{n}" for n in (sizes[0], sizes[-1])]
            report_growth(
                f"{name} ({arm})",
                {
                    each: tuple(inclusive_ms(end, each) for end in ends)
                    for each in timed
                },
                (sizes[-1] or 1) / (sizes[0] or 1),
                seen[arm],
            )
    for each in painted:
        by_arm = {
            arm: [
                w["profiled"]
                for r in records
                if r.arm == arm
                for w in r.windows
                if w["input"] == each and "profiled" in w
            ]
            for arm in arms
        }
        for arm, runs in by_arm.items():
            click.echo(f"\n=== {name} {each} {arm} ===")
            show_profile(runs)
        show_marks(by_arm)
