const OPENINGS = {
  warm: {
    "72h": "Hi Maya, friendly reminder about your visit with Dr. Reyes at Cedar Grove Clinic this Thu, Jan 14 at 10:30 AM.",
    "48h": "Hi Maya, just a reminder about your visit with Dr. Reyes at Cedar Grove Clinic on Thu, Jan 14 at 10:30 AM.",
    "24h": "Hi Maya, looking forward to seeing you tomorrow, Thu, Jan 14 at 10:30 AM with Dr. Reyes at Cedar Grove Clinic.",
    dual: "Hi Maya, just a reminder about your visit with Dr. Reyes at Cedar Grove Clinic on Thu, Jan 14 at 10:30 AM.",
  },
  neutral: {
    "72h": "Cedar Grove Clinic: Reminder of your appointment with Dr. Reyes on Thu, Jan 14 at 10:30 AM.",
    "48h": "Cedar Grove Clinic: You have an appointment with Dr. Reyes on Thu, Jan 14 at 10:30 AM.",
    "24h": "Cedar Grove Clinic: Reminder - your appointment with Dr. Reyes is tomorrow, Thu, Jan 14 at 10:30 AM.",
    dual: "Cedar Grove Clinic: You have an appointment with Dr. Reyes on Thu, Jan 14 at 10:30 AM.",
  },
  formal: {
    "72h": "Dear Ms. Patel, this is a reminder of your scheduled appointment with Dr. Elena Reyes at Cedar Grove Clinic on Thursday, January 14 at 10:30 AM.",
    "48h": "Dear Ms. Patel, we are writing to confirm your appointment with Dr. Elena Reyes at Cedar Grove Clinic on Thursday, January 14 at 10:30 AM.",
    "24h": "Dear Ms. Patel, your appointment with Dr. Elena Reyes at Cedar Grove Clinic is scheduled for tomorrow, Thursday, January 14 at 10:30 AM.",
    dual: "Dear Ms. Patel, we are writing to confirm your appointment with Dr. Elena Reyes at Cedar Grove Clinic on Thursday, January 14 at 10:30 AM.",
  },
};

const COSTS = {
  none: { warm: "", neutral: "", formal: "" },
  clinic: {
    warm: "An empty slot costs our clinic $160 and delays care for another patient.",
    neutral: "A missed appointment costs the clinic $160 and delays care for another patient.",
    formal: "Please note that each missed appointment costs the clinic $160 and delays care for other patients.",
  },
  fee: {
    warm: "Please let us know 24 hrs ahead if you can't make it to avoid a $50 missed-visit fee.",
    neutral: "Missed visits or cancellations under 24 hrs incur a $50 fee.",
    formal: "Please note that missed appointments or cancellations with less than 24 hours' notice incur a $50 fee.",
  },
};

const CANCELS = {
  link: {
    warm: "Need to change or cancel? Tap here: cedargrove.clinic/r/8k2m",
    neutral: "Reschedule or cancel: cedargrove.clinic/r/8k2m",
    formal: "To reschedule or cancel, please visit cedargrove.clinic/r/8k2m.",
  },
  reply: {
    warm: "Can't make it? Reply C to cancel or R to pick a new time.",
    neutral: "Reply C to cancel or R to reschedule.",
    formal: "If you are unable to attend, reply C to cancel or R to reschedule.",
  },
  phone: {
    warm: "Need to change plans? Call our front desk at (555) 234-8900.",
    neutral: "To reschedule or cancel, call (555) 234-8900.",
    formal: "Should you need to reschedule, please telephone our office at (555) 234-8900.",
  },
};

const FOLLOWUPS = {
  warm: "See you today at 10:30 AM with Dr. Reyes at Cedar Grove Clinic (410 Oak St, Suite 204).",
  neutral: "Cedar Grove Clinic: Your appointment with Dr. Reyes is today at 10:30 AM (410 Oak St, Suite 204).",
  formal: "Dear Ms. Patel, a reminder that your appointment with Dr. Elena Reyes is today at 10:30 AM at 410 Oak St, Suite 204.",
};

