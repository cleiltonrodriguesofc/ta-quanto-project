"""Authenticated community rewards, voluntary visibility, price watches and private circles."""
from datetime import datetime, timedelta
import secrets
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, func, delete
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import GameEvent, GamePreferences, GameWatch, GameView, PriceModel, UserModel, PushSubscription, PushWatchState
from app.core.application.gamification import bounds, counts, lock_user, MISSIONS, DAILY_CAP

router = APIRouter(prefix="/api/v1/game", tags=["community"])

class PreferencesBody(BaseModel):
    ranking: bool
    count_views: bool

class BarcodeBody(BaseModel):
    barcode: str = Field(min_length=1, max_length=100)

class RoomBody(BaseModel):
    code: str | None = Field(default=None, max_length=24)

async def prefs(db, user_id):
    row = await db.get(GamePreferences, user_id)
    if not row:
        row = GamePreferences(user_id=user_id, alias="Colaborador " + secrets.token_hex(4).upper(), ranking=False, count_views=False)
        db.add(row)
        await db.flush()
    return row

async def latest(db, barcodes):
    # Most recent report per product/store; stale quotes never trigger alerts.
    ranked = select(PriceModel.barcode, PriceModel.product_name, PriceModel.price, PriceModel.supermarket,
        func.row_number().over(partition_by=(PriceModel.barcode, func.lower(func.trim(PriceModel.supermarket))),
            order_by=(PriceModel.created_at.desc(), PriceModel.id.desc())).label("pos")).where(
            PriceModel.barcode.in_(barcodes), PriceModel.created_at >= datetime.utcnow() - timedelta(days=7)).subquery()
    rows = (await db.execute(select(ranked).where(ranked.c.pos == 1, ranked.c.price > 0)
        .order_by(ranked.c.price, ranked.c.supermarket))).all()
    result = {}
    for row in rows:
        result.setdefault(row.barcode, row)
    return result

