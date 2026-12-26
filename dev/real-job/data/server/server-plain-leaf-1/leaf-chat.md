### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong? Use Leaf.

### Agent, 39 s after the request

The trouble starts just after 01:14 on 12 July. I'm checking that against the earlier weeks, then building the Leaf page.

### Agent, 99 s after the request

It went wrong at **01:19 on Saturday 12 July 2014**, when CPU stayed at 64% after a routine hourly spike instead of falling back to about 30%. It ran near 58% until 19:59 on 14 July, then dropped to about 12%. That's well below its normal 31%, and it hadn't recovered when the file ends on 15 July.

The charts and the comparison with the eight weeks before are here: http://127.0.0.1:39243/…/?t=…

The file can't show the cause, or whether the drop on 14 July was a fix or a second fault. Check what changed between 01:14 and 01:19 on 12 July, and between 19:54 and 19:59 on 14 July. The file gives no time zone, so confirm that before matching these times to your logs.

### Agent, 282 s after the request

I answered your comment on the page. The 12% is a second change: the high CPU stopped on 14 July, but CPU settled at less than half its normal 31%. The file can't show why.

I also corrected that sentence, because the drop wasn't instant. CPU fell from 60% to 22% at 19:59, then settled at about 12% by 22:14.

http://127.0.0.1:39243/…/?t=…

### Person, 290 s after the request

What alert would have caught it early without going off on an ordinary day?

### Agent, 294 s after the request

I'll replay candidate rules over the whole file, counting false alarms before 12 July and how long each takes to fire.

### Agent, 388 s after the request

Alert when the **median CPU over the last three hours is above 50%**. Replayed over your file, it never fires in the eight weeks before the incident. It then fires at 02:39 on 12 July, 80 minutes after the trouble began and more than two and a half days before it stopped.

- **Faster option:** a two-hour median fires at 01:59, but also gives one false alarm, on 14 June.
- **Second alert for the 14 July drop:** use a 15-minute median below 25%. It fires at 20:04, five minutes after the fall, with no earlier alarms.
- **What to avoid:** alerting on any reading above 90%. The routine hourly spikes would have set it off 110 times before 12 July.

I chose these limits using the same file I tested them on, and it holds only one incident. Run them without paging anyone for a few weeks first.

I've added the replay chart and a comparison of the rules to the page: http://127.0.0.1:39243/…/?t=…#alert

### Person, 408 s after the request

I'll write it up as starting at 01:19 on 12 July, when CPU failed to settle after the hourly spike, with the 14 July drop listed as cause unknown until I've checked group size and request counts. I'll run the two-hour median above 50% alert plus the 15-minute low one without paging for a few weeks, since I'd take one false alarm for 40 minutes' faster warning.

### Agent, 412 s after the request

Your plan fits the data. I'll check how those two alerts behave once they're firing, then update the page to match your decision.

### Agent, 441 s after the request

Your write-up matches the data. I'd also list the **cause of the 12 July start as unknown**: the file shows when it began, but not why.

Before you start the trial, **make each alert wait 30 minutes before it clears**. In the replay without that, the two-hour alert clears for 10 minutes on 13 July and fires again, and the low alert fires three times on the evening of 14 July. With the wait, each event gives one alert, so your count of false alarms will mean something.

The page now shows the two alerts you chose, the 30-minute wait, and both open causes: http://127.0.0.1:39243/…/?t=…#alert

I haven't set up the alerts anywhere.
