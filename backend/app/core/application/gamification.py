"""Server-side XP ledger. Business week is Monday 00:00 Brasília (UTC-03)."""
from datetime import datetime, timedelta
from sqlalchemy import select, func
from app.core.infrastructure.database.models import GameEvent, UserModel

REWARDS = {"price": 10, "confirmation": 5, "product": 25, "store": 30}
MISSIONS = (("explorer", "price", 5, 50), ("confirm", "confirmation", 3, 30), ("discover", "product", 2, 100))
DAILY_CAP = 150

def bounds(now):
    local = now - timedelta(hours=3)
    day = local.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(hours=3)
    week = day - timedelta(days=local.weekday())
    return day, week

async def lock_user(db, user_id):
    return (await db.execute(select(UserModel).where(UserModel.id == user_id)
        .with_for_update().execution_options(populate_existing=True))).scalar_one()

async def counts(db, user_id, week):
    rows = (await db.execute(select(GameEvent.kind, func.count()).where(
        GameEvent.user_id == user_id, GameEvent.created_at >= week,
        GameEvent.created_at < week + timedelta(days=7)).group_by(GameEvent.kind))).all()
    return dict(rows)

async def award(db, user, key, kind, now, helped=None):
    # Caller holds the user row lock. A stable key prevents replays.
    if await db.get(GameEvent, (user.id, key)):
        return
    day, week = bounds(now)
    earned = await db.scalar(select(func.coalesce(func.sum(GameEvent.xp), 0)).where(
        GameEvent.user_id == user.id, GameEvent.created_at >= day,
        GameEvent.created_at < day + timedelta(days=1), GameEvent.kind.in_(tuple(REWARDS))))
    xp = max(0, min(REWARDS[kind], DAILY_CAP - int(earned)))
    db.add(GameEvent(user_id=user.id, key=key, kind=kind, xp=xp, created_at=now, helped_user_id=helped))
    user.xp += xp
    await db.flush()
    current = await counts(db, user.id, week)
    for mission, target_kind, target, bonus in MISSIONS:
        mission_key = f"mission:{week.date()}:{mission}"
        progress = current.get(target_kind, 0) + (current.get("product", 0) if target_kind == "price" else 0)
        if progress >= target and not await db.get(GameEvent, (user.id, mission_key)):
            db.add(GameEvent(user_id=user.id, key=mission_key, kind="mission", xp=bonus, created_at=now))
            user.xp += bonus
    user.level = user.xp // 50 + 1
