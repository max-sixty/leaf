"""Prepare development dependencies from either a background hook or `wt setup`.

Worktrunk owns background execution and its logs; this command owns the setup
pipeline and its success. Each run asks every installer to bring its part up to date,
and one that finds nothing to do returns quickly, so no readiness record exists to
invalidate.

Setups in different checkouts run side by side. Playwright locks its browser
directory, pnpm its store and `pinned_assets` its cache, so setup locks only what no
installer does:

- **One checkout's `node_modules`.** pnpm lets two installs write it at once. The lock
  makes a foreground setup wait for the hook's install, so nothing is still writing
  the directory when the foreground one returns.
- **apt, on Linux.** apt exits when another run holds its lock rather than waiting, so
  setups across the machine take turns through the steps that may call it.
"""

import contextlib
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


def install_system_packages() -> None:
    # Installing Playwright's packages refreshes every apt package list first, which
    # needs sudo and the network, so setup installs them only where one is missing.
    # The dry run asks apt without either.
    if run(*PLAYWRIGHT, "install-deps", "--dry-run", *BROWSERS, check=False):
        run(*PLAYWRIGHT, "install-deps", *BROWSERS)
    # Playwright installs browser libraries, but not the complete DejaVu faces the
    # suite's fixed fontconfig requires.
    privilege = () if os.geteuid() == 0 else ("sudo",)
    run(*privilege, "apt-get", "install", "-y", "fonts-dejavu")


@click.command()
def setup() -> None:
    """Install this checkout's assets, browsers and Node dependencies.

    Worktrunk's post-start hook runs this in the background. Invoke `wt setup`
    before testing to wait for that install and verify the checkout.
    """
    linux = sys.platform == "linux"
    try:
        with flocked(state_home() / "apt.lock") if linux else contextlib.nullcontext():
            if linux:
                install_system_packages()
            # Unless told `--no-remove`, Playwright first reads every checkout's
            # Playwright on the machine to remove the browsers none of them uses,
            # and keeps every other setup out of its directory meanwhile. A plain
            # `playwright install` reclaims that space.
            #
            # Where CI is set, Playwright reinstalls Chrome on every run, on Linux
            # through apt. Otherwise it installs Chrome only where the host has none,
            # and ends the whole install at a Chrome it finds, so Chrome comes last.
            run(
                "env",
                "CI=",
                *PLAYWRIGHT,
                "install",
                "--no-remove",
                *BROWSERS,
                "chrome",
            )
        (ROOT / ".tmp").mkdir(exist_ok=True)
        with flocked(ROOT / ".tmp" / "node_modules.lock"):
            run("pnpm", "install", "--frozen-lockfile")
        click.echo(f"✓ {pinned_assets()}")
    except subprocess.CalledProcessError as error:
        raise click.ClickException(
            f"{shlex.join(error.cmd)} exited with status {error.returncode}"
        ) from error
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
