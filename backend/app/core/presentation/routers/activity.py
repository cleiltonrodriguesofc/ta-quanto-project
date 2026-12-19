"""Authenticated foreground presence. No GPS, device ID, or event payloads."""
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, Response
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.database.models import UserPresenceModel, UserModel
from app.core.infrastructure.database.session import get_db

router = APIRouter(prefix="/api/v1/activity", tags=["activity"])


@router.post("/heartbeat", status_code=204)
async def heartbeat(user: UserModel = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    stmt = insert(UserPresenceModel).values(user_id=user.id, last_seen_at=now)
    stmt = stmt.on_conflict_do_update(
        index_elements=[UserPresenceModel.user_id],
        set_={"last_seen_at": now},
        # Coalesce excessive calls; one row per user, updated at most once per minute.
        where=UserPresenceModel.last_seen_at <= now - timedelta(minutes=1),
    )
    await db.execute(stmt)
    await db.commit()
    return Response(status_code=204)
