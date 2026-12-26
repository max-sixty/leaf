### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong?

### Agent, 8 s after the request

The break is around July 11–12. I'll pin down the exact time and check the earlier pattern.

### Agent, 21 s after the request

**It went wrong on Saturday 12 July 2014, at about 01:19** (timestamps as given in the file, which has no time zone).

- **Before:** CPU sat around 30%, with a short spike at about :04–:14 past each hour, often to 70–100%. Those spikes run through the days before the break, so they aren't the fault.
- **The break:** The 01:04–01:14 spike on 12 July looked like the previous ones. At 01:19, CPU should have dropped back to about 30%, as it had at 00:19, but it read 63.6% and stayed high. The trigger could therefore have come slightly earlier, hidden by the spike.
- **After:** CPU was erratic for almost three days, with a daily median of about 57% compared with 31% before.

**There was a second change on Monday 14 July, at about 19:59.** CPU climbed to a 30-minute median of 88% around 18:34–19:00, then fell to about 15% by 20:04. Apart from a brief rebound around 20:34–21:15, it stayed low, settling at about 12% with small hourly bumps to around 20%. That is well below the old 30% baseline, and it lasts until the data ends on 15 July at 17:19. So it didn't return to normal.

I'd look for a deploy, config, scaling or scheduled-job change shortly before 01:19 on 12 July, and another around 19:00–20:00 on 14 July. Because this is a group average, the low level could mean load went away or that machines were added. This file can't tell you which, but the instance count and request volume would.

There were also shorter periods of high CPU on 10 and 14 June, each lasting about an hour in the evening. Both cleared, so I don't count them as the start of this problem.

### Person, 30 s after the request

Before I put 01:19 on 12 July in the writeup: can you show me the actual readings around it, next to the same time the night before, so I can see it for myself?

### Agent, 39 s after the request

CPU %, straight from `cpu.csv` and rounded to one decimal:

| Time | Fri 11 July | Sat 12 July | |
|---|---|---|---|
| 00:34 | 30.6 | 29.8 | |
| 00:39 | 30.9 | 29.8 | |
| 00:44 | 31.5 | 31.6 | |
| 00:49 | 30.8 | 29.2 | |
| 00:54 | 29.8 | 30.0 | |
| 00:59 | 33.0 | 31.7 | |
| 01:04 | 45.3 | 42.5 | hourly spike |
| 01:09 | 100.0 | 100.0 | hourly spike |
| 01:14 | 72.3 | 95.1 | hourly spike |
| **01:19** | **31.0** | **63.6** | **the nights diverge** |
| 01:24 | 30.1 | 63.0 | |
| 01:29 | 31.6 | 64.7 | |
| 01:34 | 30.5 | 45.6 | |
| 01:39 | 30.4 | 57.5 | |
| 01:44 | 31.1 | 74.2 | |
| 01:49 | 30.5 | 62.5 | |
| 01:54 | 29.5 | 60.7 | |
| 01:59 | 33.4 | 62.1 | |
| 02:04 | 44.4 | 52.5 | hourly spike |
| 02:09 | 100.0 | 92.8 | hourly spike |
| 02:14 | 72.5 | 89.5 | hourly spike |
| 02:19 | 30.5 | 58.9 | |
| 02:24 | 30.4 | 37.5 | |
| 02:29 | 32.9 | 55.1 | |
| 02:34 | 29.4 | 60.0 | |

The two nights match closely until the 01:04 spike. On the 11th, CPU is back to 31.0 by 01:19; on the 12th it's 63.6 and doesn't return to around 30 in this window.

The 01:14 reading is also higher on the 12th (95.1 against 72.3), but that isn't clear evidence of an earlier start: the normal spikes at 23:14 and 00:14 just before it read 92.8 and 93.6.

For the writeup, I'd say: **"CPU failed to return to baseline after the 01:04–01:14 hourly spike on 12 July; the first clearly abnormal reading was at 01:19."** That's safer than saying the fault began at 01:19, since the spike could be hiding a slightly earlier start.

### Person, 47 s after the request

The drop on 14 July, around 19:59: what is this?

### Agent, 57 s after the request

It's the group's average CPU falling off a cliff: **59.7% at 19:54, 22.3% at 19:59, 14.4% at 20:04**. The file shows the drop, but not its cause. My best guess is that someone, or an autoscaler, intervened, most likely by adding or replacing machines.

