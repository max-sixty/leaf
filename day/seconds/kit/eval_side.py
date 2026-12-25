"""`leaf-dev eval run` with the Leaf at one commit as its only arm, as on Tuesday: eval_side.py COMMIT CASE... OPTIONS..."""
import os
import sys

from leaf_dev import sandbox, sessions
from leaf_dev.arms import PAYLOAD, new_arm
from leaf_dev.commands.eval import run

commit = sys.argv.pop(1)
run.choose_arms = lambda _base, scratch, *, payload: {"head": new_arm(commit, scratch, PAYLOAD)}
run.eval()