@router.get("/me")
async def summary(db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    now = datetime.utcnow()
    day, week = bounds(now)
    cutoff = (day - timedelta(days=29)).date().isoformat()
    p = await db.get(GamePreferences, user.id)
    tally = await counts(db, user.id, week)
    weekly = int(await db.scalar(select(func.coalesce(func.sum(GameEvent.xp), 0)).where(
        GameEvent.user_id == user.id, GameEvent.created_at >= week, GameEvent.created_at < week + timedelta(days=7))))
    ranks = []
    if p and p.ranking:
        scores = (await db.execute(select(GamePreferences.alias, GameEvent.user_id, func.sum(GameEvent.xp).label("xp"))
            .join(GamePreferences, GamePreferences.user_id == GameEvent.user_id)
            .join(UserModel, UserModel.id == GameEvent.user_id)
            .where(GamePreferences.ranking.is_(True), UserModel.is_active.is_(True), GameEvent.created_at >= week,
                   GameEvent.created_at < week + timedelta(days=7))
            .group_by(GamePreferences.alias, GameEvent.user_id).having(func.sum(GameEvent.xp) > 0)
            .order_by(func.sum(GameEvent.xp).desc(), GamePreferences.alias).limit(20))).all()
        ranks = [{"alias": r.alias, "xp": r.xp, "me": r.user_id == user.id} for r in scores]
    totals = dict((await db.execute(select(GameEvent.kind, func.count()).where(
        GameEvent.user_id == user.id).group_by(GameEvent.kind))).all())
    helped = int(await db.scalar(select(func.count()).select_from(GameEvent).where(
        GameEvent.helped_user_id == user.id, GameEvent.kind == "confirmation")))
    views = int(await db.scalar(select(func.count()).select_from(GameView).where(
        GameView.author_id == user.id, GameView.day >= cutoff)))
    watches = (await db.execute(select(GameWatch).where(GameWatch.user_id == user.id).order_by(GameWatch.name))).scalars().all()
    current = await latest(db, [w.barcode for w in watches]) if watches else {}
    room = None
    if p and p.room:
        ids = select(GamePreferences.user_id).where(GamePreferences.room == p.room)
        members = int(await db.scalar(select(func.count()).select_from(GamePreferences).where(GamePreferences.room == p.room)))
        progress = int(await db.scalar(select(func.count()).select_from(GameEvent).where(
            GameEvent.user_id.in_(ids), GameEvent.created_at >= week, GameEvent.created_at < week + timedelta(days=7),
            GameEvent.kind.in_(("price","product","confirmation")))))
        room = {"code": p.room, "members": members, "progress": progress, "goal": 20}
    return {"user_id": str(user.id), "xp": user.xp, "level": user.xp // 50 + 1, "weekly_xp": weekly,
        "week_ends_at": (week + timedelta(days=7)).isoformat() + "Z", "ranking": bool(p and p.ranking),
        "count_views": bool(p and p.count_views), "alias": p.alias if p else None, "leaders": ranks,
        "missions": [{"key": key, "progress": tally.get(kind, 0) + (tally.get("product", 0) if kind == "price" else 0),
                      "goal": goal, "bonus": bonus} for key, kind, goal, bonus in MISSIONS],
        "impact": {"products": totals.get("product", 0), "stores": totals.get("store", 0),
                   "prices": totals.get("price", 0) + totals.get("product", 0) + totals.get("confirmation", 0),
                   "confirmations_received": helped, "views_30d": views},
        "room": room, "watches": [{"barcode": w.barcode, "name": w.name, "baseline": w.baseline,
            "current": current[w.barcode].price if w.barcode in current else None,
            "store": current[w.barcode].supermarket if w.barcode in current else None} for w in watches]}

@router.put("/preferences")
async def preferences(body: PreferencesBody, db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    user = await lock_user(db, user.id)
    p = await prefs(db, user.id)
    p.ranking, p.count_views = body.ranking, body.count_views
    if not p.count_views:
        await db.execute(delete(GameView).where(GameView.viewer_id == user.id))
    await db.commit()
    return {"ok": True}

@router.post("/view")
async def record_view(body: BarcodeBody, db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    p = await db.get(GamePreferences, user.id)
    if not p or not p.count_views:
        return {"ok": True}
    user = await lock_user(db, user.id)
    await db.refresh(p)
    if not p.count_views:
        return {"ok": True}
    day, _ = bounds(datetime.utcnow())
    day_key = (day - timedelta(hours=3)).date().isoformat()
    cutoff = (day - timedelta(hours=3, days=29)).date().isoformat()
    await db.execute(delete(GameView).where(GameView.day < cutoff))
    # Attribute only the most recent quoted prices per store. Exclude the viewer.
    ranked = select(PriceModel.user_id, func.row_number().over(
        partition_by=func.lower(func.trim(PriceModel.supermarket)),
        order_by=(PriceModel.created_at.desc(), PriceModel.id.desc())).label("pos")).where(
        PriceModel.barcode == body.barcode, PriceModel.created_at >= datetime.utcnow() - timedelta(days=7)).subquery()
    authors = (await db.execute(select(ranked.c.user_id).where(ranked.c.pos == 1,
        ranked.c.user_id.is_not(None), ranked.c.user_id != user.id).distinct().limit(20))).scalars().all()
    for author in authors:
        key = (user.id, author, body.barcode, day_key)
        if not await db.get(GameView, key):
            db.add(GameView(viewer_id=user.id, author_id=author, barcode=body.barcode, day=day_key))
    await db.commit()
    return {"ok": True}

@router.post("/watch")
async def watch(body: BarcodeBody, db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    user = await lock_user(db, user.id)
    if await db.get(GameWatch, (user.id, body.barcode)):
        return {"ok": True}
    if int(await db.scalar(select(func.count()).select_from(GameWatch).where(GameWatch.user_id == user.id))) >= 20:
        raise HTTPException(409, "Limite de 20 produtos acompanhados")
    current = (await latest(db, [body.barcode])).get(body.barcode)
    if not current:
        raise HTTPException(404, "Sem preço recente para acompanhar")
    db.add(GameWatch(user_id=user.id, barcode=body.barcode, baseline=current.price, name=current.product_name))
    await db.commit()
    return {"ok": True}

@router.delete("/watch/{barcode}")
async def unwatch(barcode: str, db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    await lock_user(db, user.id)
    await db.execute(delete(PushWatchState).where(PushWatchState.barcode == barcode, PushWatchState.token.in_(select(PushSubscription.token).where(PushSubscription.user_id == user.id))))
    await db.execute(delete(GameWatch).where(GameWatch.user_id == user.id, GameWatch.barcode == barcode))
    await db.commit()
    return {"ok": True}

@router.post("/room")
async def join_room(body: RoomBody, db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    user = await lock_user(db, user.id)
    p = await prefs(db, user.id)
    if body.code:
        code = body.code.strip()
        if not await db.scalar(select(GamePreferences.user_id).where(GamePreferences.room == code).limit(1)):
            raise HTTPException(404, "Convite inválido ou grupo encerrado")
        p.room = code
    elif not p.room:
        p.room = secrets.token_urlsafe(16)
    await db.commit()
    return {"code": p.room}

@router.delete("/room")
async def leave_room(db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    user = await lock_user(db, user.id)
    p = await db.get(GamePreferences, user.id)
    if p:
        p.room = None
        await db.commit()
    return {"ok": True}