const SCHEDULE = {
  "72h": {
    threadStamp: "Mon, Jan 11 at 9:00 AM",
    lockDate: "Monday, January 11",
    lockTime: "9:00",
    summary: "Mon 9:00 AM (72 hrs ahead)",
  },
  "48h": {
    threadStamp: "Tue, Jan 12 at 9:00 AM",
    lockDate: "Tuesday, January 12",
    lockTime: "9:00",
    summary: "Tue 9:00 AM (48 hrs ahead)",
  },
  "24h": {
    threadStamp: "Wed, Jan 13 at 10:30 AM",
    lockDate: "Wednesday, January 13",
    lockTime: "10:30",
    summary: "Wed 10:30 AM (24 hrs ahead)",
  },
  dual: {
    threadStamp: "Tue, Jan 12 at 9:00 AM",
    followupStamp: "Thu, Jan 14 at 7:30 AM",
    lockDate: "Tuesday, January 12",
    lockTime: "9:00",
    summary: "Tue 9:00 AM + Thu 7:30 AM",
  },
};

const LINK_PATTERN = /(cedargrove\.clinic\/r\/8k2m|\(555\) 234-8900)/g;

function smsSegments(text) {
  if (text.length <= 160) return 1;
  return Math.ceil(text.length / 153);
}

function appendLinkedText(container, text) {
  container.textContent = "";
  let lastIndex = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, start)));
    }
    const span = document.createElement("span");
    span.className = "sms-link";
    span.textContent = match[0];
    container.appendChild(span);
    lastIndex = start + match[0].length;
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function readField(host, name, fallback) {
  const attr = host.getAttribute(`data-lf-playground-field-${name}`);
  if (attr) return attr;
  const checked = host.querySelector(`input[name="${name}"]:checked`);
  if (checked && checked.value) return checked.value;
  return fallback;
}

function composePrimary(tone, cost, timing, cancel) {
  const parts = [OPENINGS[tone][timing]];
  const costLine = COSTS[cost][tone];
  if (costLine) parts.push(costLine);
  parts.push(CANCELS[cancel][tone]);
  return parts.join(" ");
}

