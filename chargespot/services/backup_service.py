"""Database backup (S28). Restore is a documented offline step (see README / `python run.py --restore`)."""
import os
import re
import shutil
import sqlite3

from flask import current_app

from ..db import get_db, now as clock_now
from ..validation import ServiceError

NAME_RE = re.compile(r"^chargespot-\d{8}-\d{6}\.db$")


def backup_dir():
    path = current_app.config["BACKUP_DIR"]
    os.makedirs(path, exist_ok=True)
    return path


def create_backup():
    """Consistent online copy using SQLite's backup API -> backups/chargespot-YYYYmmdd-HHMMSS.db"""
    name = f"chargespot-{clock_now():%Y%m%d-%H%M%S}.db"
    path = os.path.join(backup_dir(), name)
    dest = sqlite3.connect(path)
    try:
        get_db().backup(dest)
    finally:
        dest.close()
    return name


def list_backups():
    folder = backup_dir()
    items = []
    for name in sorted(os.listdir(folder), reverse=True):
        if NAME_RE.match(name):
            full = os.path.join(folder, name)
            items.append({"name": name, "size_kb": round(os.path.getsize(full) / 1024, 1)})
    return items


def backup_path(name):
    if not NAME_RE.match(name or ""):
        raise ServiceError("Invalid backup name.", 404)
    path = os.path.join(backup_dir(), name)
    if not os.path.exists(path):
        raise ServiceError("Backup not found.", 404)
    return path


def restore_file(backup_file, database_path):
    """Offline restore used by `python run.py --restore <file>` (the app must be stopped)."""
    if not os.path.exists(backup_file):
        raise FileNotFoundError(backup_file)
    conn = sqlite3.connect(backup_file)
    try:
        if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Backup file failed the integrity check.")
        conn.execute("SELECT COUNT(*) FROM stations").fetchone()
    finally:
        conn.close()
    if os.path.exists(database_path):
        shutil.copy2(database_path, database_path + ".before-restore")
    shutil.copy2(backup_file, database_path)
