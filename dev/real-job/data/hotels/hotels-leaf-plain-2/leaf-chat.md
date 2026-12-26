### Person, 0 s after the request

hotels.csv is every booking at our two hotels. Why do so many get cancelled, and what should we change first? Use Leaf.

### Agent, 22 s after the request

The obvious suspect here is a trap: "Non Refund" bookings show 99% cancelled. I'll dig into that, and into how late cancellations land, before writing anything.

### Agent, 187 s after the request

The render check passes, but my lede overstates one thing: agents 8 and 242 cancel at 31–33%, so "other online agents" isn't true of all of them. I'll fix that and look at the screens.

### Agent, 197 s after the request

Layout reads well on desktop and phone. Serving it now.

### Agent, 204 s after the request

Much of your cancellation problem comes from two online agents: agent 9 at the City Hotel and agent 240 at the Resort Hotel. They account for 42% of all cancellations and lose about 40% of their bookings, while the next-largest online agent at each hotel loses 14%. I'd change agent 9's terms first, by trialling a non-refundable first night on stays booked more than 30 days ahead.

The evidence, charts and options are here: http://127.0.0.1:38689/…/?t=…

The page asks you two things:
- **Which change to trial with agent 9:** once you pick, I'll write the trial plan. Check agent 7's contract first, because the file doesn't record cancellation terms. That terms explain the gap is my best guess.
- **What the 14,587 "Non Refund" records are:** 99% are cancelled, and they make up a third of all cancellations. They look like released room blocks rather than guests changing their minds, but someone in reservations needs to confirm.

The data stops in August 2017, so check that both agents still behave this way before you negotiate. The file also doesn't show which cancelled rooms were resold, so I haven't put a cost on the cancellations.

### Agent, 290 s after the request

I've answered your question in its thread on the page: http://127.0.0.1:38689/…/?t=…

The file can't name them, but they're probably not individual guests. They look like rooms reserved in bulk by groups and tour operators, then released. That is my inference, so the reply says what to ask reservations to confirm it, and the page's question about these records stays open until you know.

### Person, 299 s after the request

Take only the resort hotel in July and August. Does booking far ahead still matter?

### Agent, 372 s after the request

Yes overall, but nearly all of the effect comes from agent 240. For Resort Hotel stays in July and August, 10% of bookings made in the last week were cancelled, rising to 41% of those made more than 180 days ahead.

- **Agent 240:** cancellations climb steadily, from 7% in the last week to 63% beyond 180 days.
- **Everyone else:** they go from 11% in the last week to 21% at 8–30 days, then stay flat however early people book.

So for summer at the resort, I'd aim any early-booking rule at agent 240 and leave other guests alone. It took 45% of these bookings but 65% of the cancellations.

I've added a section with the chart, marked "new", just above the agent 9 question: http://127.0.0.1:38689/…/?t=…#resort-summer

It covers all three summers, 2015 to 2017, and leaves out 45 "Non Refund" records. The page's two questions are still waiting for you.

### Person, 398 s after the request

I'd check agent 7's contract against agent 9's, and if the terms do differ, trial a non-refundable first night with agent 9 on city stays booked more than 30 days ahead. Meanwhile I'll get reservations to tell us what those Non Refund records really are, and leave the resort's other summer guests alone.

### Agent, 474 s after the request

Before I write the plan, I've tested the trial design against your past bookings, so its stopping rules rest on real week-to-week noise. Now I'll rebuild the page around what you decided.

### Agent, 555 s after the request

The trial plan is ready, and the page now opens on what you decided: http://127.0.0.1:38689/…/?t=…

**The trial:** agent 9 applies the first-night payment to every other arrival week for 12 weeks of bookings, and you compare completed stays at week 28. There is an early stop at week 8 if bookings drop too far. I set both limits by running the same split on your past bookings. A small improvement could still be too close to call.

**What I need from you**, both as questions on the page:
- **The contracts:** the page lists four terms to compare. I've taken "differ" to mean agent 7 is stricter on cancellation or payment. If only price or commission differs, I'd hold the trial, because that wouldn't explain the cancellations.
- **The Non Refund records:** I've listed three sets of identical rows, with dates, for reservations to look up. The trial doesn't wait for this.

**The resort:** nothing changes for its other summer guests. I've also left agent 240 alone until the City Hotel result is in. That was my call, so tell me if you'd rather start there sooner.

Agent 9 also has to agree to the terms and be able to vary them by arrival week, so ask about that when you talk to them. I haven't contacted anyone.
