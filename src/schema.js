// Database schema (SQLite). Created automatically the first time the website runs.
export default `

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT    NOT NULL UNIQUE,
    password_hash TEXT    NOT NULL,
    role          TEXT    NOT NULL CHECK (role IN ('driver', 'admin')),
    name          TEXT    NOT NULL,
    phone         TEXT,
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL,
    last_login_at TEXT
);

-- People who filled in the registration form but did not enter the code from the email yet.
CREATE TABLE IF NOT EXISTS signups (
    id            TEXT    PRIMARY KEY,
    email         TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    phone         TEXT,
    password_hash TEXT    NOT NULL,
    code          TEXT    NOT NULL CHECK (length(code) = 6),
    tries         INTEGER NOT NULL DEFAULT 0,
    codes_sent    INTEGER NOT NULL DEFAULT 1,
    expires_at    TEXT    NOT NULL,
    created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS vehicles (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    plate_number   TEXT    NOT NULL,
    connector_type TEXT    NOT NULL CHECK (connector_type IN ('Type 2', 'CCS2', 'CHAdeMO', 'GB/T')),
    battery_kwh    REAL    NOT NULL CHECK (battery_kwh BETWEEN 10 AND 200),
    updated_at     TEXT    NOT NULL
);

-- Only the last 4 digits and a gateway token are stored, never the full card number.
CREATE TABLE IF NOT EXISTS payment_methods (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    card_holder TEXT    NOT NULL,
    last4       TEXT    NOT NULL CHECK (length(last4) = 4),
    expiry      TEXT    NOT NULL,
    token       TEXT    NOT NULL,
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS stations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    district   TEXT    NOT NULL,
    address    TEXT    NOT NULL,
    latitude   REAL    NOT NULL,
    longitude  REAL    NOT NULL,
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS chargers (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id     INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    code           TEXT    NOT NULL,
    connector_type TEXT    NOT NULL CHECK (connector_type IN ('Type 2', 'CCS2', 'CHAdeMO', 'GB/T')),
    current_type   TEXT    NOT NULL CHECK (current_type IN ('AC', 'DC')),
    power_kw       REAL    NOT NULL CHECK (power_kw > 0),
    price_per_kwh  REAL    NOT NULL CHECK (price_per_kwh > 0),
    status         TEXT    NOT NULL DEFAULT 'Available'
                   CHECK (status IN ('Available', 'Occupied', 'Reserved', 'Out of Service')),
    flagged        INTEGER NOT NULL DEFAULT 0,
    flag_reason    TEXT,
    archived       INTEGER NOT NULL DEFAULT 0,   -- removed from service but kept for history/reports
    updated_at     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS reservations (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id),
    charger_id    INTEGER NOT NULL REFERENCES chargers(id) ON DELETE CASCADE,
    start_time    TEXT    NOT NULL,
    end_time      TEXT    NOT NULL,
    duration_min  INTEGER NOT NULL CHECK (duration_min BETWEEN 30 AND 240),
    status        TEXT    NOT NULL
                  CHECK (status IN ('Reserved', 'Checked In', 'Completed', 'Cancelled', 'Expired')),
    created_at    TEXT    NOT NULL,
    checked_in_at TEXT,
    cancelled_at  TEXT,
    expired_at    TEXT
);

CREATE TABLE IF NOT EXISTS charging_sessions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id INTEGER UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
    user_id        INTEGER NOT NULL REFERENCES users(id),
    charger_id     INTEGER NOT NULL REFERENCES chargers(id) ON DELETE CASCADE,
    start_time     TEXT    NOT NULL,
    end_time       TEXT,
    energy_kwh     REAL,
    price_per_kwh  REAL    NOT NULL,
    cost           REAL,
    payment_status TEXT    NOT NULL DEFAULT 'Pending'
                   CHECK (payment_status IN ('Pending', 'Paid', 'Failed'))
);

CREATE TABLE IF NOT EXISTS payments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  INTEGER NOT NULL REFERENCES charging_sessions(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id),
    amount      REAL    NOT NULL,
    status      TEXT    NOT NULL CHECK (status IN ('Success', 'Failed')),
    card_last4  TEXT,
    gateway_ref TEXT,
    message     TEXT,
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL,
    title      TEXT    NOT NULL,
    message    TEXT    NOT NULL,
    is_read    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL
);

-- One review per driver and station. The administrator can hide a review.
CREATE TABLE IF NOT EXISTS reviews (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment    TEXT    NOT NULL DEFAULT '',
    is_hidden  INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL,
    updated_at TEXT    NOT NULL,
    UNIQUE (station_id, user_id)
);

-- Station / charger history records (S17): who, what, when, old -> new.
CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id    INTEGER REFERENCES users(id),
    source      TEXT    NOT NULL DEFAULT 'admin',   -- admin | iot | system
    entity_type TEXT    NOT NULL,                   -- station | charger
    entity_id   INTEGER NOT NULL,
    action      TEXT    NOT NULL,                   -- create | update | delete | status | flag | unflag | archive
    field       TEXT,
    old_value   TEXT,
    new_value   TEXT,
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS iot_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    charger_id      INTEGER NOT NULL,
    reported_status TEXT    NOT NULL,
    previous_status TEXT,
    applied         INTEGER NOT NULL,
    note            TEXT,
    created_at      TEXT    NOT NULL
);

-- Indexes (S26 scalability)
CREATE INDEX IF NOT EXISTS idx_chargers_station      ON chargers(station_id);
CREATE INDEX IF NOT EXISTS idx_chargers_status       ON chargers(status);
CREATE INDEX IF NOT EXISTS idx_res_charger_time      ON reservations(charger_id, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_res_user              ON reservations(user_id);
CREATE INDEX IF NOT EXISTS idx_res_status_start      ON reservations(status, start_time);
CREATE INDEX IF NOT EXISTS idx_sessions_user         ON charging_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_charger_time ON charging_sessions(charger_id, start_time);
CREATE INDEX IF NOT EXISTS idx_payments_created      ON payments(created_at);
CREATE INDEX IF NOT EXISTS idx_payments_user         ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user    ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_reviews_station       ON reviews(station_id, is_hidden);
CREATE INDEX IF NOT EXISTS idx_audit_entity          ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_iot_created           ON iot_events(created_at);

-- Saved backups (S28). The text is split into parts because one row can hold at most 2 MB.
CREATE TABLE IF NOT EXISTS backups (
    name       TEXT    PRIMARY KEY,
    size_bytes INTEGER NOT NULL,
    created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS backup_parts (
    name TEXT    NOT NULL REFERENCES backups(name) ON DELETE CASCADE,
    part INTEGER NOT NULL,
    data TEXT    NOT NULL,
    PRIMARY KEY (name, part)
);

-- Settings of this copy of the website, for example the key that signs the login cookie.
CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
`;
