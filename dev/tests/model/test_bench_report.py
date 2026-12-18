"""`leaf-dev bench` formats fitted growth as `n^k` and flags readings over limit."""

from pathlib import Path

from leaf_dev.arms import Arm
from leaf_dev.commands._bench.report import Record, report


def test_a_raise_in_a_span_s_own_count_shows_under_a_shared_steeper_function(
    capsys,
):
    # The load's blocks on `seated` grew faster on head than on base, while a
    # function both arms run grows steeper than either and flags both over limit.
    blocks = {"base": (22.0e6, 29.7e6, 42.6e6), "head": (47.4e6, 79.9e6, 145.5e6)}
    records = [
        Record(
            page="seated",
            size=n,
            arm=arm,
            round=0,
            engine="chromium",
            readings={"load blocks": count, "load styles": n * 10},
            functions={"load": {"indexIn": runs}},
        )
        for arm, counts in blocks.items()
        for n, count, runs in zip((32, 64, 128), counts, (65, 126, 1473), strict=True)
    ]
    arms = {arm: Arm(Path(), arm) for arm in blocks}

    report(records, arms, Path(), profile=False)

    assert capsys.readouterr().out.splitlines() == [
        "seated (chromium), lowest of 1 rounds",
        "                 32 base     32 head     64 base     64 head"
        "    128 base    128 head  base growth               head growth",
        "load blocks   22000000.0  47400000.0  29700000.0  79900000.0"
        "  42600000.0 145500000.0  n^0.48, n^2.25 (> n^1.5)"
        "  n^0.81, n^2.25 (> n^1.5)",
        "load styles        320.0       320.0       640.0       640.0"
        "      1280.0      1280.0  n^1.00                    n^1.00",
        "  a cell with two values holds the reading's own growth, then its steepest"
        " function's",
        "  base load: functions whose hottest block grows faster than n^1.5,"
        " runs by size",
        "         65      126     1473  n^2.25 (> n^1.5)  indexIn",
        "  head load: functions whose hottest block grows faster than n^1.5,"
        " runs by size",
        "         65      126     1473  n^2.25 (> n^1.5)  indexIn",
        "",
    ]
