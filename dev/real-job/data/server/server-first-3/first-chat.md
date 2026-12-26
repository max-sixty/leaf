### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong? Use Leaf.

### Agent, 9 s after the request

CPU settles at a new level on 12 July and collapses on 14 July. Next I'll pin down the exact times.

### Agent, 101 s after the request

The answer is 01:19 on 12 July, and the page is built. I'm making one chart easier to read, then I'll publish it.

### Agent, 126 s after the request

It went wrong at **01:19 on Saturday 12 July 2014**, when CPU failed to fall back after its usual hourly spike. It ran at about 58% instead of its normal 32% for nearly three days. It then dropped at 19:59 on 14 July and settled near 12%, so it hadn't returned to normal when the file ends.

The page has the charts, the readings around both moments, and an earlier pattern to check: http://127.0.0.1:45039/…/?t=…

The file is a single group average, so it can't show the cause or how many machines were affected. It also gives no time zone, so check which one it uses before you match these times to deploys or logs.
