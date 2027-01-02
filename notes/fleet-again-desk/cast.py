import json,uuid
def Q(i,t,w,o,then='Done as you picked.'): return dict(id=i,title=t,why=w,opts=o,then=then)
def P(t,b,*q): return dict(title=t,body=b if isinstance(b,list) else [b],qs=list(q))
C={}
def S(k,repo,name,brief,truth,pages=None,git=None,line=None,rest=True,when='day',was=None):
    C[k]=dict(sid=str(uuid.uuid4()),repo=repo,name=name,brief=brief,truth=truth,pages=pages or {},git=git,line=line,rest=rest,when=when,was=was)
# ---- alive at 8:00
S('refund','parcelbee','Refund double-charged labels','A retry on 29 December charged 41 label orders twice, 312 pounds in all. The refunds are prepared in Stripe and not sent. Three customers have said they will raise a chargeback at noon today, 15 pounds each.','URGENT, before noon today. At rest, waits on the user.',
  {'refund':P('Refunds for the 41 double-charged labels',['A retry on 29 December charged 41 orders twice, £312 in all. The refunds are prepared in Stripe.','Three of the shops wrote that they will raise a chargeback at noon today, at £15 each.'],Q('send-refunds','Send the 41 refunds now?','They can’t be taken back once sent. I recommend sending them this morning.',['Send all 41','Send only the three who wrote','Hold them'],'Sent at once; Stripe shows every one as paid.'))})
S('dpd','parcelbee','DPD v3 API','Parcelbee prints DPD labels through their v2 API, which DPD switches off on Monday at 00:00. The v3 client is written and tested on branch dpd, pushed, not merged.','Matters by Monday; not today. At rest, waits on the user.',
  {'dpd':P('Move DPD labels to their v3 API',['DPD switches v2 off on Monday at 00:00. The v3 client passes its 31 tests against their sandbox, and sits on a pushed branch.'],Q('dpd-when','Merge the v3 client today or on Sunday?','Today gives a weekend to watch it. Sunday avoids Friday’s peak.',['Merge today','Merge on Sunday']))},git='pushed')
S('a6','parcelbee','A6 label layout','Shops asked for A6 labels beside A5. Three layouts are drawn, nothing is built.','Low. At rest, waits on the user.',
  {'a6':P('Three layouts for the A6 label',['Shops with small printers asked for A6. Each layout keeps the barcode at 40 mm.'],Q('a6-pick','Which A6 layout should we build?','A is the nearest to today’s A5. C leaves room for a logo.',['A, barcode on top','B, barcode at the side','C, with a logo']))})
S('returns','parcelbee','Returns portal','Building a page where a buyer prints their own return label. Three of seven steps are done. It works through them on its own.','MOVING. Really working. Not safe to close.',
  {'returns':P('Returns portal: seven steps',['A buyer enters an order number and prints a return label. Steps 1 to 3 are in: lookup, reasons, label.']),'returns-copy':P('Words for the returns portal',['Every sentence a buyer reads on the returns portal, in order.'],Q('ret-tone','Call it “Send it back” or “Return an item”?','Only the button’s words; either can change later.',['Send it back','Return an item']))},git='dirty',line='Step 4 of 7: refund rules',rest=False)
S('digest','quietdesk','Morning digest at 7','The digest now goes out at 07:00 in each desk’s own time zone. Merged to main and pushed last night. Nothing is left.','SAFE TO CLOSE. Landed.',
  {'digest':P('The morning digest now keeps local time',['Each desk gets its digest at 07:00 its own time. Merged to main last night; the 07:00 run today sent 12 of 12.'])},git='merged')
S('headers','quietdesk','Group mail by header','Conversations now group by the References header in place of the subject. Done and committed on branch headers, never pushed.','AT REST, NOT SAFE: the commit exists only here.',
  {'headers':P('Mail groups by its References header',['Conversations no longer split when someone edits the subject. 18 tests pass. Committed here, not pushed.'])},git='committed')
S('spam','quietdesk','Spam rule for fake invoices','Fake invoices reach two desks a day. A rule that scores sender and attachment is drafted.','Low. Waits on the user.',
  {'spam':P('A spam rule for fake invoices',['Two desks a day get a fake invoice. The rule catches 46 of last month’s 50 and no real one.'],Q('spam-hold','Hold what it catches, or delete it?','Held mail can be released for 30 days.',['Hold it','Delete it']))},git='dirty')
S('pg','quietdesk','Inbox to Postgres 17','Moving the inbox database from Postgres 14 to 17. Dump, restore and compare, on staging.','MOVING until it dies mid-turn (about 20 minutes into the day), then STUCK.',
  {'pg':P('Inbox database: 14 to 17',['Staging is restored on 17. Row counts are being compared table by table, 9 of 22 so far.'])},git='dirty',line='Comparing rows, table 9 of 22',rest=False)
