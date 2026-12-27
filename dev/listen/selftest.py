"""Use a small page through `hear` alone, and check what NVDA says at each step.

It goes through the page in Chrome and in Firefox, first from the workflow's own session
and then over SSH, with the page's port brought over by `ssh -R` as a run's visitor does.
Usage: selftest.py [SSH_CONFIG]
"""

import shlex
import subprocess
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

NOTE = 'Say "Hello" to Ann, it\'s £5'
LIVE = "The driver has just replied."
# Each step: the command, and what it must print. Where that is nothing, NVDA must be silent.
STEPS: list[tuple[list[str], list[str]]] = [
    # NVDA reads a new page aloud until a key stops it.
    (
        ["hear", "wait", "1"],
        ["Fruit order", "The van leaves at noon.", "Plums", "still speaking"],
    ),
    (["hear", "press", "Ctrl"], ["keys so far"]),
    (["hear", "wait", "3"], []),
    (["hear", "press", "Ctrl+Home"], ["Fruit order", "heading", "level 1"]),
    (["hear", "press", "h"], ["What to bring", "heading", "level 2"]),
    (["hear", "press", "Shift+h"], ["Fruit order", "level 1"]),
    (["hear", "press", "r"], ["radio button", "not checked", "Apples"]),
    (["hear", "press", "r"], ["radio button", "not checked", "Pears"]),
    (["hear", "press", "Space"], ["checked"]),
    (["hear", "press", "e"], ["edit", "Note"]),
    (["hear", "press", "Enter"], ["Focus mode"]),
    (["hear", "type", NOTE], ["pound"]),
    (["hear", "press", "NVDA+Up"], [NOTE]),
    (["hear", "press", "NVDA+Space"], ["Browse mode"]),
    (["hear", "press", "t"], ["table", "2 rows", "3 columns", "Fruit"]),
    (["hear", "press", "Ctrl+Alt+Down"], ["row 2", "Plums"]),
    (["hear", "press", "Ctrl+Alt+Right"], ["Crates", "column 2", "12"]),
    (["hear", "press", "Ctrl+Alt+Right"], ["Price", "column 3", "£30"]),
    (["hear", "press", "Ctrl+Home", "Down"], ["The van leaves at noon."]),
    (["hear", "press", "Shift+End"], ["The van leaves at noon.", "selected"]),
    (["hear", "press", "b"], ["button", "Save"]),
    (["hear", "press", "Space"], [f"Saved Pears: {NOTE}"]),
    (["hear", "press", "NVDA+F7"], ["Elements List"]),
    (["hear", "press", "Escape"], ["Fruit order"]),
    (["hear", "press", "Ctrl+End"], ["A person drives this browser."]),
    # The page starts its 20 seconds again.
    (["hear", "press", "F5"], ["Fruit order"]),
    (["hear", "wait", "22"], [LIVE]),
]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def serve(folder: Path) -> int:
    handler = partial(Quiet, directory=str(folder))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server.server_port


def run(shell: list[str], command: list[str]) -> str:
    print(f"$ {shlex.join(command)}", flush=True)
    done = subprocess.run(
        [*shell, shlex.join(command)],
        capture_output=True,
        encoding="utf-8",
        check=False,
    )
    print(done.stdout + done.stderr, end="", flush=True)
    return done.stdout


def visit(shell: list[str], port: int, browser: str, name: str) -> list[str]:
    print(f"\n=== {name}", flush=True)
    missed = []
    opened = run(shell, ["open", f"http://127.0.0.1:{port}/selftest.html", browser])
    if "is open" not in opened:
        return [f"{name}: open"]
    for command, expected in STEPS:
        said = run(shell, command)
        if not expected and not said.startswith("keys so far"):
            print("!!! NVDA was not silent", flush=True)
            missed.append(f"{name}: {shlex.join(command)}: silence")
        for words in expected:
            if words not in said:
                print(f"!!! NVDA did not say {words!r}", flush=True)
                missed.append(f"{name}: {shlex.join(command)}: {words}")
    run(shell, ["look", name])
    return missed


def main() -> None:
    port = serve(Path(__file__).parent)
    here = [r"C:\Program Files\Git\bin\bash.exe", "-c"]
    missed = [
        fault
        for browser in ("chrome", "firefox")
        for fault in visit(here, port, browser, f"{browser}-here")
    ]
    brought = 8421
    config, forward = sys.argv[1], f"{brought}:127.0.0.1:{port}"
    ssh = ["ssh", "-F", config, "phone"]
    with subprocess.Popen(
        ["ssh", "-F", config, "-N", "-R", forward, "phone"]
    ) as tunnel:
        ready = f"until curl -s -o nul http://127.0.0.1:{brought}/; do sleep 1; done"
        subprocess.run([*ssh, ready], check=True)
        for browser in ("chrome", "firefox"):
            missed += visit(ssh, brought, browser, f"{browser}-over-ssh")
        for name in ("chrome-over-ssh", "firefox-over-ssh"):
            copy = ["scp", "-q", "-F", config, f"phone:{name}.*", "."]
            subprocess.run(copy, check=True)
        tunnel.kill()
    for place in ("here", "over-ssh"):
        for name in (f"chrome-{place}", f"firefox-{place}"):
            tree = Path(f"{name}.txt").read_text(encoding="utf-8")
            picture = Path(f"{name}.png").read_bytes()
            if "heading 'Fruit order'" not in tree or picture[1:4] != b"PNG":
                missed.append(f"{name}: look")
    print(
        "\n" + ("\n".join(["MISSED", *missed]) if missed else "Everything was heard.")
    )
    sys.exit(bool(missed))


main()
