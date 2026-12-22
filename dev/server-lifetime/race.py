"""E5: random schedules of everything that starts, stops, claims or kills the servers of
one page, from three sessions at once, with a tab sending comments throughout.

After each round the page settles and the invariants are read:
- one server at most, and none left by a stop;
- where the holder still lives and its service is enabled, a prompt brings the page back
  at the address it always had;
- every comment the tab was told was accepted stands in the log once;
- no command hangs or crashes."""

import json
import random
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import psutil
from lab import Lab, get, wait

seed = int(sys.argv[1]) if len(sys.argv) > 1 else 1
rounds = int(sys.argv[2]) if len(sys.argv) > 2 else 6
rng = random.Random(seed)
lab = Lab(f"race-{seed}")
lab.direct = True
faults = []
SIDS = ("s1", "s2", "s3")


def say(*words):
    print(*words, flush=True)


try:
    page = lab.page(None, "alpha")
    for sid in SIDS:
        lab.session(sid)
    url = lab.serve(None, page, sid="s1")["url"]
    base, _, token = url.partition("/?t=")
    q = f"?t={token}"
    layer = get(f"{base}/api/state{q}")[1]["Leaf-Layer"]
    accepted, sent = [], []
    stop = threading.Event()

    def tab():
        number = 0
        while not stop.is_set():
            attempt = f"race-attempt-{seed:04d}-{number:06d}"
            sent.append(attempt)
            body = json.dumps(
                {"kind": "comment", "revision": 1, "text": attempt, "attempt": attempt}
            ).encode()
            while not stop.is_set():
                status, _, answer = get(
                    f"{base}/api/event{q}",
                    data=body,
                    timeout=30,
                    headers={"Content-Type": "application/json", "Leaf-Layer": layer},
                )
                if status == 200 and json.loads(answer).get("ok"):
                    accepted.append(attempt)
                    break
                if status is not None and status != 200:
                    faults.append(("tab", status, answer[:200]))
                time.sleep(0.3)
            number += 1
            time.sleep(0.5)

    threading.Thread(target=tab, daemon=True).start()

    def run(op, sid):
        t = time.monotonic()
        try:
            if op == "start":
                done = lab.leaf(None, "server", "start", page, sid=sid)
            elif op == "persistent":
                done = lab.leaf(
                    None, "server", "start", page, "--lifetime", "persistent", sid=sid
                )
            elif op == "stop":
                done = lab.leaf(None, "server", "stop", page, sid=sid)
            elif op == "claim":
                done = lab.leaf(None, "page", "claim", page, sid=sid)
            elif op == "release":
                done = lab.leaf(None, "page", "release", page, sid=sid)
            elif op == "init":
                done = lab.leaf(
                    None,
                    "page",
                    "init",
                    page,
                    "--package",
                    rng.choice(["reading", "diff"]),
                    sid=sid,
                )
            elif op == "prompt":
                done = lab.hook(
                    None,
                    sid,
                    "UserPromptSubmit",
                    prompt="hi",
                    prompt_id=f"p{rng.random()}",
                )
            elif op == "end":
                done = lab.session_end(None, sid)
            elif op == "kill-session":
                lab.sessions[sid].kill()
                lab.sessions[sid].wait()
                lab.session(sid)
                return op, sid, 0, "", round(time.monotonic() - t, 1)
            elif op == "kill-server":
                for server in lab.servers(page):
                    try:
                        server.kill()
                    except psutil.Error:
                        pass
                return op, sid, 0, "", round(time.monotonic() - t, 1)
            elif op == "kill-start":
                child = subprocess.Popen(
                    [*lab.launch(None), "server", "start", str(page)],
                    env=lab.session_env(sid),
                    cwd=lab.root,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                time.sleep(rng.random() * 4)
                child.kill()
                child.wait()
                return op, sid, 0, "", round(time.monotonic() - t, 1)
        except subprocess.TimeoutExpired:
            faults.append(("hang", op, sid))
            return op, sid, "hang", "", round(time.monotonic() - t, 1)
        out = (done.stdout + done.stderr).strip().replace(str(lab.root), "~")
        if "Traceback" in out or done.returncode not in (0, 1):
            faults.append(("crash", op, sid, done.returncode, out[-900:]))
        return (
            op,
            sid,
            done.returncode,
            out[:170] if done.returncode else "",
            round(time.monotonic() - t, 1),
        )

    OPS = (
        ["start"] * 4
        + ["stop"] * 2
        + ["claim"] * 2
        + ["release"]
        + ["persistent"]
        + ["init"] * 2
        + ["prompt"] * 4
        + ["end"] * 2
        + ["kill-session"] * 2
        + ["kill-server"] * 3
        + ["kill-start"] * 2
    )
    for number in range(rounds):
        jobs = [(rng.choice(OPS), rng.choice(SIDS)) for _ in range(9)]
        with ThreadPoolExecutor(3) as pool:
            for result in pool.map(lambda job: run(*job), jobs):
                say("  ", *result)
        time.sleep(4)
        servers = lab.servers(page)
        if len(servers) > 1:
            faults.append(("two servers", number, [s.pid for s in servers]))
        service = lab.service(page)
        claims = [
            json.loads(path.read_text())
            for path in (lab.root / "state/leaf/claims").glob("*@*.json")
        ]
        holder = claims[0]["id"] if claims else None
        say(
            f"round {number}: servers={len(servers)} enabled={service['enabled']} "
            f"lifetime={service['lifetime']} holder={holder} port={service['port']} accepted={len(accepted)}"
        )
        if service["enabled"] is False and servers and service["lifetime"] == "session":
            time.sleep(4)
            if lab.servers(page):
                faults.append(("server outlives a stop", number))
        who = holder or "s1"
        if service["enabled"] and holder:
            say("   prompt", run("prompt", holder))
        else:
            say("   start", run("start", who))
        status = wait(lambda: get(f"{base}/api/state{q}")[0] == 200, 40)
        if not status:
            faults.append(
                (
                    "page did not come back",
                    number,
                    holder,
                    lab.service(page),
                    run("start", who),
                )
            )
        if str(lab.service(page)["port"]) != base.rsplit(":", 1)[1]:
            faults.append(("address moved", number, lab.service(page)["port"]))
    time.sleep(3)
    stop.set()
    time.sleep(2)
    logged = [e.get("attempt") for e in lab.events(page) if e["kind"] == "comment"]
    lost = [a for a in accepted if logged.count(a) != 1]
    twice = [a for a in set(logged) if logged.count(a) > 1]
    say("accepted", len(accepted), "logged", len(logged), "lost", lost, "twice", twice)
    if not accepted:
        faults.append(("vacuous", "no comment was ever accepted"))
    for sid in SIDS:
        lab.sessions[sid].kill()
        lab.sessions[sid].wait()
    lab.leaf(None, "server", "stop", page)
    time.sleep(6)
    say(
        "left running",
        [" ".join(p.cmdline())[-120:] for p in lab.mine() if p.name() != "sleep"],
    )
    for line in (page / "observations.jsonl").read_text().splitlines():
        record = json.loads(line)
        if record["type"] in (
            "lifetime_check_failed",
            "page_listing_publication_failed",
        ):
            say("obs", json.dumps(record)[-600:])
finally:
    say("FAULTS", len(faults))
    # The tab's own refusals last, so they can't hide another fault.
    faults.sort(key=lambda fault: fault[0] == "tab")
    for fault in faults[:20]:
        say("  ", fault)
    lab.close()
