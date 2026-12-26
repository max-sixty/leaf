### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong?

### Agent, 8 s after the request

The baseline breaks around 12 July. I'll pin down the exact times and look at the sawtooth that appears before it.

### Agent, 20 s after the request

**It went wrong on Saturday 12 July 2014, at about 01:19** (the file's own timestamps; no timezone is given).

- **Before:** CPU idled at about 30%, with a short spike just after each hour, often to 100%. It was normally back to about 30% within 15 minutes.
- **The break:** the 01:09 spike hit 100% as usual, but CPU never settled again. It was still 64% at 01:19, and the daily median went from 31% on 11 July to 58% on 12 July.
- **How long:** it stayed high and erratic for nearly three days, until about 19:59 on Monday 14 July.
- **After:** it didn't return to normal. CPU fell to about 15% at 20:04, bounced briefly, then settled around 12% from about 22:14. It was still there when the file ends at 17:19 on 15 July, well below the old 30% idle. Don't read that drop as a recovery.

**Don't date it from the first 100% reading.** Those spikes go back to May. They grow over days and then reset, for example on 24 May and 24 June, so a simple "CPU hit 100%" alert would have fired many times before this.

**Possible early sign:** on 11 July the hourly spikes changed slightly. From 17:14, the reading after a full spike was 86–94% instead of the usual 72%, and there was an extra spike to 100% at 19:49, outside the usual pattern. That may be related, but this data can't prove it.

The file can't show the cause either. Because this is a group average, a change in the number or type of machines could move it as much as a change in load. I'd check deploys, config and scaling events at three points:
1. 11 July, 15:00–20:00
2. 12 July, 01:00–01:20
3. 14 July, 18:00–22:15, to see what ended it and why the group is now nearly idle
