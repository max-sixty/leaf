const DEPOSIT = 1450, OFFER = 810, KEEPING = 640, STORE = 'deposit-3b-picks';
const charges = [...document.querySelectorAll('.charge')].map(el => ({
  key: el.dataset.k, amt: +el.dataset.amt, name: el.querySelector('legend span').textContent
}));
// What the email says about each charge you fight
const why = {
  carpet: 'The move-in report you signed on August 1, 2023 already lists a stain by the closet, about 8 inches, and wear at the doorway.',
  paint: 'Small nail holes are ordinary wear under section 13, and so are scuffs after 24 months. We lived there for 39.',
  oven: 'Your list already charges for a full clean that includes the oven.',
  clean: 'The move-out report only mentions cleaning in the kitchen and the tub, not the whole unit. Please send the bill, with what those parts cost.',
  blind: 'The blind was in daily use for more than three years, and we see this as ordinary wear.',
  key: 'Section 14 says keys are charged at cost. Please send the receipt.'
};
const short = { carpet: 'carpet', paint: 'paint', oven: 'oven', clean: 'full clean', blind: 'blind', key: 'mailbox key' };
const $ = id => document.getElementById(id);
const money = n => '$' + n.toLocaleString('en-US');
const pick = name => document.querySelector(`input[name="${name}"]:checked`)?.value;
const close = '\n\nPlease send the check to:\n[your address]\n\nThank you for offering to be a reference.\n\nCorinne and Theo';
const lines = list => list.map(c => `- ${c.name} (${money(c.amt)}): ${why[c.key]}`).join('\n');

function render() {
  const route = pick('route');
  const fight = charges.filter(c => pick(c.key) === 'fight');
  const go = charges.filter(c => pick(c.key) === 'go');
  const open = charges.filter(c => !pick(c.key));
  const openText = open.length ? `Still to decide: ${open.map(c => short[c.key]).join(', ')}.` : '';
  let ask = '', status = '', body = '';

  if (!route) {
    status = 'Choose how to use the late list, near the top, and a draft will appear here. ' + openText;
  } else if (route === 'all') {
    ask = `Ask for $1,450, which is $640 more than he’s offering.`;
    status = openText;
    body = 'Hi Ray,\n\nThanks for sending this. Section 11 of the lease gives 30 days after the tenancy ends to send the list of deductions, and says a deduction that isn’t on a list sent in that time may not be taken. The tenancy ended October 31, so the last day was November 30. Your list came on December 4.\n\nWe’re asking for the full $1,450 back.'
      + (fight.length ? `\n\nApart from the date, we also don’t agree with ${fight.length > 1 ? 'these charges' : 'this charge'}:\n\n${lines(fight)}` : '') + close;
  } else if (open.length) {
    status = 'Going charge by charge, the draft needs all six picks. ' + openText;
  } else {
    const kept = go.reduce((s, c) => s + c.amt, 0);
    if (kept >= KEEPING) {
      ask = 'Accept the $810 he’s offering.';
      status = fight.length
        ? `You’d be fighting ${money(fight.reduce((s, c) => s + c.amt, 0))}, but his total already leaves out $125, so winning wouldn’t get you more than $810. The draft just accepts.`
        : 'You’re letting all six go, so the draft just accepts.';
      body = 'Hi Ray,\n\nThanks for sending this. We’re fine with the $810.' + close;
    } else {
      const want = DEPOSIT - kept;
      ask = `Ask for ${money(want)}, which is ${money(want - OFFER)} more than he’s offering.`;
      body = 'Hi Ray,\n\nThanks for sending this. Your list came on December 4, after the 30 days in section 11 of the lease ran out on November 30. Under that section, none of these deductions can be taken now.'
        + (go.length ? ` We’d still like to settle this fairly, so we’ll pay for:\n\n${go.map(c => `- ${c.name} (${money(c.amt)})`).join('\n')}` : '')
        + `\n\nWe don’t agree with ${fight.length > 1 ? 'these charges' : 'this charge'}:\n\n${lines(fight)}\n\n`
        + (go.length ? `Taking ${money(kept)} from the $1,450 deposit leaves ${money(want)} to come back to us.` : 'That leaves the full $1,450 to come back to us.') + close;
    }
  }
  $('ask').textContent = ask;
  $('status').textContent = status;
  $('draft').textContent = body;
  $('out').hidden = !body;
  $('copied').textContent = '';
}

function save() {
  const picks = {};
  document.querySelectorAll('input:checked').forEach(i => picks[i.name] = i.value);
  try { localStorage.setItem(STORE, JSON.stringify(picks)); } catch {}
}
try {
  const saved = JSON.parse(localStorage.getItem(STORE)) || {};
  document.querySelectorAll('input').forEach(i => i.checked = saved[i.name] === i.value);
} catch {}

document.addEventListener('change', () => { save(); render(); });
$('clear').addEventListener('click', () => {
  document.querySelectorAll('input').forEach(i => i.checked = false);
  save(); render();
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('draft').textContent);
    $('copied').textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren($('draft'));
    $('copied').textContent = 'Couldn’t copy. The text is selected, so copy it from there.';
  }
});
render();
