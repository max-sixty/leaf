"""Writes the incident's `folder/app.log` and `folder/alerts.csv`, the same each time.

    python3 dev/real-job/pages/incident/make.py
"""

import csv
import random
from datetime import UTC, datetime, timedelta
from pathlib import Path

FOLDER = Path(__file__).resolve().parent / "folder"
R = random.Random(1221)
START = datetime(2026, 12, 21, 21, 30, tzinfo=UTC)
END = START + timedelta(hours=3)
STOCK_OUT = datetime(2026, 12, 21, 22, 35, 48, tzinfo=UTC)
STOCK_BACK = datetime(2026, 12, 21, 23, 31, 22, tzinfo=UTC)
CO_OUT = datetime(2026, 12, 21, 22, 44, 12, tzinfo=UTC)
CO_BACK = datetime(2026, 12, 21, 23, 5, 37, tzinfo=UTC)
SKUS = [f"{a}-{n}" for a in ("BOOT", "TENT", "SOCK", "LAMP", "COAT", "PACK") for n in (110, 214, 305, 412)]
rows: list[tuple[datetime, str]] = []


def log(at: datetime, level: str, service: str, text: str) -> None:
    rows.append((at, f"{level:<5} {service:<8} {text}"))


def stock_ms(at: datetime) -> int:
    """How long an availability query takes: quick before 3.14.0, then slower as answers
    kept from before it run out and the database fills, and quick soon after it's gone."""
    minutes = (at - STOCK_OUT).total_seconds() / 60
    since = (at - STOCK_BACK).total_seconds()
    if minutes < 0 or since > 110:
        return R.randint(18, 64)
    if minutes < 2:
        return R.randint(30, 420)
    if minutes < 11:
        return round(R.uniform(0.55, 1.25) * (300 + 370 * minutes))
    return round(R.triangular(2900, 14000, 7600))


order, basket = 481200, 0
waiting: list[tuple[datetime, str, int]] = []
moment = START
while moment < END:
    busy = 3.3 if moment.hour == 22 or moment.hour == 21 else 2.9 if moment.hour == 23 else 1.7
    moment += timedelta(seconds=R.expovariate(busy / 60))
    basket += 1
    waiting.append((moment, f"b{70000 + basket * 7 + R.randint(0, 5)}", 1))
waiting.sort()
while waiting:
    at, name, tries = waiting.pop(0)
    if at >= END:
        continue
    host = R.choice(("co-1", "co-2", "co-3"))
    version = "8.2.1" if host == "co-1" and CO_OUT < at < CO_BACK else "8.2.0"
    who = f"{host} v{version} basket={name}"
    if version == "8.2.1":
        log(at - timedelta(milliseconds=R.randint(400, 900)), "INFO", "checkout", f"{who} address lookup ok {R.randint(90, 240)}ms")
    took, sku = stock_ms(at), R.choice(SKUS)
    old = STOCK_OUT < at < STOCK_BACK
    ver = "3.14.0" if old else "3.13.2"
    if took > 1000:
        # Once 3.14.0 is gone a query reads one row again, but waits for the ones before it.
        read = R.randint(4_080_000, 4_160_000)
        log(at + timedelta(milliseconds=took), "WARN", "stock", f"v{ver} slow query availability sku={sku} {took}ms rows_read={read if old else 1}")
    else:
        log(at + timedelta(milliseconds=took), "INFO", "stock", f"v{ver} availability sku={sku} {took}ms")
    if took > 5000:
        log(at + timedelta(milliseconds=5000 + R.randint(1, 9)), "ERROR", "checkout", f"{who} stock.reserve timed out after 5000ms, 503 returned")
        if tries < 4 and R.random() < 0.62:
            waiting.append((at + timedelta(seconds=R.randint(20, 260)), name, tries + 1))
            waiting.sort()
        continue
    if took > 2000:
        log(at + timedelta(milliseconds=took + 3), "WARN", "checkout", f"{who} stock.reserve slow {took}ms")
    order += 1
    paid = at + timedelta(milliseconds=took + R.randint(300, 900))
    if R.random() < 0.035:
        log(paid - timedelta(milliseconds=200), "WARN", "payments", "v5.4.3 card provider 502, retry 1")
    log(paid, "INFO", "payments", f"v5.4.3 charge ok order=TF-{order} £{R.randint(12, 240)}.{R.choice(('00', '50', '95', '99'))}")
    log(paid + timedelta(milliseconds=R.randint(8, 60)), "INFO", "checkout", f"{who} order placed order=TF-{order}")

