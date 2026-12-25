const DEPOSIT = 1450, KEPT = 640, OFFER = DEPOSIT - KEPT;
const ITEMS = [
 {id:'carpet', name:'Back bedroom carpet', short:'Carpet', amt:310, ray:'“Back bedroom carpet, replace (stained)”',
  before:'<mark>stain by closet approx 8 in. across, worn at doorway</mark>', after:'<mark>stain by closet, 8 in. or so. doorway worn</mark>',
  take:'<strong>Suggestion: fight it.</strong> It’s the same stain, in the same place, at the same size. Ray signed the 2023 report that records it. The lease only lets him charge to get the unit back to its move-in condition (section 12).',
  letter:'Back bedroom carpet, $310. The move-in report you signed on August 1, 2023 already lists a stain by the closet about 8 inches across and wear at the doorway. The move-out report describes the same stain and the same wear.'},
 {id:'paint', name:'Living room patch and repaint', short:'Repaint', amt:180, ray:'“Living room, patch and repaint”',
  before:'repainted June 2023, clean', after:'6 <mark>small nail holes</mark>, <mark>scuffs</mark> where couch was',
  take:'<strong>Suggestion: fight it.</strong> The lease counts both as ordinary wear: small nail holes from hanging pictures, and scuffed paint after 24 months or more (section 13). You were there 39 months.',
  check:'Check first: were all six holes from pictures? That’s how the lease puts it.',
  letter:'Living room patch and repaint, $180. Section 13 of the lease counts small nail holes from hanging pictures, and scuffed paint after 24 months or more, as ordinary wear and tear. We lived there for 39 months.'},
 {id:'clean', name:'Full clean', short:'Full clean', amt:140, ray:'“Full clean of unit incl. oven, fridge, bathroom”',
  before:'Oven clean. Fridge clean. Floor ok. Nothing about how clean the bathroom was.', after:'Oven greasy, racks burnt on. Fridge not wiped out. Floor needs mopping. Tub needs scrub.',
  take:'<strong>Suggestion: let it go.</strong> The oven and fridge were clean when you moved in and weren’t when you left, and the lease allows cleaning. You could still ask for a receipt, because “full clean of unit” is broader than the kitchen and tub his report mentions.',
  check:'Ask Theo: the report says he was there for the first half only, though he signed it. Did he see the kitchen and bathroom?',
  letter:'Full clean, $140. The move-out report only mentions cleaning for the kitchen and the tub, not the whole unit. Please drop this charge unless you can send a receipt showing what was cleaned and what it cost.'},
 {id:'oven', name:'Oven degrease', short:'Oven', amt:65, ray:'“Oven, degrease”',
  before:'clean', after:'greasy, racks burnt on',
  take:'<strong>Suggestion: fight it.</strong> The oven was dirty, but he’s charging for it twice. His $140 clean already says “<mark>incl. oven</mark>”.',
  letter:'Oven degrease, $65. Your $140 full clean already says it includes the oven, so this charges for the same job twice.'},
 {id:'blind', name:'Living room blind', short:'Blind', amt:45, ray:'“Living room blind”',
  before:'2, both working', after:'left one: cord snapped, two slats bent',
  take:'<strong>Suggestion: let it go.</strong> It worked when you moved in and was broken when you left. The lease’s wear and tear list doesn’t mention blinds. You could argue a cord wears out, but bent slats are harder to explain.',
  letter:'Living room blind, $45. After 39 months we think a worn blind cord is ordinary wear and tear. Please drop this charge unless you can send a receipt for the repair or replacement.'},
 {id:'key', name:'Mailbox key', short:'Mailbox key', amt:25, ray:'“Mailbox key”',
  before:'2 mailbox keys given', after:'1 mailbox key back',
  take:'<strong>Suggestion: let it go.</strong> One key is missing. The lease charges lost keys at cost, up to $25 (section 14). He’s charged the maximum, so a receipt is a fair thing to ask for, but there’s little to win.',
  check:'Have a look for the key tonight.',
  letter:'Mailbox key, $25. Section 14 charges lost keys at cost, with $25 as the most it can be. Please drop this charge unless you can send a receipt for the key.'}
];
const $ = id => document.getElementById(id), money = n => '$' + n.toLocaleString('en-US');
const STORE = 'deposit-3b-choices';
let state = {};
try { state = JSON.parse(localStorage.getItem(STORE)) || {}; } catch {}

