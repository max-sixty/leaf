"""A browser window that stays open between commands, for playing a person step by step.

    window.py open <name> <url> [--browser firefox] [--size 390x844] [--touch]
    window.py do <name> '<python>'

`open` holds the window until it's closed, so run it in the background. A name is one
device: opening it again finds what its browser kept, and another name is another device.
`do` runs Python in the window with `page`, `context` and `errors` (the page's own script
errors) in scope, keeping any name it sets, then prints the result and the path of a
picture of the window. Leaf counts the window as the person's own. `do <name> 'close()'`
ends it, asking the page's own question about unsaved words first.

A capital in `page.keyboard.press` needs its Shift, as in `press("Shift+A")`.
"""

import argparse
import ast
import contextlib
import io
import socket
import tempfile
import traceback
from pathlib import Path

from playwright.sync_api import Error, sync_playwright

from leaf_dev.browser import stand_for_person

HOME = Path(tempfile.gettempdir()) / "play-windows"


def run(code: str, names: dict) -> str:
    """The code's printed output, with its last expression's value as a shell shows it."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        try:
            tree = ast.parse(code)
            last = (
                tree.body.pop()
                if tree.body and isinstance(tree.body[-1], ast.Expr)
                else None
            )
            exec(compile(tree, "<do>", "exec"), names)
            if last:
                value = eval(compile(ast.Expression(last.value), "<do>", "eval"), names)
                if value is not None and not isinstance(value, bytes):
                    print(value)
        except Exception:
            traceback.print_exc(limit=-2, file=out)
    return out.getvalue()


def hold(args: argparse.Namespace) -> None:
    HOME.mkdir(exist_ok=True)
    address = HOME / f"{args.name}.sock"
    address.unlink(missing_ok=True)
    width, height = map(int, args.size.split("x"))
    with sync_playwright() as p, socket.socket(socket.AF_UNIX) as server:
        context = getattr(p, args.browser).launch_persistent_context(
            HOME / args.name,
            viewport={"width": width, "height": height},
            has_touch=args.touch,
        )
        context.set_default_timeout(5000)
        stand_for_person(context)
        errors: list[str] = []
        context.on("weberror", lambda e: errors.append(str(e.error)))
        page = context.pages[0]
        page.goto(args.url, timeout=0, wait_until="commit")
        names = {"page": page, "context": context, "errors": errors}
        names["close"] = lambda: names["page"].close(run_before_unload=True)
        server.bind(str(address))
        server.listen()
        server.settimeout(0.05)
        print(f"{args.name} is open", flush=True)
        shots = len(list(HOME.glob(f"{args.name}-[0-9]*.png")))
        while context.pages:
            try:
                caller, _ = server.accept()
            except TimeoutError:
                with contextlib.suppress(Error, IndexError):
                    context.pages[0].wait_for_timeout(50)  # Playwright handles events.
                continue
            with caller, caller.makefile("rw") as talk:
                said = run(ast.literal_eval(talk.readline()), names)
                shot = HOME / f"{args.name}-{(shots := shots + 1):03}.png"
                with contextlib.suppress(Error):  # The code may have closed the page.
                    names["page"].screenshot(path=shot)
                    said += f"{shot}\n"
                talk.write(said)
    address.unlink(missing_ok=True)


def do(args: argparse.Namespace) -> None:
    with socket.socket(socket.AF_UNIX) as window:
        window.connect(str(HOME / f"{args.name}.sock"))
        with window.makefile("rw") as talk:
            talk.write(repr(args.code) + "\n")
            talk.flush()
            print(talk.read(), end="")


parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
commands = parser.add_subparsers(required=True)
opening = commands.add_parser("open")
opening.add_argument("name")
opening.add_argument("url")
opening.add_argument(
    "--browser", default="chromium", choices=["chromium", "firefox", "webkit"]
)
opening.add_argument("--size", default="1440x900")
opening.add_argument("--touch", action="store_true")
opening.set_defaults(act=hold)
doing = commands.add_parser("do")
doing.add_argument("name")
doing.add_argument("code")
doing.set_defaults(act=do)

if __name__ == "__main__":
    args = parser.parse_args()
    args.act(args)
