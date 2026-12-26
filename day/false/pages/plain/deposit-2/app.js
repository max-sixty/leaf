const ITEMS = [
 {id:'carpet',name:'Back bedroom carpet, replace (stained)',amt:310,fight:true,
  why:'The stain was already there. The move-in report puts it in the same place at the same size, with the same worn doorway, and Ray signed it.',
  in:'carpet     stain by closet approx 8 in. across, worn at doorway',
  out:'carpet     stain by closet, 8 in. or so. doorway worn',
  lease:['Lease, section 12','to return the unit to its condition at move-in'],
  ask:'Any photos from August 2023? You probably won’t need them, but they’d settle it.',
  mail:'the move-in report you signed on August 1, 2023 already lists a stain by the closet about 8 inches across and wear at the doorway. The move-out report describes the same stain and the same wear.'},
 {id:'paint',name:'Living room, patch and repaint',amt:180,fight:true,
  why:'The lease calls both of these ordinary wear and tear. Scuffed paint counts once you’ve lived there 24 months, and you were there 39.',
  in:'walls      repainted June 2023, clean',
  out:'walls      6 small nail holes, scuffs where couch was',
  lease:['Lease, section 13','small nail holes from hanging pictures; scuffed or faded paint where the tenants have lived in the unit for 24 months or more'],
  ask:'Were all six holes from hanging pictures? That’s the wording the lease uses.',
  mail:'the move-out report lists six small nail holes and scuffs where the couch was. Section 13 counts small nail holes from pictures as ordinary wear and tear, and scuffed paint too after 24 months. We lived there for 39.'},
 {id:'clean',name:'Full clean of unit incl. oven, fridge, bathroom',amt:140,fight:false,
  why:'The oven and fridge were clean when you moved in and weren’t when you left, and the lease allows cleaning. You could argue the price: only the kitchen and tub are marked as dirty, so a full clean of the unit may be more than was needed.',
  in:'oven       clean\nfridge     clean, one shelf cracked',
  out:'oven       greasy, racks burnt on\nfridge     not wiped out. cracked shelf\nfloor      needs mopping\ntub        needs scrub. chip',
  lease:['Lease, section 12','the reasonable cost [...] of cleaning needed to return the unit to its condition at move-in'],
  ask:'Theo was only there for the first half of the walk-through. Did he see the kitchen and bathroom, and does he agree with these notes?',
  mail:'the move-out report only notes cleaning needed in the kitchen and the tub, so we don’t think a full clean of the unit is a reasonable cost. Please send the receipt.'},
 {id:'oven',name:'Oven, degrease',amt:65,fight:true,
  why:'He’s charging for the oven twice. The $140 clean above already says it includes the oven.',
  in:'oven       clean',
  out:'oven       greasy, racks burnt on',
  lease:['Ray’s email','Full clean of unit incl. oven, fridge, bathroom   $140'],
  ask:'He may say the burnt racks were extra work. If so, ask to see separate bills.',
  mail:'your $140 full clean is listed as including the oven, so this charges for the same job twice.'},
 {id:'blind',name:'Living room blind',amt:45,fight:false,
  why:'Both blinds worked at move-in and one came back broken. Blinds aren’t in the lease’s list of ordinary wear.',
  in:'blinds     2, both working',
  out:'blinds     left one: cord snapped, two slats bent',
  lease:['Lease, section 12','the reasonable cost of repairing damage'],
  ask:'Do you remember how it broke? A cord that gave out from use is a better argument than bent slats.',
  mail:'please send the receipt. We don’t think we should pay the full price of a new blind after 39 months of ordinary use.'},
 {id:'key',name:'Mailbox key',amt:25,fight:false,
  why:'You were given two and handed back one. $25 is the most the lease allows, not a set price, so you could ask what the key really cost.',
  in:'2 front door, 2 unit, 2 mailbox',
  out:'2 front door, 2 unit, 1 mailbox',
  lease:['Lease, section 14','Lost keys are charged at cost, not more than $25 each.'],
  ask:'Check your keyrings and junk drawers tonight. If it turns up, offer to send it back.',
  mail:'section 14 says lost keys are charged at cost, and $25 is the maximum. Please send the receipt for the replacement.'}];
const KEPT=640, DEPOSIT=1450, OFFER=810, STORE='deposit-3b';
const $=s=>document.querySelector(s), usd=n=>'$'+n.toLocaleString('en-US');
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
const tidy=s=>s.split('\n').map(l=>esc(l.replace(/ {2,}/g,': '))).join('<br>');
let S={};
try{S=JSON.parse(localStorage.getItem(STORE))||{}}catch{}

$('#items').innerHTML=ITEMS.map(i=>`<article class="item" id="${i.id}">
 <div class="head"><h3>${i.name}</h3><span class="amt">${usd(i.amt)}</span></div>
 <p><strong>${i.fight?'Worth fighting.':'Looks fair.'}</strong> ${i.why}</p>
 <div class="slips">
  <div class="slip in"><b>Move-in, Aug 2023</b><q>${tidy(i.in)}</q></div>
  <div class="slip out"><b>Move-out, Oct 2026</b><q>${tidy(i.out)}</q></div>
  <div class="slip wide"><b>${i.lease[0]}</b><q>${tidy(i.lease[1])}</q></div>
 </div>
 <p class="note">${i.ask}</p>
 <fieldset><legend>What do you two think?</legend><div class="pick">
  <label><input type="radio" name="${i.id}" value="fight">Fight it</label>
  <label><input type="radio" name="${i.id}" value="ok">Let it go</label>
 </div></fieldset></article>`).join('');