| Time on 14 July | CPU |
|---|---|
| 18:39–18:54 | 87–100%, outside the usual hourly spike |
| 18:59–19:34 | about 60–74% |
| 19:39–19:54 | about 51–60% |
| **19:59** | **22.3%** |
| 20:04–20:29 | about 14–18% |
| 20:34–20:49 | rebounds to 37–56% |
| 20:54–20:59 | about 18–19% |
| 21:04–21:14 | about 31–37%, at the time of the usual hourly spike |
| 21:19–21:59 | about 15% |
| from 22:14 | about 12%, with hourly bumps to about 20% |

**What the shape suggests**
- **It's a deliberate or sudden change, not a gradual recovery.** Most of the fall happens within 10 minutes, and the rebound and later steps down look like something being adjusted or restarted.
- **It isn't a return to normal.** Normal was about 30%, and this settles at about 12%.
- **The hourly job seems to be still running, but it barely registers.** Its bumps now reach about 20%, where they used to reach 70–100%. Both the baseline and the spikes shrank, which fits the same work being spread over more or larger machines.

**Other explanations I can't rule out:** traffic being moved away or lost, a heavy process being stopped, or busy machines dropping out of the average. Some of those would mean an outage, not a fix.

**To settle it,** check the instance count and type, request volume and the scaling/deploy log for 18:30–21:30 on 14 July. More machines with steady traffic points to added capacity; a fall in requests points to lost or diverted load.

For the writeup, I'd say: **"CPU dropped abruptly at about 19:59 on 14 July and settled at about 12%, below the previous 30% baseline; cause not yet confirmed."** I wouldn't call it "resolved" until you've checked.

### Person, 62 s after the request

What alert would have caught it early without going off on an ordinary day?

### Agent, 64 s after the request

I'll backtest some candidate rules against the 8 weeks before the break.

### Agent, 79 s after the request

**Alert when CPU stays above 40% for 40 minutes, meaning 8 five-minute readings in a row.** In this data it would have fired at **01:39 on 12 July, 20 minutes after the first abnormal reading**. It works because the normal hourly spike lasts only about 15 minutes, so what matters is how long CPU stays high, not how high it goes.

I ran several rules over the full file, including the 59 days before the break:

| Rule | Fires on 12 July | Earlier alerts |
|---|---|---|
| Any reading above 90% | 02:09 | 31, on 24 days |
| Above 40% for 20 min (4 readings) | 01:19 | 15, on 11 days |
| **Above 40% for 40 min (8 readings)** | **01:39** | **3: 10, 11 and 14 June** |
| Above 40% for 60 min (12 readings) | 01:59 | 2: 10 and 14 June |
| 15 of the last 18 readings above 45% | 02:19 | none |

The three June alerts were all sustained evening highs, not the usual hourly spike. I'd accept those as worth a look, but check whether anyone knows what they were. If they were harmless and you want no alerts from them, use the last rule, which costs you another 40 minutes.

**Add a low-side alert too: below 25% for 15 minutes (3 readings).** It would have fired at 20:09 on 14 July, with no alerts before the break. The high-CPU rule can't catch that drop. If the new 12% level turns out to be the intended normal, both thresholds will need resetting, or the low alert will fire constantly.

These thresholds were chosen using the same data they're tested on, with only one major incident, so expect somewhat worse results in practice. I'd run them as notifications for a couple of weeks before letting them page anyone. The times also assume readings arrive without delay.

### Person, 89 s after the request

I'll write it up as CPU failing to come back down after the hourly spike, first abnormal reading 01:19 on 12 July, with the 14 July drop listed as cause unconfirmed until I've checked instance counts and the scaling log. I'll put in the above-40%-for-40-minutes alert and the below-25% one as notifications for two weeks before either pages anyone.

### Agent, 92 s after the request

That matches the data, and the wording claims no more than the file supports.

Before you switch on the below-25% alert, check the group's current CPU. The file ends with it still around 12%, and if that's where it sits today, the alert will fire immediately and stay on for the whole two weeks. In that case, wait until the instance counts and scaling log tell you whether 12% is the new normal. If it is, reset both thresholds from the new baseline, because above 40% would also be too high to catch a similar problem early.
