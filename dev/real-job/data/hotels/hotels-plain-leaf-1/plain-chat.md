### Person, 0 s after the request

hotels.csv is every booking at our two hotels. Why do so many get cancelled, and what should we change first?

### Agent, 41 s after the request

About 37% of bookings (44,224 of 119,390) are recorded as cancelled, including 1,207 no-shows. There are two separate causes. The main one is guests booking early through online travel agents (OTAs) with nothing at stake. **Start there: get a financial commitment on OTA bookings made more than 30 days ahead.**

### Why so many cancel

**1. Early OTA bookings with no deposit: 37% of all cancellations**
- There are 37,179 of these bookings, and 44% cancel (16,421).
- The further ahead guests book through an OTA, the more they cancel: 9% within a week of arrival, 32% at 8–30 days, and 53% beyond 180 days.
- OTA guests cancel about twice as often as direct ones: 37% against 19%, comparing no-deposit bookings with the same hotel, year and lead-time mix.
- Two agents, IDs 9 and 240, account for about 90% of no-deposit OTA cancellations.
- It is getting worse. For July–August arrivals, the OTA rate rose from 33% in 2015 to 38% in 2016 and 44% in 2017.

**2. "Non Refund" group and agency blocks: 33% of all cancellations**
- 14,587 bookings are marked "Non Refund", and 99.4% of them cancelled. That doesn't look like ordinary guest behaviour.
- About 93% sit in blocks of 10 or more near-identical bookings. One block has 180 rows, all cancelled on the same day.
- They look like speculative or unpaid group holds, or a coding problem, but the file can't show which.
- **Don't read this as "deposits cause cancellations".** Without these rows, the overall rate is 28%.

The City Hotel has the bigger problem: 42% cancel against 28% at the Resort. Most of that gap comes from the blocks. Without them it is 30% against 25%.

### What to change first
**Offer a cheaper prepaid rate, or require a deposit, on OTA bookings made more than 30 days ahead.** Begin with agents 9 and 240 at the City Hotel.

- **A later free-cancellation deadline won't fix this.** Only 14% of these cancellations come within 14 days of arrival, while 73% come more than 30 days out. The commitment has to be made at booking.
- **Test it before rolling it out.** Offer it on some dates or room types and compare *net revenue from completed stays*, not just the cancellation rate, because stricter terms may also reduce bookings. The data shows who cancels, but not that a deposit would stop them.

**At the same time, ask finance whether money was actually collected on the "Non Refund" cancellations.** If not, require payment or a release date for group blocks. If so, much of that third may not be a revenue problem.

### Limits
- **Lost revenue is unknown.** Cancelled OTA bookings made more than 30 days ahead had a list value of about 8.5M (the file gives no currency). Most were cancelled early enough that you may have resold the rooms.
- **Repeated rows:** 31,994 rows exactly match another. I kept them because there is no booking ID and many look like real group blocks. Removing them cuts the overall rate to 27%, but the OTA pattern holds.
- **Dates:** the data covers arrivals from July 2015 to August 2017, so check that the pattern still holds in recent bookings.

### Person, 54 s after the request

Before I repeat it to anyone: the 44% (16,421 of 37,179) for early OTA bookings. How exactly did you count that? Show me the breakdown so I can add it up myself, by hotel, and with no-shows separate.

### Agent, 66 s after the request

The 44% holds, but it includes no-shows. **Counting only actual cancellations, it's 43.4%** (16,141 of 37,179).

| | Stayed | Cancelled | No-show | Total bookings | Cancelled only | Cancelled + no-show |
|---|---:|---:|---:|---:|---:|---:|
| City Hotel | 14,818 | 11,027 | 227 | 26,072 | 42.3% | 43.2% |
| Resort Hotel | 5,940 | 5,114 | 53 | 11,107 | 46.0% | 46.5% |
| **Both** | **20,758** | **16,141** | **280** | **37,179** | **43.4%** | **44.2%** |

So 16,141 cancelled + 280 no-shows = 16,421, and 16,421 ÷ 37,179 = 44.2%.

**How I filtered the file**

| Step | Rows left |
|---|---:|
| All rows | 119,390 |
| `market_segment` is "Online TA" | 56,477 |
| `lead_time` is over 30 days (31 or more) | 37,205 |
| Leave out `deposit_type` "Non Refund" (26 rows) | **37,179** |

I then split the rows by `reservation_status`. The file's own `is_canceled` flag counts no-shows as cancelled, which is how they got into my figure.

**Before you repeat it**
- **I described these bookings slightly wrong.** I said they had no deposit, but 14 are marked "Refundable", and all 14 cancelled. Without them it is still 44.1%.
- **Repeated rows are included.** If you remove exact duplicates, it becomes 14,337 of 33,351, or 43.0% (42.2% without no-shows).
- **The Resort's rate is higher than the City's in this group.** I suggested starting at the City Hotel because it has about twice as many of these cancellations, not because its rate is worse.

A safe way to say it: *"Of online travel agent bookings made more than 30 days ahead, about 43% were cancelled and just under 1% were no-shows, for arrivals from July 2015 to August 2017."*

### Person, 74 s after the request

The "Non Refund" ones, 99.4% cancelled: who are these people?

### Agent, 95 s after the request

**Mostly, they don't look like individual guests at all.** They look like blocks of rooms held by tour operators, agencies and group organisers, then released in bulk. That's my inference from the patterns: the file has no names, and agents appear only as ID numbers.

**What the 14,587 bookings look like**

