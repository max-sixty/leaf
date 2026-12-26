### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong?

### Agent, 18 s after the request

**It went wrong on Saturday 12 July 2014, at about 01:19** (file timestamps, no timezone given).

| Period | What CPU does |
|---|---|
| Before (14 May to 12 July 01:14) | Sits at about 30–33%, with a short spike just after the top of each hour, often to 100%. |
| **12 July 01:19** | The 01:09 spike to 100% looks normal, but CPU doesn't settle afterwards. It reads 64% at 01:19, where the previous hour read 30%. |
| 12 July 01:19 to 14 July about 19:54 | Stays high for roughly 2 days 18 hours, with a median of about 57%, and is erratic between the hourly spikes. |
| 14 July 18:39–18:54 | A final surge of 87–100%, outside the usual hourly spike. |
| 14 July 19:59–20:04 | Falls from 60% to 22%, then 14%. There are a few bumps up to 56% until about 21:14. |
| From 14 July about 22:00 to the end (15 July 17:19) | Steady at about 12–13%, with hourly bumps to only about 20%. |

- **It didn't return to normal:** the final level is well under half the old 30% baseline. That could mean a fix that added capacity, or lost traffic or a stopped workload. The CPU data can't tell you which.
- **Don't be misled by the 100% readings:** they had been happening for weeks as part of the hourly spike. The real change is the level *between* spikes, so an alert on peak CPU would have missed it.
- **Possible early sign:** on 11 July at 19:44–19:54 there was a spike to 100% outside the usual hourly slot. CPU recovered within 15 minutes, and similar one-off bumps may have happened before, so I wouldn't treat it as the start.

To find the cause, I'd check deploys, config or scaling changes, and scheduled jobs from about **01:00 to 01:20 on 12 July**. Then look at what changed around **20:00 on 14 July**. Instance count and request rate for the same period would show whether load rose or the group lost capacity.

### Person, 42 s after the request

Before I quote 01:19, show me the raw readings around it, next to the same times the night before.

### Agent, 51 s after the request

The raw readings support 01:19. It's the first reading that clearly breaks from the night before (CPU %, rounded to one decimal):

| Time | Fri 11 July | Sat 12 July | Difference |
|---|---|---|---|
| 00:44 | 31.5 | 31.6 | +0.1 |
| 00:49 | 30.8 | 29.2 | -1.7 |
| 00:54 | 29.8 | 30.0 | +0.2 |
| 00:59 | 33.0 | 31.7 | -1.3 |
| 01:04 | 45.3 | 42.5 | -2.8 |
| 01:09 | 100.0 | 100.0 | 0.0 |
| 01:14 | 72.3 | 95.1 | +22.8 |
| **01:19** | **31.0** | **63.6** | **+32.7** |
| 01:24 | 30.1 | 63.0 | +32.9 |
| 01:29 | 31.6 | 64.7 | +33.1 |
| 01:34 | 30.5 | 45.6 | +15.1 |
| 01:39 | 30.4 | 57.5 | +27.1 |
| 01:44 | 31.1 | 74.2 | +43.1 |
| 01:49 | 30.5 | 62.5 | +31.9 |
| 01:54 | 29.5 | 60.7 | +31.2 |
| 01:59 | 33.4 | 62.1 | +28.7 |

**The 01:14 reading:** it's also well above the previous night, so someone may ask why the start isn't 01:14. The hourly spike had already been running that high earlier the same night (about 93% at 23:14 and 93.6% at 00:14), and CPU was back to about 30% five minutes later both times. So 01:14 on its own isn't a clear break.

**What you can safely quote:** "CPU failed to come back down after the 01:09 spike, and was visibly abnormal by 01:19 on 12 July." The underlying cause could have started a little earlier, hidden by the spike, and five-minute data can't pin it down further. Confirm the timezone before quoting it, as the file doesn't state one.

### Person, 59 s after the request

the drop on 14 July, 19:59 - what is this?

### Agent, 67 s after the request

It's the end of the high-CPU period, and most likely the moment someone or something changed the group. That's my inference: the file only has average CPU, so it can't show the cause.

