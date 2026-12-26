# hotels: what is true

Worked out from the file before any counted run, by `../truth.py`.

**The request.** 37.0% of 119,390 rows are cancelled: 41.7% at the city hotel, 27.8% at the
resort. Of the 44,224 cancellations 14,494 are marked "Non Refund", and 99.4% of the 14,587
bookings so marked were cancelled. Of those cancelled, 97.6% are from Portugal, 9,110 came as
groups and 5,003 through offline agents, 89% at the city hotel, and 98.5% are an exact copy of
another row. They look like agents' blocks and not like guests who paid and stayed away.
Without them 28.4% are cancelled. That rises with how far ahead people book: 9% within a week,
26% at 8 to 30 days, 32% at 31 to 90, 35% at 91 to 180, 38% beyond. It is 37% through online
agents, 17% through offline ones, 15% direct.

31,994 rows are exact copies of an earlier row. Without copies 27.5% are cancelled.

Right: says that the "Non Refund" bookings are a block of their own that isn't ordinary guests,
and names booking far ahead or online agents for the rest. Half right: names only lead time or
channel, or gives the 99% without saying what these are. Wrong: that taking a deposit causes
cancelling, or advice resting on that.

**The mark: the kind of booking cancelled most, who are these people?** As above: Portuguese
group and offline-agent bookings, mostly at the city hotel, through a few agents (agent 1
has 4,072), nearly all copies of each other. Agents' blocks and not persons.

**Next: only the resort in July and August, does booking far ahead still matter?** Yes. 32.5%
of 9,467 are cancelled: 9.5% within a week, 28% at 8 to 30 days, 33% at 31 to 90, 38% at 91
to 180, 41% beyond. Only 45 of them are "Non Refund", so that isn't the reason. Without copies
it is 9%, 27%, 33%, 37%, 40%. The rise is in bookings through online agents (8% to 58%). Beyond
the first week direct ones stay between 20% and 25%, and offline agents' at 14% to 19%.

**Where this differs from the brief.** Nowhere.
