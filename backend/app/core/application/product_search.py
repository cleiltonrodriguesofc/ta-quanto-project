"""Accent- and case-insensitive catalogue search, without a database extension."""
import unicodedata

from sqlalchemy import func, or_

_ACCENTS = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç"
_ASCII = "".join(unicodedata.normalize("NFD", c)[0] for c in _ACCENTS)


def search_key(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", value.strip().lower())
                   if unicodedata.category(c) != "Mn")


def folded(column, dialect: str):
    value = func.coalesce(column, "")
    if dialect == "postgresql":
        value = func.translate(value, _ACCENTS, _ASCII)
    else:
        # SQLite's lower() only folds ASCII, so both cases are translated first.
        for source, target in zip(_ACCENTS, _ASCII):
            value = func.replace(value, source, target)
    return func.lower(func.trim(value))


def matching_products(term: str, dialect: str, *columns):
    pattern = "%" + search_key(term).replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
    return or_(*(folded(column, dialect).like(pattern, escape="!") for column in columns))
