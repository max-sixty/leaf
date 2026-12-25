"""The order the visits are played in: a seed's, a Leaf visit and its plain pair next to each other, so the machine's load falls on both alike."""
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from pick import ALL

rng = random.Random(20261225)
pairs = [(name, run) for name in ALL for run in (1, 2)]
rng.shuffle(pairs)
for name, run in pairs:
    sides = ["leaf", "plain"]
    rng.shuffle(sides)
    print(*(f"{name}-{side}-{run}" for side in sides))
