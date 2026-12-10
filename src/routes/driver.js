// Pages for drivers. The map is open to everyone, all other pages need a driver login.
import { MINUTE, add, format, parse } from "../dates.js";
import { DEFAULT_DISTRICT, DISTRICTS, locate } from "../integrations/geolocation.js";
import * as accounts from "../services/accounts.js";
import { coordsText, navigateUrl } from "../services/map.js";
import * as notifications from "../services/notifications.js";
import * as payments from "../services/payments.js";
import * as reservations from "../services/reservations.js";
import * as reviews from "../services/reviews.js";
import { bookableChargers, search } from "../services/search.js";
import * as sessions from "../services/sessions.js";
import * as stations from "../services/stations.js";
import { urlFor } from "../urls.js";
import { CONNECTOR_TYPES } from "../validation.js";

const INPUT_FORMAT = "%Y-%m-%dT%H:%M"; // the format of a date and time field in a form

const driver = (handlers) => ({ role: "driver", ...handlers });

/** The next quarter of an hour that is at least 15 minutes away. */
const defaultStart = (ctx) =>
  new Date(Math.floor(add(ctx.now(), 30 * MINUTE) / (15 * MINUTE)) * 15 * MINUTE);

/** The map is the first screen of every driver. Next to it is what matters now: the running charge or next booking. */
function showMap(ctx) {
  const userId = ctx.user?.id;
  return ctx.render("driver/map.html", {
    focus: Number(ctx.query.get("focus")) || "", find: ctx.query.has("find"),
    districts: DISTRICTS.map((name) => ({ name, position: locate(name).join(",") })),
    ...(userId && {
      upcoming: reservations.upcoming(ctx, userId).map((r) => ({ ...r, can_check_in: reservations.canCheckIn(ctx, r) })),
      active: sessions.active(ctx, userId),
      vehicle: accounts.getVehicle(ctx, userId),
      card: payments.getCard(ctx, userId),
      to_review: reviews.nextToReview(ctx, userId),
    }),
  });
}

/** The bays of one station. The page shows the bay that was chosen on the map, or the first one that fits the car. */
function showReserve(ctx, form, status) {
  const vehicle = accounts.getVehicle(ctx, ctx.user.id);
  const all = bookableChargers(ctx);
  const fitting = all.filter((c) => c.connector_type === vehicle?.connector_type);
  const selected = all.find((c) => c.id === Number(form.get("charger_id")))
    ?? fitting.find((c) => c.status === "Available") ?? fitting[0] ?? all[0] ?? null;
  const chargers = stations.withBookings(ctx, all.filter((c) => c.station_id === selected?.station_id));
  const booked = reservations.busyTimes(ctx, chargers.map((c) => c.id));
  const duration = form.get("duration") ?? "60";
  const energy = selected ? Math.min(selected.power_kw * (Number(duration) || 0) / 60, vehicle?.battery_kwh ?? Infinity) : 0;
  return ctx.render("driver/reserve.html", {
    chargers, selected, vehicle, duration, energy,
    busy: Object.fromEntries(chargers.map((c) => [c.id,
      (booked.get(c.id) ?? []).map((r) => `${format(r.start_time, INPUT_FORMAT)}/${format(r.end_time, INPUT_FORMAT)}`).join(" ")])),
    card: payments.getCard(ctx, ctx.user.id),
    start: form.get("start") || format(defaultStart(ctx), INPUT_FORMAT),
    earliest: format(ctx.now(), INPUT_FORMAT), chosen_time: form.has("start"),
  }, status);
}

function showModify(ctx, res, status) {
  return ctx.render("driver/modify.html", {
    res,
    start: ctx.form.get("start") || format(res.start_time, INPUT_FORMAT),
    duration: ctx.form.get("duration") || res.duration_min,
  }, status);
}

function showProfile(ctx, status) {
  return ctx.render("driver/profile.html", {
    vehicle: accounts.getVehicle(ctx, ctx.user.id), card: payments.getCard(ctx, ctx.user.id),
    connectors: CONNECTOR_TYPES, form: ctx.form,
  }, status);
}

const PROFILE_FORMS = {
  account(ctx, form) {
    accounts.updateProfile(ctx, ctx.user.id, form);
    ctx.flash("Profile updated.", "success");
  },
  vehicle(ctx, form) {
    const plate = accounts.saveVehicle(ctx, ctx.user.id, form.get("plate_number"), form.get("connector_type"),
      form.get("battery_kwh"));
    ctx.flash(`Vehicle ${plate} saved.`, "success");
  },
  card(ctx, form) {
    const last4 = payments.saveCard(ctx, ctx.user.id, form.get("card_holder"), form.get("card_number"),
      form.get("expiry"));
    ctx.flash(`Card ending ${last4} saved. Only the last 4 digits are stored.`, "success");
  },
  remove_card(ctx) {
    payments.removeCard(ctx, ctx.user.id);
    ctx.flash("Saved card removed.");
  },
  password(ctx, form) {
    accounts.changePassword(ctx, ctx.user.id, form);
    ctx.login(accounts.activeUser(ctx, ctx.user.id)); // stay logged in here, other devices are logged out
    ctx.flash("Password changed.", "success");
  },
};

