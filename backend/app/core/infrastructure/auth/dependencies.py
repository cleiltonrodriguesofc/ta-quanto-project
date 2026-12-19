"""
FastAPI dependency: extrai e valida o Bearer token da requisição.
Injetada nos routers com `Depends(get_current_user)`.
"""
from datetime import timezone
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import UserModel, AuthAccountState, AuthSessionModel
from app.core.infrastructure.auth.jwt_service import decode_token

bearer_scheme = HTTPBearer()
optional_bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> UserModel:
    token = credentials.credentials
    payload = decode_token(token)

    if not payload or payload.get("type") != "access":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido ou expirado",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id: str = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token malformado")

    result = await db.execute(select(UserModel).where(UserModel.id == user_id, UserModel.is_active == True))
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuário não encontrado")

    session_id = payload.get("sid")
    session = await db.get(AuthSessionModel, session_id) if session_id else None
    if not session or session.revoked or session.user_id != user.id:
        raise HTTPException(status_code=401, detail="Sessão encerrada. Entre novamente.")
    state = await db.get(AuthAccountState, user.id)
    if state and state.password_changed_at:
        cutoff = state.password_changed_at.replace(tzinfo=timezone.utc).timestamp()
        if not isinstance(payload.get("iat"), (int, float)) or payload["iat"] < cutoff:
            raise HTTPException(status_code=401, detail="Sessão encerrada. Entre novamente.")
    return user


async def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(optional_bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> UserModel | None:
    if credentials is None:
        return None
    try:
        return await get_current_user(credentials, db)
    except HTTPException as exc:
        if exc.status_code == 401:
            return None
        raise
