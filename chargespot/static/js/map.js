/* ChargeSpot world map (driver + admin).
   Leaflet with a built-in offline world map underneath the online street / satellite tiles.
   Driver: pick a point -> Navigate opens Google Maps directions to its exact coordinates.
   Admin:  click the map -> place a new AC/DC charging point; pick a pin -> move, edit or remove it. */
(function () {
  "use strict";
  var root = document.querySelector(".map-app");
  if (!root || !window.L) return;

  var isAdmin = root.dataset.role === "admin";
  var body = document.body;
  var csrf = body.dataset.csrf || "";
  var desktop = body.dataset.desktop === "1";
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var STATIC = (document.querySelector('script[src*="js/map.js"]').getAttribute("src") || "").replace(/js\/map\.js.*$/, "");

  // ------------------------------------------------------------------ small helpers
  var ICON = {
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
    navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    move: '<polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="22"/>',
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>'
  };
  function svg(name, size) {
    size = size || 18;
    return '<svg class="icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + "</svg>";
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function urlWithId(tpl, id) { return tpl.replace(/\/0(\/|$)/, "/" + id + "$1"); }
  function fix6(n) { return Number(n).toFixed(6); }
  function money(n) { return n == null ? "—" : "SAR " + Number(n).toFixed(2); }
  function km(a, b) {
    var R = 6371, toR = Math.PI / 180;
    var dLat = (b[0] - a[0]) * toR, dLng = (b[1] - a[1]) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function fmtKm(d) { return d < 1 ? Math.round(d * 1000) + " m" : d < 100 ? d.toFixed(1) + " km" : Math.round(d).toLocaleString() + " km"; }
  function statusText(p) {
    if (p.status === "available") return p.available_count + " of " + p.charger_count + " free";
    if (p.status === "busy") return "All chargers busy";
    return p.charger_count ? "Out of service" : "No chargers yet";
  }
  function statusGlyph(st) { return st === "available" ? "zap" : st === "busy" ? "clock" : "ban"; }
  function kindLabel(p) { return p.kind === "AC+DC" ? "AC·DC" : p.kind === "none" ? "—" : p.kind; }
  function kindTags(p) {
    return (p.current_types || []).map(function (k) { return '<span class="lg-tag">' + k + "</span>"; }).join("");
  }
  function api(url, data) {
    return fetch(url, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, "Accept": "application/json" },
      body: JSON.stringify(data || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; });
    });
  }

  var toastEl = document.getElementById("map-toast"), toastTimer;
  function toast(msg, kind) {
    toastEl.textContent = msg;
    toastEl.className = "map-toast show " + (kind || "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = "map-toast"; }, 4200);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      try { document.execCommand("copy") ? resolve() : reject(); } catch (e) { reject(e); }
      document.body.removeChild(t);
    });
  }

  // Desktop app: Google Maps opens in the person's default browser (where they are signed in to Google).
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[data-external]");
    if (!a || !desktop) return;
    e.preventDefault();
    fetch("/api/desktop/open", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: a.href })
    }).then(function (r) {
      if (!r.ok) throw new Error("open failed");
      toast("Opening Google Maps in your web browser…");
    }).catch(function () { window.open(a.href, "_blank", "noopener"); });
  });

  // ------------------------------------------------------------------ map and layers
  var map = L.map("map", { zoomControl: false, minZoom: 2, maxZoom: 19, worldCopyJump: true, attributionControl: true });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.control.zoom({ position: "topright" }).addTo(map);
  window.ChargeSpotMap = map;   // used by the screenshot / UI test scripts
  map.setView([24.7136, 46.6753], 5);

  // Offline world map: country shapes (Natural Earth via world-atlas) + major cities (GeoNames).
  // It sits below the tile pane, so online tiles cover it and it shows through when tiles cannot load.
  map.createPane("offline"); map.getPane("offline").style.zIndex = 150;
  map.createPane("cities"); map.getPane("cities").style.zIndex = 160; map.getPane("cities").style.pointerEvents = "none";
  var landRenderer = L.canvas({ pane: "offline", padding: 0.5 });
  fetch(STATIC + "data/countries-50m.json").then(function (r) { return r.json(); }).then(function (topo) {
    var geo = topojson.feature(topo, topo.objects.countries);
    L.geoJSON(geo, {
      pane: "offline", renderer: landRenderer, interactive: false,
      style: { color: "#9FB4BC", weight: 0.8, fillColor: "#F7F5EE", fillOpacity: 1 }
    }).addTo(map);
  }).catch(function () { /* offline layer is optional */ });

  var cities = [], cityLayer = L.layerGroup().addTo(map);
  function drawCities() {
    cityLayer.clearLayers();
    if (!cities.length || offlineHidden()) return;
    var z = map.getZoom(), b = map.getBounds().pad(0.05), placed = [], n = 0;
    // charging-point pins win over city labels
    points.forEach(function (p) {
      if (b.contains([p.latitude, p.longitude])) {
        var q = map.latLngToContainerPoint([p.latitude, p.longitude]);
        placed.push([q.x - 22, q.y - 42, q.x + 22, q.y + 16]);
      }
    });
    for (var i = 0; i < cities.length && n < 160; i++) {
      var c = cities[i];
      if (c[4] > z || !b.contains([c[2], c[3]])) continue;
      var pt = map.latLngToContainerPoint([c[2], c[3]]);
      var box = [pt.x - 6, pt.y - 9, pt.x + 14 + c[0].length * 6.4, pt.y + 9];
      var clash = placed.some(function (r) { return box[0] < r[2] && box[2] > r[0] && box[1] < r[3] && box[3] > r[1]; });
      if (clash) continue;
      placed.push(box);
      n++;
      L.marker([c[2], c[3]], {
        pane: "cities", interactive: false, keyboard: false,
        icon: L.divIcon({ className: "city-label", html: '<i></i><span>' + esc(c[0]) + "</span>", iconSize: [8, 8], iconAnchor: [4, 4] })
      }).addTo(cityLayer);
    }
  }
  fetch(STATIC + "data/cities.json").then(function (r) { return r.json(); }).then(function (d) { cities = d; drawCities(); }).catch(function () {});

  var OSM = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  var streets = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
    subdomains: "abcd", maxZoom: 19, attribution: OSM + ' &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>'
  });
  var satellite = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics"
  });
  var offlineOnly = L.layerGroup();
  var baseLayers = { "Street map": streets, "Satellite": satellite, "Offline map": offlineOnly };
  streets.addTo(map);
  L.control.layers(baseLayers, null, { position: "topright" }).addTo(map);
  L.control.scale({ position: "bottomright", imperial: false }).addTo(map);

  var banner = document.getElementById("offline-banner");
  var tileStats = { ok: 0, err: 0 };
  function offlineHidden() { return map.hasLayer(satellite) || (map.hasLayer(streets) && tileStats.ok > 0); }
  [streets, satellite].forEach(function (layer) {
    layer.on("tileload", function () { tileStats.ok++; banner.hidden = true; root.classList.remove("is-offline"); });
    layer.on("tileerror", function () {
      tileStats.err++;
      if (tileStats.ok === 0 && tileStats.err >= 3) { banner.hidden = false; root.classList.add("is-offline"); drawCities(); }
    });
  });
  map.on("baselayerchange", function () { tileStats = { ok: 0, err: 0 }; banner.hidden = true; drawCities(); });

  // ------------------------------------------------------------------ points
  var cluster = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 46, spiderfyOnMaxZoom: true,
    iconCreateFunction: function (c) {
      var n = c.getChildCount();
      return L.divIcon({ html: "<span>" + n + "</span>", className: "cs-cluster", iconSize: [42, 42] });
    }
  });
  map.addLayer(cluster);

  var points = [], byId = {}, markers = {};
  var filters = { kind: "all", free: false };
  var selectedId = null, me = null, meMarker = null, busy = false, firstLoad = true;

  function pinIcon(p, selected) {
    return L.divIcon({
      className: "cs-pin " + p.status + (selected ? " selected" : ""),
      html: '<span class="pin-body">' + svg(statusGlyph(p.status), 16) + '</span><span class="pin-tag">' + kindLabel(p) + "</span>",
      iconSize: [40, 54], iconAnchor: [20, 40]
    });
  }
  function matches(p) {
    if (filters.kind !== "all" && (p.current_types || []).indexOf(filters.kind) < 0) return false;
    if (filters.free && p.status !== "available") return false;
    return true;
  }
  function syncMarkers() {
    var seen = {};
    points.forEach(function (p) {
      seen[p.id] = true;
      var m = markers[p.id];
      var title = p.name + " – " + (p.kind === "none" ? "no chargers" : p.kind) + ", " + statusText(p);
      if (!m) {
        m = markers[p.id] = L.marker([p.latitude, p.longitude], { icon: pinIcon(p, p.id === selectedId), title: title, alt: title, riseOnHover: true });
        m.on("click", function () { select(p.id, { fromMap: true }); });
      } else if (!(moving && moving.id === p.id)) {
        m.setLatLng([p.latitude, p.longitude]);
        m.setIcon(pinIcon(p, p.id === selectedId));
        m.options.title = title;
      }
      var show = matches(p) && !(moving && moving.id === p.id);
      if (show && !cluster.hasLayer(m)) cluster.addLayer(m);
      if (!show && cluster.hasLayer(m)) cluster.removeLayer(m);
    });
    Object.keys(markers).forEach(function (id) {
      if (!seen[id]) { cluster.removeLayer(markers[id]); delete markers[id]; }
    });
  }

  function load() {
    if (busy) return Promise.resolve();
    busy = true;
    return fetch(root.dataset.pointsUrl, { credentials: "same-origin", headers: { "Accept": "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        points = data.points || [];
        byId = {};
        points.forEach(function (p) { byId[p.id] = p; });
        syncMarkers();
        drawCities();
        if (selectedId && !byId[selectedId]) closeDetail();
        else if (selectedId && !moving && !confirmingRemove) renderDetail(byId[selectedId]);
        renderList();
        document.getElementById("updated").textContent = points.length + " charging points on the map · updated " +
          new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        if (firstLoad) {
          firstLoad = false;
          var focus = parseInt(root.dataset.focus || "", 10);
          if (focus && byId[focus]) select(focus, { zoom: 15 });
          else fitAll();
        }
      })
      .catch(function () { document.getElementById("updated").textContent = "Could not load the charging points. Retrying…"; })
      .then(function () { busy = false; });
  }
  function fitAll() {
    var visible = points.filter(matches);
    if (!visible.length) return;
    var b = L.latLngBounds(visible.map(function (p) { return [p.latitude, p.longitude]; }));
    map.fitBounds(b.pad(0.15), { maxZoom: 12, animate: !reduceMotion });
  }

  // ------------------------------------------------------------------ list of points in view
  var listEl = document.getElementById("point-list");
  function renderList() {
    var bounds = map.getBounds(), origin = me || [map.getCenter().lat, map.getCenter().lng];
    var inView = points.filter(function (p) { return matches(p) && bounds.contains([p.latitude, p.longitude]); });
    inView.forEach(function (p) { p._d = km(origin, [p.latitude, p.longitude]); });
    inView.sort(function (a, b) { return a._d - b._d; });
    document.getElementById("list-count").textContent = inView.length + " of " + points.filter(matches).length;
    if (!inView.length) {
      listEl.innerHTML = '<li class="empty-li">No charging points in this part of the map.' +
        (points.filter(matches).length ? ' <button type="button" class="link-btn" id="show-all">Show all points</button>' : "") + "</li>";
      var sa = document.getElementById("show-all");
      if (sa) sa.addEventListener("click", fitAll);
      return;
    }
    listEl.innerHTML = inView.slice(0, 60).map(function (p) {
      return '<li><button type="button" class="point-item' + (p.id === selectedId ? " on" : "") + '" data-id="' + p.id + '">' +
        '<span class="pi-pin ' + p.status + '">' + svg(statusGlyph(p.status), 14) + "</span>" +
        '<span class="pi-main"><span class="pi-name">' + esc(p.name) + '</span><span class="pi-sub">' + esc(p.district) +
        (me ? " · " + fmtKm(p._d) : "") + "</span>" +
        '<span class="pi-meta">' + kindTags(p) + '<span class="pi-status ' + p.status + '">' + statusText(p) + "</span>" +
        (p.min_price != null ? '<span class="pi-price">from ' + money(p.min_price) + "</span>" : "") + "</span></span></button></li>";
    }).join("");
  }
  listEl.addEventListener("click", function (e) {
    var b = e.target.closest(".point-item");
    if (b) select(parseInt(b.dataset.id, 10), { focusDetail: true });
  });
  map.on("moveend", function () { renderList(); drawCities(); });

  // ------------------------------------------------------------------ selected point panel
  var detail = document.getElementById("detail");
  var moving = null, confirmingRemove = false;

  function chargerRows(p) {
    if (!p.chargers.length) return '<p class="small muted">No chargers at this point yet.</p>';
    return '<table class="mini"><thead><tr><th>Charger</th><th>Type</th><th class="num">Power</th><th class="num">Price</th><th>Status</th></tr></thead><tbody>' +
      p.chargers.map(function (c) {
        var cls = c.status.toLowerCase().replace(/ /g, "-");
        return "<tr><td><strong>" + esc(c.code) + '</strong></td><td><span class="lg-tag">' + c.current_type + "</span> " + esc(c.connector_type) +
          '</td><td class="num">' + Number(c.power_kw).toFixed(0) + ' kW</td><td class="num">' + Number(c.price_per_kwh).toFixed(2) +
          '</td><td><span class="badge ' + cls + '">' + esc(c.status) + (c.flagged ? " · flagged" : "") + "</span></td></tr>";
      }).join("") + "</tbody></table>";
  }

  function renderDetail(p) {
    if (!p) return;
    var nav = '<a class="btn green" href="' + esc(p.navigate_url) + '" target="_blank" rel="noopener" data-external>' + svg("navigation") + "Navigate with Google Maps</a>";
    var actions;
    if (isAdmin) {
      actions = '<div class="actions">' +
        '<button type="button" class="btn small" data-act="move">' + svg("move", 16) + "Move point</button>" +
        '<a class="btn small outline" href="' + urlWithId(root.dataset.stationUrl, p.id) + '">' + svg("pencil", 16) + "Edit chargers</a>" +
        "</div>" +
        '<div class="pd-foot"><a class="small" href="' + esc(p.pin_url) + '" target="_blank" rel="noopener" data-external>Check this spot in Google Maps</a>' +
        '<button type="button" class="btn small danger" data-act="remove">' + svg("trash", 16) + "Remove</button></div>";
    } else {
      var signedIn = root.dataset.signedIn === "1";
      var stationUrl = urlWithId(root.dataset.stationUrl, p.id);
      var reserve = p.status === "available" || p.status === "busy"
        ? (signedIn
          ? '<a class="btn outline" href="' + stationUrl + '">' + svg("calendar") + "Reserve a charger</a>"
          : '<a class="btn outline" href="' + root.dataset.loginUrl + "?next=" + encodeURIComponent(stationUrl) + '">' + svg("login") + "Sign in to reserve</a>")
        : "";
      var compat = "";
      var conn = root.dataset.connector;
      if (conn && p.connectors && p.connectors.length && p.connectors.indexOf(conn) < 0) {
        compat = '<p class="notice warn small">Your vehicle uses ' + esc(conn) + ". This point has " + esc(p.connectors.join(", ")) + ".</p>";
      }
      actions = '<div class="actions stack">' + nav + reserve + "</div>" + compat;
    }
    detail.innerHTML =
      '<div class="panel-head"><h2 tabindex="-1" id="detail-title">' + esc(p.name) + "</h2>" +
      '<button type="button" class="icon-btn" data-act="close" aria-label="Close details">' + svg("x", 20) + "</button></div>" +
      '<p class="pd-status ' + p.status + '">' + svg(statusGlyph(p.status), 16) + statusText(p) + " " + kindTags(p) + "</p>" +
      '<p class="small muted">' + esc(p.address) + " · " + esc(p.district) + "</p>" +
      '<div class="coords"><span>' + svg("pin", 16) + '<code id="pd-coords">' + fix6(p.latitude) + ", " + fix6(p.longitude) + "</code></span>" +
      '<button type="button" class="btn small outline" data-act="copy">' + svg("copy", 16) + "Copy</button></div>" +
      (isAdmin ? "" : actions) + chargerRows(p) + (isAdmin ? actions : "");
    detail.hidden = false;
  }

  function select(id, opts) {
    opts = opts || {};
    var p = byId[id];
    if (!p) return;
    if (moving) cancelMove();
    if (isAdmin) closePlaceForm();
    confirmingRemove = false;
    var prev = selectedId;
    selectedId = id;
    if (prev && byId[prev] && markers[prev]) markers[prev].setIcon(pinIcon(byId[prev], false));
    renderDetail(p);
    renderList();
    var m = markers[id];
    if (m) {
      m.setIcon(pinIcon(p, true));
      var ll = L.latLng(p.latitude, p.longitude);
      if (!opts.fromMap) {
        // offline map has no streets, so stay at a zoom where cities give context
        var z = root.classList.contains("is-offline") ? Math.max(map.getZoom(), 8) : Math.max(map.getZoom(), opts.zoom || 14);
        var reveal = function () { if (cluster.hasLayer(m)) cluster.zoomToShowLayer(m, function () {}); };
        if (reduceMotion) { map.setView(ll, z); reveal(); }
        else { map.once("moveend", reveal); map.flyTo(ll, z, { duration: 0.6 }); }
      }
    }
    if (opts.focusDetail || opts.fromMap) {
      var h = document.getElementById("detail-title");
      if (h) h.focus({ preventScroll: false });
    }
  }
  function closeDetail() {
    if (moving) cancelMove();
    var prev = selectedId;
    selectedId = null;
    confirmingRemove = false;
    detail.hidden = true;
    detail.innerHTML = "";
    if (prev && byId[prev] && markers[prev]) markers[prev].setIcon(pinIcon(byId[prev], false));
    renderList();
  }

  detail.addEventListener("click", function (e) {
    var b = e.target.closest("[data-act]");
    if (!b) return;
    var p = byId[selectedId];
    var act = b.dataset.act;
    if (act === "close") closeDetail();
    if (act === "copy" && p) {
      copyText(fix6(p.latitude) + ", " + fix6(p.longitude))
        .then(function () { toast("Coordinates copied: " + fix6(p.latitude) + ", " + fix6(p.longitude), "ok"); })
        .catch(function () { toast("Select the coordinates and copy them with Ctrl+C."); });
    }
    if (act === "move" && p) startMove(p);
    if (act === "save-move") saveMove();
    if (act === "cancel-move") { cancelMove(); renderDetail(byId[selectedId]); }
    if (act === "remove" && p) askRemove(p);
    if (act === "remove-yes" && p) removePoint(p);
    if (act === "remove-no") { confirmingRemove = false; renderDetail(p); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (isAdmin && !placeForm.hidden) closePlaceForm();
    else if (moving) { cancelMove(); renderDetail(byId[selectedId]); }
    else if (selectedId) closeDetail();
  });

  // ------------------------------------------------------------------ filters, search, my location
  document.querySelectorAll(".seg-group:not(.radio) .seg").forEach(function (b) {
    b.addEventListener("click", function () {
      filters.kind = b.dataset.kind;
      document.querySelectorAll(".seg-group:not(.radio) .seg").forEach(function (o) { o.setAttribute("aria-pressed", o === b ? "true" : "false"); });
      syncMarkers(); renderList();
    });
  });
  document.getElementById("only-free").addEventListener("change", function (e) {
    filters.free = e.target.checked; syncMarkers(); renderList();
  });

  function parseCoords(q) {
    var m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
    if (!m) return null;
    var lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return [lat, lng];
  }
  document.getElementById("map-search").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = document.getElementById("place-q").value.trim();
    if (!q) return;
    var ql = q.toLowerCase();
    var hit = points.filter(function (p) { return (p.name + " " + p.district).toLowerCase().indexOf(ql) >= 0; })[0];
    if (hit) { select(hit.id, { focusDetail: true }); return; }
    var c = parseCoords(q);
    if (c) {
      map.setView(c, Math.max(map.getZoom(), 15), { animate: !reduceMotion });
      if (isAdmin) openPlaceForm(L.latLng(c[0], c[1]));
      else toast("Showing " + fix6(c[0]) + ", " + fix6(c[1]));
      return;
    }
    fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" + encodeURIComponent(q), { headers: { "Accept": "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res.length) { toast("No place found for “" + q + "”."); return; }
        var bb = res[0].boundingbox;
        if (bb) map.fitBounds([[+bb[0], +bb[2]], [+bb[1], +bb[3]]], { maxZoom: 15, animate: !reduceMotion });
        else map.setView([+res[0].lat, +res[0].lon], 14);
      })
      .catch(function () { toast("Place search needs the internet. You can type coordinates instead, for example 24.7136, 46.6753."); });
  });

  document.getElementById("locate").addEventListener("click", function () {
    if (!navigator.geolocation) { toast("Location is not available on this device."); return; }
    toast("Finding your location…");
    navigator.geolocation.getCurrentPosition(function (pos) {
      me = [pos.coords.latitude, pos.coords.longitude];
      if (meMarker) map.removeLayer(meMarker);
      meMarker = L.circleMarker(me, { radius: 8, color: "#fff", weight: 3, fillColor: "#1D4ED8", fillOpacity: 1 })
        .bindTooltip("You are here").addTo(map);
      map.setView(me, 13, { animate: !reduceMotion });
      toast("Points are now sorted by distance from you.", "ok");
      renderList();
    }, function () {
      toast("Your location is not available. Allow location access (Windows Settings › Privacy › Location) or search for a place.");
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });

  // ------------------------------------------------------------------ admin: place, move, remove
  var placeForm = document.getElementById("place-form");
  var draft = null;
  function fld(n) { return placeForm.elements.namedItem(n); }
  function draftIcon() {
    return L.divIcon({ className: "cs-pin draft", html: '<span class="pin-body">' + svg("plus", 18) + '</span><span class="pin-tag">NEW</span>', iconSize: [40, 54], iconAnchor: [20, 40] });
  }
  function setFormCoords(ll) {
    fld("latitude").value = fix6(ll.lat);
    fld("longitude").value = fix6(L.Util.wrapNum(ll.lng, [-180, 180], true));
  }
  function showFormError(msg, field) {
    var box = document.getElementById("pf-error");
    placeForm.querySelectorAll("[aria-invalid]").forEach(function (el) { el.removeAttribute("aria-invalid"); });
    if (!msg) { box.hidden = true; return; }
    box.textContent = msg; box.hidden = false;
    var el = field && fld(field);
    if (el && el.focus) { el.setAttribute("aria-invalid", "true"); el.focus(); }
  }
  function syncKind() {
    var kind = placeForm.querySelector("input[name=kind]:checked").value;
    placeForm.querySelectorAll(".charger-group").forEach(function (g) {
      g.hidden = kind.indexOf(g.dataset.group) < 0;
    });
  }
  function reverseGeocode(ll) {
    fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&lat=" + ll.lat + "&lon=" + ll.lng, { headers: { "Accept": "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.address || !draft) return;
        var a = res.address;
        var area = a.city || a.town || a.village || a.municipality || a.county || a.state || "";
        var place = [a.road, a.suburb || a.neighbourhood, area, a.country].filter(Boolean).join(", ");
        if (!fld("district").value && area) fld("district").value = area;
        if (!fld("address").value && place) fld("address").value = place;
      }).catch(function () { /* offline: the admin types the area and address */ });
  }
  function openPlaceForm(ll) {
    if (moving) cancelMove();
    if (selectedId) closeDetail();
    if (!draft) {
      draft = L.marker(ll, { icon: draftIcon(), draggable: true, keyboard: true, title: "New charging point (drag to adjust)", zIndexOffset: 1000 }).addTo(map);
      draft.on("drag", function () { setFormCoords(draft.getLatLng()); });
      draft.on("dragend", function () { reverseGeocode(draft.getLatLng()); });
    } else {
      draft.setLatLng(ll);
    }
    placeForm.reset();
    syncKind();
    showFormError(null);
    setFormCoords(ll);
    placeForm.hidden = false;
    fld("name").focus();
    reverseGeocode(ll);
  }
  function closePlaceForm() {
    if (!placeForm) return;
    placeForm.hidden = true;
    if (draft) { map.removeLayer(draft); draft = null; }
  }

  if (isAdmin) {
    map.on("click", function (e) {
      if (moving) return;
      openPlaceForm(e.latlng);
    });
    placeForm.addEventListener("change", function (e) { if (e.target.name === "kind") syncKind(); });
    ["latitude", "longitude"].forEach(function (n) {
      fld(n).addEventListener("change", function () {
        var lat = parseFloat(fld("latitude").value), lng = parseFloat(fld("longitude").value);
        if (draft && !isNaN(lat) && !isNaN(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          draft.setLatLng([lat, lng]);
          map.panTo([lat, lng]);
        }
      });
    });
    placeForm.querySelectorAll("[data-cancel]").forEach(function (b) { b.addEventListener("click", closePlaceForm); });
    placeForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var kind = placeForm.querySelector("input[name=kind]:checked").value;
      var data = {};
      ["latitude", "longitude", "name", "district", "address", "ac_count", "ac_connector", "ac_power", "ac_price",
        "dc_count", "dc_connector", "dc_power", "dc_price"].forEach(function (n) { data[n] = fld(n).value; });
      if (kind.indexOf("AC") < 0) data.ac_count = "0";
      if (kind.indexOf("DC") < 0) data.dc_count = "0";
      var btn = placeForm.querySelector("button[type=submit]");
      btn.disabled = true;
      api(root.dataset.placeUrl, data).then(function (res) {
        btn.disabled = false;
        if (res._status !== 201) { showFormError(res.error || "The point could not be placed.", res.field); return; }
        closePlaceForm();
        toast(res.message, "ok");
        return load().then(function () { select(res.point.id, { focusDetail: true }); });
      }).catch(function () { btn.disabled = false; showFormError("The app is not responding. Please try again."); });
    });
  }

  function startMove(p) {
    var m = markers[p.id];
    moving = { id: p.id, from: L.latLng(p.latitude, p.longitude) };
    if (m) cluster.removeLayer(m);
    moving.marker = L.marker(moving.from, { icon: pinIcon(p, true), draggable: true, zIndexOffset: 1000, title: "Drag to the new position" }).addTo(map);
    moving.marker.on("drag", function () {
      var ll = moving.marker.getLatLng();
      var c = document.getElementById("mv-coords");
      if (c) c.textContent = fix6(ll.lat) + ", " + fix6(ll.lng);
    });
    detail.innerHTML =
      '<div class="panel-head"><h2 tabindex="-1" id="detail-title">Move “' + esc(p.name) + "”</h2></div>" +
      '<p class="hint-box">' + svg("move", 18) + "<span>Drag the pin on the map to the exact spot, then save.</span></p>" +
      '<div class="coords"><span>' + svg("pin", 16) + '<code id="mv-coords">' + fix6(p.latitude) + ", " + fix6(p.longitude) + "</code></span></div>" +
      '<div class="actions"><button type="button" class="btn green" data-act="save-move">' + svg("check") + "Save new position</button>" +
      '<button type="button" class="btn outline" data-act="cancel-move">Cancel</button></div>';
    document.getElementById("detail-title").focus();
  }
  function cancelMove() {
    if (!moving) return;
    map.removeLayer(moving.marker);
    moving = null;
    syncMarkers();
  }
  function saveMove() {
    if (!moving) return;
    var ll = moving.marker.getLatLng(), id = moving.id;
    api(urlWithId(root.dataset.moveUrl, id), { latitude: fix6(ll.lat), longitude: fix6(L.Util.wrapNum(ll.lng, [-180, 180], true)) })
      .then(function (res) {
        if (res._status !== 200) { toast(res.error || "The point could not be moved.", "err"); return; }
        cancelMove();
        toast("Point moved to " + res.coords.replace(",", ", "), "ok");
        return load().then(function () { select(id, { fromMap: true }); });
      });
  }
  function askRemove(p) {
    confirmingRemove = true;
    var box = document.createElement("div");
    box.className = "confirm-box";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-label", "Confirm removal");
    box.innerHTML = "<p><strong>Remove “" + esc(p.name) + "” from the map?</strong> Drivers will no longer see it. " +
      "Points with booking history are archived so reports stay correct.</p>" +
      '<div class="actions"><button type="button" class="btn danger-solid small" data-act="remove-yes">' + svg("trash", 16) + "Remove point</button>" +
      '<button type="button" class="btn outline small" data-act="remove-no">Keep it</button></div>';
    detail.appendChild(box);
    box.querySelector("[data-act=remove-no]").focus();
  }
  function removePoint(p) {
    api(urlWithId(root.dataset.deleteUrl, p.id), {}).then(function (res) {
      confirmingRemove = false;
      if (res._status !== 200) { toast(res.error || "The point could not be removed.", "err"); renderDetail(p); return; }
      closeDetail();
      toast(res.message, "ok");
      load();
    });
  }

  // ------------------------------------------------------------------ start + live refresh
  load();
  setInterval(function () {
    if (document.hidden || moving || (placeForm && !placeForm.hidden)) return;
    load();
  }, isAdmin ? 20000 : 10000);
})();
