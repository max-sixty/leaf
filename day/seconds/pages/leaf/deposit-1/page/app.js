(() => {
  const ITEMS = [
    ["carpet", 310, "the carpet", "Your move-in report already lists a stain by the closet, about 8 inches across, and wear at the doorway. The move-out report describes the same thing."],
    ["paint", 180, "the living room paint", "Clause 13 counts small nail holes, and scuffed paint after 24 months, as ordinary wear and tear. We lived there for 39 months."],
    ["oven", 65, "the oven", "The $140 full clean already includes the oven, so this charges for it twice."],
    ["cleaning", 140, "the cleaning"],
    ["blind", 45, "the blind"],
    ["key", 25, "the mailbox key"],
  ];
  const NAMES = { carpet: "Back bedroom carpet", paint: "Living room, patch and repaint", oven: "Oven, degrease" };
  const usd = (n) => "$" + n.toLocaleString("en-US");
  const sum = (l) => l.reduce((t, i) => t + i[1], 0);
  const join = (l) => l.length < 2 ? l.join("") : l.slice(0, -1).join(", ") + " and " + l.at(-1);
  const named = (l) => join(l.map((i) => `${i[2]} (${usd(i[1])})`));
  const $ = (id) => document.getElementById(id);

  function letter(fight, let_, open, check) {
    if (open.length === 6) return [["Pick “Fight it” or “Let Ray keep it” on each charge and the reply builds here.", 1]];
    const out = [["Hi Ray,"]];
    if (!fight.length) {
      if (open.length) out.push([`We’re fine with ${named(let_)}.`]);
      else out.push(["Thanks for the list. We’re fine with the deductions, and thank you for offering to be a reference."]);
    } else {
      out.push([`Thanks for the list, and for offering to be a reference. We don’t agree with ${fight.length === 6 ? "the charges" : fight.length === 1 ? "one of the charges" : "some of the charges"}, so we’d like to sort that out before you send the check.`]);
      for (const i of fight) if (i[3]) out.push([`${NAMES[i[0]]}, ${usd(i[1])}: ${i[3]}`]);
      const late = fight.filter((i) => !i[3]);
      const rule = "Clause 11 of the lease gives 30 days after the tenancy ends to send the list of deductions, which was November 30, and says a deduction not on a list sent by then may not be taken. Yours came on December 4.";
      out.push([late.length
        ? `${rule} So we’d also like back ${named(late)}.`.replace("also ", late.length === fight.length ? "" : "also ")
        : `${rule} That applies to ${fight.length === 1 ? "this charge" : "these charges"} as well.`]);
      if (let_.length) out.push([`We’re fine with you keeping ${named(let_)}.`]);
    }
    if (open.length) { out.push([`${open.length} ${open.length === 1 ? "charge" : "charges"} still to decide: ${join(open.map((i) => i[2]))}.`, 1]); return out; }
    if (fight.length && sum(let_) > 640)
      out.push([`Your list adds up to $765 rather than the $640 you’re keeping, so could you send us a corrected total without ${fight.length === 1 ? "that charge" : "those charges"}?`]);
    else if (fight.length)
      out.push([let_.length ? `That leaves ${usd(sum(let_))} to come out of the $1,450, so the check should be ${usd(check)}.` : "So the check should be for the full $1,450."]);
    out.push([`Please send ${fight.length ? "the check" : "the $810 check"} to: [your address]`], ["Thanks,\nCorinne and Theo"]);
    return out;
  }

  function draw() {
    const pg = $("charges");
    if (!pg || !$("letter")) return;
    const val = (k) => pg.querySelector(`input[name="${k}"]:checked`)?.value;
    const fight = ITEMS.filter((i) => val(i[0]) === "fight");
    const let_ = ITEMS.filter((i) => val(i[0]) === "let-go");
    const open = ITEMS.filter((i) => !val(i[0]));
    const check = 1450 - Math.min(640, sum(let_) + sum(open));
    $("ask").textContent = usd(check);
    $("t-fight").textContent = usd(sum(fight));
    $("t-let").textContent = usd(sum(let_));
    $("t-open").textContent = usd(sum(open));
    $("letter").replaceChildren(...letter(fight, let_, open, check).map(([t, todo], n) => {
      const p = document.createElement("p");
      p.id = "letter-" + (n + 1);
      p.style.whiteSpace = "pre-line";
      if (todo) p.className = "todo";
      p.textContent = t;
      return p;
    }));
    $("copied").textContent = "";
    $("copy").disabled = open.length > 0;
  }

  document.body.addEventListener("input", (e) => { if (e.target.closest?.("#charges")) draw(); });
  document.body.addEventListener("click", async (e) => {
    if (!e.target.closest?.("#copy")) return;
    const text = [...$("letter").children].map((p) => p.textContent).join("\n\n");
    try { await navigator.clipboard.writeText(text); $("copied").textContent = "Copied"; }
    catch { getSelection().selectAllChildren($("letter")); $("copied").textContent = "Selected. Press Ctrl+C or ⌘C to copy."; }
  });
  document.addEventListener("lf-page-interface", draw);
  draw();
})();
