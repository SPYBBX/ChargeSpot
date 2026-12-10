// Small helpers for every page. The pages also work without this file; it only makes them nicer to use.
(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const each = (selector, fn) => document.querySelectorAll(selector).forEach(fn);
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- menu of the administrator on small screens
  const opener = $("#menu-open");
  if (opener) {
    const toggle = (open) => {
      document.body.classList.toggle("menu-open", open);
      opener.setAttribute("aria-expanded", open);
      if (open) $("#side a").focus();
      else opener.focus();
    };
    opener.addEventListener("click", () => toggle(true));
    $("#menu-close").addEventListener("click", () => toggle(false));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.body.classList.contains("menu-open")) toggle(false);
    });
  }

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
  each("[data-tip]", (el) => {
    el.addEventListener("mousemove", (e) => {
      tip.textContent = el.dataset.tip;
      tip.style.display = "block";
      tip.style.left = `${Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)}px`;
      tip.style.top = `${e.clientY - 38}px`;
    });
    el.addEventListener("mouseleave", () => { tip.style.display = "none"; });
  });

  // ---------------------------------------------------------------- reservation form: chargers of the station, estimate
  const station = $("#station_id");
  const charger = $("#charger_id");
  const box = $("#estimate");
  if (station && charger && box) {
    const all = [...charger.options];
    const estimate = () => {
      const option = charger.selectedOptions[0];
      if (!option) return;
      const price = Number(option.dataset.price);
      const battery = Number(box.dataset.battery) || Infinity;
      const energy = Math.min(Number(option.dataset.power) * Number($("#duration").value) / 60, battery);
      $("#est-price").textContent = `SAR ${price.toFixed(2)}`;
      $("#est-energy").textContent = `${energy.toFixed(1)} kWh`;
      $("#est-cost").textContent = `SAR ${(energy * price).toFixed(2)}`;
      $("#compat-warning").hidden = !box.dataset.connector || option.dataset.connector === box.dataset.connector;
    };
    const filter = () => {
      const chosen = charger.value;
      const shown = all.filter((o) => o.dataset.station === station.value);
      charger.replaceChildren(...shown);
      const keep = shown.find((o) => o.value === chosen)
        ?? shown.find((o) => o.dataset.connector === box.dataset.connector) ?? shown[0];
      if (keep) charger.value = keep.value;
      estimate();
    };
    station.addEventListener("change", filter);
    charger.addEventListener("change", estimate);
    $("#duration").addEventListener("change", estimate);
    filter();
  }

  // ---------------------------------------------------------------- live charge: time, energy, cost and the ring
  const live = $("#live-session");
  if (live) {
    const { elapsed, power, price, window: reserved } = live.dataset;
    const opened = Date.now();
    const ring = live.querySelector(".ring .fill");
    const tick = () => {
      const seconds = Number(elapsed) + (Date.now() - opened) / 1000;
      const clock = [seconds / 3600, seconds / 60 % 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, "0"));
      const energy = Math.max(0.1, Number(power) * seconds / 3600);
      const progress = Math.min(100, Math.max(3, 100 * seconds / Number(reserved)));
      $("#elapsed").textContent = clock.join(":");
      $("#energy").textContent = energy.toFixed(2);
      $("#cost").textContent = (energy * Number(price)).toFixed(2);
      ring.style.setProperty("--p", progress);
      ring.closest("[role=progressbar]").setAttribute("aria-valuenow", Math.round(progress));
    };
    tick();
    setInterval(tick, 1000);
  }
})();