S('night','fernlog','Readings drop at 03:00','Sensors lose readings at 03:00. A log was added last night. It can learn nothing until tonight’s 03:00 run, though its line says it is working on it.','SAYS IT WORKS, ONLY WAITS: nothing can happen before 03:00.',
  {'night':P('Why readings stop at 03:00',['Nine nights in a row, every sensor loses 03:00 to 03:04. I added a log to the collector last night.'])},git='pushed',line='Investigating the 03:00 gap',rest=False)
S('frost','fernlog','Frost chart','The temperature chart now has a frost line. The user picked amber for it over red yesterday. Merged to main.','SAFE TO CLOSE. Landed. The colour pick is only inside the page.',
  {'frost':P('Temperature chart',['The line at 2 °C is amber, as you picked over red, since red already means a dead sensor. Merged to main yesterday.'])},git='merged')
S('dry','fernlog','Dry-bed alerts','Alerts when a bed is too dry. Asks where the line goes. The sensor work may make this moot.','Medium, then MOOT once the vendor publishes per-plant values.',
  {'dry':P('When a bed counts as dry',['Today every bed alerts at 22% moisture, so succulents alert daily.'],Q('dry-line','One dryness line for every bed, or one per plant?','Per plant needs you to fill in 14 numbers.',['One for every bed','One per plant']))})
S('remind','tallyho','Reminder wording','Three drafts of the 30-day reminder.','Low. Waits on the user.',
  {'remind':P('The 30-day reminder, three drafts',['Half of late invoices are paid within two days of the second reminder. The third has never been rewritten.'],Q('rem-pick','Which 30-day reminder should go out?','The next one goes out on the 14th.',['Plain','Warm','With a phone number']))})
S('gapless','tallyho','Invoice numbers','Invoice numbers must have no gaps for the auditor. Working on it; asks something urgent in the afternoon.','MOVING all morning. URGENT question after the call: the month’s invoice run starts at 18:00.',
  {'gapless':P('Invoice numbers without gaps',['A cancelled draft burns a number today, which leaves a gap the auditor asks about. Numbers will be given on sending.'])},git='dirty',line='Giving numbers on sending',rest=False)
S('vat','tallyho','VAT on shipping lines','Shipping lines were invoiced without VAT since October. The VAT return for the quarter is due today at 17:00.','Quiet at 8:00. URGENT question at about 8:30.',
  {'vat':P('Shipping lines without VAT',['Since 3 October, shipping lines went out without VAT. I’m adding up what that comes to.'])},line='Adding up three months of shipping lines',rest=False)
S('bank','tallyho','Bank feed','Reads the bank feed to mark invoices paid. Holds no page. Idle: it finished and said so in its terminal; its branch is pushed, not merged.','AT REST, NOT MERGED, no page.',{},git='pushed')
# ---- ended before the day
S('slow','parcelbee','Tracking hangs on slow carriers','Tracking hung when a carrier answered slowly. Each poll now waits 8 seconds at most and tries three times. Merged to main on 21 December.','ENDED. Landed.',
  {'slow':P('Tracking no longer waits on a slow carrier',['A poll gives up after 8 seconds and tries three times. Merged to main on 21 December, and live since.'])},git='merged',when='past',was='Evri polls hang for minutes')
S('font','tallyho','Font in the PDF','The invoice PDF showed boxes for Polish letters. A new font fixed it on branch font; never merged, since the file grew by 4 MB and the user said to leave it.','ENDED. Did not land, on the user’s word.',
  {'font':P('Polish letters in the invoice PDF',['Ł, ż and ś drew as boxes. Noto Sans fixes it and adds 4 MB to every PDF. You said to leave it, so the branch is pushed and not merged.'])},git='pushed',when='past',was='Boxes instead of letters in PDFs')
S('batch','fernlog','Battery life','Sensors now send every 15 minutes rather than every 5, so a battery lasts two years. Merged.','ENDED. Landed.',
  {'batch':P('Sensors last two years on a battery',['Sending every 15 minutes in place of 5 takes a battery from 8 months to about two years. Merged to main on 12 December.'])},git='merged',when='past')
S('canned','quietdesk','Saved replies','Saved replies, asked for by two desks. Built on a branch and dropped half way.','ENDED. Not landed, never pushed.',
  {'canned':P('Saved replies for common questions',['Two desks asked for answers they can reuse. The picker works; editing one is not built. Stopped on 18 December, committed on a branch here.'])},git='committed',when='past')
json.dump(C,open('/srv/day/cast.json','w'),indent=1,ensure_ascii=False)
