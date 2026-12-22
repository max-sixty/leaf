You look after `lido`, the booking system for Eastmere Lido. The user runs the pool and set
you to work through the backlog this morning. Most of it is merged. These six are still
open, and your notes on them are below. Write a Leaf page for the user to open when they're
back at their desk, so that the rest can get done.

```markdown
### #212 `HOLDS` doesn't survive a restart

`holds.py` keeps holds in a module-level dict (`HOLDS`, TTL 600 s). Every deploy restarts the
worker and empties it. 14 `hold-expired` mails in the last 30 days, 11 of them within 10 min
of a deploy. 13 deploys in that window, all 09:00–18:00. 2 OOM restarts as well.

- (a) Move `HOLDS` to SQLite. +38 −12 in `holds.py`, one migration. `/hold` p50 1.1 → 7 ms.
- (b) Keep the dict, gate `deploy.sh` to 04:00. +3 in `deploy.sh`. Doesn't cover OOM.
- (c) Leave.

I'd take (a). If (a): own `holds` table, or a nullable `held_until` on `slots`? Table is
cleaner, column saves a join. Also could raise the TTL to 900 s while in there.

### #198 Case-variant duplicates in `members`

`members.email` isn't folded, so `Jo@…` and `jo@…` are two rows. 212 pairs.

- (a) Merge migration plus `lower()` on insert. +31, one-off, 0.4 s on a copy of prod.
- (b) `lower()` on insert only. +2. Existing pairs stay.
- (c) Leave.

(a) gets us a `UNIQUE` index at last.

### #205 Stale `/timetable`

`@cached(3600)` on both timetable routes, so a publish can take `max-age` to show.

- (a) `@cached(60)`. ±2. Origin goes 0.4 → 5 rps at peak, box is fine to ~200.
- (b) `cdn.purge("/timetable")` in `publish()`. +4, needs the CDN token in the worker env.
- (c) Leave.

### #221 `requests` → `httpx`

Only the payments client and the weather widget use it. `requests` works. `httpx` gives one
timeout object and matches the other repo. +22 −25, tests pass either way.

### #226 `LOG_KEEP`

Worker logs rotate out after 14 days. 30 would have helped twice when tracing a bug. 40 MB a
day, disk is 80% free. 14 or 30?

### #230 `CANCEL_BEFORE`

`CANCEL_BEFORE = timedelta(hours=2)`. Issue asks for 12. 61 bookings last month were cancelled
between 12 h and 2 h before a session that had been full; 38 of those places were booked again.

- (a) 12 h. ±1.
- (b) 24 h. ±1. What the leisure centre does.
- (c) Leave at 2 h.
```

`holds.py`

```python
HOLDS = {}  # hold_id -> Hold


def hold(slot, email):
    """A place kept for somebody while they pay."""
    h = Hold(uuid4().hex, slot, email, expires=time.time() + 600)
    HOLDS[h.id] = h
    return h


def confirm(payment):
    """Called when the card payment has gone through."""
    h = HOLDS.pop(payment.hold_id, None)
    if h is None or h.expires < time.time():
        payments.refund(payment)
        mail.send(payment.email, "hold-expired")
        return None
    return bookings.create(h.slot, h.email)
```

`migrations/0031_merge_members.sql`, for #198 (a)

```sql
-- members(id, email, name, last_seen, visits_left)
CREATE TEMP TABLE keep AS
  SELECT id, lower(email) AS email FROM members m
  WHERE last_seen = (SELECT max(last_seen) FROM members WHERE lower(email) = lower(m.email));

UPDATE bookings SET member_id = (
  SELECT keep.id FROM keep JOIN members old ON keep.email = lower(old.email)
  WHERE old.id = bookings.member_id);

DELETE FROM members WHERE id NOT IN (SELECT id FROM keep);
UPDATE members SET email = lower(email);
CREATE UNIQUE INDEX members_email ON members(email);
```

`passes.py`

```python
def buy_ten_swims(member):
    db.execute(
        "UPDATE members SET visits_left = visits_left + 10 WHERE id = ?", member.id
    )


def swim(member):
    if member.visits_left == 0:
        raise NoVisitsLeft(member)
    db.execute(
        "UPDATE members SET visits_left = visits_left - 1 WHERE id = ?", member.id
    )
```

`cancel.py`

```python
CANCEL_BEFORE = timedelta(hours=2)


def cancel(booking):
    if booking.starts_at - now() < CANCEL_BEFORE:
        raise TooLate(booking)  # "It's too late to cancel this swim."
    bookings.delete(booking)
    if booking.paid_by == "pass":
        db.execute(
            "UPDATE members SET visits_left = visits_left + 1 WHERE id = ?",
            booking.member_id,
        )
    else:
        payments.refund(booking.payment)
```

`timetable.py`

```python
@app.get("/timetable")
@cached(3600)
def timetable():
    return render("timetable.html", weeks=db.timetable())


@app.get("/timetable/today")  # the screen in the foyer reloads this every minute
@cached(3600)
def today():
    return render("today.html", sessions=db.timetable(date.today()))


def publish(changes):
    db.save_timetable(changes)
```

`cdn.py`

```python
def purge(path):
    """Drop one cached path, matched exactly."""
    api.post("/purge", {"url": BASE + path})
```

Counts from a copy of the database: 37 of the 212 pairs have `visits_left > 0` on both rows.
