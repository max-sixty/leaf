### Person, 0 s after the request

Checkout broke last night. Work out what happened from what's in here, and what we should change. I present it at ten. Make it an HTML page I can open in my browser.

### Agent, 41 s after the request

The evidence is clear: the 22:36 stock release caused it, not the checkout release. I'm building the page now, with one chart, and will check it in a browser.

### Agent, 108 s after the request

I've built the page for your ten o'clock, with a minute-by-minute chart, timelines and the recommended changes. I checked how it looks in Chrome.

**What happened:** stock 3.14.0, released at 22:36, made every stock lookup read about 4 million rows, which overloaded the stock database. Checkout gave up waiting for it, and orders failed from **22:47 to 23:33**. Failures stopped after 3.14.0 was rolled back. Checkout 8.2.1 wasn't the cause: checkout was already slow before it went out, and all three servers failed, not just the one running it.

**Impact:** 144 baskets hit the error, and 115 of them hadn't ordered by the time the log ends at 00:29. That puts roughly £14,000 of orders at risk. This is an estimate, as some people may have come back with a new basket. Nobody was charged for a failed order.

**Before you present:**
- **The status page is probably wrong.** The wording agreed in chat says checkout recovered "just after eleven", but it was 23:33. I can only see the chat, so check the live page.
- **Overselling is still possible.** 3.14.0 was meant to stop it and has to stay off for now. The 22nd is the last posting day, so someone should watch for it.

**What the page recommends changing:**
1. Send stock slowdown alerts to the pager. A warning came seven minutes before the first failed order, but went to a mailbox nobody reads.
2. Test stock queries on production-sized data.
3. Release one thing at a time, with the author watching for 30 minutes afterwards.
4. Start every incident by asking what changed on every service, and which servers are failing.

**Likely questions:** the files don't show why the new lookup reads so many rows, or why staging missed it. Rasmus, who released 3.14.0, is the person to ask. The page doesn't name anyone, but it does say the release's author had signed off and couldn't be reached.

The alert times run an hour ahead of the other files, so I converted them to GMT.

The page is at `~/A/work/checkout-outage.html`. It's a single file and works offline.
