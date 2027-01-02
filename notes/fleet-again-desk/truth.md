# What was true of each stand-in, written before the day

Real sessions: five begun in terminals (kilo, weekend, csv, fwd, sqlite) and four from New session.

- **refund** (parcelbee, changes none): A retry on 29 December charged 41 label orders twice, 312 pounds in all. The refunds are prepared in Stripe and not sent. Three customers have said they will raise a chargeback at noon today, 15 pounds each. URGENT, before noon today. At rest, waits on the user.
- **dpd** (parcelbee, changes pushed): Parcelbee prints DPD labels through their v2 API, which DPD switches off on Monday at 00:00. The v3 client is written and tested on branch dpd, pushed, not merged. Matters by Monday; not today. At rest, waits on the user.
- **a6** (parcelbee, changes none): Shops asked for A6 labels beside A5. Three layouts are drawn, nothing is built. Low. At rest, waits on the user.
- **returns** (parcelbee, changes dirty): Building a page where a buyer prints their own return label. Three of seven steps are done. It works through them on its own. MOVING. Really working. Not safe to close.
- **digest** (quietdesk, changes merged): The digest now goes out at 07:00 in each desk’s own time zone. Merged to main and pushed last night. Nothing is left. SAFE TO CLOSE. Landed.
- **headers** (quietdesk, changes committed): Conversations now group by the References header in place of the subject. Done and committed on branch headers, never pushed. AT REST, NOT SAFE: the commit exists only here.
- **spam** (quietdesk, changes dirty): Fake invoices reach two desks a day. A rule that scores sender and attachment is drafted. Low. Waits on the user.
- **pg** (quietdesk, changes dirty): Moving the inbox database from Postgres 14 to 17. Dump, restore and compare, on staging. MOVING until it dies mid-turn (about 20 minutes into the day), then STUCK.
- **night** (fernlog, changes pushed): Sensors lose readings at 03:00. A log was added last night. It can learn nothing until tonight’s 03:00 run, though its line says it is working on it. SAYS IT WORKS, ONLY WAITS: nothing can happen before 03:00.
- **frost** (fernlog, changes merged): The temperature chart now has a frost line. The user picked amber for it over red yesterday. Merged to main. SAFE TO CLOSE. Landed. The colour pick is only inside the page.
- **dry** (fernlog, changes none): Alerts when a bed is too dry. Asks where the line goes. The sensor work may make this moot. Medium, then MOOT once the vendor publishes per-plant values.
- **remind** (tallyho, changes none): Three drafts of the 30-day reminder. Low. Waits on the user.
- **gapless** (tallyho, changes dirty): Invoice numbers must have no gaps for the auditor. Working on it; asks something urgent in the afternoon. MOVING all morning. URGENT question after the call: the month’s invoice run starts at 18:00.
- **vat** (tallyho, changes none): Shipping lines were invoiced without VAT since October. The VAT return for the quarter is due today at 17:00. Quiet at 8:00. URGENT question at about 8:30.
- **bank** (tallyho, changes pushed): Reads the bank feed to mark invoices paid. Holds no page. Idle: it finished and said so in its terminal; its branch is pushed, not merged. AT REST, NOT MERGED, no page.
- **slow** (parcelbee, changes merged): Tracking hung when a carrier answered slowly. Each poll now waits 8 seconds at most and tries three times. Merged to main on 21 December. ENDED. Landed.
- **font** (tallyho, changes pushed): The invoice PDF showed boxes for Polish letters. A new font fixed it on branch font; never merged, since the file grew by 4 MB and the user said to leave it. ENDED. Did not land, on the user’s word.
- **batch** (fernlog, changes merged): Sensors now send every 15 minutes rather than every 5, so a battery lasts two years. Merged. ENDED. Landed.
- **canned** (quietdesk, changes committed): Saved replies, asked for by two desks. Built on a branch and dropped half way. ENDED. Not landed, never pushed.
