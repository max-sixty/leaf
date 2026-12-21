"""The `leaf-dev` CLI's entry, and `python -m leaf_dev` for a caller that holds an
interpreter rather than the environment's entry point, such as a subprocess spawned
from the suite."""

from leaf.base.leases import release_on_termination
from leaf_dev.cli import cli


def main() -> None:
    release_on_termination()
    cli()


if __name__ == "__main__":
    main()