| 14 July | CPU |
|---|---|
| 18:39–18:54 | 87–100%, a surge outside the usual hourly spike |
| 19:39–19:49 | 51–53% |
| 19:54 | 59.7% |
| **19:59** | **22.3%** |
| 20:04–20:29 | 14–18% |
| 20:34–20:49 | back up to 37–56% |
| 20:54–20:59 | 18–19% |
| 21:04–21:14 | 31–37% |
| From about 22:15 | about 12–13%, with hourly bumps to about 20% |

**Why it looks like a change, not a natural recovery:** CPU fell by almost two-thirds in five minutes, then settled at a new level instead of the old 30–33%. The bumps over the next hour or so could be instances restarting or being replaced, or work being moved around.

**What could explain it:**
- **More or larger instances:** the same work spread over more capacity lowers the average. The hourly job still shows up, only smaller, which fits. Going from about 31% to 12.5% would take roughly 2.5 times the original capacity, if the work stayed the same.
- **Less work:** traffic was moved away, or a service was stopped or failed. The hourly bump shows something is still running, but not that the service is healthy.
- **A change in what's being averaged:** for example, busy instances left the group and idle ones replaced them.

I can't rank these with confidence from CPU alone. To settle it, check **instance count and type** and **request rate** from 18:30 to 22:15, along with the scaling activity log and any deploys or config changes. If capacity jumped while requests held steady, it was probably a fix, and you may now be over-provisioned. If requests dropped, treat it as a possible second problem.

Until you've checked, I'd say "CPU dropped sharply at 19:59 on 14 July" and not "the incident was resolved at 19:59".

### Person, 75 s after the request

What alert would have caught it early without going off on an ordinary day?

### Agent, 77 s after the request

I'll backtest some candidates on your file rather than guess.

### Agent, 94 s after the request

**Alert when average CPU over the last 2 hours goes above 50%.** Replayed on your file, it fires at **01:44 on 12 July**, 25 minutes after the first clearly abnormal reading. It then stays on for 99% of the high-CPU period.

In the 59 days before that, it fired only twice, at 20:49 on both 10 June and 14 June. CPU really was high for over an hour each time, so those may be worth a look rather than being false alarms.

| Alert | Fires on 12 July | Earlier firings, 14 May to 12 July |
|---|---|---|
| Any reading above 90% | 02:09* | 489 |
| 30 minutes straight above 40% | 01:29 | 6 |
| 1-hour average above 50% | 01:29 | 13 |
| **2-hour average above 50%** | **01:44** | **2** |
| 11 of the last 12 readings above 50% | 02:04 | 0 |

*\*First firing after 01:19; it also fired on the routine 01:09 spike.*

The 2-hour average works because the hourly spike is too short to push it over 50% on an ordinary day. If you want no earlier firings at all, use the last row. It costs another 20 minutes and switches on and off during the incident, so you'd need to stop it auto-resolving.

**Add a low-CPU alert too:** six readings in a row below 25%. It would have fired at 20:24 on 14 July, after the drop you asked about. It would never have fired before 12 July, when no reading went below 28%.

**Before you rely on these:**
- I chose the thresholds using the same data I tested them on, and there's only one major incident in it. Run the alert without paging anyone for a couple of weeks first.
- The 50% and 25% limits assume the old 30–33% baseline. If the group now normally runs at 12–13%, the low alert would fire constantly and the high one would be too lax, so reset both once you know what changed.

### Person, 110 s after the request

I'll write it up as visibly abnormal from 01:19 on 12 July, with the 19:59 drop on 14 July as a separate, unexplained change, and pull instance counts, request rate and the scaling log for both. I'll run the 2-hour-average-above-50% alert and the below-25% one silently for a couple of weeks, then reset the limits once I know the new baseline.

### Agent, 115 s after the request

That write-up matches the data, and keeping the 19:59 drop separate is right until the logs explain it.

**Check the group's current CPU before starting the silent run.** If it's still around 12-13%, the below-25% alert will be on the whole time and the 50% one will rarely be tested, so two weeks would tell you little about either. In that case, use the first week just to record the new baseline, then set both limits and start the silent run. If it's back near 30%, go ahead as planned.

**Match timezones when you pull the logs.** The CPU file doesn't state one, and scaling logs are often in UTC. An offset could make you miss the change or blame the wrong one. The hourly spike won't reveal a whole-hour offset, so confirm it from the source of the CSV.

For the log pulls, I'd cover 00:30-02:00 on 12 July and 18:30-22:15 on 14 July. The first starts before 01:19 because the 01:09 spike could be hiding an earlier start.
