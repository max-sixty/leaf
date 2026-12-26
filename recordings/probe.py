import sys, tempfile, json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'dev/history_fuzz'))
import hurried
from hurried import *
def run(fn, engine='chromium', window='wide'):
    with sync_playwright() as pw:
        b=getattr(pw,engine).launch()
        h=Hurried(Path(tempfile.mkdtemp(prefix="lq", dir="/dev/shm"))/"w", {"browser":engine,"window":window}, pw, b)
        try:
            h.start(); h.start_round("x"); fn(h, h.tabs[0])
        finally:
            print(*h.log,sep='\n'); h.close(); b.close()
