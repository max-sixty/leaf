"""Growth-exponent fitting, round interleaving, lowest-value aggregation, and table
formatting shared by browser and server reads, plus browser page reporting (`report`).
"""

import math
import statistics
from collections.abc import Container, Hashable, Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from itertools import pairwise
from pathlib import Path

import click

from leaf_dev.arms import Arm
from leaf_dev.commands._bench.inputs import INPUTS
from leaf_dev.commands._bench.profile import (
    owners,
    show_marks,
    show_profile,
)

# An exponent above this is superlinear growth. It stands halfway between linear and
# quadratic: linear growth fits 1.0, and n log n about 1.2 over 32-256.
SUPERLINEAR = 1.5
# An exponent above this, halfway between constant and linear, is growth, where a
# reading shouldn't grow with the page at all (`held`).
GROWING = 0.5
# How many of the largest sizes the exponent is fitted over.
FITTED = 4
# The fewest sizes an exponent is fitted over: two steps of growth (`exponent`).
FIT_SIZES = 3
# The counts a reading may be, the measures with an exponent, each by the floor a
# step's growth must reach for the step to be fitted (`exponent`). A floor leaves out
# what the page does on its own clock, such as a frame's restyle or a timer's call,
# which a longer window meets more of: a KB of answers, a request, the blocks of
# script and the elements and boxes a frame or two restyles and lays out, and a pass.
# A walk of the page grows by more between any two sizes fitted.
COUNT_FLOORS = {
    "KB": 1,
    "requests": 1,
    "blocks": 1000,
    "styles": 16,
    "passes": 1,
    "boxes": 16,
    "lines": 1000,
}
# The floor of a step's growth in a function's hottest block (`function_fits`). A walk
# of a page of 32 sections, the smallest default size, grows by more between sizes.
FUNCTION_FLOOR = 24
# How many of a span's functions over its limit the report names, steepest first.
NAMED = 8
# Root `AGENTS.md`, "Responsiveness": a gesture shows the server's reading within this
# many ms on the largest page.
BUDGET_MS = 100


@dataclass
class Record:
    """One round's readings of one page at one size from one arm, with the elements
    the loaded page held, each span's functions by the runs of their hottest block
    (`counting`), the inputs it lacked, and the paint pass's windows and what the
    page started while left alone."""

    page: str
    size: int | None
    arm: str
    round: int
    engine: str
    elements: int = 0
    readings: dict[str, float] = field(default_factory=dict)
    functions: dict[str, dict[str, float]] = field(default_factory=dict)
    missing: list[str] = field(default_factory=list)
    windows: list[dict] = field(default_factory=list)
    alone: dict = field(default_factory=dict)


def held(reading: str, readings: Container[str]) -> bool:
    """Whether `reading`, one of a page's `readings`, is a count root `AGENTS.md`,
    "Responsiveness", holds to what its input changes and what the window shows, so
    that it doesn't grow with the page: the requests and bytes an input causes, and
    the work of one the browser answers alone (`counting`). An input that posted
    events on the page, which its `event KB` reading shows, or an agent's write,
    brings the server's reading of the page, and applying that may grow as computing
    it may. A `whole` input's result is made of the page, so any of its readings may
    grow. Style and layout passes are held in every span, the load's included: each
    pass can reach the whole page, so passes that grow with the page, as one forced
    for each element does, cost its square. A reading names its input first, as
    `click event KB` does, the size of the answers to the click's POSTs."""
    words = reading.split()
    name, measure = words[0], words[-1]
    if measure == "passes":
        return True
    each = INPUTS.get(name)
    if each is None or each.whole or measure not in COUNT_FLOORS:
        return False
    if measure in ("KB", "requests"):
        return True
    return not each.agent and f"{name} event KB" not in readings


def limit(reading: str, readings: Container[str]) -> float:
    """The exponent above which `reading`, one of a page's `readings`, grows faster
    than root `AGENTS.md`, "Responsiveness", allows."""
    return GROWING if held(reading, readings) else SUPERLINEAR


