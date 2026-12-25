const DEPOSIT = 1450, OFFER = 810;
// `why` is what the reply says when the charge is fought.
const CHARGES = [
  { id: "carpet", name: "Back bedroom carpet", sum: 310, fight: true,
    why: "The move-in report you signed on August 1, 2023 already lists a stain by the closet, about 8 inches across, and wear at the doorway. The move-out report describes the same stain and the same wear." },
  { id: "paint", name: "Living room patch and repaint", sum: 180, fight: true,
    why: "The move-out report lists small nail holes and scuffs. Section 13 counts both as ordinary wear and tear, scuffs included once tenants have been there 24 months. We were there 39." },
  { id: "clean", name: "Full clean", sum: 140, fight: false,
    why: "The lease allows only the reasonable cost of getting the unit back to its move-in condition. Please send the bill showing what was cleaned and what it cost." },
  { id: "oven", name: "Oven degrease", sum: 65, fight: true,
    why: "Your full clean is listed as including the oven, so this charges for the oven twice." },
  { id: "blind", name: "Living room blind", sum: 45, fight: false,
    why: "We see a blind cord giving out after 39 months of use as ordinary wear and tear." },
  { id: "key", name: "Mailbox key", sum: 25, fight: false,
    why: "Section 14 charges lost keys at cost, so please send the receipt for the replacement." },
];
const el = (id) => document.getElementById(id);
const usd = (n) => "$" + n.toLocaleString("en-US");
const picked = (id) => el(id)?.querySelector("lf-option[selected]")?.id;

function read() {
  let answered = 0;
  const rows = CHARGES.map((c) => {
    const pick = picked(c.id);
    if (pick) answered++;
    return { ...c, fight: pick ? pick === c.id + "-fight" : c.fight };
  });
  const mode = picked("date");
  if (mode) answered++;
  return { rows, answered, mode: mode ?? "date-full" };
}
const total = (rows) => rows.reduce((n, r) => n + r.sum, 0);

function letter({ rows, mode }, worth) {
  const fought = rows.filter((r) => r.fight), kept = rows.filter((r) => !r.fight);
  const list = fought.map((r) => `- ${r.name}, ${usd(r.sum)}. ${r.why}`).join("\n\n");
  const out = ["Hi Ray,"];
  const where = "Please send it to [your new address] by January 8.";
  const rule = "Section 11 of the lease gives you 30 days after the tenancy ends to send the list of deductions, and says a deduction that isn't on a list sent in that time may not be taken. The tenancy ended on October 31, so the list was due by November 30. Yours came on December 4.";
  if (mode === "date-full") {
    out.push("Thanks for the list, and for the kind words.", rule,
      `So we're asking for the full ${usd(DEPOSIT)} back. ${where}`);
    if (fought.length) out.push(`Apart from the date, we ${fought.length === 1 ? "disagree with this charge" : "also disagree with these charges"}:`, list);
    out.push("If the $810 is already on its way, we'll count it toward the total.");
  } else if (worth <= OFFER) {
    out.push("Thanks for the list, and for the kind words.",
      "A check for $810 is fine. Please send it to [your new address].");
  } else {
    out.push("Thanks for the list, and for the kind words. We don't agree with all of the charges:", list);
    if (kept.length) {
      const names = kept.map((r) => `${r.name.toLowerCase()} (${usd(r.sum)})`);
      const joined = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0];
      out.push(`${mode === "date-settle" ? "To settle this, we'd" : "We'll"} accept the ${joined}. Please send the ${kept.length > 1 ? "receipts" : "receipt"} when you can.`,
        `The ${usd(DEPOSIT)} deposit less ${usd(total(kept))} leaves ${usd(worth)} to come back to us. ${where}`);
    } else out.push(`That leaves the full ${usd(DEPOSIT)} to come back to us. ${where}`);
    if (mode === "date-settle") out.push(rule,
      `We'd rather settle this than argue over the date, so if ${usd(worth)} reaches us by January 8 we'll leave it there.`);
    out.push("If the $810 is already on its way, we'll count it toward the total.");
  }
  out.push("Thanks,\nCorinne and Theo");
  return out.join("\n\n");
}

function draw() {
  const state = read();
  const kept = total(state.rows.filter((r) => !r.fight));
  const worth = Math.max(OFFER, DEPOSIT - kept);
  const ask = state.mode === "date-full" ? DEPOSIT : worth;
  el("t-ask").textContent = usd(ask);
  el("t-worth").textContent = usd(worth);
  el("t-count").textContent = state.answered === 7 ? "All 7 picked"
    : `${state.answered} of 7 picked. The rest count as I suggest.`;
  el("letter-note").textContent = ask > OFFER
    ? `Asks for ${usd(ask)}, which is ${usd(ask - OFFER)} more than he has offered.`
    : state.rows.some((r) => r.fight)
      ? "Accepts his $810. The charges you're letting him keep come to $640 or more, so fighting only the others wins nothing extra."
      : "Accepts his $810.";
  const text = letter(state, worth);
  if (el("letter").textContent !== text) el("letter").textContent = text;
}

const watch = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  watch.observe(el("decisions"), { subtree: true, childList: true, attributeFilter: ["selected"] });
  draw();
});
document.body.addEventListener("click", async (e) => {
  const b = e.target.closest("#copy");
  if (!b) return;
  try { await navigator.clipboard.writeText(el("letter").textContent); b.textContent = "Copied"; }
  catch { getSelection().selectAllChildren(el("letter")); b.textContent = "Selected, now copy"; }
  setTimeout(() => (b.textContent = "Copy the reply"), 2000);
});
