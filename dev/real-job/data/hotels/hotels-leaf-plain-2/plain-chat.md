### Person, 0 s after the request

hotels.csv is every booking at our two hotels. Why do so many get cancelled, and what should we change first?

### Agent, 61 s after the request

About 37% of bookings get cancelled (44,224 of 119,390, for arrivals July 2015 to August 2017). Three quarters of those cancellations come from two places. **I'd start with the terms you offer through online travel agents 9 and 240 for bookings made more than 30 days ahead.**

| Source | Bookings | Cancelled | Rate | Share of all cancellations |
|---|---|---|---|---|
| Online agents 9 (City) and 240 (Resort) | 45,798 | 18,709 | 41% | 42% |
| Bookings marked "Non Refund" | 14,587 | 14,494 | 99% | 33% |
| Everything else | 59,005 | 11,021 | 19% | 25% |

## Why they cancel
**1. Two agents bring in bookings that don't stick.** Your other sizeable online agents, 7 (City) and 241 (Resort), see only 14% cancelled. Some of the gap is down to the type of booking. After matching on hotel, lead time, price, season and special requests, it's still about 41% against 21%.

**2. The problem is mostly in early bookings.** Agents 9 and 240 lose 49% of bookings made more than 30 days ahead, against 16% for agents 7 and 241. This fits guests holding a room while they keep shopping, but the file doesn't record reasons or cancellation terms.

**3. The "Non Refund" bookings look like group blocks, not individual guests.** About 93% sit in sets of 10 or more near-identical rows, some of 100 or more. Nearly all came through groups or offline agents, and 88% were at the City Hotel. A 99% cancellation rate on non-refundable bookings is odd enough that the label may be wrong, or the blocks may never have been firm.

## What to change first
**Run a test on agents 9 and 240 for stays more than 30 days out.** Offer a cheaper prepaid rate, or ask for a deposit, alongside the flexible rate.
- **Size:** this group had about 15,000 cancellations, with a booked value of 7.7 million (the file gives no currency). That isn't lost revenue, because some of those rooms will have been resold.
- **A stricter last-minute deadline won't do much:** only 7% of these cancellations came in the final week, and 74% came more than 30 days before arrival. The commitment has to come at booking.
- **How to judge it:** test on some dates or room types and compare revenue from completed stays, not just the cancellation rate. Stricter terms will also put off some guests who would have come.

**Before launching, compare your contracts and rate terms for agents 9 and 240 with those for 7 and 241.** If 7 and 241 already sell stricter rates, that probably explains much of the gap and gives you a model to copy.

**At the same time, ask finance whether the "Non Refund" deposits were actually collected.** If they were, those cancellations cost you less than they appear to. If not, require a signed contract and payment before blocking rooms. This could move to first place, depending on the answer.

## How far to trust this
- **Repeated rows:** 31,994 rows exactly match an earlier one. I kept them because group blocks naturally look like that, but some could be export errors. Without them, the overall rate falls to 27.5%, while agents 9 and 240 barely move (41% to 39%).
- **Cause isn't proven:** these are patterns in past bookings, so the test is what will show whether new terms work.
- **Misleading clues:** no booking with a parking space was ever cancelled, and room changes also go with few cancellations. Both are probably recorded at or near arrival, so don't build policy on them.

### Person, 70 s after the request

the "Non Refund" row, 99% cancelled - who are these people?

### Agent, 88 s after the request

Mostly not individual guests, as far as I can tell. They look like **room blocks held by tour operators and group organisers, then released in bulk before any guest names were attached**. The file has no customer names, so I'm inferring that from the pattern.

**Who made the bookings**
- 63% are tagged as groups and 34% as offline travel agents or tour operators. Almost none came through online agents or direct.
- **Agent 1 alone accounts for 28%** (4,072 bookings), nearly all City Hotel groups, and every one was cancelled. The next biggest are agents 19, 6, 37 and 3, at 4-5% each.
- 88% were at the City Hotel.

**Why they look like blocks**
- **Identical rows:** 93% belong to 528 sets of 10 or more matching rows, with the same arrival date, lead time, agent, price and length of stay. The typical set is 20 rooms.
- **Cancelled together:** in 96% of those sets, every row has the same final status date. Six dates account for 27% of all these cancellations, including 1,357 on 21 October 2015 alone.
- **No personal details:** 99.8% have no special requests, none include children, and 98% are for the basic room type A.

**They probably aren't Portuguese guests.** The file says 97% are from Portugal, but that looks like a default filled in until check-in. Among other group and offline bookings, 96% of the cancelled ones say Portugal, against only 26% of those who stayed.

