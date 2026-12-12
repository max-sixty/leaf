"""`leaf-dev bench` shows a raised order in a span's own count beside a base."""

from pathlib import Path

from leaf_dev.arms import Arm
from leaf_dev.commands._bench.report import Record, report


def test_a_raise_in_a_span_s_own_count_shows_under_a_shared_steeper_function(
    capsys,
):
    # The load's blocks on `seated` grew faster on head than on base, while a
    # function both arms run grows steeper than either and sets both marks.
    blocks = {"base": (22.0e6, 29.7e6, 42.6e6), "head": (47.4e6, 79.9e6, 145.5e6)}
    records = [
        Record(
            page="seated",
            size=n,
            arm=arm,
            round=0,
            engine="chromium",
            readings={"load blocks": count},
            functions={"load": {"indexIn": runs}},
        )
        for arm, counts in blocks.items()
        for n, count, runs in zip((32, 64, 128), counts, (65, 126, 1473), strict=True)
    ]
    arms = {arm: Arm(Path(), arm) for arm in blocks}

    report(records, arms, Path(), profile=False)

    row = next(
        line
        for line in capsys.readouterr().out.splitlines()
        if line.startswith("load blocks")
    )
    assert row.split()[-4:] == ["0.48", "2.25!", "0.81", "2.25!"], row
