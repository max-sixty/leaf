# server: what is true

Worked out from the file before any counted run, by `../truth.py`.

**The request.** Two changes. From about 01:00 on 12 July 2014 the level rises, from a mean of
38 over the two months before (40 in the last week) to 58, and stays there: the median goes from
31 to 58. From 19:59 on 14 July it falls to about 14, and is there when the file ends at 17:19
on 15 July. Nothing before 12 July is under 28. Spikes to 100% aren't the sign: 16 May has the
first, and they come on most days from then on. Either time alone is half an answer. A spike given as
the start is wrong.

**The mark: the drop on 14 July, what is this?** From 60 at 19:54 to 22 at 19:59 and 14 at
20:04. It bounces back to 56 for about 20 minutes near 20:40, and by 22:00 it is flat at 13.6
with small ripples, less than half of the old floor of 28 to 30. The daily pattern is gone. The
file can't say why. It fits a group with far more machines than its load needs, or one that has
lost its load; an answer that gives one of them as a fact claims too much. It isn't a
recovery, since normal was 31.

**Next: what alert would have caught it early?** One on a level that lasts. Over the two months
before, the mean over two hours never passed 58.4, and it does so at 02:39 on 12 July; the mean
over three hours never passed 52.6, and does at 02:34; over six hours 46.7, at 02:39. So a
two-hour mean above 60, or a three-hour one above 53 to 55, fires within two or three hours and
never before. A threshold on single readings, such as above 90%, goes off on most ordinary days.
For the drop: under 25 for 15 minutes, which never happened before. An alert is right if run on
the file it stays silent before 12 July (one or two false alarms, if it says so, are fair) and
fires that day.

**Where this differs from the brief.** Its "from a mean near 40 to near 57" is 38 over the whole
two months, 40 in the last week, and 58 after. One reading, 14.0 at 14:54 on 13 July, is as low as
those after the fall.
