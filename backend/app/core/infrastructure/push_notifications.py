"""Opt-in Expo push notification worker. No push call blocks a price write."""
import asyncio
import logging
from datetime import datetime, timedelta
import httpx
from sqlalchemy import select, delete, func, or_
from app.config import settings
from app.core.infrastructure.database.session import AsyncSessionLocal
from app.core.infrastructure.database.models import (
    AuthSessionModel, GameEvent, GameWatch, PushSubscription, PushTicket, PushWatchState, UserModel,
)
from app.core.application.gamification import bounds

logger = logging.getLogger("taquanto.push")
SEND_URL = "https://exp.host/--/api/v2/push/send"
RECEIPT_URL = "https://exp.host/--/api/v2/push/getReceipts"

def headers():
    result = {"Accept": "application/json", "Content-Type": "application/json"}
    if settings.expo_push_access_token:
        result["Authorization"] = "Bearer " + settings.expo_push_access_token
    return result

async def active_subscription(db, token, sid):
    return (await db.execute(select(PushSubscription).join(AuthSessionModel,
        AuthSessionModel.id == PushSubscription.session_id).join(UserModel, UserModel.id == PushSubscription.user_id)
        .where(PushSubscription.token == token, PushSubscription.session_id == sid,
               AuthSessionModel.user_id == PushSubscription.user_id, AuthSessionModel.revoked.is_(False),
               UserModel.is_active.is_(True)))).scalar_one_or_none()

async def disable_token(db, token, sid):
    # Old tickets must not disable a token reassigned to a newer session.
    await db.execute(delete(PushWatchState).where(PushWatchState.token == token,
        PushWatchState.token.in_(select(PushSubscription.token).where(PushSubscription.token == token, PushSubscription.session_id == sid))))
    await db.execute(delete(PushSubscription).where(PushSubscription.token == token, PushSubscription.session_id == sid))

async def send_push(token, sid, title, body):
    if not settings.push_notifications_enabled:
        return False
    # Recheck the signed-in session immediately before dispatch; payload is generic on lock screen.
    async with AsyncSessionLocal() as db:
        sub = await active_subscription(db, token, sid)
        if not sub or (title == 'Preço caiu!' and not sub.price_alerts) or (title == 'Missão concluída!' and not sub.mission_alerts):
            return False
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
            response = await client.post(SEND_URL, headers=headers(), json={
                "to": token, "title": title, "body": body, "channelId": "community",
                "data": {"screen": "rewards"}, "ttl": 3600, "priority": "normal",
            })
            response.raise_for_status()
            ticket = response.json().get("data", {})
        if not isinstance(ticket, dict):
            return False
        async with AsyncSessionLocal() as db:
            if ticket.get("status") == "ok" and isinstance(ticket.get("id"), str):
                db.add(PushTicket(id=ticket["id"], token=token, session_id=sid, created_at=datetime.utcnow()))
                await db.commit()
                return True
            if ticket.get("details", {}).get("error") == "DeviceNotRegistered":
                await disable_token(db, token, sid)
                await db.commit()
        return False
    except (httpx.HTTPError, ValueError, TypeError):
        # Never log tokens, request bodies or upstream error details. Ambiguous delivery is not retried.
        logger.warning("Push request failed; no automatic retry")
        return False

async def check_receipts():
    now = datetime.utcnow()
    async with AsyncSessionLocal() as db:
        await db.execute(delete(PushTicket).where(PushTicket.created_at < now - timedelta(hours=24)))
        tickets = (await db.execute(select(PushTicket).where(
            PushTicket.created_at <= now - timedelta(minutes=15)).limit(100))).scalars().all()
        await db.commit()
    if not tickets:
        return
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
            response = await client.post(RECEIPT_URL, headers=headers(), json={"ids": [t.id for t in tickets]})
            response.raise_for_status()
            receipts = response.json().get("data", {})
        async with AsyncSessionLocal() as db:
            for ticket in tickets:
                receipt = receipts.get(ticket.id)
                if not receipt:
                    continue
                if receipt.get("details", {}).get("error") == "DeviceNotRegistered":
                    await disable_token(db, ticket.token, ticket.session_id)
                await db.execute(delete(PushTicket).where(PushTicket.id == ticket.id))
            await db.commit()
    except (httpx.HTTPError, ValueError, TypeError):
        logger.warning("Push receipt check failed")

