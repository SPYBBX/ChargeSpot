/* ChargeSpot – small progressive enhancements (the app works without JS). */
(function () {
  "use strict";

  // desktop app: tell the local launcher this window is still open (it stops the server when pings stop)
  var hb = document.body.dataset.heartbeat;
  if (hb) {
    var beat = function () { fetch(hb, { method: "POST", credentials: "same-origin", keepalive: true }).catch(function () {}); };
    beat();
    setInterval(beat, 20000);
  }

  // mobile nav
  var toggle = document.querySelector(".nav-toggle");
  if (toggle) toggle.addEventListener("click", function () {
    var open = document.querySelector(".topbar").classList.toggle("open");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  });

  // map pages: messages float over the map and fade out
  if (document.body.classList.contains("map-page")) {
    document.querySelectorAll("main > .flash:not(.error)").forEach(function (f) {
      setTimeout(function () { f.classList.add("fade"); setTimeout(function () { f.remove(); }, 400); }, 4500);
    });
  }

  // move focus to the first invalid field after a failed submit
  var invalid = document.querySelector("[aria-invalid='true']");
  if (invalid) invalid.focus();

  // confirmation dialogs: <form data-confirm="...">
  document.querySelectorAll("form[data-confirm]").forEach(function (f) {
    f.addEventListener("submit", function (e) {
      if (!window.confirm(f.getAttribute("data-confirm"))) e.preventDefault();
    });
  });

  // chart tooltips: any SVG element with data-tip
  var tip = document.createElement("div");
  tip.className = "tooltip";
  document.body.appendChild(tip);
  document.querySelectorAll("[data-tip]").forEach(function (el) {
    el.addEventListener("mousemove", function (e) {
      tip.textContent = el.getAttribute("data-tip");
      tip.style.display = "block";
      tip.style.left = (e.clientX + 12) + "px";
      tip.style.top = (e.clientY - 30) + "px";
    });
    el.addEventListener("mouseleave", function () { tip.style.display = "none"; });
  });

  // reservation form: filter chargers by station and show an estimate
  var stationSel = document.getElementById("station_id");
  var chargerSel = document.getElementById("charger_id");
  function updateEstimate() {
    var box = document.getElementById("estimate");
    if (!box || !chargerSel) return;
    var opt = chargerSel.options[chargerSel.selectedIndex];
    var dur = parseInt((document.getElementById("duration") || {}).value || "0", 10);
    if (!opt || !opt.dataset.price) return;
    var kw = parseFloat(opt.dataset.power), price = parseFloat(opt.dataset.price);
    var battery = parseFloat(box.dataset.battery || "0");
    var energy = kw * dur / 60;
    if (battery > 0) energy = Math.min(energy, battery);
    document.getElementById("est-price").textContent = "SAR " + price.toFixed(2);
    document.getElementById("est-energy").textContent = energy.toFixed(1) + " kWh";
    document.getElementById("est-cost").textContent = "SAR " + (energy * price).toFixed(2);
    var warn = document.getElementById("compat-warning");
    if (warn) warn.style.display = (box.dataset.connector && opt.dataset.connector !== box.dataset.connector) ? "flex" : "none";
  }
  if (stationSel && chargerSel) {
    var filter = function () {
      var sid = stationSel.value;
      var firstVisible = null;
      Array.prototype.forEach.call(chargerSel.options, function (o) {
        var show = !o.dataset.station || o.dataset.station === sid;
        o.hidden = !show; o.disabled = !show;
        if (show && o.value && !firstVisible) firstVisible = o;
      });
      var cur = chargerSel.options[chargerSel.selectedIndex];
      if (!cur || cur.hidden) chargerSel.value = firstVisible ? firstVisible.value : "";
      updateEstimate();
    };
    stationSel.addEventListener("change", filter);
    chargerSel.addEventListener("change", updateEstimate);
    var d = document.getElementById("duration");
    if (d) d.addEventListener("input", updateEstimate);
    filter();
  }

  // live charging session counter
  var live = document.getElementById("live-session");
  if (live) {
    var elapsed0 = parseInt(live.dataset.elapsed, 10), started = Date.now();
    var kw = parseFloat(live.dataset.power), price = parseFloat(live.dataset.price);
    var tick = function () {
      var secs = elapsed0 + Math.floor((Date.now() - started) / 1000);
      var h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
      var pad = function (n) { return (n < 10 ? "0" : "") + n; };
      document.getElementById("elapsed").textContent = pad(h) + ":" + pad(m) + ":" + pad(s);
      var energy = Math.max(0.1, kw * secs / 3600);
      document.getElementById("energy").textContent = energy.toFixed(2);
      document.getElementById("cost").textContent = (energy * price).toFixed(2);
    };
    tick();
    setInterval(tick, 1000);
  }
})();
