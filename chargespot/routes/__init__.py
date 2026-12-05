"""Presentation layer (Flask blueprints)."""
from flask import flash, g


def fail(error, prefix=""):
    """Show a ServiceError: a summary at the top of the page and, when the error belongs to a
    form field, an inline message next to that field (see field_error() in templates)."""
    flash(prefix + error.message, "error")
    if getattr(error, "field", None):
        g.form_errors = {error.field: error.message}
