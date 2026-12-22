"""E11: ten pages held by one session, everything killed, then the session resumes and
prompts. How many pages each prompt brings back, and what the turn hears."""

import json
import re
import time

import psutil
from lab import Lab, get, sig, wait

lab = Lab("ten")
lab.direct = True
try:
    pages = [lab.page(None, f"page-{n}") for n in range(10)]
    lab.session("s1")
    urls = [lab.serve(None, page, "--alongside", sid="s1")["url"] for page in pages]
    time.sleep(8)
    servers = lab.servers()
    print(
        "servers",
        len(servers),
        "rss MB",
        [p.memory_info().rss // 2**20 for p in servers],
        "threads",
        [p.num_threads() for p in servers],
        "fds",
        [p.num_fds() for p in servers],
    )
    before = [p.cpu_times() for p in servers]
    time.sleep(30)
    after = [p.cpu_times() for p in servers]
    print(
        "idle CPU ms/s each",
        [
            round((b.user + b.system - a.user - a.system) / 30 * 1000, 1)
            for a, b in zip(before, after)
        ],
    )
    for server in servers:
        sig(server)
    lab.sessions["s1"].kill()
    lab.sessions["s1"].wait()
    lab.session("s1")
    for number in range(4):
        t = time.monotonic()
        prompt = lab.hook(
            None, "s1", "UserPromptSubmit", prompt="hi", prompt_id=f"p{number}"
        )
        took = time.monotonic() - t
        time.sleep(1)
        up = [get(url)[0] == 200 for url in urls]
        said = json.loads(prompt.stdout) if prompt.stdout.strip() else {}
        context = said.get("hookSpecificOutput", {}).get("additionalContext", "")
        print(
            f"prompt {number}: {took:.1f} s, rc {prompt.returncode}, {sum(up)} of 10 up"
        )
        print("   ", re.sub(r"/\S*/pages/", "", context)[:900])
        if all(up):
            break
finally:
    lab.close()