/** The station page is open to everyone, so visitors can read the reviews before they register. */
function showStation(ctx, stationId, status) {
  const st = stations.getStation(ctx, stationId);
  if (!st.is_active) ctx.abort(404);
  if (ctx.user?.role === "admin") return ctx.redirect("admin.station_detail", { station_id: stationId });
  const chargers = stations.withBookings(ctx, stations.listChargers(ctx, stationId));
  return ctx.render("driver/station.html", {
    st, chargers, free: chargers.filter((c) => !c.flagged && c.status === "Available").length, form: ctx.form,
    vehicle: ctx.user && accounts.getVehicle(ctx, ctx.user.id),
    coords: coordsText(st.latitude, st.longitude).replace(",", ", "),
    navigate_url: navigateUrl(st.latitude, st.longitude),
    summary: reviews.summary(ctx, stationId), reviews: reviews.forStation(ctx, stationId, ctx.page()),
    own: ctx.user && reviews.own(ctx, ctx.user.id, stationId),
    can_review: ctx.user && reviews.canReview(ctx, ctx.user.id, stationId),
    max_comment: reviews.MAX_COMMENT,
  }, status);
}

const toReviews = (ctx, stationId) => ctx.redirect(`${urlFor("driver.station", { station_id: stationId })}#reviews`);

