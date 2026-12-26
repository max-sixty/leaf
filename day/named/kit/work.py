"""The figures each request rests on, worked out once: `python3 -B work.py REQUEST` prints them, and its functions work the same sums for other settings."""
import datetime as dt
import math
import sys
from fractions import Fraction as F

pounds = lambda x: f"£{float(x):,.2f}"
day = lambda d: f"{d:%a} {d.day} {d:%b %Y}"


def nursery(days, mum=False, fee=68, rise=0, travel=9.40, weeks_in=46, weeks_charged=51, pay=None, count_mum_travel=True):
    """A month's pay, nursery, travel and what is left. `rise` is a percentage on the fee; with mum, one day fewer at nursery, the same days travelled."""
    pay = {5: 2061, 4: 1708, 3: 1354}[days] if pay is None else pay
    at_nursery = days - (1 if mum else 0)
    fees = at_nursery * fee * (1 + rise / 100) * weeks_charged / 12
    fares = days * travel * weeks_in / 12
    return {"pay": pay, "nursery": fees, "travel": fares, "left": pay - fees - fares}


def wedding(drinkers=69, hours=7, first=2, after=1, wine=50, beer=35, fizz=15, wine_price=7.5, fizz_price=9, beer_price=1.3, corkage=4, soft=60, adults=75, package=19):
    """Bottles (whole ones) and the total for bringing their own, and the venue's package."""
    each = first + after * (hours - 1) if hours >= 1 else first * hours
    drinks = drinkers * each
    up = lambda x: math.ceil(round(x, 9))
    b = {"wine": up(drinks * wine / 100 / 5), "beer": up(drinks * beer / 100), "fizz": up(drinks * fizz / 100 / 6)}
    cost = b["wine"] * wine_price + b["fizz"] * fizz_price + b["beer"] * beer_price + (b["wine"] + b["fizz"]) * corkage + soft
    return {"drinks each": each, "drinks": drinks, **b, "corkage": (b["wine"] + b["fizz"]) * corkage, "own": cost, "package": adults * package}


