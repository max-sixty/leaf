"""What `leaf-dev` still runs in Python: `setup`, which puts Bun on a machine that may
have none, and the CLI that lists every command (`cli.py`).

Nothing here ships to a harness's environment: the package is a workspace member only
the root dev group installs (`dev/pyproject.toml`).
"""

from pathlib import Path

# The checkout this package was installed from.
ROOT = Path(__file__).resolve().parents[2]
