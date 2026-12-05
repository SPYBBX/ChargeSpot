"""Data access layer: SQLite connection handling, transactions and the app clock."""
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime

from flask import current_app, g

DT_FMT = "%Y-%m-%d %H:%M:%S"


# --------------------------------------------------------------------------- clock
def now():
    """Current time. Tests set app.config['FIXED_NOW'] to get a deterministic clock."""
    fixed = None
    try:
        fixed = current_app.config.get("FIXED_NOW")
    except RuntimeError:  # outside an application context
        fixed = None
    if fixed is not None:
        return fixed
    return datetime.now().replace(microsecond=0)


def to_str(dt):
    return dt.strftime(DT_FMT) if dt else None


def parse_dt(value):
    if value is None or isinstance(value, datetime):
        return value
    return datetime.strptime(value, DT_FMT)


# --------------------------------------------------------------------------- connections
def connect(path):
    conn = sqlite3.connect(path, timeout=15, isolation_level=None)  # autocommit; explicit BEGIN when needed
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def get_db():
    if "db" not in g:
        g.db = connect(current_app.config["DATABASE"])
    return g.db


def close_db(_exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


@contextmanager
def transaction(db=None, immediate=True):
    """Run a block inside one transaction. BEGIN IMMEDIATE takes the write lock up-front,
    so a check-then-insert (e.g. reservation overlap check) cannot interleave with another writer."""
    db = db or get_db()
    db.execute("BEGIN IMMEDIATE" if immediate else "BEGIN")
    try:
        yield db
    except Exception:
        db.execute("ROLLBACK")
        raise
    else:
        db.execute("COMMIT")


def query_all(sql, params=()):
    return get_db().execute(sql, params).fetchall()


def query_one(sql, params=()):
    return get_db().execute(sql, params).fetchone()


def scalar(sql, params=()):
    row = get_db().execute(sql, params).fetchone()
    return row[0] if row else None


def paginate(sql, params=(), page=1, per_page=20):
    """Simple LIMIT/OFFSET pagination (S26)."""
    page = max(1, int(page or 1))
    total = scalar(f"SELECT COUNT(*) FROM ({sql})", params) or 0
    rows = query_all(f"{sql} LIMIT ? OFFSET ?", tuple(params) + (per_page, (page - 1) * per_page))
    pages = max(1, (total + per_page - 1) // per_page)
    return {"items": rows, "page": page, "pages": pages, "total": total, "per_page": per_page}


# --------------------------------------------------------------------------- setup
def init_schema(conn):
    from . import RESOURCE_DIR  # resolves sys._MEIPASS when frozen by PyInstaller

    schema_path = os.path.join(RESOURCE_DIR, "schema.sql")
    with open(schema_path, encoding="utf-8") as fh:
        conn.executescript(fh.read())


@contextmanager
def _file_lock(path):
    """Cross-process lock: the driver app and the admin app may start at the same moment
    and must not both create and seed the shared database."""
    fh = open(path, "a+b")
    try:
        if os.name == "nt":
            import msvcrt
            while True:
                try:
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_LOCK, 1)
                    break
                except OSError:
                    continue
        else:
            import fcntl
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        try:
            if os.name == "nt":
                import msvcrt
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        finally:
            fh.close()


def ensure_database(app):
    """Create the database from schema.sql (and seed it) if it does not exist yet."""
    path = app.config["DATABASE"]
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with _file_lock(path + ".lock"):
        is_new = not os.path.exists(path) or os.path.getsize(path) == 0
        conn = connect(path)
        try:
            init_schema(conn)
            if is_new and app.config.get("SEED"):
                from .seed import seed

                with app.app_context():
                    seed(conn, mode=app.config["SEED"], now=now())
        finally:
            conn.close()


def init_app(app):
    app.teardown_appcontext(close_db)
