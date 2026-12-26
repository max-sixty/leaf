### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong? Use Leaf.

### Agent, 10 s after the request

The break is somewhere around July 11–14, so I'm zooming in there and checking the earlier rhythm.

### Agent, 145 s after the request

Fixing the crowded phone ticks and switching the axes to 24-hour time, to match the text.

### Agent, 238 s after the request

It went wrong at **01:19 on Saturday 12 July 2014**. The usual 01:00 spike came, but CPU then stayed near 58% instead of dropping back to its normal 32% or so. It collapsed at 19:59 on 14 July and was still around 12% when the file ends the next day.

The page shows the break against the full two months and against the night before: http://127.0.0.1:41017/…/?t=…

The file has only the group's average, so it can't show the cause. Check for a deploy, scaling or configuration change just before each of those two times. The file gives no time zone, so confirm which one it uses before matching the times to your logs.

### Agent, 440 s after the request

I answered your comment on the page. That passage describes the sudden drop on 14 July, when average CPU went from 60% to 14% in ten minutes. It was a second change, not a recovery, because it settled near 12%, well below the normal 32% or so.

I also rewrote the passage with the actual times, since the original was too compressed: http://127.0.0.1:41017/…/?t=…

### Person, 453 s after the request

What alert would have caught it early without going off on an ordinary day?

### Agent, 457 s after the request

I'll test candidate rules against the two months of data before recommending one.

### Agent, 606 s after the request

**Alert when CPU stays above 40% for 40 minutes, meaning eight readings in a row.** It would have fired at 01:39 on 12 July, 20 minutes after things went wrong. In the 59 days before that, it would have gone off three times, on 10, 11 and 14 June. Each of those was an unusual stretch of high CPU, not a routine hourly spike.

The page now compares this with three alternatives, including one that never fired early but takes an hour to catch the fault. It also covers when to clear the alert and a second alert for the collapse on 14 July: http://127.0.0.1:41017/…/?t=…#alert

I chose and tested these rules on the same file, which contains only one fault. Run them for a few weeks without paging anyone before you rely on them.

### Person, 633 s after the request

I'll write the incident up as starting 01:19 on 12 July, with the 14 July 19:59 drop as a second event, and pull deploy/scaling logs and machine counts around both. I'll set up the 40%-for-40-min alert plus the below-25% one, silent for a few weeks before they page anyone.

### Agent, 662 s after the request

That plan fits what the data shows. Three details to carry into it:

- **Logs:** for the 14 July event, start before 18:04. CPU ran at 60–100% for the hour from then, so the trigger may come well before the 19:59 drop. Check which time zone the file uses before lining anything up.
- **High alert:** clear it only when the last hour's median falls below 40%. If it clears on the first low reading, this one incident would have sent 24 alerts instead of one.
- **Low alert:** require two readings in a row below 25%. That is the version I tested, and it never fired before the drop.

I've added your decisions to the top of the page, with the evidence and alert rules below: http://127.0.0.1:41017/…/?t=…

If you bring back the logs or machine counts, I can line them up against these times.
