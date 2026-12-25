const DEPOSIT = 1450, KEPT = 640, STORE = 'deposit-choices';
const LINES = [
  ['carpet', 310, 'back bedroom carpet', 'the move-in report you signed on August 1, 2023 already lists the stain by the closet, about 8 inches across, and the worn doorway.'],
  ['paint', 180, 'living room repaint', 'section 13 counts small nail holes, and scuffed paint after 24 months, as ordinary wear. We were there 39 months.'],
  ['oven', 65, 'oven degrease', 'your $140 full clean already includes the oven.'],
  ['clean', 140, 'full clean'],
  ['blind', 45, 'living room blind'],
  ['key', 25, 'mailbox key'],
];
const $ = id => document.getElementById(id);
const money = n => '$' + n.toLocaleString('en-US');
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const total = a => a.reduce((s, l) => s + l[1], 0);
const named = a => list(a.map(l => `${l[2]} (${money(l[1])})`));

let state = { picks: {}, addr: '' };
try { state = { ...state, ...JSON.parse(localStorage.getItem(STORE)) }; } catch {}
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch {} };

function letter(fight, keep, check) {
  const to = `Please send the check to:\n${state.addr.trim() || '[your address]'}\n\nCorinne and Theo`;
  if (!fight.length) return `Hi Ray,\n\nThanks for the list. We’re fine with the deductions and the ${money(check)} check.\n\n${to}`;
  const own = fight.filter(l => l[3]), lateOnly = fight.filter(l => !l[3]);
  const p = ['Hi Ray,', 'Thanks for the email, and for offering to be a reference.',
    `We don’t agree with ${keep.length ? 'some of' : ''} the deductions. Section 11 of the lease gives you 30 days after the tenancy ends to send the list, and says a deduction that isn’t on a list sent by then can’t be taken. The 30 days ended November 30, and your list came December 4.`.replace('  ', ' ')];
  if (own.length) p.push('Apart from the timing:\n' + own.map(l => `- ${l[2][0].toUpperCase() + l[2].slice(1)} (${money(l[1])}): ${l[3]}`).join('\n'));
  if (lateOnly.length) p.push(`Section 11 also rules out the ${named(lateOnly)}.`.replace(own.length ? '' : ' also', ''));
  if (keep.length) p.push(`We’re fine with you keeping the ${named(keep)}${keep.length > 1 ? `, ${money(total(keep))} in all` : ''}.`);
  p.push(`${keep.length ? `That leaves ${money(check)} of the ${money(DEPOSIT)} deposit to come back to us` : `So we’re asking for the full ${money(DEPOSIT)} deposit back`}, rather than ${money(DEPOSIT - KEPT)}.`, to);
  return p.join('\n\n');
}

function render() {
  const by = v => LINES.filter(l => state.picks[l[0]] === v);
  const fight = by('fight'), keep = by('keep'), open = LINES.length - fight.length - keep.length;
  const left = total(LINES) - total(fight);           // undecided charges still count as Ray's
  const check = DEPOSIT - Math.min(KEPT, left), extra = check - (DEPOSIT - KEPT);
  $('count').textContent = `${open ? `${open} of 6 to decide` : 'All six decided'}` + (extra ? `, ${money(extra)} more` : '');
  $('sum').textContent = extra ? `Check if Ray agrees: ${money(check)}` : `Check: ${money(check)}`;
  const stuck = !open && fight.length && !extra;
  $('wait').hidden = !open && !stuck;
  $('wait').textContent = open
    ? `Decide all six charges and a draft appears here. ${open} to go.`
    : `The charges you’re letting him keep come to ${money(left)}, which is at least the ${money(KEPT)} he’s already keeping. So this doesn’t get you any more money. Fight another charge, or let him keep all six.`;
  $('ready').hidden = !!(open || stuck);
  if (!open && !stuck) $('letter').textContent = letter(fight, keep, check);
}

function restore() {
  document.querySelectorAll('input[type=radio]').forEach(i => { i.checked = state.picks[i.name] === i.value; });
  $('addr').value = state.addr;
  render();
}
document.addEventListener('change', e => {
  if (e.target.type === 'radio') { state.picks[e.target.name] = e.target.value; $('copied').textContent = ''; save(); render(); }
});
$('addr').addEventListener('input', e => { state.addr = e.target.value; $('copied').textContent = ''; save(); render(); });
$('clear').addEventListener('click', () => { state.picks = {}; save(); restore(); });
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('letter').textContent); $('copied').textContent = 'Copied'; }
  catch {
    getSelection().selectAllChildren($('letter'));
    $('copied').textContent = 'Couldn’t copy. The reply is selected, so copy it from there.';
  }
});
restore();
