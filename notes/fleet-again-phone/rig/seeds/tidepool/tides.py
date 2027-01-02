"""Toy tide heights: a sum of harmonic constituents."""
import math
from datetime import datetime, timedelta

CONSTITUENTS = {"M2": (1.20, 12.4206), "S2": (0.40, 12.0), "K1": (0.15, 23.9345)}


def height(when: datetime) -> float:
    hours = when.timestamp() / 3600
    return sum(a * math.cos(2 * math.pi * hours / p) for a, p in CONSTITUENTS.values())


def highs(start: datetime, days: int = 1) -> list[datetime]:
    """Local maxima, to the minute."""
    minutes = [start + timedelta(minutes=m) for m in range(days * 1440)]
    found = []
    for before, at, after in zip(minutes, minutes[1:], minutes[2:]):
        if height(before) < height(at) > height(after):
            found.append(at)
    return found