function draw() {
  const host = document.getElementById("reminder-builder");
  if (!host) return;

  const tone = readField(host, "tone", "neutral");
  const cost = readField(host, "cost", "clinic");
  const timing = readField(host, "timing", "48h");
  const cancel = readField(host, "cancel", "link");
  const view = readField(host, "view", "both");
  const phoneTheme = readField(host, "phone-theme", "light");

  const primaryText = composePrimary(tone, cost, timing, cancel);
  const followupText = timing === "dual" ? FOLLOWUPS[tone] : "";
  const sched = SCHEDULE[timing];

  // Update compare view and phone theme
  const compare = document.getElementById("phone-compare");
  if (compare) compare.setAttribute("data-view", view);

  for (const frame of host.querySelectorAll(".phone-frame")) {
    frame.setAttribute("data-phone-theme", phoneTheme);
  }

  // Update status bar clocks
  for (const clock of host.querySelectorAll(".js-status-time")) {
    clock.textContent = sched.lockTime;
  }

  // Messages thread
  const thread = document.getElementById("msg-thread-body");
  if (thread) {
    thread.textContent = "";

    const primarySlot = document.createElement("div");
    primarySlot.id = "sms-slot-primary";
    primarySlot.className = "sms-slot is-primary";

    const ts1 = document.createElement("div");
    ts1.id = "sms-timestamp-1";
    ts1.className = "msg-timestamp";
    ts1.textContent = sched.threadStamp;
    primarySlot.appendChild(ts1);

    const b1 = document.createElement("div");
    b1.id = "sms-bubble-primary";
    b1.className = "sms-bubble";
    appendLinkedText(b1, primaryText);
    primarySlot.appendChild(b1);

    thread.appendChild(primarySlot);

    if (followupText) {
      const followupSlot = document.createElement("div");
      followupSlot.id = "sms-slot-followup";
      followupSlot.className = "sms-slot";

      const ts2 = document.createElement("div");
      ts2.id = "sms-timestamp-2";
      ts2.className = "msg-timestamp";
      ts2.textContent = sched.followupStamp;
      followupSlot.appendChild(ts2);

      const b2 = document.createElement("div");
      b2.id = "sms-bubble-followup";
      b2.className = "sms-bubble";
      appendLinkedText(b2, followupText);
      followupSlot.appendChild(b2);

      thread.appendChild(followupSlot);
    }
  }

  const msgCaption = document.getElementById("msg-caption-note");
  if (msgCaption) {
    msgCaption.textContent =
      cancel === "reply"
        ? "Patient texts C or R directly in this thread — no browser needed."
        : cancel === "link"
          ? "Blue link opens a one-tap reschedule or cancel screen."
          : "Tapping the phone number dials the front desk during clinic hours.";
  }

  // Lock screen
  const lockDateEl = document.getElementById("lock-date");
  const lockTimeEl = document.getElementById("lock-time");
  const lockBodyEl = document.getElementById("lock-body-primary");
  const lockFollowupCard = document.getElementById("lock-card-followup");
  const lockFollowupBody = document.getElementById("lock-body-followup");

  if (lockDateEl) lockDateEl.textContent = sched.lockDate;
  if (lockTimeEl) lockTimeEl.textContent = sched.lockTime;
  if (lockBodyEl) lockBodyEl.textContent = primaryText;

  if (lockFollowupCard && lockFollowupBody) {
    if (followupText) {
      lockFollowupCard.hidden = false;
      lockFollowupBody.textContent = followupText;
    } else {
      lockFollowupCard.hidden = true;
      lockFollowupBody.textContent = "";
    }
  }

  // Metrics
  const seg1 = smsSegments(primaryText);
  const seg2 = followupText ? smsSegments(followupText) : 0;
  const totalSegs = seg1 + seg2;

  const lengthPill = document.getElementById("metric-segments");
  if (lengthPill) {
    if (followupText) {
      lengthPill.textContent = `${primaryText.length} + ${followupText.length} chars · ${totalSegs} SMS segments`;
    } else {
      lengthPill.textContent = `${primaryText.length} chars · ${seg1} SMS ${seg1 === 1 ? "segment" : "segments"}`;
    }
    lengthPill.classList.toggle("is-warn", totalSegs > 1);
  }

  // Lock screen truncation check (~150 chars fits cleanly in 4 lines on a 300px phone card)
  const truncated =
    lockBodyEl && lockBodyEl.clientHeight > 0
      ? lockBodyEl.scrollHeight > lockBodyEl.clientHeight + 2
      : primaryText.length > 152;

  const lockPill = document.getElementById("metric-lock");
  if (lockPill) {
    lockPill.textContent = truncated ? "Clipped on lock screen" : "Full text on lock screen";
    lockPill.classList.toggle("is-warn", truncated);
  }

  const lockCaption = document.getElementById("lock-caption-note");
  if (lockCaption) {
    lockCaption.textContent = truncated
      ? "Past 4 lines, the patient must unlock and tap to see the end of the text."
      : "The whole reminder is readable at a glance without unlocking the phone.";
  }

  const schedEl = document.getElementById("metric-schedule");
  if (schedEl) {
    schedEl.textContent = sched.summary;
  }

  // Update form output sent with submission
  const output = document.getElementById("rendered-output");
  if (output) {
    output.value = followupText
      ? `[${sched.summary}]\n1) ${primaryText}\n2) ${followupText}`
      : `[${sched.summary}]\n${primaryText}`;
  }
}

const observer = new MutationObserver(draw);

function attach() {
  const host = document.getElementById("reminder-builder");
  if (host) {
    observer.observe(host, { attributes: true });
  }
  draw();
}

document.addEventListener("lf-page-interface", attach);
document.addEventListener("DOMContentLoaded", attach);

document.body.addEventListener("input", (event) => {
  if (event.target instanceof Element && event.target.closest("#reminder-builder")) {
    draw();
  }
});
