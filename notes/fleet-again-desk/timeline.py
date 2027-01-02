"""What happens through the day without the person: minute, session, what, and what becomes true."""
import time,subprocess,json,sys,os,signal
def q(i,t,w,*o,then='Done as you picked.'): return json.dumps(dict(id=i,title=t,why=w,opts=list(o),then=then))
E=[
(2,'vat','idle'),
(2,'vat','ask','vat',q('vat-pay','Put the missing £1,184 of VAT in today’s return?','The return is due at 17:00 today. Leaving it out means a correction later and about £60 interest.','Put it in today’s return','File without it and correct later',then='The return is filed with it, receipt saved.')),
(4,'returns','busy','Step 5 of 7: postage refund','returns'),
(6,'dpd','title','dpd','DPD v3: 31 of 31 pass, ready to merge'),
(8,'pg','die'),
(10,'dry','moot','dry','Not needed any more: the sensor maker now publishes a dryness value for each plant, so nobody fills in numbers. Each bed uses its own.'),
(12,'a6','news','a6','Printer test','Layout B jams on the Zebra printer two shops use, so B is out unless you object.'),
(14,'digest','close','digest'),
(14,'digest','quit'),
(16,'night','busy','Watching the collector’s log','night'),
(18,'spam','title','spam','Hold or delete 46 fake invoices a month'),
(20,'returns','ask','returns',q('ret-cost','Who pays return postage when the item is faulty?','UK law says the shop. Four shops asked for a setting.','Always the shop','A setting per shop')),
# the call: 24 to 30
(25,'gapless','idle'),
(25,'gapless','ask','gapless',q('num-run','Start tonight’s invoice run on the new numbers?','The month’s run of 212 invoices starts at 18:00. Starting on old numbers means another month with gaps.','New numbers tonight','Old numbers, switch next month',then='Tonight’s run will use them.')),
(26,'remind','title','remind','30-day reminder: pick before the 14th'),
(27,'refund','news','refund','Chargeback','One of the three shops raised its chargeback before noon after all. I have answered it with the refund’s receipt.'),
(28,'spam','ask','spam',q('spam-desks','Turn the rule on for every desk or the two that asked?','The other ten have had one fake invoice between them.','Every desk','The two that asked')),
(33,'dpd','ask','dpd',q('dpd-old','Labels fail at 3 shops since 13:10. Roll DPD back?','DPD refuses their postcodes with a space. 11 labels are waiting; the last van leaves at 16:00. A fix takes about an hour.','Roll back now','Fix it forward')),
(36,'headers','name','Header grouping, 18 tests'),
(39,'frost','quit'),
(42,'returns','busy','Step 6 of 7: emails','returns'),
(45,'gapless','title','gapless','Tonight’s run: numbers without gaps'),
(48,'a6','ask','a6',q('a6-size','Ship A6 as the default for new shops?','Nobody is waiting on this.','Yes','No')),
]
if __name__=='__main__':
    t0=time.time()-(20 if len(sys.argv)>1 else 0)*30; open('/srv/day/t0','w').write(str(t0)); skip=float(sys.argv[1]) if len(sys.argv)>1 else -1
    for m,*a in E:
        if m<skip: continue
        time.sleep(max(0,t0+m*(30 if len(sys.argv)>1 else 60)-time.time()))
        r=subprocess.run(['/srv/day/d',*a],capture_output=True,text=True)
        open('/srv/day/happened.log','a').write(f"{time.strftime('%H:%M:%S')} +{m} {' '.join(a)[:160]} {r.returncode} {r.stderr[-200:]}\n")
