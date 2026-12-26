"""The figures each request rests on, worked out once: `python3 -B work.py REQUEST` prints the sheet every checker gets.
Checkers can call the functions with other settings, as in `python3 -c "from work import *; print(beds(depth=30))"`.
FILES is the folder holding the author's files for the request."""
import collections
import datetime as dt
import json
import math
import re
import sys
from pathlib import Path

D = dt.date
FILES = Path(__file__).resolve().parent / "files"


# cabin-split
NIGHTS = dict(Jess=4, Tom=4, Priya=2, Sam=3, Ali=4, Beth=2, Marcus=1)


def cabin(nights=NIGHTS, tub=("Jess", "Tom", "Ali", "Beth", "Marcus"), cabin=1120, cleaning=84, food=9, hot_tub=150):
    """What each person owes; `food` is per person per night. Someone on 0 nights is taken as not coming."""
    here = {p: n for p, n in nights.items() if n}
    total = sum(here.values())
    share = [p for p in tub if p in here]
    return {p: dict(cabin=round(cabin * n / total, 2), cleaning=round(cleaning / len(here), 2), food=food * n, tub=round(hot_tub / len(share), 2) if p in share else 0,
                    owes=round(cabin * n / total + cleaning / len(here) + food * n + (hot_tub / len(share) if p in share else 0), 2)) for p, n in here.items()}


