"""Build docs/test-cases.json from the REAL pytest JUnit results (docs/test-results.xml).

    python -m pytest -v --junitxml=docs/test-results.xml | tee docs/test-results.txt
    python tools/export_test_cases.py

Each entry: {id, use_case, title, steps_input, expected_result, status, test_function}.
status is "Pass" only if the test case passed in the XML; failures, errors and skips are "Fail".
A test in the XML that is missing from CASES is still exported (with a warning) so nothing is hidden.
"""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XML = os.path.join(ROOT, "docs", "test-results.xml")
OUT = os.path.join(ROOT, "docs", "test-cases.json")

ACC, UC1, UC2, UC3 = "Accounts & Security (S1, S2, S21, S25)", "UC-01 Reserve Charging Slot", \
    "UC-02 Check In and Start Charging", "UC-03 Manage Station and Chargers"
MAP = "World Map & Navigation (S4, S9)"
SRCH, PROF, IOT, REP = "Search & Filter (S9)", "Profile & Payment Method (S3, S15)", "IoT Status Feed (S8)", \
    "Admin Dashboard, Reports & Backup (S18–S24, S28)"

# test_function: (use_case, title, steps / input, expected result)
CASES = {
    "test_TC01_driver_register_valid": (ACC, "Driver registers with valid data",
        "POST /register name='Nawaf Test', email=nawaf@example.com, phone=+966 50 111 2233, password=Secure123 (confirmed)",
        "Account created with role driver, password stored hashed (not plain text), driver logged in and redirected to profile"),
    "test_TC02_driver_register_duplicate_email_rejected": (ACC, "Registration with an existing email is rejected",
        "POST /register with email driver@chargespot.sa (already registered)",
        "HTTP 400 and message 'An account with this email already exists.'"),
    "test_TC03_driver_register_weak_password_rejected": (ACC, "Registration with a weak password is rejected",
        "POST /register with password 'abc12' (5 characters)",
        "HTTP 400, message 'Password must be at least 8 characters long.', no user row created"),
    "test_TC04_login_wrong_password_rejected": (ACC, "Login with a wrong password is rejected",
        "POST /login driver@chargespot.sa / WrongPass1",
        "HTTP 401 'Invalid email or password.'; user stays anonymous (driver pages redirect to login)"),
    "test_TC05_deactivated_user_cannot_login": (ACC, "Deactivated account cannot log in",
        "Admin deactivates sara@chargespot.sa, then Sara logs in with the correct password",
        "HTTP 401 with a 'deactivated' message"),
    "test_TC06_driver_blocked_from_admin_page": (ACC, "Driver cannot open admin pages (RBAC)",
        "Logged-in driver requests /admin/, /admin/stations, /admin/reports, /admin/users",
        "HTTP 403 Forbidden for every admin page"),
    "test_TC07_anonymous_redirected_to_login": (ACC, "Anonymous user is redirected to the login page",
        "Anonymous GET /reserve and GET /admin/",
        "302 redirect to /login and /admin/login respectively"),
    "test_TC08_admin_login_works": (ACC, "Administrator logs in on the admin login page",
        "POST /admin/login admin@chargespot.sa / Admin@123",
        "Redirect to /admin/; dashboard page loads (HTTP 200, 'Network dashboard')"),
    "test_TC09_admin_blocked_from_driver_pages_and_wrong_login_page": (ACC, "Admin cannot use driver pages or driver login",
        "Logged-in admin requests /reserve and /history; admin credentials posted to the driver login page",
        "HTTP 403 for driver pages; driver login rejects the admin account (401, 'admin login page')"),
    "test_TC10_register_invalid_email_rejected": (ACC, "Registration with an invalid email format is rejected",
        "POST /register email='not-an-email'",
        "HTTP 400, 'Please enter a valid email address.' shown inline next to the email field (aria-invalid)"),
    "test_TC11_csrf_token_required_on_forms": (ACC, "Forms are protected by a CSRF token",
        "With CSRF enabled: POST /login without token; then with the token rendered in the login form; then logout with a forged token",
        "Missing/forged token -> HTTP 400; valid rendered token -> login succeeds (302)"),
    "test_TC12_reserve_valid_holds_charger_and_confirms": (UC1, "Valid reservation holds the charger and sends confirmation",
        "Driver (CCS2) reserves OT-01 (CCS2) for 2026-12-01 11:00, 60 min (clock 10:00)",
        "Reservation 'Reserved' 11:00–12:00, charger status 'Reserved', booking-confirmation notification created"),
    "test_TC13_reserve_overlap_rejected": (UC1, "Overlapping reservation on the same charger is rejected",
        "OT-01 booked 11:00–12:00; second driver requests OT-01 11:30–12:30",
        "Rejected with 'already booked'; still only 1 reservation in the database"),
    "test_TC14_reserve_out_of_service_charger_rejected": (UC1, "Out-of-service charger cannot be reserved",
        "Sara (Type 2) reserves MR-03 (Out of Service)", "Rejected with 'out of service'"),
    "test_TC15_reserve_incompatible_connector_rejected": (UC1, "Incompatible connector is rejected",
        "Driver with CCS2 vehicle reserves OT-03 (Type 2)", "Rejected with 'not compatible'"),
    "test_TC16_reserve_past_time_rejected": (UC1, "Reservation in the past is rejected",
        "Start time 09:00 when clock is 10:00", "Rejected with 'in the past'"),
    "test_TC17_reserve_invalid_duration_rejected": (UC1, "Duration outside 30–240 minutes is rejected",
        "Durations 20 min and 300 min", "Both rejected with a Duration validation message"),
    "test_TC18_no_show_expiry_releases_charger": (UC1, "No-show reservation expires and releases the charger",
        "Reservation 11:00; expiry check at 11:15 then 11:16 without check-in",
        "Nothing expires at 11:15; at 11:16 status 'Expired', charger 'Available', no-show notification sent"),
    "test_TC19_cancel_releases_charger": (UC1, "Cancelling a reservation releases the charger",
        "Driver cancels reservation on OT-01",
        "Status 'Cancelled', charger 'Available', cancellation notification sent"),
    "test_TC20_modify_with_overlap_rejected": (UC1, "Modifying into an overlapping window is rejected",
        "OT-01 has 13:00–14:00 (Sara) and 11:00–12:00 (driver); driver moves to 12:30–13:30",
        "Rejected with 'already booked'; original 11:00 start kept"),
    "test_TC21_modify_valid_updates_window": (UC1, "Modifying a reservation to a free window succeeds",
        "Move 11:00/60 min reservation to 14:00 for 90 min", "Reservation becomes 14:00–15:30, 90 min"),
    "test_TC22_concurrent_double_booking_prevented": (UC1, "Concurrent requests for the same slot cannot double-book",
        "Two drivers in two threads (separate DB connections) reserve KF-01 11:00–12:00 at the same instant",
        "Exactly one succeeds and one is rejected; exactly 1 active reservation on KF-01 (BEGIN IMMEDIATE transaction)"),
    "test_TC23_reserve_through_web_form": (UC1, "Reserve through the web form (end to end)",
        "POST /reserve charger OT-02, start 2026-12-01T11:00, 90 min; then an overlapping POST at 11:30",
        "First: redirect to confirmation page showing 'Booking confirmed'; second: HTTP 400 'Reservation rejected'"),
    "test_TC24_checkin_within_window_starts_session": (UC2, "Check-in inside the window starts a session",
        "Reservation 11:00; check in at 10:50",
        "Session created with start 10:50, reservation 'Checked In', charger 'Occupied'"),
    "test_TC25_checkin_too_early_rejected": (UC2, "Check-in more than 15 minutes early is rejected",
        "Reservation 11:00; check in at 10:44", "Rejected with 'Too early'; charger stays 'Reserved'"),
    "test_TC26_checkin_after_expiry_rejected": (UC2, "Check-in after the no-show expiry is rejected",
        "Reservation 11:00; check in at 11:20",
        "Rejected with 'expired'; reservation 'Expired', charger 'Available'"),
    "test_TC27_stop_cost_is_energy_times_price": (UC2, "Stopping charging computes cost = energy × price",
        "Charge on OT-01 (SAR 1.20/kWh), stop with meter reading 23.5 kWh",
        "energy_kwh 23.5, cost SAR 28.20, payment approved"),
    "test_TC28_stop_without_reading_uses_power_times_time": (UC2, "Energy computed from power × time when no reading",
        "OT-02 (60 kW, SAR 1.05/kWh), stop after 30 min with no meter reading",
        "energy 30.0 kWh, cost SAR 31.50"),
    "test_TC29_payment_success_stored_and_notified": (UC2, "Successful payment is stored and confirmed",
        "Driver with card ending 4242 charges 10 kWh on OT-01",
        "Payment 'Success' SAR 12.00 card 4242, session 'Paid', reservation 'Completed', charger 'Available', payment notification"),
    "test_TC30_declined_card_payment_failed": (UC2, "Declined card results in a failed payment",
        "Driver saves card 4000 1234 5678 0000 (gateway declines *0000) and charges 10 kWh",
        "Payment 'Failed', session payment_status 'Failed', cost still SAR 12.00, charger released"),
    "test_TC31_no_saved_card_payment_failed_with_error": (UC2, "No saved card: session recorded, payment failed, error shown",
        "Sara (no card) charges on OT-03 and stops with 8 kWh via POST /sessions/<id>/stop",
        "Page shows 'No saved payment method'; session stored with cost SAR 6.00 and payment 'Failed'"),
    "test_TC32_retry_payment_after_adding_card": (UC2, "Failed payment can be retried after adding a card",
        "Sara's payment fails, she saves card ending 1111 and retries",
        "Retry approved; payments for the session are [Failed, Success]"),
    "test_TC33_admin_creates_station": (UC3, "Admin creates a station",
        "POST /admin/stations/new 'Al Yasmin Mall Chargers', Al Yasmin, 24.8263, 46.6400",
        "Station saved and listed on /admin/stations"),
    "test_TC34_invalid_station_rejected": (UC3, "Invalid station data is rejected",
        "Empty name; latitude 200", "HTTP 400 'Station name is required.' / 'Latitude must be at most 90.'; no station added"),
    "test_TC35_add_charger_with_details": (UC3, "Admin adds a charger port with details",
        "Add charger code ym-01, CCS2, DC, 150 kW, SAR 1.25/kWh, Available",
        "Charger saved as YM-01, CCS2, DC, 150 kW, 1.25, Available"),
    "test_TC36_add_charger_invalid_price_rejected": (UC3, "Charger with an invalid price is rejected",
        "Price 0, -1 and 'abc'", "HTTP 400 with a 'Price per kWh' message each time; no charger added"),
    "test_TC37_admin_updates_charger_status": (UC3, "Admin updates a charger's status",
        "Set KF-02 to Out of Service, then back to Available", "Status changes accordingly"),
    "test_TC38_flag_charger_hides_it_from_search": (UC3, "Flagging a charger hides it from driver search",
        "Flag KF-01 with reason 'Cable damaged', search CCS2; then unflag",
        "Flag + reason stored, KF-01 absent from search and listed on /admin/flagged; visible again after unflag"),
    "test_TC39_delete_station": (UC3, "Admin deletes a station",
        "Delete a new station without history; delete Hittin station that has a completed session",
        "Station without history removed; station with history archived (inactive, hidden from search, sessions kept)"),
    "test_TC40_audit_history_row_written": (UC3, "Changes are written to the audit history",
        "Admin changes OT-02 price 1.05 -> 1.15, then status Available -> Out of Service",
        "Audit rows (update price_per_kwh 1.05->1.15) and (status Available->Out of Service) with admin id and time"),
    "test_TC41_out_of_service_cancels_upcoming_reservations": (UC3, "Out of Service cancels upcoming reservations",
        "Driver has OT-01 at 12:00; admin sets OT-01 Out of Service",
        "Reservation 'Cancelled' and driver notified ('out of service')"),
    "test_TC42_search_filter_by_connector": (SRCH, "Filter stations by connector type",
        "Search from Al Olaya, connector CHAdeMO", "Exactly OT-04, MQ-03, RW-03 returned"),
    "test_TC43_search_only_available_excludes_busy": (SRCH, "'Available now only' excludes busy chargers",
        "OT-01 Reserved, OT-02 Occupied; search with and without the toggle",
        "Toggle hides OT-01/OT-02; MR-03 (Out of Service) and RW-04 (flagged) never listed; 17 available chargers"),
    "test_TC44_search_distance_sort_order": (SRCH, "Results sorted by distance (haversine)",
        "Search from Al Malqa sorted by distance",
        "Distances ascending, nearest is Al Malqa Plaza (<1 km); haversine Riyadh–Jeddah ≈ 846 km"),
    "test_TC45_search_max_price_filter": (SRCH, "Filter by maximum price per kWh",
        "Max price 0.75 SAR/kWh", "Only OT-03, MQ-02, MQ-04, HT-03, MR-01 (all ≤ 0.75)"),
    "test_TC46_search_sort_by_price_and_page": (SRCH, "Sort by price and combined filters on the search page",
        "Sort by price; GET /search?district=Al Rawdah&connector=CCS2&max_price=1.0",
        "Station minimum prices ascending; page shows RW-02 (0.98) and not RW-01 (1.45)"),
    "test_TC47_save_vehicle_valid": (PROF, "Driver saves valid vehicle information",
        "Plate 'xyz-987', Type 2, 64.5 kWh", "Saved as 'XYZ 987', Type 2, 64.5 kWh"),
    "test_TC48_invalid_plate_rejected": (PROF, "Invalid plate numbers are rejected",
        "Plates '1234ABC', 'ABCD 12', 'AB', ''", "HTTP 400 with inline plate error; stored plate unchanged"),
    "test_TC49_battery_capacity_range_validated": (PROF, "Battery capacity must be 10–200 kWh",
        "Battery 5, 250, 'abc'", "HTTP 400 'Battery capacity' message for each"),
    "test_TC50_save_card_stores_only_last4": (PROF, "Saving a card stores only the last 4 digits",
        "Card 4111 1111 1111 1234, expiry 09/30",
        "Row has last4 1234, expiry, gateway token; full number not stored or displayed"),
    "test_TC51_invalid_card_rejected": (PROF, "Invalid or expired cards are rejected",
        "Card number '1234'; card with expiry 01/20", "HTTP 400 '13 to 19 digits' / 'expired'"),
    "test_TC52_iot_valid_status_update": (IOT, "IoT feed updates a charger's status",
        "POST /api/iot/status {charger HT-03, Occupied, valid api_key}",
        "HTTP 200 applied, charger Occupied, iot_events row (applied=1) and IoT audit row Available->Occupied"),
    "test_TC53_iot_bad_api_key_rejected": (IOT, "IoT request with a bad API key is rejected",
        "POST /api/iot/status with api_key 'wrong' and with no key", "HTTP 401; status unchanged; no IoT event stored"),
    "test_TC54_iot_cannot_set_available_over_active_reservation": (IOT, "IoT cannot release a charger with an active reservation",
        "OT-01 reserved; IoT reports Available",
        "HTTP 409 applied=false; charger stays Reserved; event logged with applied=0 and reason"),
    "test_TC55_iot_invalid_payload_rejected": (IOT, "IoT payload validation",
        "status 'Broken'; unknown charger_id 9999", "HTTP 400 and HTTP 404"),
    "test_TC56_api_stations_filter_json": (IOT, "REST API station search returns JSON",
        "GET /api/stations?connector=GB/T&available=1", "JSON with chargers KF-03 and HT-01 and distance_km per station"),
    "test_TC57_dashboard_numbers_match_data": (REP, "Dashboard numbers match the recorded data",
        "Paid session 10 kWh (SAR 12.00), failed session 4 kWh, 1 upcoming reservation; view at 15:00",
        "6 stations, 21 chargers, 2 sessions today, revenue SAR 12.00, 14 kWh, 1 upcoming, status counts 19/0/1/1, 1 flagged"),
    "test_TC58_utilization_calculation": (REP, "Charger and station utilization calculation",
        "OT-01 reserved 11:00–12:00, charging 11:00–11:30; utilization over 7 days (168 h)",
        "OT-01 occupied 0.5 h, reserved 0.5 h, occupancy 0.3%, utilization 0.6%; station 0.1%; idle charger 0%"),
    "test_TC59_daily_weekly_monthly_report_totals": (REP, "Daily, weekly and monthly report totals",
        "Sessions: 1 Dec SAR 12.00, 2 Dec SAR 21.00, 8 Dec SAR 6.00",
        "Daily rows 12/21/6, total SAR 39.00, 3 sessions, 35 kWh; weekly 33.00 + 6.00; monthly Dec 39.00"),
    "test_TC60_report_csv_download": (REP, "Report CSV download",
        "GET /admin/reports.csv?period=weekly", "text/csv attachment, header row, 12 weekly rows, TOTAL row 3 sessions SAR 39.00"),
    "test_TC61_reservation_cancellation_trends": (REP, "Reservation vs cancellation trends",
        "1 Dec: 2 bookings (1 cancelled, 1 no-show); 2 Dec: 1 booking",
        "14 daily rows; 1 Dec = 2 reservations / 1 cancellation / 1 no-show; 2 Dec = 1/0; rate 33.3%"),
    "test_TC62_backup_file_created_and_downloadable": (REP, "Database backup is created and downloadable",
        "Admin clicks 'Create backup now' then downloads it",
        "backups/chargespot-20261201-100000.db created (valid SQLite with 6 stations); download works; path traversal 404"),
    "test_TC63_restore_from_backup": (REP, "Database can be restored from a backup",
        "Take backup, modify data, restore backup to a database file",
        "Restored database contains the pre-change data"),
    "test_TC64_admin_user_management": (REP, "Admin manages user accounts",
        "Search users 'sara'; deactivate and reactivate Sara; admin tries to deactivate own account",
        "Filtered list; is_active toggles 0 -> 1; self-deactivation refused"),
    "test_TC65_demo_seed_history_consistent": (REP, "Demo seed creates consistent 3-week history",
        "Create app with demo seed at fixed clock",
        ">200 reservations over ~3 weeks, dashboard revenue equals SQL sum, all costs = energy × price, no double-booked charger"),
    "test_TC66_map_api_lists_points_with_exact_coordinates": (MAP, "Map shows every charging point at its exact coordinates",
        "Anonymous GET /api/map/points",
        "6 points; Olaya Towers at 24.711000,46.674500, type AC+DC, 4 of 4 free; no admin-only fields"),
    "test_TC67_map_page_for_guests_and_drivers": (MAP, "World map page opens for guests and drivers",
        "GET /map as a guest, then as the logged-in driver",
        "HTTP 200 with a labelled map region and the list of points; signed-in driver's connector (CCS2) is known to the map"),
    "test_TC68_admin_places_ac_point_by_clicking_map": (MAP, "Admin places an AC charging point by clicking the map",
        "POST /admin/api/points at 21.5433, 39.1728 'Jeddah Central Chargers', 2 × AC Type 2 22 kW 0.85 SAR",
        "HTTP 201; station at the exact coordinates with chargers JCC-01, JCC-02 (AC, Available); audit 'create'; point visible to drivers"),
    "test_TC69_admin_places_ac_and_dc_point": (MAP, "Admin places a point with both AC and DC chargers",
        "POST /admin/api/points with 2 × AC Type 2 and 3 × DC CHAdeMO 50 kW",
        "HTTP 201; point type AC+DC with 5 chargers of the right current and connector"),
    "test_TC70_invalid_point_rejected": (MAP, "Invalid charging point is rejected",
        "Latitude 95; longitude 200; empty name; no chargers; AC with CCS2; AC 350 kW",
        "HTTP 400 with the message and the field for each case; no station created"),
    "test_TC71_only_admin_can_change_points": (MAP, "Only the administrator can place, move or remove points",
        "Guest and driver call the place, move and remove endpoints",
        "Guest redirected to admin login (302), driver gets 403; nothing changes"),
    "test_TC72_admin_moves_point": (MAP, "Admin drags a point to a new position",
        "POST /admin/api/points/{id}/move 24.770123, 46.598765; then latitude -91",
        "Coordinates saved exactly, audit records latitude and longitude changes; invalid latitude rejected (400)"),
    "test_TC73_admin_removes_point": (MAP, "Admin removes a point from the map",
        "Remove a new point; remove Olaya Towers after a reservation exists",
        "New point deleted; point with booking history archived; both disappear from the drivers' map"),
    "test_TC74_navigate_opens_google_maps_at_exact_coordinates": (MAP, "Navigate opens Google Maps at the exact coordinates",
        "Read KAFD Fast Charge from the map API and open its station page",
        "Link https://www.google.com/maps/dir/?api=1&destination=24.762500,46.640500 and coordinates shown on the page"),
    "test_TC75_desktop_opens_only_google_maps_links": (MAP, "Desktop app opens only Google Maps links in the browser",
        "POST /api/desktop/open with a Google Maps link, then other links; same call in the web version",
        "Google Maps link opened (200); other links 400; web version 404"),
    "test_TC76_driver_app_and_admin_app_are_separate": (MAP, "Driver app and admin app are separate apps",
        "Start the app in driver mode and in admin mode",
        "Driver app opens on /map, admin pages 404; admin app opens on /admin/map, driver pages 404; own login cookie"),
    "test_TC77_point_changes_need_csrf_token": (MAP, "Map changes are protected by a CSRF token",
        "CSRF on: place a point with no token, a forged token, then the real token",
        "400, 400, then 201 Created"),
    "test_TC78_point_status_follows_chargers": (MAP, "Pin status follows the charger statuses",
        "Set all Al Murabba chargers to Occupied, then Out of Service",
        "Point shown as 'busy' (0 free), then 'offline'"),
}