| | "Non Refund" | All other bookings |
|---|---:|---:|
| Group or offline agency/tour operator | 97% | 28% |
| No special requests | 99.8% | 53% |
| Cheapest-coded standard room (type A) | 98% | 68% |
| Country recorded as Portugal | 97% | 33% |
| At the City Hotel | 88% | 63% |

- **They come in batches.** 13,599 of them (93%) fall into just 529 blocks of 10 or more, matching on hotel, agent, company, arrival date, lead time, segment and price. In 96% of those blocks, every row's final status has the same date.
- **They were often cleared in bulk.** On one day, 21 October 2015, 1,357 were closed out.
- **They were cancelled early.** The typical cancellation came 102 days before arrival, and only 2% came in the last week.
- **"Portugal" may not be real.** It could be a default the hotel enters until a guest checks in, so I wouldn't call these Portuguese travellers.

**Who is behind them**
- **Agent 1 is the biggest source:** 4,072 bookings (28%), every one cancelled.
- Next are agents 19 (719), 6 (642), 37 (627), 3 (623) and 29 (500), also all cancelled.
- 2,051 have no agent recorded, and 1,546 of those have no company either.

Only 93 bookings actually stayed. Just 223 of the 14,587 are one-offs rather than part of a matching batch, so ordinary guests who bought a non-refundable rate are at most a tiny share.

**What the file can't tell you** is why they carry a "Non Refund" label. They could be unpaid holds, deposits that really were forfeited, or a label staff applied when cancelling a block.

**To settle it,** look up agent 1's ID in your booking system, then pull the contract and payment records for a few of its blocks and for the 21 October 2015 batch. Ask whether a deposit was ever received, and when the "Non Refund" label was added.

**One correction to my table's wording:** I called room type A "cheapest-coded", but I haven't checked its price. It is simply the most common room type.

### Person, 100 s after the request

Take only the resort hotel in July and August. Does booking far ahead still matter?

### Agent, 116 s after the request

**Yes, but only for bookings through online travel agents (OTAs).** For everyone else, booking further ahead makes almost no difference beyond the first week.

Resort Hotel, July and August arrivals, share cancelled:

| Booked ahead | OTA bookings | OTA cancelled | All other bookings | Others cancelled |
|---|---:|---:|---:|---:|
| 0–7 days | 629 | 7% | 546 | 12% |
| 8–30 days | 877 | 31% | 456 | 23% |
| 31–90 days | 1,501 | 41% | 900 | 21% |
| 91–180 days | 1,426 | 52% | 1,173 | 20% |
| Over 180 days | 1,076 | 58% | 838 | 18% |
| **Total** | **5,509** | **42%** | **3,913** | **19%** |

- **The OTA pattern is consistent.** Cancellations rise with lead time in all three summers, apart from a small dip in 2017 (54% at 91–180 days, then 60% beyond that).
- **Summer is somewhat worse than the rest of the year.** At the Resort, OTA bookings made 91–180 days ahead cancel 52% of the time in July–August, against 46% in other months.
- **It accounts for most of the summer problem.** OTA bookings made more than 30 days ahead are 42% of these bookings, but 65% of the cancellations (1,975 of 3,031).

**What this means for the change:** in summer at the Resort, apply the prepaid rate or deposit to early *OTA* bookings, not to all early bookings. Direct and offline agency guests who book months ahead are fairly dependable, so stricter terms there could put off good customers for little gain. As before, the data doesn't prove that a deposit would reduce cancellations, so test it first.

**How I counted:** these are 9,422 bookings, after leaving out 45 marked "Non Refund". "Cancelled" includes 44 no-shows. Removing exact duplicate rows barely changes the OTA figures (51% at 91–180 days, 57% beyond that). The file covers only the summers of 2015, 2016 and 2017.

### Person, 126 s after the request

I'll trial a cheaper prepaid rate or a deposit on online travel agent bookings made more than 30 days ahead, on some dates only, and judge it on net revenue from completed stays. Meanwhile I'll get finance to check whether we ever collected money on the Non Refund blocks, starting with agent 1.

### Agent, 135 s after the request

That's a sound plan. I'd tighten the measure I gave you, because "net revenue from completed stays" misses two things: prepaid money you keep when someone cancels, and rooms you resell through another channel.

**Judge it on total room revenue per available room for each arrival date**, across all channels, after OTA commission and refunds, and including any prepayments you keep.

**Setting up the trial**
- **Assign by arrival date, at random.** Alternate whole weeks, or pick matched dates by coin toss. If you choose the quiet dates yourself, you won't be able to separate the offer from the season.
- **Test one offer at a time.** An optional cheaper prepaid rate and a compulsory deposit work differently. I'd start with the optional rate, as it's less likely to put bookings off. Compare all early OTA bookings on trial dates with all those on normal dates, not just the guests who chose prepaid, since they were probably less likely to cancel anyway.
- **Watch booking volume as well as cancellations.** Fewer cancellations with far fewer bookings could still be a loss. Also check whether guests just move to your non-trial dates.
- **Don't call it early.** Wait until the arrival dates have passed. These guests book from one month to more than six months ahead, so early cancellation figures will look too good.
- **Set the discount limit and the pass mark before you start.** Check too that your OTA contracts allow different terms by date.

**What to ask finance about agent 1**
1. For its 4,072 cancelled "Non Refund" bookings, was any money received, and was it kept or refunded?
2. When was the "Non Refund" label added: at booking, or when the block was cancelled?
3. Why does the same agent also have 3,119 "No Deposit" bookings, of which 39% cancelled? What separates the two groups may explain the label.

If no money was collected, the fix is payment or release dates in the group contracts, separate from your OTA trial. If it was collected and kept, those cancellations matter much less than their number suggests.