export default {
  "driver.world_map": { GET: (ctx) => (ctx.user?.role === "admin" ? ctx.redirect("admin.world_map") : showMap(ctx)) },
  "driver.home": driver({ GET: showMap }),

  "driver.search": driver({
    GET(ctx) {
      const vehicle = accounts.getVehicle(ctx, ctx.user.id);
      const params = {
        district: ctx.query.get("district") || DEFAULT_DISTRICT,
        connector: ctx.query.get("connector") ?? vehicle?.connector_type ?? "",
        max_price: ctx.query.get("max_price") ?? "",
        available: ctx.query.get("available") === "1",
        sort: ["price", "rating"].includes(ctx.query.get("sort")) ? ctx.query.get("sort") : "distance",
      };
      let results = [];
      let status = 200;
      try {
        results = search(ctx, { district: params.district, connector: params.connector, maxPrice: params.max_price,
          availableOnly: params.available, sort: params.sort });
      } catch (error) {
        ctx.fail(error);
        status = 400;
      }
      return ctx.render("driver/search.html",
        { results, params, vehicle, districts: DISTRICTS, connectors: CONNECTOR_TYPES }, status);
    },
  }),

  "driver.reserve": driver({
    GET: (ctx) => showReserve(ctx, ctx.query),
    POST(ctx) {
      try {
        const id = reservations.create(ctx, ctx.user.id, ctx.form.get("charger_id"), ctx.form.get("start"),
          ctx.form.get("duration"));
        ctx.flash("Reservation confirmed! The charger is now held for you.", "success");
        return ctx.redirect("driver.reservation", { reservation_id: id });
      } catch (error) {
        ctx.fail(error, "Reservation rejected: ");
        return showReserve(ctx, ctx.form, 400);
      }
    },
  }),

  "driver.reservation": driver({
    GET(ctx, { reservation_id }) {
      const res = reservations.get(ctx, reservation_id, ctx.user.id);
      const vehicle = accounts.getVehicle(ctx, ctx.user.id);
      const energy = Math.min(res.power_kw * res.duration_min / 60, vehicle?.battery_kwh ?? Infinity);
      const { open, close } = reservations.checkInWindow(res);
      return ctx.render("driver/reservation.html", {
        res, session: sessions.forReservation(ctx, reservation_id), max_cost: sessions.costFor(energy, res.price_per_kwh),
        can_check_in: reservations.canCheckIn(ctx, res), window_open: open, window_close: close,
        opens_in: Math.max(0, Math.floor((open - ctx.now()) / MINUTE)),
        opens_in_seconds: Math.max(0, Math.ceil((open - ctx.now()) / 1000)),
      });
    },
  }),

  "driver.modify": driver({
    GET: (ctx, { reservation_id }) => showModify(ctx, reservations.get(ctx, reservation_id, ctx.user.id)),
    POST(ctx, { reservation_id }) {
      const res = reservations.get(ctx, reservation_id, ctx.user.id);
      try {
        reservations.modify(ctx, reservation_id, ctx.user.id, ctx.form.get("start"), ctx.form.get("duration"));
        ctx.flash("Reservation updated.", "success");
        return ctx.redirect("driver.reservation", { reservation_id });
      } catch (error) {
        ctx.fail(error);
        return showModify(ctx, res, 400);
      }
    },
  }),

  "driver.cancel": driver({
    POST(ctx, { reservation_id }) {
      try {
        reservations.cancel(ctx, reservation_id, ctx.user.id);
        ctx.flash("Reservation cancelled and the charger released.", "success");
      } catch (error) {
        ctx.fail(error);
      }
      return ctx.redirect("driver.reservation", { reservation_id });
    },
  }),

  "driver.check_in": driver({
    POST(ctx, { reservation_id }) {
      try {
        const id = sessions.checkIn(ctx, reservation_id, ctx.user.id);
        ctx.flash("Checked in – charging has started.", "success");
        return ctx.redirect("driver.session_view", { session_id: id });
      } catch (error) {
        ctx.fail(error);
        return ctx.redirect("driver.reservation", { reservation_id });
      }
    },
  }),

  "driver.session_view": driver({
    GET(ctx, { session_id }) {
      const s = sessions.get(ctx, session_id, ctx.user.id);
      const start = parse(s.start_time);
      const elapsed = ctx.now() - start;
      const window = Math.max(1, parse(s.res_end) - start);
      const progress = Math.round(100 * elapsed / window);
      return ctx.render("driver/session.html", {
        s, elapsed: elapsed / 1000, window: window / 1000, progress: Math.min(100, Math.max(3, progress)),
        estimate: sessions.energyFor(s.power_kw, start, ctx.now()),
        payments: payments.forSession(ctx, session_id), card: payments.getCard(ctx, ctx.user.id),
        review: reviews.own(ctx, ctx.user.id, s.station_id),
      });
    },
  }),

  "driver.stop": driver({
    POST(ctx, { session_id }) {
      try {
        const { payment } = sessions.stop(ctx, session_id, ctx.user.id, ctx.form.get("energy_kwh"));
        if (payment.ok) ctx.flash(`Charging stopped and payment completed. ${payment.message}`, "success");
        else ctx.flash(`Charging stopped, but the payment failed: ${payment.message}`, "error");
      } catch (error) {
        ctx.fail(error);
      }
      return ctx.redirect("driver.session_view", { session_id });
    },
  }),

  "driver.retry_payment": driver({
    POST(ctx, { session_id }) {
      try {
        const payment = payments.retry(ctx, session_id, ctx.user.id);
        ctx.flash(payment.message, payment.ok ? "success" : "error");
      } catch (error) {
        ctx.fail(error);
      }
      return ctx.redirect("driver.session_view", { session_id });
    },
  }),

  "driver.history": driver({
    GET(ctx) {
      const requested = ctx.query.get("tab");
      const tab = ["sessions", "payments"].includes(requested) ? requested : "reservations";
      const list = (name, service) => service.history(ctx, ctx.user.id, tab === name ? ctx.page() : 1);
      return ctx.render("driver/history.html", {
        tab, stats: sessions.stats(ctx, ctx.user.id),
        data: {
          reservations: list("reservations", reservations), sessions: list("sessions", sessions),
          payments: list("payments", payments),
        },
      });
    },
  }),

  "driver.notifications": driver({
    GET: (ctx) => ctx.render("driver/notifications.html",
      { inbox: notifications.inbox(ctx, ctx.user.id, ctx.page()) }),
    POST(ctx) {
      notifications.markAllRead(ctx, ctx.user.id);
      ctx.flash("All notifications marked as read.", "success");
      return ctx.redirect("driver.notifications");
    },
  }),

  "driver.profile": driver({
    GET: (ctx) => showProfile(ctx),
    POST(ctx) {
      const section = ctx.form.get("section");
      if (!Object.hasOwn(PROFILE_FORMS, section)) ctx.abort(400);
      try {
        PROFILE_FORMS[section](ctx, ctx.form);
        return ctx.redirect("driver.profile");
      } catch (error) {
        ctx.fail(error);
        return showProfile(ctx, 400);
      }
    },
  }),

  "driver.station": { GET: (ctx, { station_id }) => showStation(ctx, station_id) },
  "driver.review": driver({
    POST(ctx, { station_id }) {
      try {
        const result = reviews.save(ctx, ctx.user.id, station_id, ctx.form);
        ctx.flash(result === "added" ? "Thank you! Your review is on the station page." : "Your review was updated.", "success");
        return toReviews(ctx, station_id);
      } catch (error) {
        if (error.code === 404) throw error;
        ctx.fail(error);
        return showStation(ctx, station_id, 400);
      }
    },
  }),
  "driver.review_delete": driver({
    POST(ctx, { station_id }) {
      try {
        reviews.remove(ctx, ctx.user.id, station_id);
        ctx.flash("Your review was deleted.", "success");
      } catch (error) {
        ctx.fail(error);
      }
      return toReviews(ctx, station_id);
    },
  }),
};
