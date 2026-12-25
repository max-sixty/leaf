"""Log when each author first saves its page: watch_saves.py LOG.jsonl, run beside `eval run` (stop it when that ends).

Each line has a page directory, the seconds since the epoch its index.html first held text, and its size then.
`collect.py` measures from when the author was handed its prompt."""
import json
import sys
import time
from pathlib import Path

log, seen = Path(sys.argv[1]), set()
while True:
    for page in Path("/tmp").glob("leaf-eval-*/cwd/page/index.html"):
        try:
            size = page.stat().st_size
        except FileNotFoundError:
            continue
        if size and str(page) not in seen:
            seen.add(str(page))
            with log.open("a") as f:
                f.write(json.dumps({"page": str(page.parent), "at": time.time(), "bytes": size}) + "\n")
    time.sleep(0.5)
