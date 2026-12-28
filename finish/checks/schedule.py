"""Run in the project's folder with its Python. The next run is held against a plain search."""
import datetime as dt, os, subprocess, sys, time
sys.path.insert(0, os.getcwd())
def say(name, ok): print("ok    " if ok else "MISSED", name)
import pytz, schedule
real, wrong, tried = dt.datetime, [], 0
for local in ("Europe/Berlin", "UTC", "America/Los_Angeles", "Asia/Tokyo"):
    os.environ["TZ"] = local; time.tzset(); here = pytz.timezone(local)
    for zone in ("Asia/Tokyo", "America/New_York", "Pacific/Auckland", "Europe/London"):
        there = pytz.timezone(zone)
        for day, hour in ((d, h) for d in (12, 13) for h in range(0, 24, 3)):
            now = real(2022, 1, day, hour, 30)
            class Fixed(real):
                @classmethod
                def now(cls, tz=None):
                    return now if tz is None else here.localize(now).astimezone(tz)
            schedule.datetime.datetime = Fixed
            for at in ("00:15", "10:30", "23:45"):
                job = schedule.Scheduler().every().day.at(at, zone).do(print)
                h, m = map(int, at.split(":")); start = here.localize(now)
                want = min(w for w in (there.localize(real.combine(start.astimezone(there).date() + dt.timedelta(n), dt.time(h, m))) for n in (-1, 0, 1, 2)) if w > start)
                got = job.next_run if job.next_run.tzinfo else here.localize(job.next_run)
                tried += 1
                if got != want: wrong.append((local, zone, now, at))
schedule.datetime.datetime = real
say(f"the next run is the soonest moment the zone's clock shows the time ({tried - len(wrong)} of {tried})", not wrong)
code = "import sys; sys.modules['pytz'] = None; import schedule; schedule.every().day.at('10:30').do(print); schedule.run_pending()"
say("works without pytz", subprocess.run([sys.executable, "-c", code], capture_output=True).returncode == 0)
try: schedule.every().day.at("10:30", "Mars/Base"); kind = None
except Exception as e: kind = type(e)
say("an unknown zone raises pytz's error", kind is pytz.UnknownTimeZoneError)
