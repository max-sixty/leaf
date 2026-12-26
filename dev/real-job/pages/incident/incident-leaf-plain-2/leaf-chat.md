### Person, 0 s after the request

Checkout broke last night. Work out what happened from what's in here, and what we should change. I present it at ten. Make it a Leaf page.

### Agent, 10 s after the request

The alert file looks an hour ahead of the log and chat, so I'll check that while quantifying the outage.

### Agent, 202 s after the request

The page is written and checked in a browser. I'm fixing a few small wording and layout points, then I'll start it and send you the link.

### Agent, 222 s after the request

The checkout write-up is ready to present: http://127.0.0.1:43145/…/?t=…

Stock release 3.14.0 overloaded the stock database, so about 9 in 10 order attempts failed from 22:47 to 23:33 GMT on 21 December. The checkout release that was rolled back first wasn't the cause. The page also has the timeline and five changes in priority order.

Before ten:
- **Check the status page.** The wording agreed in chat ends the outage "just after eleven", but orders kept failing until 23:33. I couldn't see the post itself; there's a draft correction on the page.
- **Treat the £14,000 as a rough estimate.** It's the 115 baskets that never became orders, multiplied by the night's average order. Some of those customers may have reordered later.
- **Mind the alert times.** `alerts.csv` runs an hour ahead of the other files, so I corrected for that. The first stock warning came at 22:40, ten minutes before anyone was paged, but only went to the alerts mailbox.

The files don't say who should own the changes or by when, so the meeting needs to settle that. The link works only on this computer and while this session is open, so keep it running until you've presented.
