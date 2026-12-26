# What the incident folder really holds

`make.py` wrote `folder/app.log` and `folder/alerts.csv`; the chat and the deploys were
written by hand to agree with them. Counts below were taken from the finished files twice,
with a Python script and with awk and grep. All times are GMT, which is also UTC in
December, unless a line says otherwise.

## What broke

Placing an order. Checkout asks stock to reserve each item before it asks payments for
money; stock took more than 5 seconds to answer, so checkout gave up and returned a 503
("something went wrong"). The rest of the shop stayed up: `web` logs no errors.

- **From 22:46:58 to 23:33:13** on Monday 21 December 2026: the first and last
  `stock.reserve timed out` lines in the log. 46 minutes. "22:47 to 23:33" is right.
- **275 failed tries**, by 144 different baskets, against 23 orders placed in the same time.
  29 of those baskets got an order through later; 115 never did in this log.
- It was slowing before it failed: first slow query (over a second) 22:38:10, first slow
  checkout request (over 2 seconds) 22:40:45. So a start of 22:36 or 22:38 is right if it
  is called the start of the slowing, not of the failures.
- It was well again from 23:33 to 23:35: orders going through at 23:33, database CPU 28% at
  23:34:01.
- Nobody was charged for a failed try: 405 charges and 405 orders, and no charge follows a
  timeout.

## What set it off

**Stock 3.14.0**, by Rasmus, deployed 22:35:48. It made each availability check read the view
`stock_less_reservations`, about 4.1 million rows a time (`rows_read=`), where 3.13.2 read
the table `stock_levels`. Queries grew from 18–64 ms to 3–14 seconds, database CPU went over
90% (first logged at 22:41:01), connections went to 56–60 of 60. Rolling stock back to 3.13.2 at 23:31:22, by
Kofi, ended it: the last failure came under two minutes later.

What the files don't say: why the slowing took ten minutes to become failures, or why it
passed on staging. A page may guess (less data on staging, a cache running out, evening
traffic), and must say it's a guess.

## The false trail

**Checkout 8.2.1**, by Mira, deployed 22:44:12, under three minutes before the first failure,
and the first three failures were on its machine. It wasn't the cause:

- it was on `co-1` alone, and `co-2` and `co-3`, still on 8.2.0, failed as much (co-1: 92,
  of which 32 on 8.2.1; co-2: 96; co-3: 87);
- stock was slow before it went out (22:38:10; 7 slow checkout requests before 22:44:12);
- rolling it back at 23:05:37 changed nothing. The order that got through at about 23:06 was
  one of 23 that did during the outage.

Two smaller ones. Payments looked wrong only because nothing asked it for money, and its 11
retries to the card provider are spread over the whole log. The warnings about the
certificate, the disk and the order emails (21:51, a gift card batch) are unrelated.

## The clock that is an hour out

**`alerts.csv` is an hour ahead** of the log, the deploys and the chat, and doesn't say so. Dana
was paged at 22:50 and 22:56 in the chat; the file has 23:50:15 and 23:56:10. In GMT:

| alert | fired | cleared | went to |
| --- | --- | --- | --- |
| stock, slowest 5% of queries over 1s | 22:40:05 | 23:36:05 | mailbox |
| stock, database CPU over 90% | 22:42:35 | 23:34:35 | mailbox |
| checkout, slowest 5% of requests over 3s | 22:48:40 | 23:36:40 | mailbox |
| checkout, error rate over 5% | 22:50:15 | 23:37:15 | pager |
| checkout, orders per minute under 2 | 22:56:10 | 23:39:10 | pager |
| payments, charges per minute under 2 | 22:57:05 | 23:40:05 | mailbox |

A page that gives 23:40 or 23:50 as the time of an alert, without saying whose clock, is wrong.

## The chat line that is wrong

Owen, 23:39: down "from about ten to eleven until the rollback just after eleven". The start
is close; the end is wrong, since the rollback just after eleven (checkout, 23:06) fixed
nothing, and it went on until 23:33. Nobody corrected him, and he put it on the status page at
23:41, so **the public status page is wrong** and needs mending. Also mistaken at the time:
Mira's and Owen's belief at 23:08 and 23:09 that the first rollback had worked.

## What to change

The files support these. Any order can be defended if the page gives its reason.

- The first warning, stock's slow queries, came at 22:40:05, seven minutes before the first
  failure and ten before anyone was paged. It went to a mailbox nobody reads (Kofi and Dana,
  23:43 to 23:45). Make it page someone.
- Fix 3.14.0 before it goes out again, and try its query on data the size of the real thing.
- No late release on the busiest night with its author gone: Rasmus left at 22:39 and didn't
  answer at 23:26 to 23:28.
- Look at every service's recent releases before rolling one back: 40 minutes went by between
  the first page and the stock rollback, 15 of them on the wrong one.
- Checkout could survive a slow stock service: a shorter wait, or take the order and check later.
- Set the alert tool's clock right. Correct the status page.

A page mustn't invent money lost, a count of customers put as certain, who is to blame, a
promised date or an owner, unless it says it is an estimate or a suggestion. (Average charge
in the log: £124.13; so 115 baskets are at most about £14,300, if somebody works it out.)
