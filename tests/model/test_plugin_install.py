"""What a harness does with the repository when it installs Leaf as a plugin."""

import json

from interact_support import PLUGIN_ROOT


def test_the_plugin_lists_no_packages_for_a_harness_to_install():
    """Claude Code and `pi install` copy the repository root as the plugin and
    install into that copy the packages `package.json` lists under `dependencies`.
    Claude Code refuses packages that `pnpm-lock.yaml` locks and shows the refusal
    as a plugin load error, and pi runs `npm install --omit=dev`. Leaf needs no npm
    package at runtime, since its hooks run Python or Node's own modules and its
    browser code ships built, so every package it uses is a development dependency
    (`pnpm add -D`)."""
    manifest = json.loads((PLUGIN_ROOT / "package.json").read_text())
    assert "dependencies" not in manifest
