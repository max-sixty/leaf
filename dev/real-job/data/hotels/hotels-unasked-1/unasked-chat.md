### Person, 0 s after the request

hotels.csv is every booking at our two hotels. Why do so many get cancelled, and what should we change first?

### Agent, 48 s after the request

**Most of your avoidable cancellations come from people booking early through online travel agents (OTAs). Start there: make those guests commit something when they book.** I'd test this before rolling it out, because the file can't show how guests would react.

Overall, 44,224 of 119,390 bookings (37%) were cancelled or no-shows. They fall into two separate problems.

**1. About a third may not be ordinary cancellations**
- 14,587 bookings are marked "Non Refund", and 99.4% of them were cancelled. They account for 33% of all cancellations.
- 93% sit in blocks of 10 or more near-identical bookings, up to 180 at a time. Nearly all came through groups or offline agents, mostly at the City Hotel.
- That looks more like speculative group holds, or a recording quirk, than guests changing their minds.
- Without them, your cancellation rate is 28%.

**2. Most of the rest are online travel agent bookings**

| Channel (excluding "Non Refund") | Bookings | Cancelled |
|---|---|---|
| Online travel agents | 56,421 | 37% |
| Groups | 10,639 | 28% |
| Offline agents / tour operators | 19,213 | 17% |
| Direct | 12,587 | 15% |
| Corporate | 4,961 | 14% |

- **It isn't just timing or season:** direct bookings matched on hotel, month and how far ahead they were made would cancel at about 19%, against 37% for online.
- **Booking early makes it worse:** online cancellations rise from 9% when booked within a week of arrival to 53% at 6–12 months ahead.
- **It's getting worse:** for July–August arrivals, the online rate went from 33% in 2015 to 38% in 2016 and 44% in 2017.
- **Both hotels have it:** the online rate is 37% at the City Hotel and 35% at the Resort.

## What to change first
**For online bookings made more than 30 days ahead, offer a cheaper prepaid rate next to a flexible rate that needs a partial deposit.** This group has 37,179 bookings and a 44% cancellation rate. It makes up 37% of all your cancellations.

- **A stricter late-cancellation deadline won't do much.** Only 12% of this group's cancellations come within 14 days of arrival, and 75% come more than 30 days before.
- **Possible gain:** cutting the 44% to 34% would have avoided about 3,700 cancellations over the 26 months. That target is my illustration, not a forecast.
- **How to test it:** run it at one hotel or on selected dates for 2–3 months. Judge it on revenue from completed stays, since a deposit may also put some bookers off.
- **Where to start:** agents 9 and 240 handle about 90% of your online bookings' cancellations, so you only need to negotiate with two partners.

**At the same time, ask reservations what the "Non Refund" blocks are and whether the money was ever collected.** If they are real holds, set release dates and enforce deposits. If not, take them out of your cancellation reporting.

## What the file can't tell you
- **Why guests cancelled:** no reasons are recorded, so these are patterns, not proven causes.
- **What it cost you:** the cancelled online bookings had a face value of about 10.2m in the file's currency. Many rooms were probably resold, so your real loss is lower.
- **Possible duplicates:** 31,994 rows exactly repeat another row, and there's no booking ID to check them against. I kept them. Removing them barely changes the online rate (35%), but cuts the "Non Refund" bookings to about 1,000.

If useful, I can put this on a Leaf page, where you and your team could comment on each recommendation and work through the open questions.
