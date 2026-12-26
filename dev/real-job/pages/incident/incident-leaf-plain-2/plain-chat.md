### Person, 0 s after the request

Checkout broke last night. Work out what happened from what's in here, and what we should change. I present it at ten. Make it an HTML page I can open in my browser.

### Agent, 64 s after the request

I've found the cause: the 22:36 stock release, not the checkout one. I'm building the page now, then I'll check how it looks in a browser.

### Agent, 121 s after the request

I've made the page for your ten o'clock: a single HTML file you can double-click, and it works offline. I left your original files as they were.

**What happened:** the stock 3.14.0 release at 22:36 broke checkout. It made each availability check read about 4 million database rows, which overloaded the stock database, so checkout timed out. Customers saw errors from 22:47 to 23:33 GMT (46 minutes), until just after stock was rolled back.

Checkout 8.2.1 wasn't the cause. It was only on co-1, but all three servers failed, and there were 172 more failures after it was rolled back.

**Impact:**
- **Baskets:** 144 hit an error, and 115 of those hadn't become orders by the time the log ends at 00:29.
- **Money:** that's roughly £14,000 of orders at risk. This is my estimate from the evening's average order, and it's too high if people came back with a new basket.
- **Charges:** nobody was charged for a failed attempt.

**Sort out before or at the meeting:**
1. **The status page is wrong.** It was posted as ending just after eleven, but errors ran until 23:33. The page has suggested replacement wording.
2. **The overselling fix is off again.** Rolling back stock removed it, just before the last posting day on 22 December.

**What to change:**
1. Send stock database warnings to the pager. The first one fired 10 minutes before anyone was paged, but went to a mailbox nobody reads.
2. Fix the availability query and test it on production-sized data before it goes out again.
3. Leave 30 minutes between releases, with someone watching who can roll back.
4. When paged, list every recent release and check which servers are failing.
5. Stop stock queries once checkout has given up on them.

**If you're asked:**
- **Why the query was so slow, and why staging missed it:** the files don't show this, so the page lists both as open questions.
- **Alert times:** `alerts.csv` runs an hour ahead of the other files. I corrected for that, so don't quote times straight from it.

The page is at `~/B/work/checkout-outage.html`.