const sum=v=>ITEMS.filter(i=>(S[i.id]||'')===v).reduce((a,i)=>a+i.amt,0);
function letter(){
  const f=ITEMS.filter(i=>S[i.id]==='fight'), ok=ITEMS.filter(i=>S[i.id]==='ok');
  const okSum=sum('ok'), all=S.date==='all', back=all?KEPT:Math.max(0,KEPT-okSum);
  const addr='[your address]', out=['Hi Ray,'];
  if(!back) return out.concat(`Thanks for sending this over. We’re fine with the ${usd(OFFER)}. Please send the check to:`,addr,'Thanks,\nCorinne and Theo').join('\n\n');
  out.push('Thanks for the list, and for the offer of a reference. We’ve checked it against the move-in and move-out reports and the lease.');
  const late='Section 11 of the lease gives 30 days after the tenancy ends to send the list of deductions. That was November 30, and yours came on December 4. It also says a deduction that isn’t on a list sent in time may not be taken.';
  if(all) out.push(late+` So we’re asking for the full ${usd(DEPOSIT)} back.`);
  if(f.length){
    out.push(all?'Apart from the date, we also disagree with these:':'We disagree with these:');
    out.push(f.map(i=>`- ${i.name}, ${usd(i.amt)}: ${i.mail}`).join('\n\n'));
  }
  if(!all){
    out.push(ok.length?`We accept these: ${ok.map(i=>`${i.name.replace(/^./,c=>c.toLowerCase())} (${usd(i.amt)})`).join('; ')}. That’s ${usd(okSum)}, so the amount due back is ${usd(DEPOSIT-okSum)} instead of ${usd(OFFER)}.`
      :`That leaves nothing to deduct, so the amount due back is the full ${usd(DEPOSIT)}.`);
    if(S.date==='mention') out.push(late+(ok.length?' We’d still like to settle this fairly, so if you agree to the amount above we won’t press that point.':''));
  }
  out.push(`Please send the ${usd(OFFER)} now to the address below. We’ll take it as part payment, not as settling the rest, and the other ${usd(back)} can follow.`,addr,'Thanks,\nCorinne and Theo');
  return out.join('\n\n');
}
function update(){
  const ok=sum('ok'), un=sum(''), fight=sum('fight'), left=ITEMS.filter(i=>!S[i.id]).length;
  const hi=Math.max(0,KEPT-ok), lo=Math.max(0,KEPT-ok-un), all=S.date==='all';
  const r=all?usd(KEPT):lo===hi?usd(hi):`${usd(lo)} to ${usd(hi)}`;
  $('#back').textContent=$('#barback').textContent=r;
  $('#f').textContent=usd(fight);$('#o').textContent=usd(ok);$('#u').textContent=usd(un);
  $('#barleft').textContent=left?`${6-left} of 6 decided`:S.date?'All decided':'Date still to decide';
  $('#why').textContent=all?`You’re asking for all of it because the list was late. On the charges alone it would be ${lo===hi?usd(hi):`${usd(lo)} to ${usd(hi)}`}.`
    :hi===0?`The charges you’re letting go come to ${usd(ok)}, which is at least the ${usd(KEPT)} he kept. Fighting the rest gets nothing back unless you use the late date.`
    :`This is the ${usd(KEPT)} he kept, minus what you let go. His six charges add up to $765, not $640, so it won’t match the total you’re fighting.`;
  $('#allnote').hidden=!(all&&ok);
  const done=!left&&S.date;
  $('#ready').hidden=!done;$('#wait').hidden=!!done;
  if(done){$('#draft').textContent=letter();$('#copied').textContent=''}
  else $('#wait').innerHTML='Still to decide: '+ITEMS.filter(i=>!S[i.id]).map(i=>`<a href="#${i.id}">${i.name.split(/,| incl/)[0]}</a>`).concat(S.date?[]:'<a href="#late">the late list</a>').join(', ')+'. The reply appears here once that’s done.';
}
const sync=()=>document.querySelectorAll('input[type=radio]').forEach(r=>r.checked=S[r.name]===r.value);
const save=()=>{try{localStorage.setItem(STORE,JSON.stringify(S))}catch{}};
document.addEventListener('change',e=>{if(e.target.type==='radio'){S[e.target.name]=e.target.value;save();update()}});
$('#reset').onclick=()=>{S={};save();sync();update()};
$('#copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('#draft').textContent);$('#copied').textContent='Copied. Add your address before you send it.'}
  catch{getSelection().selectAllChildren($('#draft'));$('#copied').textContent='Couldn’t copy automatically. The text is selected, so copy it from there.'}};
sync();update();
