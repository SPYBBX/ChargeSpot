"""Notifications shown in the driver's inbox (S14)."""
from ..db import get_db, now, paginate, scalar, to_str


def notify(user_id, kind, title, message, db=None):
    (db or get_db()).execute(
        "INSERT INTO notifications (user_id, kind, title, message, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)",
        (user_id, kind, title, message, to_str(now())),
    )


def unread_count(user_id):
    return scalar("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND is_read = 0", (user_id,)) or 0


def inbox(user_id, page=1, per_page=15):
    return paginate(
        "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC", (user_id,), page, per_page
    )


def mark_all_read(user_id):
    get_db().execute("UPDATE notifications SET is_read = 1 WHERE user_id = ?", (user_id,))
