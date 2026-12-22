"""Prepare development dependencies from either a background hook or `wt setup`.

Worktrunk owns background execution and its logs; this command owns the setup
pipeline and its success. Each run asks every installer to bring its part up to date,
and one that finds nothing to do returns quickly, so no readiness record exists to
invalidate. A browser that can't be installed, as where the network refuses its host,
fails setup only after every other step has run, since most work needs no browser.

pnpm locks its store and `pinned_assets` its cache. Setup takes a lock of its own for
each of the other things two setups can both write:

- **The machine's browsers and system packages.** Playwright and apt each keep a second
  run out, but Playwright's fails after waiting several minutes, which a download can
  outlast, and apt's fails at once. Behind this lock a setup waits until the one before
  it has finished with them.
- **One checkout's `node_modules`.** pnpm lets two installs write it at once. Behind this
  lock a setup waits for any install already writing this checkout's `node_modules`, so a
  foreground setup returns with a complete install whichever of the two went first. Other
  checkouts' installs run beside it.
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
    before testing to wait for any install under way and verify the checkout.
    """
    try:
        with flocked(state_home() / "browsers.lock"):
            if sys.platform == "linux":
                install_system_packages()
            # Unless told `--no-remove`, Playwright first reads every checkout's
            # Playwright on the machine to remove the browsers none of them uses, and
            # every setup behind this one would wait for that too. A plain
            # `playwright install` reclaims that space.
            #
            # Where CI is set, Playwright reinstalls Chrome on every run, on Linux
            # through apt. Otherwise it installs Chrome only where the host has none.
            #
            # Playwright stops at the first browser it can't install, so each takes a
            # run of its own.
            install = ("env", "CI=", *PLAYWRIGHT, "install", "--no-remove")
            missing = [
                browser
                for browser in (*BROWSERS, "chrome")
                if run(*install, browser, check=False)
            ]
        (ROOT / ".tmp").mkdir(exist_ok=True)
        with flocked(ROOT / ".tmp" / "node_modules.lock"):
            run("pnpm", "install", "--frozen-lockfile")
        click.echo(f"✓ {pinned_assets()}")
        if missing:
            # Prints the URLs Playwright downloads each browser from.
            run(*PLAYWRIGHT, "install", "--dry-run", *missing, check=False)
            raise click.ClickException(
                f"Playwright could not install {', '.join(missing)} from the hosts "
                "above; the rest of setup finished"
            )
    except subprocess.CalledProcessError as error:
        raise click.ClickException(
            f"{shlex.join(error.cmd)} exited with status {error.returncode}"
        ) from error
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