$('items').innerHTML = ITEMS.map(i => `
<section class="item" id="${i.id}">
  <h3><span>${i.name}</span><b>${money(i.amt)}</b></h3>
  <p class="ray">Ray’s list: ${i.ray}</p>
  <dl class="compare"><div><dt>Move-in, Aug 2023</dt><dd>${i.before}</dd></div><div><dt>Move-out, Oct 2026</dt><dd>${i.after}</dd></div></dl>
  <p>${i.take}</p>${i.check ? `<p class="check">${i.check}</p>` : ''}
  <fieldset><legend class="sr">${i.name}, ${money(i.amt)}</legend>
    <label><input type="radio" name="${i.id}" value="fight"><span>Fight it</span></label>
    <label><input type="radio" name="${i.id}" value="drop"><span>Let it go</span></label>
  </fieldset>
</section>`).join('');

const join = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

function letter(fought, let_, back) {
  const p = ['Hi Ray,', 'Thanks for the email, and for offering to be a reference.'];
  const late = state.late === 'fight';
  if (late) {
    p.push('Section 11 of the lease gives you 30 days after the tenancy ends to send a written list of deductions, and says a deduction that isn’t on a list sent in that time may not be taken. The tenancy ended October 31, so the list was due by November 30. Yours came on December 4. Please return the full deposit of $1,450.');
    if (fought.length) p.push('Apart from the deadline, we also disagree with ' + (fought.length > 1 ? 'these charges:' : 'this charge:'), ...fought.map(i => i.letter));
  } else if (back > OFFER) {
    p.push('We’ve compared your list with the lease and the two condition reports, and we disagree with ' + (fought.length > 1 ? 'these charges:' : 'this charge:'), ...fought.map(i => i.letter));
    p.push((let_.length ? `We accept ${join(let_.map(i => `the ${i.name.toLowerCase()} (${money(i.amt)})`))}. ` : '') + `Please send us ${money(back)} from the $1,450 deposit.`);
  } else {
    if (fought.length) p.push('We disagree with ' + (fought.length > 1 ? 'these charges:' : 'this charge:'), ...fought.map(i => i.letter));
    p.push(fought.length ? 'Even so, we’ll accept the $810 to settle this.' : 'We’re fine with the $810.');
  }
  if (late || back > OFFER) p.push('If you’ve already sent the $810, we’ll treat it as part of that amount, not as final payment.');
  p.push('Please mail the check to:\n[your mailing address]', 'Thanks,\nCorinne and Theo');
  return p.join('\n\n');
}

function update() {
  const fought = ITEMS.filter(i => state[i.id] === 'fight'), rest = ITEMS.filter(i => state[i.id] !== 'fight');
  const sum = a => a.reduce((t, i) => t + i.amt, 0);
  const back = DEPOSIT - Math.min(KEPT, sum(rest));
  const late = state.late === 'fight', ask = late ? DEPOSIT : back;
  const all = [{id:'late', short:'Late list'}, ...ITEMS], open = all.filter(i => !state[i.id]);
  $('ask-label').textContent = open.length === all.length ? 'Ray’s offer' : 'You’d ask Ray for';
  $('ask').textContent = money(ask);
  $('diff').textContent = open.length === all.length ? 'This changes as you choose.'
    : late ? (back > OFFER ? `${money(KEPT)} more than his offer. Charges alone: ${money(back)}.` : '$640 more than his offer.')
    : ask > OFFER ? `${money(ask - OFFER)} more than his $810 offer.`
    : fought.length ? `No gain yet. The other lines still come to ${money(sum(rest))}.` : 'Same as his offer.';
  $('tally').innerHTML = all.map(i => {
    const s = state[i.id], t = i.id === 'late' ? {fight:'Use it', drop:'Skip it'} : {fight:'Fight', drop:'Let go'};
    return `<li class="${s || ''}"><a href="#${i.id}"><span>${i.short}</span><b>${t[s] || 'Undecided'}</b></a></li>`;
  }).join('');
  $('ready').hidden = open.length > 0;
  $('pending').hidden = !open.length;
  $('pending').innerHTML = `<p>It appears here once everything’s decided. Still open: ${join(open.map(i => `<a href="#${i.id}">${i.short.toLowerCase()}</a>`))}.</p>`;
  $('letter').textContent = open.length ? '' : letter(fought, rest, back);
  $('copied').textContent = '';
}

function sync() { document.querySelectorAll('input[type=radio]').forEach(r => r.checked = state[r.name] === r.value); }
function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch {} }
document.addEventListener('change', e => {
  if (e.target.type !== 'radio') return;
  state[e.target.name] = e.target.value; save(); update();
});
$('clear').onclick = () => { state = {}; save(); sync(); update(); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('letter').textContent); $('copied').textContent = 'Copied. Add your address before sending.'; }
  catch { getSelection().selectAllChildren($('letter')); $('copied').textContent = 'Couldn’t copy. The text is selected, so copy it by hand.'; }
};
sync(); update();
