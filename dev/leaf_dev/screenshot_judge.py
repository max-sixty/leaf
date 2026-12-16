"""Configure native Codex judges; `screenshot_judge.mjs` owns their lifetime.

Screenshot assertions grant the run's screenshot tree; text assertions pass
`screenshots=None` to grant only minimal runtime paths. Both use the same
permission profile and isolated login setup; the Promptfoo Codex provider still
owns execution, structured output and accounting.
"""

import json
import shutil
import sys
from pathlib import Path


def screenshot_judge(screenshots: Path | None, login: Path) -> dict:
    """Prepare an isolated seed that keeps the host's login shared.

    The caller retires the seed with its run's temporary resources. Import the
    harness setup here because the Promptfoo adapter runs this file as a script for
    each judge call, where it needs only the prepared seed and the standard library.
    """
    from leaf_dev.arms import JUDGE_MODELS
    from leaf_dev.sandbox import codex_home, codex_program

    return {
        "id": Path(__file__).with_suffix(".mjs").as_uri(),
        "config": {
            "model": JUDGE_MODELS["codex"],
            "codex_path_override": str(codex_program()),
            # The host CLI supports the pinned model on the host's ChatGPT login.
            # Promptfoo separately checks the SDK against its supported range.
            "skip_codex_version_check": True,
            "screenshots": str(screenshots) if screenshots is not None else None,
            "pythonExecutable": sys.executable,
            "login": str(codex_home(login)),
        },
    }


def native_config(home: Path, config: dict) -> dict:
    """Seed the disposable home and configure the native Codex provider.

    `:minimal` supplies runtime paths, excluding the repository. Codex executes
    itself to start its sandbox helper, so grant the resolved executable too.
    A permission profile replaces the older `sandbox_mode` setting.
    """
    screenshots = config.pop("screenshots")
    codex = home / ".codex"
    shutil.copytree(config.pop("login"), codex, symlinks=True)
    profile = "\n".join(
        [
            'web_search = "disabled"',
            'default_permissions = "screenshots"',
            "",
            "[features]",
            "apps = false",
            "",
            "[permissions.screenshots.filesystem]",
            '":minimal" = "read"',
            *(
                [f'{json.dumps(f"{Path(screenshots).resolve()}/**")} = "read"']
                if screenshots
                else []
            ),
            f'{json.dumps(config["codex_path_override"])} = "read"',
            "",
        ]
    )
    (codex / "config.toml").write_text(profile)
    return {
        **config,
        "working_dir": str(home),
        "skip_git_repo_check": True,
        "cli_env": {
            "HOME": str(home),
            "CODEX_HOME": str(codex),
        },
    }


if __name__ == "__main__":
    print(json.dumps(native_config(Path(sys.argv[1]), json.loads(sys.argv[2]))))