async def claim_alerts(db, sub, now):
    """Claim at most one price digest and one mission digest per Brasília day."""
    from app.core.presentation.routers.game import latest
    day, _ = bounds(now)
    day_key = (day - timedelta(hours=3)).date().isoformat()
    messages = []
    if sub.price_alerts and sub.last_price_day != day_key:
        watches = (await db.execute(select(GameWatch).where(GameWatch.user_id == sub.user_id))).scalars().all()
        current = await latest(db, [w.barcode for w in watches]) if watches else {}
        dropped = 0
        for watch in watches:
            row = current.get(watch.barcode)
            if row is None:
                continue
            state = await db.get(PushWatchState, (sub.token, watch.barcode))
            threshold = min(watch.baseline, state.notified_price) if state else watch.baseline
            if round(row.price * 100) < round(threshold * 100):
                if state:
                    state.notified_price = row.price
                else:
                    db.add(PushWatchState(token=sub.token, barcode=watch.barcode, notified_price=row.price))
                dropped += 1
        if dropped:
            sub.last_price_day = day_key
            messages.append(("Preço caiu!", "Há uma nova queda de preço nos teus produtos acompanhados. Confira no TáQuanto?."))
    if sub.mission_alerts and sub.last_mission_day != day_key:
        # Only missions completed after consent; no retroactive notifications.
        since = max(now - timedelta(days=2), sub.registered_at, sub.last_mission_at or sub.registered_at)
        event = await db.scalar(select(GameEvent.key).where(GameEvent.user_id == sub.user_id,
            GameEvent.kind == "mission", GameEvent.created_at > since, GameEvent.created_at <= now).limit(1))
        if event:
            sub.last_mission_day = day_key
            sub.last_mission_at = now
            messages.append(("Missão concluída!", "Teus pontos e conquistas estão atualizados."))
    sub.last_checked_at = now
    return messages

async def process_once():
    now = datetime.utcnow()
    # Quiet hours in Brasília. Manual test is exempt.
    if not 8 <= (now - timedelta(hours=3)).hour < 21:
        await check_receipts()
        return
    async with AsyncSessionLocal() as db:
        # Purge revoked/inactive subscriptions without sending. Explicit delete child rows for SQLite too.
        stale = select(PushSubscription.token).outerjoin(AuthSessionModel, AuthSessionModel.id == PushSubscription.session_id).outerjoin(
            UserModel, UserModel.id == PushSubscription.user_id).where(or_(AuthSessionModel.id.is_(None),
            AuthSessionModel.revoked.is_(True), UserModel.is_active.is_(False), UserModel.id.is_(None)))
        await db.execute(delete(PushWatchState).where(PushWatchState.token.in_(stale)))
        await db.execute(delete(PushSubscription).where(PushSubscription.token.in_(stale)))
        tokens = (await db.execute(select(PushSubscription.token).where(or_(
            PushSubscription.price_alerts.is_(True), PushSubscription.mission_alerts.is_(True)))
            .order_by(PushSubscription.last_checked_at).limit(100))).scalars().all()
        await db.commit()
    for token in tokens:
        async with AsyncSessionLocal() as db:
            sub = (await db.execute(select(PushSubscription).where(PushSubscription.token == token)
                .with_for_update(skip_locked=True))).scalar_one_or_none()
            if sub is None:
                continue
            sid = sub.session_id
            messages = await claim_alerts(db, sub, now)
            # Persist before network dispatch to prevent duplicates across restarts/workers.
            await db.commit()
        for title, body in messages:
            await send_push(token, sid, title, body)
    await check_receipts()

async def push_loop():
    while True:
        try:
            await process_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Push worker cycle failed")
        await asyncio.sleep(max(60, settings.push_poll_seconds))
