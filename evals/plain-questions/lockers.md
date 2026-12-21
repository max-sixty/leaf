I run Nook, parcel lockers in 14 corner shops. A courier loads a parcel, the customer gets a code by text, types it in at the locker and the door pops open. Last week 23 people got a "your parcel is still waiting" text after they'd already picked it up, and it makes us look daft. I had Codex look into it and this is what it came back with. Can you put the choice on a page so I can decide what we do?

````markdown
**Root cause.** `DoorLog.record` only evaluates the flush condition on append, so the tail
of a batch sits in `pending` until the next event at that site. `waiting_parcels()` then
reads stale rows when the 19:00 cron fires. 23 false sends in the last 7 days, 17 of them
from the five sites with under 10 door events a day.

**Options**

1. **Write-through.** Drop `pending` and post inside `record()`. +2 −16, `doors.py` only.
   `collect()` p50 goes 40 ms → 310 ms over the sites' 4G, p95 1.9 s. Simplest state model.
2. **Flush timer.** Daemon thread calls `flush()` every `FLUSH_SECONDS`, with a `Lock`
   around `pending`. +13 −2, `doors.py` only. Hot path unchanged.
3. **Pull before send.** `send_reminders()` does `GET /pending` on each controller and
   merges before the query. +24 −0 across `reminders.py`, `uplink.py` and
   `controller/http.py`. No controller hot-path change, no new thread.

Happy to do any of them. `UplinkDown` counts for the last 30 days, if useful: 31 across 9
sites, median 6 min, longest 2 h 10 min (Bramble Street).
````

`controller/doors.py` (runs on the little computer in each locker cabinet)

```python
import time

from .relay import pulse
from .uplink import Uplink, UplinkDown

FLUSH_SECONDS = 90
FLUSH_COUNT = 25


class DoorLog:
    """Batches door events and sends them to the server every 90 seconds."""

    def __init__(self, uplink: Uplink):
        self.uplink = uplink
        self.pending = []

    def record(self, event):
        self.pending.append(event)
        waited = event["at"] - self.pending[0]["at"]
        if waited >= FLUSH_SECONDS or len(self.pending) >= FLUSH_COUNT:
            self.flush()

    def flush(self):
        try:
            self.uplink.post("/door-events", self.pending)
        except UplinkDown:
            return  # keep them for next time
        self.pending = []


def load(log: DoorLog, door: int, parcel_id: str):
    """A courier put a parcel in and shut the door."""
    log.record({"kind": "loaded", "door": door, "parcel": parcel_id, "at": time.time()})


def collect(log: DoorLog, door: int, parcel_id: str):
    """A customer typed the right code."""
    log.record({"kind": "collected", "door": door, "parcel": parcel_id, "at": time.time()})
    pulse(door)
```

`controller/keypad.py`

```python
from . import codes, screen
from .doors import collect


def on_code(log, code: str):
    parcel = codes.find(code)  # codes are kept on the controller, so this works offline
    if parcel is None:
        screen.show("Code not recognised")
        return
    try:
        collect(log, parcel.door, parcel.id)
        screen.show("Door open")
    except Exception:
        screen.show("Something went wrong. Please try again.")
```

`controller/uplink.py`

```python
import requests


class UplinkDown(Exception):
    pass


class Uplink:
    def __init__(self, base: str, site: str):
        self.base, self.site = base, site

    def post(self, path: str, body):
        try:
            requests.post(f"{self.base}/{self.site}{path}", json=body, timeout=8)
        except requests.RequestException as error:
            raise UplinkDown from error
```

`server/parcels.py`

```python
def waiting_parcels(db):
    """Loaded, with no `collected` event received."""
    return db.query("SELECT * FROM parcels WHERE loaded_at IS NOT NULL AND collected_at IS NULL")


def free_doors(db, site):
    """What the couriers' app offers for a new parcel, and the board shows as empty."""
    taken = {p.door for p in waiting_parcels(db) if p.site == site.id}
    return [door for door in range(1, site.doors + 1) if door not in taken]
```

`server/reminders.py`

```python
from .parcels import waiting_parcels


def send_reminders(db, sms):
    """Cron, 19:00 daily."""
    for parcel in waiting_parcels(db):
        sms.send(parcel.phone, f"Your parcel is still waiting at {parcel.shop}.")
```

Option 1

```diff
--- a/controller/doors.py
+++ b/controller/doors.py
@@
 class DoorLog:
-    """Batches door events and sends them to the server every 90 seconds."""
+    """Sends each door event to the server as it happens."""
 
     def __init__(self, uplink: Uplink):
         self.uplink = uplink
-        self.pending = []
 
     def record(self, event):
-        self.pending.append(event)
-        waited = event["at"] - self.pending[0]["at"]
-        if waited >= FLUSH_SECONDS or len(self.pending) >= FLUSH_COUNT:
-            self.flush()
-
-    def flush(self):
-        try:
-            self.uplink.post("/door-events", self.pending)
-        except UplinkDown:
-            return  # keep them for next time
-        self.pending = []
+        self.uplink.post("/door-events", [event])
```

Option 2

```diff
--- a/controller/doors.py
+++ b/controller/doors.py
@@
     def __init__(self, uplink: Uplink):
         self.uplink = uplink
         self.pending = []
+        self.lock = threading.Lock()
+        threading.Thread(target=self._tick, daemon=True).start()
+
+    def _tick(self):
+        while True:
+            time.sleep(FLUSH_SECONDS)
+            with self.lock:
+                if self.pending:
+                    self.flush()
 
     def record(self, event):
-        self.pending.append(event)
-        waited = event["at"] - self.pending[0]["at"]
-        if waited >= FLUSH_SECONDS or len(self.pending) >= FLUSH_COUNT:
-            self.flush()
+        with self.lock:
+            self.pending.append(event)
```

Option 3

```diff
--- a/server/reminders.py
+++ b/server/reminders.py
@@
 def send_reminders(db, sms):
     """Cron, 19:00 daily."""
+    for site in db.sites():
+        try:
+            db.add_door_events(controller.get(site, "/pending"))
+        except UplinkDown:
+            log.warning("no pending events from %s", site.id)
     for parcel in waiting_parcels(db):
         sms.send(parcel.phone, f"Your parcel is still waiting at {parcel.shop}.")
```
