"""serve.py PAGE [--user]: serve today's board and the new one, each from its own checkout, and
write and serve the page that frames them in PAGE.

Run it from this checkout with `uv run --frozen python .cloud/board-choice/serve.py PAGE`. It
prints the page's address and runs until stopped. The first start builds today's Leaf (TODAY),
which a later one reuses. No session claims any of the three, so nothing pressed there reaches an
agent. With --user the boards answer on the host in ~/.config/leaf/config.toml and keep their
addresses, and PAGE is left for the session that wants the pick: `leaf server start PAGE`."""
import os, re, shutil, signal, subprocess, sys, threading, time
from pathlib import Path

from leaf_dev.arms import new_arm

TODAY = "86979f150f25d51d45baf1c148b232a9bff6c5b2"
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
target, user = Path(sys.argv[1]).resolve(), "--user" in sys.argv
env = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "CODEX", "LEAF_SESSION"))}
made = ROOT / ".tmp/board-choice"
made.mkdir(parents=True, exist_ok=True)

built = made / f"today-{TODAY}.txt"
if not (built.exists() and Path(built.read_text()).is_dir()):
    built.write_text(str(new_arm(TODAY, made).directory))

urls, processes = {}, []


def run(name, *command):
    p = subprocess.Popen(command, cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    processes.append(p)

    def read():
        for line in p.stdout:
            found = re.search(r'http://[^\s",]+', line)
            if found and name not in urls:
                urls[name] = found[0]
            else:
                print(name, line, end="", flush=True)

    threading.Thread(target=read, daemon=True).start()


def wait_for(*names):
    while not all(name in urls for name in names):
        if any(p.poll() is not None for p in processes):
            stop()
        time.sleep(0.3)


def stop(*_):
    for p in processes:
        p.terminate()
    for p in processes:
        p.wait()
    sys.exit(0)


signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
for name, runtime in {"today": built.read_text(), "new": str(ROOT)}.items():
    run(name, "uv", "run", "--frozen", "leaf-dev", "preview", "--source", str(HERE / "board.html"),
        "--runtime", runtime, "--slot", *([f"board-choice-{name}-user", "--user"] if user else [f"board-choice-{name}"]))
wait_for("today", "new")

if not (target / "index.html").exists():
    subprocess.run([ROOT / "bin/leaf", "page", "init", "--package", "ui", target], env=env, check=True, stdout=subprocess.DEVNULL)
shutil.copytree(HERE / "page", target / "page", dirs_exist_ok=True)
text = (HERE / "index.html").read_text()
for name in ("today", "new"):
    text = text.replace("{{" + name + "}}", urls[name])
(target / "index.html").write_text(text)
if user:
    print("ready:", target, flush=True)
    while all(p.poll() is None for p in processes):
        time.sleep(1)
    stop()
run("page", str(ROOT / "bin/leaf"), "server", "run", "--lifetime", "temporary", str(target))
wait_for("page")
print("ready:", urls["page"], flush=True)
while all(p.poll() is None for p in processes):
    time.sleep(1)
stop()
