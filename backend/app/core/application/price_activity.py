"""Resolve public, first-name-only attribution from trusted server records."""
from sqlalchemy import select, func
from app.core.infrastructure.database.models import GameEvent, PriceContributionModel, UserModel

# Older 'price' events don't distinguish first registration from an update.
# Older 'confirmation' audit rows may be same-account idempotent retries.
_ACTIONS = {"product": "registered", "registered": "registered",
            "update": "updated", "correction": "updated", "price": "reported"}


def first_name(name):
    token = (name or "").strip().split(maxsplit=1)
    if not token:
        return None
    value = token[0]
    return value if any(c.isalpha() for c in value) and all(c.isalpha() or c in "-'’" for c in value) else None


async def price_attributions(db, prices):
    """Return only the action and actor's first name, never their email or ID."""
    owned = [price for price in prices if price.user_id]
    if not owned:
        return {}
    names = dict((await db.execute(select(UserModel.id, UserModel.name)
        .where(UserModel.id.in_({p.user_id for p in owned}), UserModel.is_active.is_(True)))).all())
    # A price can have many audit events. Only the last meaningful write matters.
    audit = PriceContributionModel
    ranked = select(audit.price_id, audit.user_id, audit.kind,
        func.row_number().over(partition_by=(audit.price_id, audit.user_id),
            order_by=(audit.created_at.desc(), audit.id.desc())).label("position")
    ).where(audit.price_id.in_([p.id for p in owned]), audit.kind.in_(tuple(_ACTIONS))).subquery()
    actions = {(str(pid), str(uid)): _ACTIONS[kind] for pid, uid, kind in
        (await db.execute(select(ranked.c.price_id, ranked.c.user_id, ranked.c.kind)
                          .where(ranked.c.position == 1))).all()}
    confirmations = {(str(uid), key, created) for uid, key, created in
        (await db.execute(select(GameEvent.user_id, GameEvent.key, GameEvent.created_at)
            .where(GameEvent.kind == "confirmation",
                   GameEvent.key.in_(["price:" + str(p.id) for p in owned])))).all()}
    result = {}
    for p in owned:
        name = first_name(names.get(p.user_id))
        if not name:
            continue
        key = (str(p.id), str(p.user_id))
        action = actions.get(key, "reported")
        if action != "updated" and (str(p.user_id), "price:" + str(p.id), p.created_at) in confirmations:
            action = "confirmed"
        result[str(p.id)] = {"actor_first_name": name, "action": action}
    return result
