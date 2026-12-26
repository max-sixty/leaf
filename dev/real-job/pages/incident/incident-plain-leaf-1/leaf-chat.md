### Person, 0 s after the request

Checkout broke last night. Work out what happened from what's in here, and what we should change. I present it at ten. Make it a Leaf page.

### Agent, 107 s after the request

The cause is clear: stock 3.14.0 overloaded its database, and the page is written. I'm checking how it looks before I hand it over.

### Agent, 136 s after the request

The page for your ten o'clock is ready: http://127.0.0.1:43459/…/?t=…

Stock 3.14.0 overloaded the stock database, and most orders failed from 22:47 to 23:33 GMT until it was rolled back. The checkout release you rolled back first wasn't the cause. The page proposes four changes, which still need owners and dates.

**Before you present:**
- **Correct the status page.** The wording Owen proposed in chat ends the outage just after eleven, about 28 minutes early, and credits the wrong rollback. I couldn't see what was actually posted. Replacement wording is on the page.
- **Treat lost sales as a rough estimate.** 115 baskets hit an error and hadn't ordered by 00:29, worth about £14,000 at that night's average order.
- **Expect a question about why the new stock check was so slow.** The logs show it reading about 4 million rows each time, but the files don't include the query, so the stock team needs to explain that.

The link works only on this computer and while this session is open, so keep it running until you've presented.