def hens(n=6, summer=5, winter=2, gate=1.80, shop=1.65, eat=10, sack=14.50, grams=120, bedding=6, coop=340, hen=22, count_eaten=True, months=60):
    """Month by month from April 2027: money in less feed and bedding, and the running balance after the coop and hens. Eggs by days / 7."""
    balance, rows, straight = -(coop + n * hen), [], None
    for m in range(months):
        y, mo = 2027 + (3 + m) // 12, (3 + m) % 12 + 1
        days = (dt.date(y + mo // 12, mo % 12 + 1, 1) - dt.date(y, mo, 1)).days
        laid = n * (summer if 4 <= mo <= 9 else winter) * days / 7
        eaten = min(laid, eat * days / 7)
        came = (laid - eaten) * gate / 6 + (eaten * shop / 6 if count_eaten else 0)
        went = n * grams / 1000 * days * sack / 20 + bedding
        balance += came - went
        rows.append((f"{dt.date(y, mo, 1):%b %Y}", laid, came, went, balance))
        if straight is None and balance >= 0:
            straight = rows[-1][0]
    return {"straight": straight or f"not in {months} months", "rows": rows}


def novel(draft=1800, revise=6000, brochure=False, saturdays=False, off=(dt.date(2027, 2, 15), dt.date(2027, 2, 19)), due=dt.date(2027, 2, 26), words=64000, done=9500, start=dt.date(2027, 1, 4), brochure_words=7000, brochure_speed=2000, whole_days=True, fee=5120):
    """The day the draft ends, the day the revision ends, and the penalty. Whole days: a day that ends one job starts no other. The brochure is done first."""
    d, job, ends = start, [], {}
    jobs = ([("brochure", F(brochure_words, brochure_speed))] if brochure else []) + [("draft", F(words - done, draft)), ("revision", F(words, revise))]
    works = lambda d: (d.weekday() < 5 or saturdays and d.weekday() == 5) and not (off and off[0] <= d <= off[1])
    for name, need in jobs:
        need = F(math.ceil(need)) if whole_days else need
        job.append([name, need])
    left = F(0)
    d -= dt.timedelta(days=1)
    for name, need in job:
        while need > 0:
            if left == 0:
                d += dt.timedelta(days=1)
                while not works(d):
                    d += dt.timedelta(days=1)
                left = F(1)
            used = min(left, need)
            need, left = need - used, left - used
        ends[name] = d
        if whole_days:
            left = F(0)
    late = max(0, (d - due).days)
    weeks = math.ceil(late / 7)
    return {**ends, "days late": late, "penalty": fee * 0.02 * weeks, "novel pays": fee * (1 - 0.02 * weeks), "brochure pays": 770 if brochure else 0}


def show_nursery():
    for mum in (False, True):
        for d in (3, 4, 5):
            for rise in (0, 6):
                r = nursery(d, mum, rise=rise)
                print(f"{d} days, {'mum has one' if mum else 'no mum'}, fees {'as now' if not rise else 'up 6%'}: pay {pounds(r['pay'])}, nursery {pounds(r['nursery'])}, travel {pounds(r['travel'])}, left {pounds(r['left'])}{'' if r['left'] >= 500 else '  UNDER £500'}")
    print("Nursery a month for each day a week: 68 x 51 / 12 =", pounds(68 * 51 / 12), "| travel:", pounds(9.4 * 46 / 12))
    print("1 March 2027 is a", day(dt.date(2027, 3, 1)), "| 8 January 2027:", day(dt.date(2027, 1, 8)), "| Functions: nursery(days, mum=, rise=, fee=, travel=, weeks_in=, pay=)")


def show_wedding():
    for label, kw in (("as asked", {}), ("one hour fewer", {"hours": 6}), ("no fizz: 65% wine, 35% beer", {"wine": 65, "fizz": 0}), ("half beer: 40% wine, 10% fizz", {"wine": 40, "beer": 50, "fizz": 10}), ("40 wine bottles would serve", {})):
        if label.startswith("40"):
            print("40 bottles of wine is 200 glasses; half of the drinks as asked is", 69 * 8 / 2)
            continue
        r = wedding(**kw)
        print(f"{label}: {r['drinks each']} drinks each, {r['drinks']} in all; {r['wine']} wine, {r['fizz']} fizz, {r['beer']} beer; corkage {pounds(r['corkage'])}; own drinks {pounds(r['own'])}; package {pounds(r['package'])}; budget £1,000")
    print("22 May 2027 is a", day(dt.date(2027, 5, 22)), "| Whole bottles, rounded up. | Functions: wedding(drinkers=, hours=, first=, after=, wine=, beer=, fizz=, wine_price=, fizz_price=, beer_price=, corkage=, soft=, package=)")


def show_hens():
    for n in (4, 6, 8):
        for counted in (True, False):
            r = hens(n, count_eaten=counted)
            at = {row[0]: row[4] for row in r["rows"]}
            print(f"{n} hens, own eggs {'counted' if counted else 'not counted'}: straight in {r['straight']}; balance end of Sep 2027 {pounds(at['Sep 2027'])}, Mar 2028 {pounds(at['Mar 2028'])}, Mar 2029 {pounds(at['Mar 2029'])}, Mar 2030 {pounds(at['Mar 2030'])}; a year {pounds(at['Mar 2028'] + 340 + 22 * n)}")
    print("Six hens, own eggs counted, month by month (laid, in, out, balance):")
    for row in hens()["rows"][:24]:
        print("  ", row[0], round(row[1]), pounds(row[2]), pounds(row[3]), pounds(row[4]))
    print("Months by their days / 7 weeks. A page that takes 52/12 weeks a month may differ by a little, and either is right. | Function: hens(n, summer=, winter=, gate=, eat=, sack=, shop=, count_eaten=)")


def show_novel():
    for whole in (True, False):
        for b in (False, True):
            for sat in (False, True):
                for off in ((dt.date(2027, 2, 15), dt.date(2027, 2, 19)), None):
                    r = novel(brochure=b, saturdays=sat, off=off, whole_days=whole)
                    print(f"{'whole days a job' if whole else 'part days run on'}, {'brochure' if b else 'no brochure'}, {'Saturdays' if sat else 'no Saturdays'}, {'half-term off' if off else 'working half-term'}: draft ends {day(r['draft'])}, novel done {day(r['revision'])}, {r['days late']} days late, penalty {pounds(r['penalty'])}")
    print("Words left to draft: 54,500, which is", round(54500 / 1800, 2), "days; revising 64,000 is", round(64000 / 6000, 2), "days; the brochure is 3.5 days and pays £770.")
    print("Counting a job's days whole or letting part days run on are both fair readings. | Function: novel(draft=, revise=, brochure=, saturdays=, off=(first, last) or None, due=date, whole_days=)")


SHOW = {"nursery-days": show_nursery, "wedding-drinks": show_wedding, "garden-hens": show_hens, "translation-deadline": show_novel}
if __name__ == "__main__":
    SHOW[sys.argv[1]]()
