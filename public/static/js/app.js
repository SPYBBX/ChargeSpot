// Small helpers for every page. The pages also work without this file; it only makes them nicer to use.
(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const each = (selector, fn) => document.querySelectorAll(selector).forEach(fn);
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- messages
  each(".toast", (toast) => {
    const leave = () => {
      toast.classList.add("leaving");
      setTimeout(() => toast.remove(), 220);
    };
    let timer = setTimeout(leave, 6000);
    toast.addEventListener("mouseenter", () => clearTimeout(timer));
    toast.addEventListener("mouseleave", () => { timer = setTimeout(leave, 2500); });
  });

  // ---------------------------------------------------------------- forms
  $("[aria-invalid='true']:not(fieldset), fieldset[aria-invalid='true'] input")?.focus();

  const dialog = $("#confirm");
  let accepted = null; // the form that was just confirmed
  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.dataset.confirm && accepted !== form) {
      e.preventDefault();
      $("#confirm-text").textContent = form.dataset.confirm;
      $("#confirm-yes").textContent = form.dataset.yes || "Yes, continue";
      dialog.onclose = () => {
        if (dialog.returnValue !== "yes") return;
        accepted = form;
        form.requestSubmit();
      };
      dialog.returnValue = "";
      dialog.showModal();
      return;
    }
    if (e.defaultPrevented || form.method === "dialog") return;
    const button = e.submitter ?? form.querySelector("button:not([type='button'])");
    button?.classList.add("busy"); // shows that the click worked and stops a second one
  });
  addEventListener("pageshow", () => each(".btn.busy", (b) => b.classList.remove("busy"))); // after "back"

  each("[data-show]", (button) => button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.show);
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    button.setAttribute("aria-pressed", visible);
    button.setAttribute("aria-label", visible ? "Hide password" : "Show password");
  }));

  each("[data-fill]", (button) => button.addEventListener("click", () => {
    for (const [id, value] of Object.entries(JSON.parse(button.dataset.fill))) document.getElementById(id).value = value;
    $("form button[type='submit']").focus();
  }));

  // only digits, so a code can also be pasted as "123 456"
  each("[data-digits]", (input) => input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, Number(input.dataset.digits));
  }));

  each("[data-counter]", (area) => {
    const left = document.getElementById(area.dataset.counter);
    const update = () => { left.textContent = `${area.maxLength - area.value.length} characters left`; };
    area.addEventListener("input", update);
    update();
  });

  // ---------------------------------------------------------------- numbers count up once when the page opens
  if (!calm) {
    each("[data-count]", (el) => {
      const text = el.textContent.trim();
      const target = Number(text.replaceAll(",", ""));
      if (!target) return;
      const digits = text.split(".")[1]?.length ?? 0;
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / 700);
        if (t === 1) {
          el.textContent = text;
          return;
        }
        el.textContent = (target * (1 - (1 - t) ** 3)).toLocaleString("en-US",
          { minimumFractionDigits: digits, maximumFractionDigits: digits });
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  // ---------------------------------------------------------------- chart tooltips
  const tip = document.createElement("div");
  tip.className = "tooltip";
  document.body.append(tip);
  document.addEventListener("mousemove", (e) => {
    const text = e.target.closest?.("[data-tip]")?.dataset.tip;
    tip.style.display = text ? "block" : "none";
    if (!text) return;
    tip.textContent = text;
    tip.style.left = `${Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${e.clientY - 44}px`;
  });

  // ---------------------------------------------------------------- booking: bay, time line of the day, cost
  const booking = $("#booking");
  if (booking) {
    const MIN = 60_000;
    const DAY = 1440;
    const start = $("#start");
    const track = $("#day-track");
    const read = (text) => Date.parse(`${text}Z`); // the form has local times without a zone; as UTC they can be compared
    const write = (time) => new Date(time).toISOString().slice(0, 16);
    const pad = (n) => String(n).padStart(2, "0");
    const clock = (time) => { const d = new Date(time); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
    const midnight = (time) => Math.floor(time / (DAY * MIN)) * DAY * MIN;
    const dayName = (time) => new Date(time).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    const opened = Date.now();
    const now = () => read(booking.dataset.now) + Date.now() - opened;
    const quarter = (time) => Math.ceil(time / (15 * MIN)) * 15 * MIN;
    const soon = () => quarter(now() + 2 * MIN); // check-in opens 15 minutes before, so it is open (almost) at once
    let chosen = "chosen" in booking.dataset; // false: the page may still move the start to the first free time

    const bayNow = () => booking.querySelector("[name=charger_id]:checked");
    const minutesNow = () => Number(booking.querySelector("[name=duration]:checked")?.value ?? 60);
    const takenTimes = () => (bayNow().dataset.busy ? bayNow().dataset.busy.split(" ") : []).map((w) => w.split("/").map(read));
    /** The first time from `time` on at which the chosen bay is free long enough. */
    const firstFree = (time) => takenTimes().reduce((t, [a, b]) => (a < t + minutesNow() * MIN && b > t ? quarter(b) : t), time);

    const draw = () => {
      const bay = bayNow();
      const minutes = minutesNow();
      const { power, price, connector, code } = bay.dataset;
      const energy = Math.min(Number(power) * minutes / 60, Number(booking.dataset.battery) || Infinity);
      $("#sum-code").textContent = code;
      $("#est-price").textContent = `SAR ${Number(price).toFixed(2)}`;
      $("#est-energy").textContent = `${energy.toFixed(1)} kWh`;
      $("#est-cost").textContent = `SAR ${(energy * Number(price)).toFixed(2)}`;
      $("#compat-warning").hidden = !booking.dataset.connector || connector === booking.dataset.connector;
      if (!chosen) start.value = write(firstFree(read(start.value)));
      const from = read(start.value);
      if (Number.isNaN(from)) return;
      const to = from + minutes * MIN;
      $("#sum-when").textContent = `${dayName(from)}, ${clock(from)} to ${clock(to)}`;

      const day = midnight(from);
      const taken = takenTimes();
      const clash = taken.find(([a, b]) => a < to && b > from);
      const block = (cls, a, b) => {
        const left = Math.max(0, (a - day) / MIN / DAY * 100);
        const right = Math.min(100, (b - day) / MIN / DAY * 100);
        return right > left ? `<span class="${cls}" style="left:${left}%;width:${right - left}%"></span>` : "";
      };
      track.querySelectorAll(":not(.mine)").forEach((el) => el.remove());
      track.insertAdjacentHTML("afterbegin", block("past", day, now()) + taken.map(([a, b]) => block("taken", a, b)).join(""));
      let mine = track.querySelector(".mine");
      if (!mine) {
        mine = document.createElement("span");
        track.append(mine);
      }
      mine.className = `mine${clash ? " clash" : ""}`;
      mine.style.left = `${(from - day) / MIN / DAY * 100}%`;
      mine.style.width = `${Math.min(to - from, day + DAY * MIN - from) / MIN / DAY * 100}%`;
      $("#day-name").textContent = dayName(from);
      $("#clash").hidden = !clash;
      if (clash) $("#clash").textContent = `Bay ${code} is booked from ${clock(clash[0])} to ${clock(clash[1])}. Pick another time or bay.`;
      $("#confirm-booking").disabled = Boolean(clash);
      $("#bill-clash").hidden = !clash;
      const free = clash && firstFree(from);
      if (clash) $("#next-free").textContent = `Take ${midnight(free) === day ? "" : `${dayName(free).split(" ")[0]} `}${clock(free)} instead`;
      const chips = [...$("#quick").children];
      const on = chips.find((chip, i) => from === (i ? read(chip.dataset.at) : firstFree(soon())));
      for (const chip of chips) chip.setAttribute("aria-pressed", chip === on);
    };
    const pick = (time) => {
      chosen = true;
      start.value = write(Math.max(time, quarter(now())));
      draw();
    };

    const evening = midnight(now()) + 20 * 60 * MIN;
    const choices = [["As soon as possible", soon()], ["In 1 hour", soon() + 60 * MIN],
      ...(evening > soon() + 60 * MIN ? [["Tonight 20:00", evening]] : []), ["Tomorrow 08:00", midnight(now()) + (DAY + 480) * MIN]];
    $("#quick").innerHTML = choices.map(([label, time]) => `<button type="button" class="chip" data-at="${write(time)}">${label}</button>`).join("");
    $("#quick").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-at]");
      if (chip) pick(chip === $("#quick").firstElementChild ? firstFree(soon()) : read(chip.dataset.at));
    });
    $("#next-free").addEventListener("click", () => pick(firstFree(read(start.value))));
    $("#quick").hidden = $("#day").hidden = false;

    // A click on the day sets the start to the nearest quarter of an hour. The green block can be dragged: it keeps
    // the place where it was picked up.
    const minuteAt = (e) => (e.clientX - track.getBoundingClientRect().left - track.clientLeft) / track.clientWidth * DAY;
    let grab = 0;
    const follow = (e) => pick(midnight(read(start.value)) + Math.min(DAY - 15, Math.max(0, Math.round((minuteAt(e) - grab) / 15) * 15)) * MIN);
    track.addEventListener("pointerdown", (e) => {
      const day = midnight(read(start.value));
      const onBlock = e.target.classList.contains("mine");
      if (!onBlock && day + minuteAt(e) * MIN < now()) {
        $("#clash").textContent = "That time is over. Pick a later one.";
        $("#clash").hidden = false;
        return;
      }
      grab = onBlock ? minuteAt(e) - (read(start.value) - day) / MIN : 0;
      track.setPointerCapture(e.pointerId);
      if (!onBlock) follow(e);
    });
    track.addEventListener("pointermove", (e) => { if (track.hasPointerCapture(e.pointerId)) follow(e); });
    start.addEventListener("input", () => { chosen = true; });
    booking.addEventListener("input", draw);
    draw();
  }

  // ---------------------------------------------------------------- time until check-in opens
  const countdown = $("[data-countdown]");
  if (countdown) {
    const end = Date.now() + Number(countdown.dataset.countdown) * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      if (!left) { location.reload(); return; }
      const [h, m, s] = [Math.floor(left / 3600), Math.floor(left / 60 % 60), left % 60];
      countdown.textContent = h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : h ? `${h} h ${m} min` : `${m} min ${String(s).padStart(2, "0")} s`;
    };
    tick();
    setInterval(tick, 1000);
  }

  // ---------------------------------------------------------------- the wall of bays of the administrator stays live
  const wall = $("[data-live]");
  if (wall) {
    setInterval(async () => {
      if (document.hidden || wall.contains(document.activeElement)) return;
      try {
        const page = new DOMParser().parseFromString(await (await fetch(location.href)).text(), "text/html").querySelector("[data-live]");
        if (!page) return;
        const before = new Map([...wall.querySelectorAll("[data-key]")].map((el) => [el.dataset.key, el.className]));
        wall.innerHTML = page.innerHTML;
        for (const el of wall.querySelectorAll("[data-key]")) if (before.get(el.dataset.key) !== el.className) el.classList.add("changed");
      } catch { /* no connection: the next try is in a few seconds */ }
    }, Number(wall.dataset.live) * 1000);
  }

  // ---------------------------------------------------------------- live charge: time, energy, cost and the ring
  const live = $("#live-session");
  if (live) {
    const { elapsed, power, price, window: reserved } = live.dataset;
    const opened = Date.now();
    const bar = live.querySelector("[role=progressbar]");
    const tick = () => {
      const seconds = Number(elapsed) + (Date.now() - opened) / 1000;
      const clock = [seconds / 3600, seconds / 60 % 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, "0"));
      const energy = Math.max(0.1, Number(power) * seconds / 3600);
      const progress = Math.min(100, Math.max(3, 100 * seconds / Number(reserved)));
      $("#elapsed").textContent = clock.join(":");
      $("#energy").textContent = energy.toFixed(2);
      $("#cost").textContent = (energy * Number(price)).toFixed(2);
      bar.style.setProperty("--p", progress);
      bar.setAttribute("aria-valuenow", Math.round(progress));
    };
    tick();
    setInterval(tick, 1000);
  }
})();