def exponent(
    sizes: list[int],
    counts: list[float],
    floor: float,
    fitted: int = FITTED,
    *,
    script: bool = False,
) -> float | None:
    """The exponent k of a count's growth over the `fitted` largest `sizes`, as
    a + b n^k grows, or None where it doesn't grow over all of them.

    Each step from one size to the next grows by (c' - c) / (n' - n) per size, a rate
    taken at the step's middle, (n + n') / 2, and the rates stand at the ratio of
    their middles to the power k - 1, so k is one more than the least-squares slope of
    the rates' logs on the middles'. Over sizes that double, that is the mean of the k
    each two steps in a row give, so a jolt at one size moves k by half of what it
    moves that pair's. A constant part cancels in each step's growth, so
    k is the growing part's however large the fixed part, and exact for k of 1 and 2.
    A step that grows by less than `floor` is what the page does on its own clock
    (`COUNT_FLOORS`), so a count with such a step doesn't grow.

    With `script`, the count is of the page's script, which a run's timing can
    repeat: one pass more of the page's work, or one more tick of a timer, at one size
    and not the next jolts the steps. 531, 787, 1,555 and 4,115 runs over 32-256,
    linear work that took a pass more at 32 and 256 than at 64 and 128, read k = 1.7
    from the steps. So a script count's k is also no more than its own growth gives,
    log(c_last / c_first) over log(n_last / n_first), which reads 1.0 there. A pass
    more at most doubles a count, which raises that by at most 0.33 over 32-256, so
    linear script stays below SUPERLINEAR and constant script below GROWING. A fixed
    part holds a count's own growth below k too, so a span's script shows a walk
    through the function that walks, whose runs are mostly the walk's (`steepest`)."""
    steps = list(pairwise(list(zip(sizes, counts, strict=True))[-fitted:]))
    if not fits_growth(sizes[-fitted:]) or any(
        grown - count < floor for (_, count), (_, grown) in steps
    ):
        return None
    rates = [
        (math.log((n + after) / 2), math.log((grown - count) / (after - n)))
        for (n, count), (after, grown) in steps
    ]
    k = 1 + statistics.linear_regression(*zip(*rates, strict=True)).slope
    (smallest, first), (largest, last) = steps[0][0], steps[-1][1]
    if script and first > 0:
        return min(k, math.log(last / first) / math.log(largest / smallest))
    return k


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
    by key. A busy host adds time to a reading, and a run's timing can add work to a
    count, and neither takes any away, so the lowest is the nearest the host lets a
    reading come to the work alone."""
    least: dict[K, dict[str, float]] = {}
    for key, taken in readings:
        kept = least.setdefault(key, {})
        for cost, value in taken.items():
            kept[cost] = min(kept.get(cost, math.inf), value)
    return least


def lowest_runs(records: list[Record]) -> dict[str, dict[str, float]]:
    """Each span's functions by the lowest runs of their hottest block over
    `records`, the rounds of one page at one size from one arm, as `lowest` takes a
    count's. A round that didn't keep a function ran it fewer than `KEPT` times
    (`counting`), so it counts as none there."""
    rounds = [r.functions for r in records if r.functions]
    spans = set.intersection(*(set(each) for each in rounds)) if rounds else set()
    return {
        span: {
            function: min(each[span].get(function, 0) for each in rounds)
            for function in set().union(*(each[span] for each in rounds))
        }
        for span in spans
    }


def label(reading: str) -> str:
    measure = reading.rsplit(" ", 1)[-1]
    return (
        reading if measure in (*COUNT_FLOORS, "elements", "events") else f"{reading} ms"
    )


def growth(slope: float | None, function: float | None, bound: float) -> str:
    """Format a reading's fitted growth, its steeper function's when present, and
    `bound` when exceeded, as `n^1.89 (> n^1.5)` or `n^0.48, n^2.25 (> n^1.5)`."""
    shown = "-" if slope is None else f"n^{slope:.2f}"
    if function is not None:
        shown += f", n^{function:.2f}"
    grows = slope if function is None else function
    if grows is not None and grows > bound:
        shown += f" (> n^{bound})"
    return shown


def table(
    title: str,
    columns: list[tuple[str, dict[str, float]]],
    readings: Sequence[str],
    fits: Sequence[
        tuple[str, dict[str, float | None], dict[str, float], Container[str]]
    ],
) -> str:
    """Each of `readings` a line under its label, with its value in each of `columns`,
    then its fitted growth (`n^k`) in each of `fits`, followed by its steepest
    function's where that is steeper (`steepest`), and `(> n^limit)` where the steeper
    of the two is above its `limit` among the readings that fit's arm read. A line
    under the table says what a cell with two values holds."""
    width = max((len(label(reading)) for reading in readings), default=0) + 1
    fit_columns = [
        (
            head,
            [
                growth(slopes.get(reading), steeper.get(reading), limit(reading, read))
                for reading in readings
            ],
        )
        for head, slopes, steeper, read in fits
    ]
    fit_widths = [
        max([len(head), *(len(cell) for cell in cells)]) for head, cells in fit_columns
    ]
    lines = [
        title,
        (
            " " * width
            + "".join(f"{head:>12}" for head, _ in columns)
            + "".join(
                f"  {head:<{col_width}}"
                for (head, _), col_width in zip(fit_columns, fit_widths, strict=True)
            )
        ).rstrip(),
    ]
    for index, reading in enumerate(readings):
        cells = [
            f"{values[reading]:>12.1f}" if reading in values else f"{'-':>12}"
            for _, values in columns
        ]
        cells += [
            f"  {col_cells[index]:<{col_width}}"
            for (_, col_cells), col_width in zip(fit_columns, fit_widths, strict=True)
        ]
        lines.append((f"{label(reading):<{width}}" + "".join(cells)).rstrip())
    if any(steeper for _, _, steeper, _ in fits):
        lines.append(
            "  a cell with two values holds the reading's own growth, then its "
            "steepest function's"
        )
    return "\n".join(lines)


def fits_growth(sizes: Sequence) -> bool:
    """Whether a run of `sizes` has enough of them to fit an exponent (`exponent`),
    and so to flag a reading over its limit."""
    return len(sizes) >= FIT_SIZES


def echo_unfitted(sizes: Sequence) -> None:
    """Say, under a table of a run with too few `sizes` to fit growth, that it has no
    growth column, which the table alone would leave a reader to take as no growth."""
    if not fits_growth(sizes):
        click.echo(
            f"  no growth column: growth is fitted over {FIT_SIZES} sizes or more"
        )


def function_fits(
    counted: dict, sizes: list, fitted: int = FITTED, *, script: bool = False
) -> dict[str, list[tuple[float, list[float], str]]]:
    """Each span's functions in `counted`, each of `sizes`' functions by span and
    then by name with the runs of their hottest block, that have an exponent over the
    `fitted` largest sizes (`exponent`, with `script` for a page's), steepest first,
    each with its exponent, its runs at each size and its name. A function a span
    didn't run at a size ran none of its blocks there."""
    if not fits_growth(sizes) or any(not counted.get(n) for n in sizes):
        return {}
    fits = {}
    for span, functions in counted[sizes[-1]].items():
        rows = []
        for function in functions:
            runs = [counted[n].get(span, {}).get(function, 0) for n in sizes]
            slope = exponent(
                [n or 0 for n in sizes], runs, FUNCTION_FLOOR, fitted, script=script
            )
            if slope is not None:
                rows.append((slope, runs, function))
        fits[span] = sorted(rows, reverse=True)
    return fits


def steepest(slopes: dict, fits: dict, measure: str) -> dict[str, float]:
    """The span's `measure` readings in `slopes` whose steepest function in `fits`
    (`function_fits`) grows faster than the reading's own count, each with that
    function's exponent. A span's work grows as fast as its steepest function's
    hottest block once the page is large enough for that function to outweigh the
    rest: 49,000 blocks per section plus 175 per section squared, which at 256
    sections adds as much again, fits 1.3 over 32-256, and its quadratic part 2.0. So
    the table compares the reading's limit against the function's exponent and shows the
    reading's own growth before it (`table`). Where both arms run the same steepest
    function, the function gives both arms the same exponent, and only the reading's own
    exponent shows a raise in the rest of the span's work."""
    return {
        reading: rows[0][0]
        for span, rows in fits.items()
        if rows
        and (reading := f"{span} {measure}") in slopes
        and (slopes[reading] is None or rows[0][0] > slopes[reading])
    }


def echo_functions(title: str, fits: dict, measure: str, read: Container[str]):
    """Echo the functions in `fits` (`function_fits`) whose growth is over their
    span's `measure`'s limit among the readings `read`, steepest first."""
    for span, rows in fits.items():
        bound = limit(f"{span} {measure}", read)
        if over := [row for row in rows if row[0] > bound][:NAMED]:
            click.echo(
                f"  {title}{span}: functions whose hottest block grows faster than "
                f"n^{bound}, runs by size"
            )
            for slope, runs, function in over:
                counts = "".join(f"{n:>9.0f}" for n in runs)
                click.echo(f"  {counts}  {growth(slope, None, bound)}  {function}")


def report(records: list[Record], arms: dict[str, Arm], run: Path, profile: bool):
    """Echo one page's table, each reading's lowest over the rounds by size and arm,
    with each arm's fitted growth for its counts where there are sizes to fit, a span's
    `blocks` followed by its steepest function's where that is steeper (`steepest`),
    then the functions that grow past their span's limit, what the readings leave out,
    and with `profile` where the paint windows' time went."""
    name, engine = records[0].page, records[0].engine
    sizes = sorted({r.size for r in records}, key=lambda n: n or 0)
    least = lowest(((r.size, r.arm), r.readings) for r in records)
    for r in records:
        # Only the CPU pass counts the elements, and it may take fewer rounds.
        kept = least[r.size, r.arm]
        kept["elements"] = max(kept.get("elements", 0), r.elements)
    spans = ["elements", "load", *INPUTS]
    readings = sorted(
        dict.fromkeys(r for values in least.values() for r in values),
        key=lambda reading: spans.index(reading.split()[0]),
    )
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
    functions = {
        arm: function_fits(
            {
                n: lowest_runs([r for r in records if (r.size, r.arm) == (n, arm)])
                for n in sizes
            },
            sizes,
            script=True,
        )
        for arm in arms
    }
    # Only counts have exponents, and a run of times alone, as Firefox's, has none.
    counted = [r for r in readings if r.rsplit(" ", 1)[-1] in COUNT_FLOORS]
    fits = []
    for arm in arms if fits_growth(sizes) and counted else ():
        slopes = {
            reading: exponent(
                [n or 0 for n in sizes],
                [least[n, arm][reading] for n in sizes],
                COUNT_FLOORS[reading.rsplit(" ", 1)[-1]],
                script=reading.endswith(" blocks"),
            )
            for reading in counted
            if all(reading in least[n, arm] for n in sizes)
        }
        head = "growth" if len(arms) == 1 else f"{arm} growth"
        steeper = steepest(slopes, functions[arm], "blocks")
        fits.append((head, slopes, steeper, seen[arm]))
    rounds = 1 + max(r.round for r in records)
    title = f"{name} ({engine}), lowest of {rounds} rounds"
    click.echo(table(title, columns, readings, fits))
    if counted:
        echo_unfitted(sizes)
    for arm, fitted in functions.items():
        echo_functions(f"{arm} ", fitted, "blocks", seen[arm])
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
