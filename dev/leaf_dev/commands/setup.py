"""Prepare development dependencies from either a background hook or `wt setup`.

Worktrunk owns background execution and its logs; this command owns the setup
pipeline and its success. A machine-wide lock serializes callers because browser
system packages are shared, and concurrent installs in one checkout would replace
each other's node_modules. A foreground caller waits, then refreshes against warm
caches; there is no separate readiness record to invalidate.

The pinned assets come after that lock is released. They land in a cache the machine's
checkouts share (`leaf_dev.leaf_assets`), so a slow download holds only the setups that
need the same revision, each with its other dependencies already installed.
"""

import os
import shlex
import subprocess
import sys

import click

from leaf.base.state import flocked, state_home
from leaf_dev import ROOT
from leaf_dev.leaf_assets import pinned_assets

BROWSERS = ("chromium", "webkit", "firefox")
PLAYWRIGHT = ("uv", "run", "--frozen", "playwright")


def run(*command: str, check: bool = True) -> int:
    click.echo(f"$ {shlex.join(command)}")
    return subprocess.run(command, cwd=ROOT, check=check).returncode


@click.command()
def setup() -> None:
    """Install this checkout's assets, browsers and Node dependencies.

    Worktrunk's post-start hook runs this in the background. Invoke `wt setup`
    before testing to wait for other installs and verify the current checkout.
    """
    lock = state_home() / "development-setup.lock"
    lock.parent.mkdir(parents=True, exist_ok=True)
    try:
        with flocked(lock):
            # Installing system packages refreshes every apt package list first,
            # which needs sudo and the network, so setup installs the browsers'
            # packages only where one is missing. The dry run asks apt without
            # either, and finds nothing missing outside Linux.
            missing = run(
                *PLAYWRIGHT, "install-deps", "--dry-run", *BROWSERS, check=False
            )
            run(
                *PLAYWRIGHT,
                "install",
                *(("--with-deps",) if missing else ()),
                *BROWSERS,
            )
            # Where CI is set, Playwright reinstalls Chrome on every run, refreshing
            # apt's package lists to do it. Otherwise it installs Chrome only where
            # the host has none.
            run("env", "CI=", *PLAYWRIGHT, "install", "chrome")
            if sys.platform == "linux":
                # Playwright installs browser libraries, but not the complete
                # DejaVu faces the suite's fixed fontconfig requires.
                privilege = () if os.geteuid() == 0 else ("sudo",)
                run(*privilege, "apt-get", "install", "-y", "fonts-dejavu")
            run("pnpm", "install", "--frozen-lockfile")
        click.echo(f"✓ {pinned_assets()}")
    except subprocess.CalledProcessError as error:
        raise click.ClickException(
            f"{shlex.join(error.cmd)} exited with status {error.returncode}"
        ) from error
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
