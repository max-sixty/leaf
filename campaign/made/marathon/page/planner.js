(() => {
  const byId = (id) => document.getElementById(id);
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const pace = {
    gentle: { curve: 1.33, note: "Adds less mileage in the early weeks." },
    steady: { curve: 1, note: "Adds mileage evenly across build weeks." },
    quick: { curve: 0.78, note: "Adds more mileage in the early weeks." },
  };
  const dateFormat = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", timeZone: "UTC",
  });
  const fullDateFormat = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });

  let selectedWeek = 0;
  let weeks = [];
  const playground = () => byId("marathon-plan");
  const field = (name) => playground().getAttribute("data-lf-playground-field-" + name);
  const dateAt = (date, offset) => {
    const result = new Date(date);
    result.setUTCDate(date.getUTCDate() + offset);
    return result;
  };
  const isoDate = (date) => date.toISOString().slice(0, 10);
  const range = (start, end) => `${dateFormat.format(start)} – ${dateFormat.format(end)}`;
  const miles = (number) => `${Number(number.toFixed(1))} mi`;

  function combinations(items, length) {
    if (length === 0) return [[]];
    return items.flatMap((item, index) =>
      combinations(items.slice(index + 1), length - 1).map((rest) => [item, ...rest])
    );
  }

  function pickTrainingDays(available, count) {
    let best;
    for (const runDays of combinations(available, count)) {
      for (const longDay of runDays) {
        let score = [5, 3, 4, 3, 4, 1, 0][longDay];
        for (const [index, day] of runDays.entries()) {
          const gap = (runDays[(index + 1) % count] - day + 7) % 7;
          if (gap === 1) score += day === longDay || (day + 1) % 7 === longDay ? 6 : 3;
          if (gap > 3) score += gap - 3;
          if (day === 1 || day === 3) score -= 0.2;
        }
        if (!best || score < best.score) best = { runDays, longDay, score };
      }
    }
    return best;
  }

  function longMileage(index, longest, curve) {
    const cutback = [3, 7, 11].includes(index);
    if (index === 13) return Math.round(longest * 0.72);
    if (index === 14) return Math.round(longest * 0.47);
    const buildIndex = cutback ? index - 1 : index;
    const distance = 7 + (longest - 7) * (buildIndex / 12) ** curve;
    return Math.round(distance * (cutback ? 0.8 : 1));
  }

  function makeWeeks(monday, raceDay, available, pattern, count, longest, curve) {
    return Array.from({ length: 16 }, (_, index) => {
      const raceWeek = index === 15;
      const start = dateAt(monday, index * 7);
      const end = dateAt(start, raceWeek ? raceDay : 6);
      const cutback = [3, 7, 11].includes(index);
      const phase = raceWeek ? "Race week" : index >= 13 ? "Taper" :
        index === 12 ? "Peak" : cutback ? "Cutback" : "Build";

      const coreMiles = raceWeek ? 26.2 : longMileage(index, longest, curve);
      const mainDay = raceWeek ? raceDay : pattern?.longDay;
      const raceOptions = available.filter((day) => day < raceDay).sort((a, b) => {
        const rank = (day) => (day === raceDay - 1 ? 10 : 0) +
          (pattern?.runDays.includes(day) ? 0 : 3) + Math.abs(raceDay - 3 - day) * 0.2;
        return rank(a) - rank(b);
      });
      const easyDays = raceWeek ? raceOptions.slice(0, Math.min(count - 1, 3)) :
        (pattern?.runDays.filter((day) => day !== mainDay) ?? []);
      const easyDistance = raceWeek ? 2 : Math.max(2, Math.round(coreMiles * 0.39));
      const entries = days.slice(0, raceWeek ? raceDay + 1 : 7).map((name, day) => {
        const date = dateAt(start, day);
        if (!available.includes(day)) return { name, date, type: "Blocked", distance: 0 };
        if (day === mainDay) return { name, date, type: raceWeek ? "Race" : "Long", distance: coreMiles };
        if (easyDays.includes(day)) return { name, date, type: "Easy", distance: easyDistance };
        return { name, date, type: "Rest", distance: 0 };
      });
      const core = entries.find((entry) => entry.type === "Long" || entry.type === "Race")?.distance ?? 0;
      const easy = entries.filter((entry) => entry.type === "Easy").length * easyDistance;
      return { index, start, end, phase, entries, core, easy, total: core + easy };
    });
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderChart() {
    const highest = Math.max(...weeks.map((week) => week.total), 30);
    const scale = Math.ceil(highest / 10) * 10;
    const plotHeight = 144;
    const grid = [];
    for (let tick = 0; tick <= scale; tick += 10) {
      const line = element("div", "gridline");
      line.style.bottom = `${tick / scale * 100}%`;
      line.append(element("span", "", tick));
      grid.push(line);
    }
    byId("chart-grid").replaceChildren(...grid);
    byId("bars").replaceChildren(...weeks.map((week) => {
      const button = element("button", week.index === 15 ? "bar bar-race" : "bar");
      button.type = "button";
      button.id = `week-bar-${week.index + 1}`;
      button.dataset.week = week.index;
      button.setAttribute("aria-controls", "week-preview");
      button.setAttribute("aria-label", `Week ${week.index + 1}, ${week.phase}, ${miles(week.total)}`);
      const stack = element("span", "bar-stack");
      const core = element("span", "bar-core");
      const easy = element("span", "bar-easy");
      core.style.height = `${plotHeight * week.core / scale}px`;
      easy.style.height = `${plotHeight * week.easy / scale}px`;
      stack.append(easy, core);
      button.append(stack, element("span", "bar-label", week.index + 1));
      return button;
    }));
  }

  function renderWeek() {
    for (const button of byId("bars").children) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.week) === selectedWeek));
    }
    byId("previous-week").disabled = selectedWeek === 0 || weeks.length === 0;
    byId("next-week").disabled = selectedWeek === 15 || weeks.length === 0;
    const week = weeks[selectedWeek];
    if (!week) {
      byId("week-title").textContent = "Choose a race date";
      byId("week-dates").textContent = "";
      byId("week-total").textContent = "";
      byId("week-days").replaceChildren();
      return;
    }
    byId("week-title").textContent = `Week ${week.index + 1}`;
    byId("week-dates").textContent = `${range(week.start, week.end)} · ${week.phase}`;
    byId("week-total").textContent = miles(week.total);
    byId("week-days").replaceChildren(...week.entries.map((entry) => {
      const day = element("li", entry.type === "Blocked" ? "unavailable" : entry.type);
      day.id = `week-${week.index + 1}-${entry.name.toLowerCase()}`;
      const heading = element("b", "", entry.name);
      if (entry.distance) day.append(heading, element("span", "", miles(entry.distance)), element("small", "", entry.type));
      else day.append(heading, element("small", "", entry.type));
      return day;
    }));
  }

  function renderWeekList() {
    byId("week-list").replaceChildren(...weeks.map((week) => {
      const row = element("div", "week-list-row");
      row.id = `training-week-${week.index + 1}`;
      const runs = week.entries.filter((entry) => entry.distance).map((entry) =>
        `${entry.name} ${miles(entry.distance)} ${entry.type.toLowerCase()}`);
      row.append(
        element("strong", "", `Week ${week.index + 1}`),
        element("span", "", range(week.start, week.end)),
        element("span", "", runs.join(" · ") || "—")
      );
      return row;
    }));
  }

  function renderStatus(problem) {
    const status = byId("form-status");
    const sent = playground().hasAttribute("data-lf-playground-chosen");
    status.textContent = problem || (sent ? "Plan sent through Leaf." : "");
    status.classList.toggle("problem", Boolean(problem));
    status.hidden = !status.textContent;
    byId("send-plan").disabled = Boolean(problem);
  }

  let lastSettings;
  let problem = "";
  function draw() {
    if (!byId("plan-form")) return;
    const count = Number(field("runs") || document.querySelector("#plan-form [name=runs]:checked")?.value || 3);
    const longest = Number(field("longest") || byId("longest").value);
    const build = field("build") || document.querySelector("#plan-form [name=build]:checked")?.value || "steady";
    const raceValue = field("race_date") ?? byId("race-date").value;
    const available = days.flatMap((day, index) => {
      const blocked = field(`off_${day.toLowerCase()}`);
      return (blocked === null ? byId(`off-${day.toLowerCase()}`).checked : blocked === "true") ? [] : [index];
    });
    const settings = JSON.stringify([count, longest, build, raceValue, available]);
    if (lastSettings === settings) {
      renderStatus(problem);
      return;
    }
    lastSettings = settings;

    const race = new Date(raceValue + "T12:00:00Z");
    const validDate = Number.isFinite(race.getTime());
    const raceDay = validDate ? (race.getUTCDay() + 6) % 7 : 0;
    const monday = validDate ? dateAt(race, -raceDay - 15 * 7) : null;
    const pattern = available.length >= count ? pickTrainingDays(available, count) : null;
    const { curve, note } = pace[build] || pace.steady;
    problem = !validDate ? "Choose a race date to finish the schedule." :
      !pattern ? `Only ${available.length} days are open. Unblock a day or lower your runs per week.` :
      !available.includes(raceDay) ? `Race day falls on a blocked ${days[raceDay]}. Unblock it or change your race date.` : "";

    byId("long-distance").textContent = miles(longest);
    byId("longest").setAttribute("aria-valuetext", `${longest} miles`);
    byId("pace-note").textContent = note;
    byId("routine").textContent = pattern ?
      `${pattern.runDays.map((day) => days[day]).join(" · ")} · Long run ${days[pattern.longDay]}` :
      "Your runs need more open days.";
    byId("date-range").textContent = validDate ?
      `${dateFormat.format(monday)} – ${fullDateFormat.format(race)}` : "Choose a race date";
    weeks = validDate ? makeWeeks(monday, raceDay, available, pattern, count, longest, curve) : [];
    byId("peak-mileage").textContent = weeks.length && pattern ?
      Math.max(...weeks.slice(0, 15).map((week) => week.total)) : "—";
    byId("mobile-peak").textContent = validDate && pattern ?
      `${byId("peak-mileage").textContent} mi peak · Preview` : "View preview";
    byId("settings-problem").textContent = problem;
    byId("settings-problem").hidden = !problem;

    renderChart();
    renderWeek();
    renderWeekList();
    renderStatus(problem);
    const schedule = problem ? "" : JSON.stringify(weeks.flatMap((week) =>
      week.entries.filter((entry) => entry.distance).map((entry) => ({
        date: isoDate(entry.date),
        week: week.index + 1,
        type: entry.type === "Race" ? "Marathon" : `${entry.type} run`,
        miles: entry.distance,
        allDay: true,
      }))
    ));
    const hidden = byId("calendar-schedule");
    if (hidden.value !== schedule) {
      hidden.value = schedule;
      hidden.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  const observer = new MutationObserver(draw);
  function connect() {
    if (!playground()) return;
    lastSettings = undefined;
    observer.disconnect();
    observer.observe(playground(), {
      attributeFilter: [
        "data-lf-playground-chosen",
        ...["runs", "longest", "build", "race_date", ...days.map((day) => `off_${day.toLowerCase()}`)]
          .map((name) => `data-lf-playground-field-${name}`),
      ],
    });
    draw();
  }

  document.addEventListener("lf-page-interface", connect);
  document.addEventListener("input", (event) => {
    if (event.target.id !== "calendar-schedule" && event.target.closest("#plan-form")) queueMicrotask(draw);
  });
  document.addEventListener("click", (event) => {
    const bar = event.target.closest("#bars button");
    if (bar) selectedWeek = Number(bar.dataset.week);
    else if (event.target.closest("#previous-week")) selectedWeek -= 1;
    else if (event.target.closest("#next-week")) selectedWeek += 1;
    else return;
    renderWeek();
  });
  connect();
})();
