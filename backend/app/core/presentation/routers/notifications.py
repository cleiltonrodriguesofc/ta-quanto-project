"""Explicit opt-in per signed-in device session; never expose registration tokens."""
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
from sqlalchemy import select, delete, text
from sqlalchemy.ext.asyncio import AsyncSession
from app.config import settings
from app.core.infrastructure.auth.dependencies import get_current_user, bearer_scheme
from app.core.infrastructure.auth.jwt_service import decode_token
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import PushSubscription, PushWatchState, UserModel
from app.core.application.gamification import lock_user
from app.core.infrastructure import push_notifications as push

router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"])

class RegisterPush(BaseModel):
    token: str = Field(min_length=20, max_length=255, pattern=r"^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]{10,200}\]$")
    price_alerts: bool
    mission_alerts: bool
    expected_user_id: str

def session_id(credentials):
    data = decode_token(credentials.credentials)
    if not data or not data.get("sid"):
        raise HTTPException(401, "Sessão inválida")
    return str(data["sid"])

@router.get("/me")
async def status(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme), db: AsyncSession = Depends(get_db),
                 user: UserModel = Depends(get_current_user)):
    sid = session_id(credentials)
    row = (await db.execute(select(PushSubscription).where(PushSubscription.session_id == sid,
        PushSubscription.user_id == user.id).limit(1))).scalar_one_or_none()
    return {"available": settings.push_notifications_enabled, "price_alerts": bool(row and row.price_alerts),
            "mission_alerts": bool(row and row.mission_alerts), "user_id": str(user.id)}

@router.put("/me")
async def register(body: RegisterPush, credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
                   db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    if body.expected_user_id != str(user.id):
        raise HTTPException(409, "Conta alterada")
    if not settings.push_notifications_enabled:
        raise HTTPException(503, "Notificações ainda não configuradas no servidor")
    if not (body.price_alerts or body.mission_alerts):
        raise HTTPException(422, "Selecione pelo menos uma categoria ou desative")
    sid = session_id(credentials)
    user = await lock_user(db, user.id)
    if db.get_bind().dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": body.token})
    others = select(PushSubscription.token).where(PushSubscription.session_id == sid, PushSubscription.token != body.token)
    await db.execute(delete(PushWatchState).where(PushWatchState.token.in_(others)))
    await db.execute(delete(PushSubscription).where(PushSubscription.token.in_(others)))
    row = await db.get(PushSubscription, body.token)
    now = datetime.utcnow()
    if row and row.session_id != sid:
        await db.execute(delete(PushWatchState).where(PushWatchState.token == body.token))
        row.user_id, row.session_id = user.id, sid
        row.registered_at = now
        row.last_price_day = row.last_mission_day = None
        row.last_mission_at = None
    elif row is None:
        row = PushSubscription(token=body.token, user_id=user.id, session_id=sid, registered_at=now, last_checked_at=now)
        db.add(row)
    elif not row.mission_alerts and body.mission_alerts:
        row.registered_at = now
    row.price_alerts, row.mission_alerts = body.price_alerts, body.mission_alerts
    await db.commit()
    return {"ok": True}

@router.delete("/me")
async def disable(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme), db: AsyncSession = Depends(get_db),
                  user: UserModel = Depends(get_current_user)):
    sid = session_id(credentials)
    await lock_user(db, user.id)
    tokens = select(PushSubscription.token).where(PushSubscription.session_id == sid, PushSubscription.user_id == user.id)
    await db.execute(delete(PushWatchState).where(PushWatchState.token.in_(tokens)))
    await db.execute(delete(PushSubscription).where(PushSubscription.token.in_(tokens)))
    await db.commit()
    return {"ok": True}

@router.post("/test")
async def test_push(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme), db: AsyncSession = Depends(get_db),
                    user: UserModel = Depends(get_current_user)):
    if not settings.push_notifications_enabled:
        raise HTTPException(503, "Notificações indisponíveis")
    sid = session_id(credentials)
    row = (await db.execute(select(PushSubscription).where(PushSubscription.session_id == sid,
        PushSubscription.user_id == user.id).with_for_update().limit(1))).scalar_one_or_none()
    if not row:
        raise HTTPException(409, "Ative as notificações neste aparelho primeiro")
    now = datetime.utcnow()
    if row.last_test_at and now - row.last_test_at < timedelta(minutes=5):
        raise HTTPException(429, "Aguarde cinco minutos antes de enviar outro teste")
    row.last_test_at = now
    token = row.token
    await db.commit()
    if not await push.send_push(token, sid, "TáQuanto? — teste", "As notificações deste aparelho estão configuradas."):
        raise HTTPException(503, "Expo não aceitou o envio. Confira a configuração.")
    return {"accepted": True}