at = START
while at < END:
    log(at + timedelta(seconds=R.uniform(0, 20)), "INFO", "worker", f"v2.9.1 order emails sent={R.randint(2, 19)} waiting={R.randint(120, 340) if 20 < (at - START).total_seconds() / 60 < 28 else R.randint(0, 6)}")
    at += timedelta(minutes=2)
at = START + timedelta(minutes=15)
while at < END:
    log(at, "INFO", "worker", "v2.9.1 gift card batch started")
    at += timedelta(minutes=45)
at = START
while at < END:
    hot = STOCK_OUT + timedelta(minutes=5) < at < STOCK_BACK + timedelta(minutes=2)
    warm = STOCK_OUT < at <= STOCK_OUT + timedelta(minutes=5)
    log(at + timedelta(seconds=1), "INFO", "stock", f"db cpu={R.randint(93, 100) if hot else R.randint(48, 85) if warm else R.randint(17, 31)}% connections={R.randint(56, 60) if hot else R.randint(9, 16)}/60")
    log(at + timedelta(seconds=R.uniform(2, 50)), "INFO", "web", f"v41.6.2 pages={R.randint(310, 470)} errors=0 p95={R.randint(110, 190)}ms")
    at += timedelta(minutes=1)
for when, service, text in (
    (STOCK_OUT, "stock", "v3.14.0 started, availability reads view stock_less_reservations"),
    (STOCK_BACK, "stock", "v3.13.2 started, availability reads table stock_levels"),
    (CO_OUT, "checkout", "co-1 v8.2.1 started, address lookup on"),
    (CO_BACK, "checkout", "co-1 v8.2.0 started"),
):
    log(when, "INFO", service, text)
rows.sort(key=lambda r: r[0])
(FOLDER / "app.log").write_text(
    "".join(f"{at:%Y-%m-%dT%H:%M:%S}.{at.microsecond // 1000:03d}Z {text}\n" for at, text in rows)
)

# The alerting tool's clock is an hour ahead of everything else, and says so nowhere.
ALERTS = [
    ("21 09:00:10", "21 09:41:55", "web", "certificate expires in 21 days", "warning", "mailbox"),
    ("21 14:07:30", "21 15:20:12", "worker", "disk over 75%", "warning", "mailbox"),
    ("21 21:51:20", "21 21:58:20", "worker", "order emails waiting over 100", "warning", "mailbox"),
    ("21 22:40:05", "21 23:36:05", "stock", "slowest 5% of queries over 1s", "warning", "mailbox"),
    ("21 22:42:35", "21 23:34:35", "stock", "database CPU over 90%", "warning", "mailbox"),
    ("21 22:48:40", "21 23:36:40", "checkout", "slowest 5% of requests over 3s", "warning", "mailbox"),
    ("21 22:50:15", "21 23:37:15", "checkout", "error rate over 5% for 2 minutes", "critical", "pager"),
    ("21 22:56:10", "21 23:39:10", "checkout", "orders per minute under 2 for 10 minutes", "critical", "pager"),
    ("21 22:57:05", "21 23:40:05", "payments", "charges per minute under 2 for 10 minutes", "warning", "mailbox"),
]  # fmt: skip
with (FOLDER / "alerts.csv").open("w", newline="") as out:
    table = csv.writer(out, lineterminator="\n")
    table.writerow(["fired", "cleared", "service", "alert", "level", "sent_to"])
    for fired, cleared, *rest in ALERTS:
        shown = [
            datetime.strptime(f"2026-12-{t}", "%Y-%m-%d %H:%M:%S") + timedelta(hours=1)
            for t in (fired, cleared)
        ]
        table.writerow([*map(str, shown), *rest])