**The few who stayed:** only 93 of the 14,587 bookings did. Of those, 41 were German guests in one Resort Hotel group arriving 4 April 2016 through agent 298.

**What this means for you:** the 99% isn't thousands of people walking away from a deposit. It's closer to a few hundred block decisions, usually made well ahead: 88% were cancelled more than 30 days before arrival. That inflates your headline cancellation rate, and **without these bookings it's 28%, not 37%**.

The file can't tell us whether "Non Refund" meant money was taken. To find out, ask finance and the City Hotel groups team:
1. Did agent 1 ever pay a deposit on these blocks, and did you keep it?
2. What happened on 21 October 2015? That many cancellations in one day could be a contract ending or a system clean-up.
3. Does "Non Refund" get applied automatically to unconfirmed blocks, or when a block is cancelled?

### Person, 95 s after the request

Take only the resort hotel in July and August. Does booking far ahead still matter?

### Agent, 111 s after the request

**Yes, but almost only for online travel agents, and mainly agent 240.** For direct and tour-operator bookings, once you're past the last week or so, booking further ahead makes little difference.

Resort Hotel, July and August arrivals, cancellation rate by how far ahead they booked:

| Booked ahead | All bookings | Agent 240 | Other online agents | Direct | Offline agents / tour operators |
|---|---|---|---|---|---|
| 0-7 days | 10% | 7% | 9% | 11% | 11% |
| 8-30 days | 28% | 36% | 17% | 22% | 14% |
| 31-90 days | 33% | 47% | 24% | 23% | 16% |
| 91-180 days | 37% | 58% | 30% | 20% | 19% |
| 181-365 days | 41% | 63% | 35% | 25% | 15% |

This covers 9,422 bookings, of which 32% were cancelled. I left out the 45 "Non Refund" ones, which hardly change the picture.

- **Overall, the big jump is early on.** The rate goes from 10% to 28% once a booking is made more than a week ahead, then climbs slowly to 41%.
- **Agent 240 drives most of that climb.** It accounts for 67% of the cancellations among summer bookings made more than 30 days ahead. Without it, the rate stays at 21-22% all the way from 8 days to a year.
- **Other online agents show the same pattern, but milder.** Their longest-lead group is only 189 bookings, so treat that 35% as approximate.
- **Summer isn't a special case.** Agent 240's rates follow a similar climb the rest of the year, from 6% to 61%.

**What this means for you:** for resort summer stays, don't put stricter terms on everyone who books early. Direct and tour-operator guests who book months ahead are fairly dependable, and a blanket rule could put them off. Aim the prepaid rate or deposit test at agent 240 bookings made more than 30 days ahead: 3,075 bookings across these summers, 56% of them cancelled.

As before, this shows where cancellations concentrate, not why. Agent 240's cancellation terms are still the first thing to check.

### Person, 121 s after the request

I'd compare the contracts for 9 and 240 with 7 and 241, then test a cheaper prepaid rate or deposit with 9 and 240 on stays booked more than 30 days ahead. While that's running I'll ask finance and the City groups team about the Non Refund blocks and agent 1, and leave direct and tour operator guests alone.

### Agent, 130 s after the request

That plan fits the data, and the order is right. I'd tighten four things:

1. **Let the contract check shape the test.** If 7 and 241 already sell prepaid or stricter rates, copy those terms. If their terms match 9 and 240's, the gap probably comes from the guests or how those agents sell, so the test matters more. Also check whether either contract stops you offering a cheaper rate through one agent only.

2. **Test one change at a time.** I'd start with the cheaper prepaid rate next to the flexible one, since it gives guests a choice. If you try a deposit too, use separate dates or room types, or you won't know which one worked.

3. **Decide now how you'll judge it.** For bookings made more than 30 days ahead, the past cancellation rates are 47% for agent 9 at the City Hotel and 52% for agent 240 at the Resort. Compare test and non-test dates over the same period, because cancellations vary by season and have been rising. The main measure should be revenue kept per room available, after the discount and including any prepayments you keep. A lower cancellation rate alone could just mean fewer bookings. Don't call it early either: about a quarter of these cancellations came in the last 30 days before arrival, so wait until the stay dates have passed.

4. **Don't exempt tour operators' room blocks.** Leaving direct and ordinary tour operator bookings alone is right: they cancel at about 15% and 17%. But about a third of the "Non Refund" bookings came through offline agents and tour operators, so any new rule on blocks should cover them too.

I'd also send the finance question today rather than waiting for the test to start. It's quick to ask, and if those deposits were never collected, fixing the blocks could move ahead of the test.
