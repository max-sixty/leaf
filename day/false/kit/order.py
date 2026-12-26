"""Codes, order and sample, all from the seed: CODES maps a code to (side, page)."""
import random

SEED = 20261226
REQUESTS = "bike-notes cabin-split cubs-trip dads-train deposit dog-pills friday-outage kitchen-dates night-jobs pickup-board raised-beds recipe-issues refund-pr retry-path v1-switchoff van-choice".split()
SETTINGS = {"cabin-split", "cubs-trip", "night-jobs", "raised-beds", "van-choice"}


def codes(sides=("leaf", "plain"), seed=SEED):
    rng = random.Random(seed)
    names = set()
    while len(names) < len(sides) * 32:
        names.add("".join(rng.choice("BCDFGHJKLMNPQRSTVWXZ") for _ in range(4)))
    names = sorted(names)
    rng.shuffle(names)
    return dict(zip(names, [(s, f"{r}-{n}") for s in sides for r in REQUESTS for n in (1, 2)]))


CODES = codes()


def jobs(known=CODES, seed=SEED):
    rng = random.Random(seed + 1)
    first, second = [(c, 1) for c in known], [(c, 2) for c in known]
    rng.shuffle(first)
    rng.shuffle(second)
    return first + second


def sample(known=CODES, seed=SEED):
    rng = random.Random(seed + 2)
    where = {page: code for code, page in known.items()}
    return sorted(where[side, f"{r}-{rng.choice((1, 2))}"] for r in sorted(rng.sample(REQUESTS, 8)) for side in ("leaf", "plain"))
