// The ChargeSpot map (driver and administrator). Leaflet with street and satellite tiles, and a built-in world map
// underneath for when the internet is gone.
//   Driver:         find the nearest free charger, open a station, reserve a bay, navigate with Google Maps.
//   Administrator:  click the map to place a station, click a sign to move, edit or remove it.
//   1 helpers  2 map and layers  3 signs  4 list  5 station  6 nearest charger  7 filters and search
//   8 sheet on phones  9 administrator  10 start and live refresh
(() => {
  "use strict";
  const root = document.querySelector(".map-app");
  if (!root || !window.L) return;
  const $ = (id) => document.getElementById(id);
  const data = root.dataset;
  const isAdmin = data.role === "admin";
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const phone = matchMedia("(max-width: 900px)");
  const STATIC = document.querySelector('script[src*="js/map.js"]').getAttribute("src").replace(/js\/map\.js.*$/, "");

  // ================================================================ 1 helpers
  const ICON = {
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.900-10.200a.5.5 0 0 1 .86.46l-1.920 6.020A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.630l-9.900 10.200a.5.5 0 0 1-.86-.46l1.920-6.020A1 1 0 0 0 11 14z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    ban: '<circle cx="12" cy="12" r="10"/><path d="m4.900 4.900 14.200 14.200"/>',
    navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.100 0-2-.9-2-2V4c0-1.100.9-2 2-2h10c1.100 0 2 .9 2 2"/>',
    back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    move: '<polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="22"/>',
    pencil: '<path d="M17 3a2.850 2.830 0 1 1 4 4L7.500 20.500 2 22l1.500-5.500Z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    star: '<polygon points="12 2 15.090 8.260 22 9.270 17 14.140 18.180 21.020 12 17.770 5.820 21.020 7 14.140 2 9.270 8.910 8.260 12 2"/>',
  };
  const svg = (name, size = 20, cls = "") => `<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" ` +
    `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const withId = (url, id) => url.replace(/\/0(\/|$)/, `/${id}$1`);
  const fix6 = (n) => Number(n).toFixed(6);
  const sar = (n) => `SAR ${Number(n).toFixed(2)}`;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const where = (p) => (p.address.includes(p.district) ? p.address : `${p.address}, ${p.district}`);
  const wrapLng = (lng) => L.Util.wrapNum(lng, [-180, 180], true);

  function km(a, b) {
    const rad = Math.PI / 180;
    const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
      Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }
  /** 0.42 -> ["420", "m"], 3.14 -> ["3.1", "km"] */
  function far(d) {
    if (d < 1) return [String(Math.max(10, Math.round(d * 100) * 10)), "m"];
    return [d < 100 ? d.toFixed(1) : Math.round(d).toLocaleString("en-US"), "km"];
  }

  async function send(url, values = {}) {
    const response = await fetch(url, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": document.body.dataset.csrf ?? "", Accept: "application/json" },
      body: JSON.stringify(values),
    });
    return { ...await response.json().catch(() => ({})), status: response.status };
  }

  let toastTimer;
  function toast(message, kind = "") {
    const box = $("map-toast");
    box.textContent = message;
    box.className = `map-toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.className = "map-toast"; }, 4500);
  }

  async function copyText(text) {
    if (navigator.clipboard && isSecureContext) return navigator.clipboard.writeText(text);
    const area = document.createElement("textarea");
    area.value = text;
    area.style.cssText = "position:fixed;opacity:0";
    document.body.append(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    if (!done) throw new Error("copy");
  }

  // ================================================================ 2 map and layers
  const map = L.map("map", { zoomControl: false, minZoom: 2, maxZoom: 19, worldCopyJump: true });
  window.ChargeSpotMap = map; // used by tools/take-screenshots.mjs
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  map.setView([24.7136, 46.6753], 5);

  // the part of the map that is not covered by the list
  function free() {
    if (!phone.matches) return { left: 460, right: 60, top: 60, bottom: 60 };
    const covered = root.getBoundingClientRect().bottom - $("deck").getBoundingClientRect().top;
    return { left: 30, right: 30, top: 130, bottom: Math.min(root.clientHeight * .62, Math.max(130, covered)) + 10 };
  }
  function goTo(position, zoom) {
    const f = free();
    const point = map.project(position, zoom).subtract([(f.left - f.right) / 2, (f.top - f.bottom) / 2]);
    const center = map.unproject(point, zoom);
    if (calm) map.setView(center, zoom, { animate: false });
    else map.flyTo(center, zoom, { duration: .8 });
  }
  function show(bounds, maxZoom = 15) {
    const f = free();
    map.fitBounds(bounds, { paddingTopLeft: [f.left, f.top], paddingBottomRight: [f.right, f.bottom], maxZoom, animate: !calm });
  }

  // Offline world map: country shapes (Natural Earth) and large cities (GeoNames). Street tiles cover it.
  map.createPane("offline").style.zIndex = 150;
  const cityPane = map.createPane("cities");
  cityPane.style.zIndex = 160;
  cityPane.style.pointerEvents = "none";
  fetch(`${STATIC}data/countries-50m.json`).then((r) => r.json()).then((topo) => {
    L.geoJSON(topojson.feature(topo, topo.objects.countries), {
      pane: "offline", renderer: L.canvas({ pane: "offline", padding: .5 }), interactive: false,
      style: { color: "#3A443E", weight: .8, fillColor: "#131715", fillOpacity: 1 },
    }).addTo(map);
  }).catch(() => { /* the offline map is optional */ });

  let cities = [];
  const cityLayer = L.layerGroup().addTo(map);
  function drawCities() {
    cityLayer.clearLayers();
    if (!cities.length || tilesVisible()) return;
    const zoom = map.getZoom();
    const bounds = map.getBounds().pad(.05);
    const taken = points.filter((p) => bounds.contains([p.latitude, p.longitude])).map((p) => {
      const q = map.latLngToContainerPoint([p.latitude, p.longitude]);
      return [q.x - 26, q.y - 56, q.x + 26, q.y + 20];
    });
    let n = 0;
    for (const [name, , lat, lng, from] of cities) {
      if (n >= 160) break;
      if (from > zoom || !bounds.contains([lat, lng])) continue;
      const q = map.latLngToContainerPoint([lat, lng]);
      const box = [q.x - 6, q.y - 9, q.x + 14 + name.length * 6.6, q.y + 9];
      if (taken.some((r) => box[0] < r[2] && box[2] > r[0] && box[1] < r[3] && box[3] > r[1])) continue;
      taken.push(box);
      n += 1;
      L.marker([lat, lng], {
        pane: "cities", interactive: false, keyboard: false,
        icon: L.divIcon({ className: "city-label", html: `<i></i><span>${esc(name)}</span>`, iconSize: [8, 8], iconAnchor: [4, 4] }),
      }).addTo(cityLayer);
    }
  }
  fetch(`${STATIC}data/cities.json`).then((r) => r.json()).then((list) => { cities = list; drawCities(); }).catch(() => {});

  const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, className: "street-tiles",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  });
  const satellite = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
  });
  const layers = { "Street map": streets, Satellite: satellite, "Offline map": L.layerGroup() };
  window.ChargeSpotLayers = layers;
  streets.addTo(map);
  L.control.layers(layers, null, { position: "topright" }).addTo(map);
  L.control.zoom({ position: "topright" }).addTo(map);
  L.control.scale({ position: "bottomright", imperial: false }).addTo(map);

  let tiles = { ok: 0, failed: 0 };
  const tilesVisible = () => tiles.ok > 0 && (map.hasLayer(satellite) || map.hasLayer(streets));
  for (const layer of [streets, satellite]) {
    layer.on("tileload", () => {
      tiles.ok += 1;
      if (tiles.ok === 1) drawCities();
      $("offline-banner").hidden = true;
      root.classList.remove("is-offline");
    });
    layer.on("tileerror", () => {
      tiles.failed += 1;
      if (tiles.ok || tiles.failed < 3) return;
      $("offline-banner").hidden = false;
      root.classList.add("is-offline");
      drawCities();
    });
  }
  map.on("baselayerchange", () => {
    tiles = { ok: 0, failed: 0 };
    $("offline-banner").hidden = true;
    drawCities();
  });

  // ================================================================ 3 signs
  let points = [];
  let byId = new Map();
  const markers = new Map();
  const filters = new Set();
  let selected = null; // id of the open station
  let me = null; // [latitude, longitude] of the driver, only known in this browser tab
  let moving = null;

  const cluster = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 64, disableClusteringAtZoom: 14,
    iconCreateFunction: (c) => L.divIcon({
      className: "cs-cluster", iconSize: [48, 48], html: `<span title="${c.getChildCount()} stations">${c.getChildCount()}</span>`,
    }),
  });
  map.addLayer(cluster);

  const statusText = (p) => (p.status === "available" ? `${p.available_count} of ${p.charger_count} free`
    : p.status === "busy" ? "All in use" : p.charger_count ? "Out of service" : "No chargers yet");
  const sign = (p) => `<span class="sign ${p.status}">${p.status === "available" ? p.available_count
    : svg(p.status === "busy" ? "clock" : "ban", 20)}</span>`;
  const signIcon = (p, on) => L.divIcon({
    className: `cs-pin ${p.status}${on ? " selected" : ""}`, iconSize: [42, 70], iconAnchor: [21, 53],
    html: `${sign(p)}<span class="kind">${p.current_types.join(" + ") || "—"}</span>`,
  });

  function visible(p) {
    // one and the same charger must pass every filter that is on
    const kinds = ["AC", "DC"].filter((k) => filters.has(k));
    return !filters.size || p.chargers.some((c) => (!filters.has("free") || c.status === "Available") &&
      (!filters.has("fits") || c.connector_type === data.connector) && (!kinds.length || kinds.includes(c.current_type)));
  }

  function drawSigns() {
    for (const p of points) {
      const title = `${p.name}, ${p.current_types.join(" and ")}, ${statusText(p)}`;
      let marker = markers.get(p.id);
      if (!marker) {
        marker = L.marker([p.latitude, p.longitude], { icon: signIcon(p, false), title, alt: title, riseOnHover: true });
        marker.on("click", () => open(p.id, { stay: true }));
        markers.set(p.id, marker);
      } else if (moving?.id !== p.id) {
        marker.setLatLng([p.latitude, p.longitude]);
        marker.setIcon(signIcon(p, p.id === selected));
        marker.options.title = title;
      }
      marker.setZIndexOffset(p.id === selected ? 1000 : 0);
      const wanted = (visible(p) || p.id === selected) && moving?.id !== p.id;
      if (wanted !== cluster.hasLayer(marker)) {
        if (wanted) cluster.addLayer(marker);
        else cluster.removeLayer(marker);
      }
    }
    for (const [id, marker] of markers) {
      if (byId.has(id)) continue;
      cluster.removeLayer(marker);
      markers.delete(id);
    }
  }

  // ================================================================ 4 list
  const VIEWS = { home: $("deck-home"), detail: $("detail"), find: $("find"), place: $("place-form") };
  let view = "home";
  /** The column shows one thing at a time: the list, one station, the nearest charger or the form for a new station. */
  function showView(name) {
    if (view === "find" && name !== "find") clearRoute();
    view = name;
    for (const [key, el] of Object.entries(VIEWS)) if (el) el.hidden = key !== name;
    document.querySelector(".deck-body").scrollTop = 0;
  }

  const list = $("point-list");
  function drawList() {
    const bounds = map.getBounds();
    const origin = me ?? [map.getCenter().lat, map.getCenter().lng];
    const shown = points.filter(visible);
    const here = shown.filter((p) => bounds.contains([p.latitude, p.longitude]))
      .map((p) => ({ p, d: km(origin, [p.latitude, p.longitude]) })).sort((a, b) => a.d - b.d);
    $("list-count").textContent = plural(here.length, "station");
    list.innerHTML = here.slice(0, 60).map(({ p, d }) =>
      `<li><button type="button" class="point-item${p.id === selected ? " on" : ""}" data-id="${p.id}">${sign(p)}` +
      `<span class="pi-name">${esc(p.name)}</span><span class="pi-far">${me ? far(d).join(" ") : ""}</span>` +
      `<span class="pi-sub"><span>${statusText(p)}</span>${p.min_price == null ? "" : `<span>from ${sar(p.min_price)}</span>`}` +
      `${p.review_count ? `<span class="rating">${svg("star", 14, "full")}${p.rating.toFixed(1)}</span>` : ""}</span></button></li>`).join("") ||
      `<li class="empty-li">No stations in this part of the map.${shown.length ? ' <button type="button" class="link-btn" data-all>Show all stations</button>'
        : " Turn off a filter to see more."}</li>`;
  }
  list.addEventListener("click", (e) => {
    if (e.target.closest("[data-all]")) showAll();
    const item = e.target.closest("[data-id]");
    if (item) open(Number(item.dataset.id));
  });
  function showAll() {
    const shown = points.filter(visible);
    if (shown.length) show(L.latLngBounds(shown.map((p) => [p.latitude, p.longitude])), 12);
  }
  map.on("moveend", () => { drawList(); drawCities(); });

  // ================================================================ 5 station
  const detail = VIEWS.detail;
  let confirming = false;

  function bay(c) {
    const state = c.status.toLowerCase().replaceAll(" ", "-");
    const fits = !data.connector || c.connector_type === data.connector;
    const label = { available: fits ? "Free" : "Other plug", reserved: "Reserved", occupied: "In use" }[state] ?? "Out of service";
    const picture = { available: svg("zap", 24, "full"), reserved: svg("clock", 24),
      occupied: '<svg class="car"><use href="#car"/></svg>' }[state] ?? svg("ban", 24);
    const inside = `<span class="post"></span><span class="ground" aria-hidden="true">${picture}</span><span class="bay-text">` +
      `<strong>${esc(c.code)}</strong><span>${esc(c.connector_type)}</span><span>${Number(c.power_kw).toFixed(0)} kW</span><span>${sar(c.price_per_kwh)}</span><em>${isAdmin ? (c.flagged ? "Flagged" : esc(c.status)) : label}</em>${state === "reserved" && c.booked_from ? `<span>${esc(c.booked_from)}</span>` : ""}</span>`;
    const href = isAdmin ? withId(data.chargerUrl, c.id)
      : fits && state !== "out-of-service" ? `${data.reserveUrl}?charger_id=${c.id}` : null;
    return `<li class="bay ${state}${fits ? "" : " nofit"}">${href
      ? `<a class="bay-in" href="${href}"><span class="sr-only">${isAdmin ? "Edit" : "Reserve"} </span>${inside}</a>` : `<span class="bay-in">${inside}</span>`}</li>`;
  }

  function drawDetail(p) {
    const rating = p.review_count ? `${svg("star", 16, "full")}<strong>${p.rating.toFixed(1)}</strong> from ${plural(p.review_count, "review")}` : "No reviews yet";
    const place = withId(data.stationUrl, p.id);
    detail.innerHTML = `<button type="button" class="panel-back" data-act="close">${svg("back", 18)}All stations</button>` +
      `<h2 tabindex="-1" id="detail-title">${esc(p.name)}</h2><p class="pd-sub">${esc(where(p))}</p>` +
      `<p class="pd-sub"><strong>${statusText(p)}</strong>${me ? `, ${far(km(me, [p.latitude, p.longitude])).join(" ")} away` : ""}</p>` +
      `${isAdmin ? "" : `<p class="pd-sub"><a class="rating" href="${place}#reviews">${rating}</a></p>`}` +
      (p.chargers.length ? `<ul class="lot">${p.chargers.map(bay).join("")}</ul>` : '<p class="pd-sub">No chargers at this station yet.</p>') +
      (isAdmin
        ? `<div class="actions"><button type="button" class="btn small" data-act="move">${svg("move", 18)}Move station</button>` +
          `<a class="btn small outline" href="${place}">${svg("pencil", 18)}Edit station</a></div>`
        : `<div class="actions full"><a class="btn" href="${esc(p.navigate_url)}" target="_blank" rel="noopener">${svg("navigation")}Navigate with Google Maps</a>` +
          `<a class="btn outline" href="${place}">Station and reviews</a></div>`) +
      `<div class="coords"><span>${svg("pin", 16)}<code id="pd-coords">${fix6(p.latitude)}, ${fix6(p.longitude)}</code></span>` +
      `<button type="button" class="btn small ghost" data-act="copy">${svg("copy", 16)}Copy</button></div>` +
      (isAdmin ? `<div class="pd-foot"><a href="${esc(p.pin_url)}" target="_blank" rel="noopener">Check in Google Maps</a>` +
        `<button type="button" class="btn small danger" data-act="remove">${svg("trash", 16)}Remove</button></div>` : "");
  }

  /** Opens one station. stay = the map does not need to move, because the sign was clicked. */
  function open(id, { stay = false, zoom = 15 } = {}) {
    const p = byId.get(id);
    if (!p) return;
    if (moving) stopMoving();
    closeDraft();
    confirming = false;
    selected = id;
    drawDetail(p);
    showView("detail");
    drawSigns();
    if (phone.matches && deck.dataset.snap === "peek") snap("half");
    // without streets a close zoom is empty, so stay where cities give some context
    const z = root.classList.contains("is-offline") ? Math.max(map.getZoom(), 8) : Math.max(map.getZoom(), zoom);
    if (!stay || phone.matches) goTo([p.latitude, p.longitude], stay ? map.getZoom() : z);
    $("detail-title").focus({ preventScroll: true });
  }
  function close() {
    if (moving) stopMoving();
    selected = null;
    confirming = false;
    showView("home");
    drawSigns();
    drawList();
  }

  detail.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    const p = byId.get(selected);
    if (!act || !p) return;
    if (act === "close") close();
    if (act === "copy") {
      const coords = `${fix6(p.latitude)}, ${fix6(p.longitude)}`;
      copyText(coords).then(() => toast(`Copied ${coords}`), () => toast("Select the coordinates and copy them with Ctrl+C."));
    }
    if (act === "move") startMoving(p);
    if (act === "save-move") saveMove();
    if (act === "cancel-move") { stopMoving(); drawDetail(p); }
    if (act === "remove") askRemove(p);
    if (act === "remove-yes") removePoint(p);
    if (act === "remove-no") { confirming = false; drawDetail(p); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
    if (moving) { stopMoving(); drawDetail(byId.get(selected)); } else if (view === "place") { closeDraft(); showView("home"); } else if (view !== "home") close();
  });

  // ================================================================ 6 nearest charger
  const finder = VIEWS.find;
  let meMarker = null;
  let route = null;
  let hits = [];
  const NEAR = 100; // km; a charger further away is not "near you"
  const away = (hit) => km(me, [hit.latitude, hit.longitude]);
  let usedPlug = "";
  let plug = data.connector; // the plug of the driver's car, or the one a visitor picks

  function setMe(position, searching) {
    me = position;
    if (meMarker) map.removeLayer(meMarker);
    meMarker = L.marker(me, {
      interactive: false, keyboard: false, zIndexOffset: 900,
      icon: L.divIcon({ className: `me-pin${searching ? " searching" : ""}`, html: "<b></b><b></b><b></b><i></i>", iconSize: [24, 24] }),
    }).addTo(map);
  }
  function clearRoute() {
    if (route) map.removeLayer(route);
    route = null;
  }
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

  function findNearest() {
    if (moving) stopMoving();
    selected = null;
    drawSigns();
    finder.innerHTML = '<p class="find-wait"><span class="lamp"></span>Finding your location…</p>';
    showView("find");
    if (phone.matches) snap("half");
    if (!navigator.geolocation) { askArea(); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => searchFrom([coords.latitude, coords.longitude]),
      () => { if (view === "find") askArea(); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }

  /** Cities with stations outside Riyadh, at the position of their first station. */
  function otherCities() {
    const found = new Map(points.filter((p) => km([24.7136, 46.6753], [p.latitude, p.longitude]) > 60)
      .map((p) => [p.district, `${p.latitude},${p.longitude}`]));
    return found.size ? `<optgroup label="Other cities">${[...found].sort(([a], [b]) => a.localeCompare(b))
      .map(([name, at]) => `<option value="${at}">${esc(name)}</option>`).join("")}</optgroup>` : "";
  }

  /** No location: the driver picks an area, or uses the middle of the map. */
  function askArea() {
    finder.innerHTML = `<button type="button" class="panel-back" data-find="close">${svg("back", 18)}All stations</button>` +
      '<div class="find-off"><h2 tabindex="-1">Where are you?</h2><p class="muted">Your browser did not share your location. Allow it and try again, or choose an area.</p>' +
      `<div class="field"><label for="area">Area</label><select id="area"><optgroup label="Riyadh">${$("areas").innerHTML}</optgroup>${otherCities()}</select></div>` +
      '<div class="actions"><button type="button" class="btn" data-find="area">Search from here</button>' +
      '<button type="button" class="btn outline" data-find="center">Use the middle of the map</button>' +
      '<button type="button" class="btn ghost" data-find="again">Try my location again</button></div></div>';
    finder.querySelector("h2").focus({ preventScroll: true });
  }

  async function searchFrom(position) {
    finder.innerHTML = '<p class="find-wait"><span class="lamp"></span>Looking for a free charger…</p>';
    clearRoute();
    setMe(position, true);
    goTo(position, root.classList.contains("is-offline") ? 8 : 13);
    // the position goes to the server only for this answer and is not saved there
    const [answer] = await Promise.all([
      send(data.nearestUrl, { latitude: position[0], longitude: position[1], connector: plug }).catch(() => ({ error: "The website did not answer. Check your connection and try again." })),
      wait(calm ? 0 : 1100),
    ]);
    if (view !== "find") return;
    setMe(position, false);
    hits = answer.stations ?? [];
    usedPlug = answer.connector ?? "";
    if (!hits.length) showNothing(answer.error);
    else if (away(hits[0]) > NEAR) showFar();
    else showHit(0);
  }

  const plugPicker = () => (data.connector ? "" : `<div class="field"><label for="plug">Plug of your car</label><select id="plug">${
    ["", "Type 2", "CCS2", "CHAdeMO", "GB/T"].map((c) => `<option value="${c}"${c === plug ? " selected" : ""}>${c || "Any plug"}</option>`).join("")}</select></div>`);

  function showNothing(message) {
    finder.innerHTML = `<button type="button" class="panel-back" data-find="close">${svg("back", 18)}All stations</button>` +
      `<div class="find-off"><h2 tabindex="-1">Nothing free right now</h2><p class="muted">${esc(message)}</p>${plugPicker()}` +
      '<div class="actions"><button type="button" class="btn" data-find="retry">Search again</button></div></div>';
    finder.querySelector("h2").focus({ preventScroll: true });
  }

  const hitItem = (h, i) => `<li><button type="button" class="point-item" data-hit="${i}"><span class="sign available">${h.available_count}</span><span class="pi-name">${esc(h.name)}</span>` +
    `<span class="pi-far">${far(away(h)).join(" ")}</span><span class="pi-sub"><span>${esc(h.charger.connector_type)}, ${Number(h.charger.power_kw).toFixed(0)} kW</span><span>${sar(h.charger.price_per_kwh)}</span></span></button></li>`;

  /** Free chargers exist, but none is close enough to be called near. */
  function showFar() {
    finder.innerHTML = `<button type="button" class="panel-back" data-find="close">${svg("back", 18)}All stations</button>` +
      `<div class="find-off"><h2 tabindex="-1">No free charger near you</h2><p class="muted">There is none within ${NEAR} km${usedPlug ? ` with ${esc(usedPlug)}` : ""}. These are the closest ones.</p></div>` +
      `<ul class="point-list">${hits.map(hitItem).join("")}</ul>${plugPicker()}`;
    finder.querySelector("h2").focus({ preventScroll: true });
  }

  /** Shows one answer: a painted line on the map and the bay to take. */
  function showHit(index) {
    const hit = hits[index];
    const there = [hit.latitude, hit.longitude];
    const [distance, unit] = far(km(me, there));
    const c = hit.charger;
    selected = hit.id;
    drawSigns();
    clearRoute();
    route = L.layerGroup([
      L.polyline([me, there], { color: "#000", weight: 11, opacity: .85, interactive: false }),
      L.polyline([me, there], { color: "#16D769", weight: 5, lineCap: "butt", className: "route", interactive: false }),
      // on a phone the distance is right below the map already
      ...(phone.matches ? [] : [L.marker([(me[0] + there[0]) / 2, (me[1] + there[1]) / 2], {
        interactive: false, keyboard: false, icon: L.divIcon({ className: "route-label", html: `<span>${distance} ${unit}</span>`, iconSize: [0, 0] }),
      })]),
    ]).addTo(map);
    const others = hits.map((h, i) => [h, i]).filter(([h, i]) => i !== index && away(h) < Math.max(NEAR, away(hit) * 1.5));
    finder.innerHTML = `<button type="button" class="panel-back" data-find="close">${svg("back", 18)}All stations</button>` +
      `<div class="hit"><p class="hit-km"><strong>${distance}</strong>${unit} away</p>` +
      `<h2 tabindex="-1">${esc(hit.name)}</h2><p>${esc(where(hit))}</p>` +
      `<p class="hit-bay"><strong>${esc(c.code)}</strong><span>${esc(c.connector_type)}, ${Number(c.power_kw).toFixed(0)} kW, ${sar(c.price_per_kwh)} per kWh<br>` +
      `${hit.available_count} ${usedPlug ? `${esc(usedPlug)} ` : ""}${hit.available_count === 1 ? "bay" : "bays"} free${hit.review_count ? `, rated ${hit.rating.toFixed(1)}` : ""}</span></p>` +
      `<div class="actions"><a class="btn dark large" href="${data.reserveUrl}?charger_id=${c.id}">Reserve bay ${esc(c.code)}</a>` +
      `<a class="btn" href="${esc(hit.navigate_url)}" target="_blank" rel="noopener">${svg("navigation")}<span>Directions<span class="long"> in Google Maps</span></span></a></div></div>` +
      (others.length ? `<h3>${index ? "Other free stations" : "Next closest"}</h3><ul class="point-list">${others.map(([h, i]) => hitItem(h, i)).join("")}</ul>` : "") +
      plugPicker() + '<p class="map-note">Distances are in a straight line. Google Maps shows the way by road.</p>';
    document.querySelector(".deck-body").scrollTop = 0;
    show(L.latLngBounds([me, there]), 17);
    finder.querySelector("h2").focus({ preventScroll: true });
  }

  /** The bay we suggested was taken by somebody else in the meantime: search again. */
  function checkHit() {
    if (view !== "find" || !route) return;
    const hit = hits.find((h) => h.id === selected);
    const now = byId.get(hit?.id)?.chargers.find((c) => c.id === hit.charger.id);
    if (!now || now.status === "Available") return;
    toast(`Bay ${hit.charger.code} was just taken. Looking for the next one.`);
    searchFrom(me);
  }

  finder?.addEventListener("click", (e) => {
    const other = e.target.closest("[data-hit]");
    if (other) showHit(Number(other.dataset.hit));
    const act = e.target.closest("[data-find]")?.dataset.find;
    if (act === "close") close();
    if (act === "again") findNearest();
    if (act === "retry") searchFrom(me);
    if (act === "area") searchFrom($("area").value.split(",").map(Number));
    if (act === "center") searchFrom([map.getCenter().lat, wrapLng(map.getCenter().lng)]);
  });
  finder?.addEventListener("change", (e) => {
    if (e.target.id !== "plug") return;
    plug = e.target.value;
    searchFrom(me);
  });
  $("nearest")?.addEventListener("click", findNearest);
  if (!isAdmin) {
    document.querySelector(".rail [data-find]")?.addEventListener("click", (e) => { e.preventDefault(); findNearest(); });
  }

  // ================================================================ 7 filters and search
  for (const chip of document.querySelectorAll(".chip[data-filter]")) {
    chip.addEventListener("click", () => {
      const on = !filters.has(chip.dataset.filter);
      if (on) filters.add(chip.dataset.filter);
      else filters.delete(chip.dataset.filter);
      chip.setAttribute("aria-pressed", on);
      drawSigns();
      drawList();
    });
  }

  function readCoords(text) {
    const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
    if (!m || Math.abs(m[1]) > 90 || Math.abs(m[2]) > 180) return null;
    return [Number(m[1]), Number(m[2])];
  }
  $("map-search").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("place-q").value.trim();
    if (!text) return;
    const hit = points.find((p) => `${p.name} ${p.district}`.toLowerCase().includes(text.toLowerCase()));
    if (hit) { open(hit.id); return; }
    const coords = readCoords(text);
    if (coords) {
      goTo(coords, Math.max(map.getZoom(), 15));
      if (isAdmin) openDraft(L.latLng(...coords));
      return;
    }
    try {
      const [place] = await (await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=" +
        encodeURIComponent(text), { headers: { Accept: "application/json" } })).json();
      if (!place) { toast(`No place found for "${text}".`); return; }
      const [south, north, west, east] = place.boundingbox.map(Number);
      show([[south, west], [north, east]], 15);
    } catch {
      toast("Place search needs the internet. You can type coordinates, for example 24.7136, 46.6753.");
    }
  });

  // ================================================================ 8 sheet on phones
  const deck = $("deck");
  const grip = $("grip");
  const SNAPS = ["peek", "half", "full"];
  function snap(name) {
    deck.dataset.snap = name;
    deck.style.removeProperty("--pull");
  }
  let drag = null;
  grip.addEventListener("pointerdown", (e) => {
    drag = { y: e.clientY, from: deck.getBoundingClientRect().top - root.getBoundingClientRect().bottom + deck.offsetHeight, moved: false };
    grip.setPointerCapture(e.pointerId);
    deck.classList.add("dragging");
  });
  grip.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const pull = Math.min(deck.offsetHeight - 120, Math.max(0, drag.from + e.clientY - drag.y));
    if (Math.abs(e.clientY - drag.y) > 5) drag.moved = true;
    if (drag.moved) deck.style.setProperty("--pull", `${pull}px`);
    drag.pull = pull;
  });
  for (const type of ["pointerup", "pointercancel"]) {
    grip.addEventListener(type, () => {
      deck.classList.remove("dragging");
      if (drag?.moved) {
        const part = drag.pull / deck.offsetHeight;
        snap(part < .22 ? "full" : part < .62 ? "half" : "peek");
      }
      drag = drag?.moved ? { done: true } : null;
    });
  }
  grip.addEventListener("click", () => { // without dragging: the next size
    if (drag?.done) { drag = null; return; }
    snap(SNAPS[(SNAPS.indexOf(deck.dataset.snap) + 1) % SNAPS.length]);
  });

  // ================================================================ 9 administrator
  const form = VIEWS.place;
  let draft = null;
  const field = (name) => form.elements.namedItem(name);
  const draftIcon = () => L.divIcon({ className: "cs-pin draft", html: `<span class="sign">${svg("plus", 22)}</span><span class="kind">New</span>`, iconSize: [42, 70], iconAnchor: [21, 53] });

  function setCoords(position) {
    field("latitude").value = fix6(position.lat);
    field("longitude").value = fix6(wrapLng(position.lng));
  }
  function formError(message, name) {
    const box = $("pf-error");
    form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    box.textContent = message ?? "";
    box.hidden = !message;
    const input = name && field(name);
    // the message is right below the field it is about
    const spot = input?.focus ? input.closest(".field") : null;
    if (spot) spot.after(box);
    else form.querySelector(".actions").before(box);
    if (input?.focus) {
      input.setAttribute("aria-invalid", "true");
      input.focus();
    }
  }
  const kind = () => form.querySelector("input[name=kind]:checked").value;
  function syncKind() {
    for (const group of form.querySelectorAll(".charger-group")) group.hidden = !kind().includes(group.dataset.group);
  }
  /** Fills in the city and street of the new point when OpenStreetMap knows them. */
  async function lookUpAddress(position) {
    try {
      const { address: a } = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=en&lat=${position.lat}&lon=${position.lng}`,
        { headers: { Accept: "application/json" } })).json();
      if (!a || !draft) return;
      const area = a.city || a.town || a.village || a.municipality || a.county || a.state || "";
      field("district").value ||= area;
      field("address").value ||= [a.road, a.suburb || a.neighbourhood, area, a.country].filter(Boolean).join(", ");
    } catch { /* offline: the administrator types them */ }
  }
  function openDraft(position) {
    if (moving) stopMoving();
    selected = null;
    if (draft) {
      draft.setLatLng(position);
    } else {
      draft = L.marker(position, { icon: draftIcon(), draggable: true, title: "New station, drag to adjust", zIndexOffset: 1000 }).addTo(map);
      draft.on("drag", () => setCoords(draft.getLatLng()));
      draft.on("dragend", () => lookUpAddress(draft.getLatLng()));
    }
    form.reset();
    syncKind();
    formError();
    setCoords(position);
    showView("place");
    drawSigns();
    if (phone.matches) snap("half");
    field("name").focus({ preventScroll: true });
    lookUpAddress(position);
  }
  function closeDraft() {
    if (draft) map.removeLayer(draft);
    draft = null;
  }

  if (isAdmin) {
    map.on("click", (e) => { if (!moving) openDraft(e.latlng); });
    form.addEventListener("change", (e) => {
      if (e.target.name === "kind") syncKind();
      if (e.target.name === "latitude" || e.target.name === "longitude") {
        const coords = readCoords(`${field("latitude").value}, ${field("longitude").value}`);
        if (draft && coords) {
          draft.setLatLng(coords);
          goTo(coords, map.getZoom());
        }
      }
    });
    form.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => { closeDraft(); showView("home"); }));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      if (!kind().includes("AC")) values.ac_count = "0";
      if (!kind().includes("DC")) values.dc_count = "0";
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      const answer = await send(data.placeUrl, values).catch(() => ({ error: "The website did not answer. Please try again." }));
      button.disabled = false;
      button.classList.remove("busy");
      if (answer.status !== 201) { formError(answer.error || "The station could not be placed.", answer.field); return; }
      closeDraft();
      toast(answer.message);
      await load();
      open(answer.point.id, { stay: true });
    });
  }

  function startMoving(p) {
    moving = { id: p.id };
    drawSigns();
    moving.marker = L.marker([p.latitude, p.longitude], { icon: signIcon(p, true), draggable: true, zIndexOffset: 1000, title: "Drag to the new position" }).addTo(map);
    moving.marker.on("drag", () => {
      const at = moving.marker.getLatLng();
      $("mv-coords").textContent = `${fix6(at.lat)}, ${fix6(at.lng)}`;
    });
    detail.innerHTML = `<h2 tabindex="-1" id="detail-title">Move ${esc(p.name)}</h2><p class="pd-sub">Drag the sign on the map to the exact spot, then save.</p>` +
      `<div class="coords"><span>${svg("pin", 16)}<code id="mv-coords">${fix6(p.latitude)}, ${fix6(p.longitude)}</code></span></div>` +
      `<div class="actions"><button type="button" class="btn" data-act="save-move">${svg("check")}Save new position</button>` +
      '<button type="button" class="btn outline" data-act="cancel-move">Cancel</button></div>';
    $("detail-title").focus({ preventScroll: true });
  }
  function stopMoving() {
    map.removeLayer(moving.marker);
    moving = null;
    drawSigns();
  }
  async function saveMove() {
    const { id, marker } = moving;
    const at = marker.getLatLng();
    const answer = await send(withId(data.moveUrl, id), { latitude: fix6(at.lat), longitude: fix6(wrapLng(at.lng)) });
    if (answer.status !== 200) { toast(answer.error || "The station could not be moved.", "err"); return; }
    stopMoving();
    toast(`Moved to ${answer.coords.replace(",", ", ")}`);
    await load();
    open(id, { stay: true });
  }
  function askRemove(p) {
    confirming = true;
    detail.insertAdjacentHTML("beforeend", `<div class="confirm-box" role="alertdialog" aria-label="Confirm removal"><p><strong>Remove ${esc(p.name)} from the map?</strong> ` +
      "Drivers will no longer see it. Stations with booking history are archived, so reports stay correct.</p>" +
      `<div class="actions"><button type="button" class="btn danger-solid small" data-act="remove-yes">Remove station</button>` +
      '<button type="button" class="btn outline small" data-act="remove-no">Keep it</button></div></div>');
    const keep = detail.querySelector("[data-act=remove-no]");
    keep.focus();
    keep.scrollIntoView({ block: "nearest" });
  }
  async function removePoint(p) {
    const answer = await send(withId(data.deleteUrl, p.id));
    confirming = false;
    if (answer.status !== 200) { toast(answer.error || "The station could not be removed.", "err"); drawDetail(p); return; }
    close();
    toast(answer.message);
    load();
  }

  // ================================================================ 10 start and live refresh
  let loading = false;
  let first = true;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch(data.pointsUrl, { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(response.status);
      ({ points } = await response.json());
      byId = new Map(points.map((p) => [p.id, p]));
      drawSigns();
      drawList();
      drawCities();
      if (view === "detail" && !moving && !confirming && !detail.contains(document.activeElement?.closest("a, button"))) {
        if (byId.has(selected)) drawDetail(byId.get(selected));
        else close();
      }
      checkHit();
      $("updated").textContent = `Live. Last update ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;
    } catch {
      $("updated").textContent = "Could not load the stations. Trying again.";
    }
    loading = false;
  }
  load().then(() => {
    if (!first) return;
    first = false;
    if (data.find) { showAll(); findNearest(); } else if (byId.has(Number(data.focus))) open(Number(data.focus));
    else showAll();
  });
  setInterval(() => { if (!document.hidden && !moving && view !== "place") load(); }, isAdmin ? 20000 : 10000);
})();
