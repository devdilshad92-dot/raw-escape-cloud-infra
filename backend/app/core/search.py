"""Helpers for case-insensitive text search."""


def like_pattern(value: str) -> str:
    """Build a contains-pattern that treats typed `%` and `_` as plain characters.

    Use with `.ilike(pattern, escape="\\\\")`.
    """
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