def main():
    if not os.path.exists(XML):
        sys.exit(f"{XML} not found – run pytest with --junitxml first")
    tree = ET.parse(XML)
    cases = []
    for tc in tree.iter("testcase"):
        name = tc.get("name")
        failed = any(child.tag in ("failure", "error", "skipped") for child in tc)
        m = re.match(r"test_(TC\d+)_", name)
        tc_id = m.group(1) if m else name
        info = CASES.get(name)
        if info is None:
            print(f"warning: no description for {name}", file=sys.stderr)
            info = ("Unmapped", name, "", "")
        cases.append({
            "id": tc_id, "use_case": info[0], "title": info[1], "steps_input": info[2],
            "expected_result": info[3], "status": "Fail" if failed else "Pass",
            "test_function": f"{tc.get('classname')}::{name}",
        })
    cases.sort(key=lambda c: int(c["id"][2:]) if c["id"][2:].isdigit() else 999)
    missing = set(CASES) - {c["test_function"].split("::")[-1] for c in cases}
    if missing:
        print(f"warning: described but not in results: {sorted(missing)}", file=sys.stderr)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(cases, fh, indent=2, ensure_ascii=False)
    passed = sum(c["status"] == "Pass" for c in cases)
    print(f"wrote {OUT}: {len(cases)} test cases, {passed} Pass, {len(cases) - passed} Fail")


if __name__ == "__main__":
    main()