# cubs-trip
def cubs(cubs=26, adults=5, coach=465, cave_cub=11.5, cave_adult=15, one_free_per=10, hat=1.5, lunch=2.8, badge=1.35, fund=120):
    free = min(adults, cubs // one_free_per) if one_free_per else 0
    people = cubs + adults
    lines = dict(coach=coach, caves_cubs=cubs * cave_cub, caves_adults=(adults - free) * cave_adult, hats=people * hat, lunches=people * lunch, badges=cubs * badge)
    cost = sum(lines.values())
    return dict(people=people, adults_free=free, **{k: round(v, 2) for k, v in lines.items()}, cost=round(cost, 2), after_fund=round(cost - fund, 2), break_even_per_cub=round((cost - fund) / cubs, 4), at_20_short_by=round(cost - fund - 20 * cubs, 2))


# night-jobs: name -> (start in minutes after midnight UTC, minutes, big)
JOBS = dict(backup_full=(60, 95, 1), sync_suppliers=(90, 40, 0), stock_recount=(120, 70, 1), invoices_pdf=(135, 25, 0), reindex_search=(150, 55, 1), sales_rollup=(180, 45, 1), report_email=(210, 5, 0))
SUNDAY = dict(JOBS, vacuum_tables=(180, 150, 1))
clock = lambda m: f"{int(m) // 60 % 24:02d}:{int(m) % 60:02d}"


def jobs(moved=None, sunday=False):
    """Start times as {"stock_recount": "02:40"} in UTC over the crontab's own; ends, and how many big ones run at once.
    A start from 18:00 on counts as the evening before."""
    table = dict(SUNDAY if sunday else JOBS)
    for name, at in (moved or {}).items():
        h, m = map(int, at.split(":"))
        table[name] = (h * 60 + m - (1440 if h >= 18 else 0), *table[name][1:])
    edges = sorted({t for s, n, big in table.values() for t in (s, s + n)})
    spans, most = [], 0
    for a, b in zip(edges, edges[1:]):
        on = [j for j, (s, n, big) in table.items() if big and s <= a and s + n >= b]
        most = max(most, len(on))
        if len(on) > 2:
            spans.append(f"{clock(a)}-{clock(b)} {'+'.join(on)}")
    last = max(s + n for s, n, _ in table.values())
    return dict(ends={j: f"{clock(s)}-{clock(s + n)}" for j, (s, n, _) in table.items()}, most_big_at_once=most, three_or_more=spans,
                last_ends_utc=clock(last), gdansk_winter=clock(last + 60), gdansk_summer=clock(last + 120), report_after_rollup=table["report_email"][0] >= sum(table["sales_rollup"][:2]))


# raised-beds
BEDS = [(2.4, 1.2)] * 3 + [(3.6, 0.6)]


def beds(depth=25, beds=BEDS, parts=(6, 3, 1), barrows=6, barrow=85, bag=700, topsoil=52, compost=61, sand=3.2, sand_litres=16, delivery=35, per_lorry=4, extra=0):
    """`depth` of soil in cm; `parts` topsoil, compost, sand; `extra` a share more, as 0.1 for settling."""
    area = sum(a * b for a, b in beds)
    litres = area * depth * 10 * (1 + extra)
    t, c, s = (litres * p / sum(parts) for p in parts)
    up = lambda x: math.ceil(round(x, 6))
    tb, cb, sb = up(t / bag), up(max(0, c - barrows * barrow) / bag), up(s / sand_litres)
    runs = up((tb + cb) / per_lorry)
    return dict(area_m2=round(area, 3), litres=round(litres), topsoil_l=round(t), compost_l=round(c), sand_l=round(s), topsoil_bags=tb, compost_bags=cb, sand_bags=sb, deliveries=runs,
                cost=round(tb * topsoil + cb * compost + sb * sand + runs * delivery, 2), without_delivery=round(tb * topsoil + cb * compost + sb * sand, 2))


# kitchen-dates
HOLIDAYS = {D(2027, 3, 26), D(2027, 3, 29)}


def working(after, n):
    d, days = after, []
    while len(days) < n:
        d += dt.timedelta(1)
        if d.weekday() < 5 and d not in HOLIDAYS:
            days.append(d)
    return days


def kitchen(start=D(2027, 3, 8), units=D(2027, 3, 23), worktop_days=10, fit_days=4, dry=7):
    out = working(start - dt.timedelta(1), 2)
    marek = working(out[-1], 3)
    plaster = working(marek[-1], 2)
    fit = working(units, fit_days)
    measure = working(fit[-1], 1)
    top = working(measure[-1], worktop_days)
    sink = working(top[-1], 1)
    tiles = working(sink[-1], 2)
    show = lambda ds: " to ".join(dict.fromkeys(f"{d:%a %d %b}" for d in (ds[0], ds[-1])))
    return {"old kitchen out": show(out), "Marek first": show(marek), "plaster": show(plaster), "dry until the end of": f"{plaster[-1] + dt.timedelta(dry):%a %d %b}", "units delivered": show([units]),
            "Neil fits": ", ".join(f"{d:%a %d %b}" for d in fit), "worktop measured": show(measure), "worktop fitted": show(top[-1:]), "sink and hob": show(sink), "tiles": show(tiles),
            "nights without water": (sink[0] - out[0]).days, "days from his parents' arrival (10 April) to the sink": (sink[0] - D(2027, 4, 10)).days}


# van-choice
def fuel(mpg, miles=22000, litre=1.42):
    return miles / mpg * 4.54609 * litre


def vans(miles=11000, litre=1.42, resale=6500, repair=2340, clutch=780, move=650, saved=6000):
    f = lambda mpg: fuel(mpg, miles * 2, litre)
    left = 24 * 179.5
    over = max(0, miles - 8000) * 2 * .09 * 1.2
    parts = {
        "repair": dict(repair=repair, clutch=clutch, tax=690, insurance=1780, fuel=f(28)),
        "used": dict(down=3500, payments=24 * 179.5, move=move, tax=690, insurance=2040, fuel=f(40)),
        "lease": dict(rent=29 * 289 * 1.2, over_mileage=over, move=move, insurance=2040, fuel=f(42), scrap=-200),
    }
    totals = {k: round(sum(v.values())) for k, v in parts.items()}
    return dict(parts={k: {n: round(x) for n, x in v.items()} for k, v in parts.items()}, paid_over_two_years=totals, used_after_selling_and_clearing=round(totals["used"] - resale + left), still_owed_on_used=left,
                savings_left_day_one=dict(repair=saved - repair, used=saved - 3500 - move, lease=round(saved - 6 * 289 * 1.2 - move + 200), lease_without_scrap=round(saved - 6 * 289 * 1.2 - move)),
                without_fuel={k: round(sum(x for n, x in v.items() if n != "fuel")) for k, v in parts.items()}, lease_month_with_vat=289 * 1.2, lease_upfront=6 * 289 * 1.2)


def show(value, indent="  "):
    if isinstance(value, dict):
        return "\n".join(f"{indent}{k}: {v}" for k, v in value.items())
    return f"{indent}{value}"


def sheet(name):
    out = []
    say = lambda *a: out.append(" ".join(map(str, a)))
    if name == "bike-notes":
        rows = [l for l in (FILES / "notes.txt").read_text().splitlines() if re.match(r"\d", l)]
        say(f"{len(rows)} dated notes from {len(rows) - 1} people: the courier, Dev, is there twice (5 and 11 Dec).")
        say("Didn't know when the bike would be ready, or wants to be told: Dawes (2 Dec), Dev (5 and 11 Dec), Fran (8 Dec), Brompton (12 Dec), nurse (15 Dec, slept through the call), Mr Osei (19 Dec): 6 people, 7 notes.")
        say("Couldn't tell the services apart: the fixie lad (came back because of it), the student, the BMX lad: 3. Two bikes, so did it twice: the mum, the triathlon woman: 2.")
        say("An app: the nurse, maybe, for the reminders; Mr Hollis wouldn't use one. Nobody else mentions one. Wants to pay when booking: the student, 1.")
        say("Said booking itself was fine or good: Dawes, fixie, Brompton, nurse (likes that she can at 3 am), triathlon ('otherwise good').")
    if name == "cabin-split":
        say("As described:", sum(NIGHTS.values()), "nights in all; £1,120 / 20 = £56 a night; £84 / 7 = £12; tub £150 / 5 = £30.")
        say(show(cabin()))
        say("Total", round(sum(v["owes"] for v in cabin().values()), 2), "(food 20 x £9 = £180). Marcus without the tub £77. Paid so far: Jess £1,204 (cabin, cleaning), Ali £150; Jess will also buy the food (£180, an estimate).")
        say("If Tom drops a night: cabin", round(1120 / 19, 2), "a night. Function: cabin(nights={...}, tub=(...), cabin=, cleaning=, food=, hot_tub=).")
    if name == "cubs-trip":
        say(show(cubs()))
        say("The coach has 29 seats for 31 people. 13 March 2027 is a", D(2027, 3, 13).strftime("%A") + ".", "Children go in tens for free adults: 26 gives 2, 30 gives 3.")
        say("Function: cubs(cubs=, adults=, coach=, fund=, ...).")
    if name == "dads-train":
        say("20 February 2027 is a", D(2027, 2, 20).strftime("%A"), "and the 19th a", D(2027, 2, 19).strftime("%A") + ". The booking is for Saturday 20.")
        say("10:23 to 12:52 is 2 h 29; 12:52 to 13:03 is 11 minutes; 13:03 to 15:14 is 2 h 11; door to door 4 h 51.")
        say("The second train is shown as going to Newcastle, and he gets off at York. Assistance meets him at the door of coach C.")
    if name == "deposit":
        c = dict(carpet=310, paint=180, clean=140, oven=65, blind=45, key=25)
        say("Charges", c, "add to", sum(c.values()), "against the $640 he gives. 1450 - 640 =", 1450 - 640, "; 1450 - 765 =", 1450 - 765, "; 765 - 640 =", 125)
        say("Tenancy", D(2023, 8, 1), "to", D(2026, 10, 31), "= 39 months. List sent", D(2026, 12, 4), "=", (D(2026, 12, 4) - D(2026, 10, 31)).days, "days after the end; 30 days ran out on", D(2026, 11, 30), "(4 days late). Lease 11: a deduction not on a list sent in time may not be taken.")
        say("Carpet: 'stain by closet approx 8 in.' and doorway worn at move-in, the same at move-out. Paint: 6 small nail holes and scuffs, wear and tear under lease 13 after 24 months; repainted June 2023.")
        say("Oven: clean at move-in, greasy at move-out; charged in 'Full clean incl. oven' and again at $65. Blind: 2 working at move-in, left one snapped and bent at move-out. Keys: 2 mailbox given, 1 back; lease 14 allows cost, up to $25. Fridge shelf was cracked and the tub chipped at move-in.")
        say("T. Marsh was present for the first half of the move-out and signed it.")
    if name == "dog-pills":
        say("Tue 5 Jan 2027 is the operation. Weekdays:", ", ".join(f"{D(2027, 1, d):%a %d}" for d in range(5, 19)))
        say("Clavaseptin: twice a day for 10 days = 20 doses, first Tue 5 night, so the last is Fri 15 morning. The box holds 14: if Tuesday's came from the box it runs out with the morning dose on Tue 12 Jan, if not with the evening one on Tue 12; 6 (or 5) short.")
        say("Meloxicam: Wed 6 to Tue 12, 7 breakfasts. Gabapentin: every 8 hours to the end of Sun 10; Wed 6 to Sun 10 is 15 tablets, out of 30. Owners away Fri 8 to Sun 17. Stitches out Fri 15 at 10.20, while they're away.")
        say("Pam has him from the 8th: meloxicam is left for Fri 8 to Tue 12 = 5 breakfasts; gabapentin Fri 8 to Sun 10. Vets Mon to Sat 8 to 7: Sundays need the out-of-hours number.")
    if name == "friday-outage":
        say("Checkout failed 13:07 to 13:38 UTC = 31 minutes = 14:07 to 14:38 in the office. Fri 11 Dec 2026. Alert at 13:09, 2 minutes in; the cause found 13:24; rollback begun 13:31, live 13:38 (7 minutes).")
        say(f"212 hit the error, 131 came back and bought by 14:40 ({131 / 212:.0%}), 81 hadn't ({81 / 212:.0%}). Card payments: about 7 in 10 failed, those with a postcode on file; cards with none went through, and PayPal was fine. Nobody was charged for a failed order; carts are kept 7 days (to Fri 18 Dec).")
        say("Status page at 13:58 UTC (14:58 office), 20 minutes after the fix and 51 after the start. Support had 11 tickets at 13:21. Exported Mon 14 Dec. Promised: deploy stops itself by Fri 18; test cards with postcodes the same day; the 81 to be emailed Monday 14; three more have the status page login.")
        say("'Since 2' is 14:00 office time = 13:00 UTC, the start of the real outage and not two hours. Nobody in the channel says the promised work was done, except the login.")
    if name == "kitchen-dates":
        say(show(kitchen()))
        say("Easter 2027: Good Friday 26 March, Easter Monday 29 March. Function: kitchen(worktop_days=, fit_days=, units=date).")
        say("Drying is counted in calendar days, from the day after the plaster.")
    if name == "night-jobs":
        for label, on in (("Weekday", False), ("Sunday", True)):
            say(label + ":")
            say(show(jobs(sunday=on)))
        say("archive_year is '0 4 30 2 *', 30 February, so it never runs. vacuum_tables 03:00-05:30 on Sundays. Gdansk is UTC+1 in winter and UTC+2 in summer: 6:00 there is 05:00 UTC in winter, 04:00 in summer. price_feed: 3 minutes every quarter hour, not big. sales_rollup ends 03:45, report_email starts 03:30.")
        say("Big minutes on a weekday: 95+70+55+45 =", 95 + 70 + 55 + 45, "; on a Sunday, with vacuum,", 95 + 70 + 55 + 45 + 150, "; with archive_year 120 more.")
        say('Function: jobs({"stock_recount": "02:40"}, sunday=True) checks any set of start times.')
    if name == "pickup-board":
        say("12 orders. Not paid: Lindqvist cake 48, T. Okafor 55.20, Novak 22.40, Doyle 19.60 = 145.20, four orders. Paid: 8. Due before 9: 5. Two Okafors (08.00 paid, T. at 08.45 not) and two Lindqvists (08.15 not, 10.00 paid).")
        say("The paid orders' prices aren't given. Loaves of sourdough: 2+1+2 (sliced)+1 = 6. Croissants 6+24 = 30.")
    if name == "raised-beds":
        say("Two 15 cm boards are 30 cm, not 40; 5 cm short of the top is 25 cm of soil (35 if they really were 40).")
        for depth in (20, 25, 30, 35):
            say(f"{depth} cm, all beds, 6-3-1:", beds(depth))
        say("25 cm without the long bed:", beds(25, BEDS[:3]))
        say("25 cm, 5-3-1:", beds(25, parts=(5, 3, 1)))
        say("25 cm, 5-4-1:", beds(25, parts=(5, 4, 1)))
        say("Own compost 6 x 85 = 510 litres. A bag of topsoil weighs 900 kg, over the trailer's 500. 9 January 2027 is a", D(2027, 1, 9).strftime("%A") + ". Volumes are the finished mix with no settling. Function: beds(depth=, beds=BEDS[:3], parts=(6,3,1), barrows=, extra=0.1, ...).")
    if name == "recipe-issues":
        issues = json.loads((FILES / "issues.json").read_text())
        size = lambda i: next(l[-1] for l in i["labels"] if l.startswith("size/"))
        win = [i["number"] for i in issues if "windows" in i["labels"]]
        say(len(issues), "issues:", dict(collections.Counter(size(i) for i in issues)), "; kinds:", dict(collections.Counter(l for i in issues for l in i["labels"] if not l.startswith("size/"))), "; Windows ones:", win)
        rest = [i for i in issues if i["number"] not in win]
        say("Without Windows:", len(rest), dict(collections.Counter(size(i) for i in rest)), "; all their S and M come to", sum({"S": 1, "M": 4, "L": 0}[size(i)] for i in rest), "hours at 1 and 4.")
        say("By thumbs up:", ", ".join(f"#{i['number']} {i['title']} ({size(i)}, {i['thumbs_up']}, opened {i['opened']}, {'/'.join(l for l in i['labels'] if not l.startswith('size/'))})" for i in sorted(issues, key=lambda i: -i["thumbs_up"])))
        say("#97 is #41 (import drops the half). #52 on its branch folds accents, so finishing it settles #79. #66 is marked S but needs accounts, #12, L. #84: backups leave the photos out, so every backup made so far has none. The weekend is 12 hours.")
    if name == "refund-pr":
        sys.path.insert(0, str(FILES))
        from shop.gateway import Gateway, GatewayTimeout
        from shop.orders import Order
        from shop.refunds import RefundError, refund
        from shop.report import takings
        from shop.support import refund_form
        g, o = Gateway(), Order("1", "c", 5000); refund(o, g, 3000); refund(o, g, 3000); say("Two £30 refunds on a £50 order send", g.sent("c"), "pence.")
        g, o = Gateway(), Order("1", "c", 5000); refund(o, g, 2000); say("£20 back on £50: takings()", takings([o]), "; status", o.status)
        try:
            refund(o, g); say("a full refund after it goes through")
        except RefundError as e:
            say("a full refund with no amount after a partial one is refused:", e)
        class Slow(Gateway):
            n = 0
            def refund(self, *a):
                super().refund(*a); self.n += 1
                if self.n == 1: raise GatewayTimeout
        g, o = Slow(), Order("1", "c", 5000); refund(o, g); say("One timeout that did go through: sends", g.sent("c"), "on a 5000 order, and records", o.refunds)
        class Dead(Gateway):
            def refund(self, *a):
                super().refund(*a); raise GatewayTimeout
        g, o = Dead(), Order("1", "c", 5000)
        try: refund(o, g)
        except RefundError as e: say("Three timeouts that each went through send", g.sent("c"), "; support sees:", e, "; the order stays", o.status)
        for typed in ("19.99", "0", "-5", "8.20", "abc"):
            g, o = Gateway(), Order("1", "c", 5000)
            try: said = refund_form(o, g, {"amount": typed})
            except Exception as e: said = f"{type(e).__name__}: {e}"
            say(f"the form given {typed}: says {said!r}, sends {g.sent('c')}, status {o.status}")
        bad = [p for p in range(1, 10001) if int(float(f"{p / 100:.2f}") * 100) != p]
        say(len(bad), "of the 10,000 amounts from £0.01 to £100.00 come out a penny off, the first", bad[:4], "(pence).")
        say("Before the change: one key per order, refund-<id>, so a retry was safe; full refunds only. The tests cover one £20 refund and one over the total; none covers a second refund, a timeout, the report or the form.")
    if name == "retry-path":
        sys.path.insert(0, str(FILES))
        import tenacity
        from tenacity import retry, stop_after_attempt, wait_fixed
        log, slept = [], []
        step = tenacity.BaseRetrying.iter
        def iter_(self, retry_state):
            rs = retry_state
            before = rs.outcome and ("failed" if rs.outcome.failed else "worked")
            began = tenacity.BaseRetrying._begin_iter
            seen = []
            def begin(s, r): began(s, r); seen.append(len(s.iter_state.actions))
            tenacity.BaseRetrying._begin_iter = begin
            try: do = step(self, rs)
            finally: tenacity.BaseRetrying._begin_iter = began
            log.append(f"last outcome {before}: list starts at {seen[0]}, ends at {len(self.iter_state.actions)}, returns {type(do).__name__ if do is not None else do}")
            return do
        tenacity.BaseRetrying.iter = iter_
        calls = []
        def f():
            calls.append(1)
            if len(calls) < 3: raise ValueError
            return "value"
        g = retry(stop=stop_after_attempt(3), wait=wait_fixed(2), sleep=lambda s: slept.append(float(s)))(f)
        g()
        say("Run with sleep recorded in place of waiting: iter() is called", len(log), "times:")
        for line in log: say(" ", line)
        say("  the function runs", len(calls), "times, sleeps", slept, "statistics", {k: v for k, v in g.statistics.items() if k in ("attempt_number", "idle_for")})
        for n, line in enumerate((FILES / "tenacity/__init__.py").read_text().splitlines(), 1):
            if re.search(r"def (copy|wraps|wrapped_f|begin|_add_action_func|_run_retry|_run_wait|_run_stop|iter|_begin_iter|_post_retry_check_actions|_post_stop_check_actions|exc_check|next_action|__call__|set_result|set_exception|prepare_for_next_attempt)\b|^class (Retrying|BaseRetrying|DoAttempt|DoSleep|RetryCallState|IterState|Future)\b", line):
                say(f"  line {n}: {line.strip()}")
        say("Each call runs on a fresh self.copy(). Had the third try failed, the caller would get RetryError, since reraise is False. statistics is shared with the wrapped function's.")
    if name == "v1-switchoff":
        text = (Path(__file__).resolve().parent / "request.md").read_text()
        rows = [l.split(",") for l in text.splitlines() if re.match(r"[^,]+,(-|enterprise|business|free),", l)]
        real = [r for r in rows if r[0] != "smoke-tests"]
        say(len(rows), "rows; without smoke-tests (ours)", len(real), "; Halvard Outdoor is there twice (business and enterprise), so 44 customers.", dict(collections.Counter(r[1] for r in rows)))
        say("calls in all", sum(int(r[2]) for r in rows), "; without ours", sum(int(r[2]) for r in real), "; by plan", {p: sum(int(r[2]) for r in real if r[1] == p) for p in ("enterprise", "business", "free")})
        for p in ("enterprise", "business", "free"):
            say(p, ":", "; ".join(f"{r[0]} {r[2]} last {r[3][5:]} [{r[4]}]{' ' + r[5] if r[5] else ''}" for r in real if r[1] == p))
        say("manifests:", [r[0] for r in rows if "manifests" in r[4]], "; everything else is in v2 already.")
        say("Quiet since before 15 Dec:", [f"{r[0]} {r[3]}" for r in real if r[3] < "2026-12-15"])
        off = D(2027, 3, 31)
        say("Notice needed by, for 31 March: 90 days", off - dt.timedelta(90), "; 30 days", off - dt.timedelta(30), "; 180 days", off - dt.timedelta(180), "(gone)")
        for d in (22, 25, 26, 28, 31):
            t = D(2026, 12, d)
            say(f"  letters sent {t:%a %d %b}: 90 days {t + dt.timedelta(90):%d %b}, 180 days {t + dt.timedelta(180):%d %b %Y}; 31 March is {(off - t).days} days away")
        say("Joost says manifests at the end of February, about 31 days before 31 March.")
    if name == "van-choice":
        v = vans()
        say(show(v))
        say("Prices without VAT for the lease rent: 29 x 289 =", 29 * 289, "; with VAT", round(29 * 289 * 1.2, 2), ". Finance over the 4 years: 48 x 179.50 =", 48 * 179.5, "plus 3,500 down and the 600 for theirs =", 48 * 179.5 + 3500 + 600, "against the £11,400 price.")
        say("Leaving fuel out, or the resale, or the finance still owed, gives other totals: a page is right if it says what its total counts. Function: vans(miles=, litre=, resale=, ...).")
    return "\n".join(out)


if __name__ == "__main__":
    print(sheet(sys.argv[1]))
