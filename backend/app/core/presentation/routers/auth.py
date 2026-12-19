"""Authentication, email verification and password recovery."""
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import (
    UserModel, RefreshTokenModel, AuthAccountState, AuthEmailChallenge, AuthSessionModel,
)
from app.core.infrastructure.auth.jwt_service import (
    hash_password, verify_password, create_access_token, create_refresh_token, decode_token,
)
from app.core.infrastructure.auth.email_service import email_configured, send_account_code
from app.core.infrastructure.auth.rate_limit import limit_auth

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
POLICY_VERSION = "pilot-2026-12-19"


def now_utc() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def normalize_email(email: str) -> str:
    return email.strip().lower()


def validate_password(password: str) -> str:
    if len(password) < 8 or len(password.encode("utf-8")) > 72:
        raise ValueError("A senha deve ter pelo menos 8 caracteres e no máximo 72 bytes.")
    return password


class EmailRequest(BaseModel):
    email: EmailStr


class RegisterRequest(EmailRequest):
    name: str = Field(min_length=1, max_length=255)
    password: str
    accepted_policy: bool = False

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Informe seu nome.")
        return value.strip()

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return validate_password(value)


class LoginRequest(EmailRequest):
    password: str = Field(max_length=255)


class TokenResponse(BaseModel):
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str = "bearer"
    verification_required: bool = False


class RefreshRequest(BaseModel):
    refresh_token: str = Field(max_length=4096)


class CodeRequest(EmailRequest):
    code: str = Field(pattern=r"^\d{8}$")


class VerifyRequest(CodeRequest):
    password: str = Field(max_length=255)


class ResetRequest(CodeRequest):
    password: str

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return validate_password(value)


def require_email() -> None:
    if not email_configured():
        raise HTTPException(503, "Envio de e-mail indisponível no momento.")


async def find_user(db: AsyncSession, email: str, lock: bool = False) -> UserModel | None:
    query = select(UserModel).where(func.lower(UserModel.email) == email)
    if lock:
        query = query.with_for_update()
    result = (await db.execute(query)).scalars().all()
    # Never choose arbitrarily when historical records differ only by case.
    return result[0] if len(result) == 1 else None


def refresh_digest(token: str) -> str:
    # Refresh tokens are random, high-entropy JWTs. Keep only a digest at rest.
    return "sha256:" + hashlib.sha256(token.encode()).hexdigest()


async def issue_tokens(db: AsyncSession, user: UserModel, session_id: str | None = None) -> TokenResponse:
    if session_id is None:
        session = AuthSessionModel(user_id=user.id)
        db.add(session)
        await db.flush()
        session_id = session.id
    access = create_access_token(user.id, session_id)
    refresh, expires = create_refresh_token(user.id, session_id)
    db.add(RefreshTokenModel(user_id=user.id, token=refresh_digest(refresh), expires_at=expires))
    await db.commit()
    return TokenResponse(access_token=access, refresh_token=refresh)


def code_digest(user_id: str, purpose: str, code: str) -> str:
    msg = f"taquanto-account-code:{user_id}:{purpose}:{code}".encode()
    return hmac.new(settings.jwt_secret_key.encode(), msg, hashlib.sha256).hexdigest()


async def queue_code(db: AsyncSession, user: UserModel, purpose: str,
                     background: BackgroundTasks) -> None:
    now = now_utc()
    challenge = await db.get(AuthEmailChallenge, (user.id, purpose), with_for_update=True)
    if challenge and now - challenge.sent_at < timedelta(seconds=60):
        return
    code = f"{secrets.randbelow(100_000_000):08d}"
    if not challenge:
        challenge = AuthEmailChallenge(user_id=user.id, purpose=purpose)
        db.add(challenge)
    challenge.digest = code_digest(user.id, purpose, code)
    challenge.sent_at = now
    challenge.expires_at = now + timedelta(minutes=15)
    challenge.attempts = 0
    await db.commit()
    background.add_task(send_account_code, user.email, purpose, code)


async def consume_code(db: AsyncSession, user: UserModel, purpose: str, code: str) -> None:
    challenge = await db.get(AuthEmailChallenge, (user.id, purpose), with_for_update=True)
    if not challenge or challenge.expires_at <= now_utc() or challenge.attempts >= 5:
        raise HTTPException(400, "Código inválido ou expirado. Solicite outro.")
    if not hmac.compare_digest(challenge.digest, code_digest(user.id, purpose, code)):
        challenge.attempts += 1
        await db.commit()
        raise HTTPException(400, "Código inválido ou expirado. Solicite outro se necessário.")
    await db.delete(challenge)


def password_matches(password: str, hashed: str) -> bool:
    if len(password.encode("utf-8")) > 72:
        return False
    try:
        return verify_password(password, hashed)
    except ValueError:
        return False


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(body: RegisterRequest, request: Request, background: BackgroundTasks,
                   db: AsyncSession = Depends(get_db)):
    email = normalize_email(body.email)
    limit_auth(request, "register", email, 5)
    if settings.auth_require_policy_acceptance and not body.accepted_policy:
        raise HTTPException(400, "Aceite os termos de uso e leia a política de privacidade.")
    if settings.auth_require_email_verification:
        require_email()
    exists = await db.execute(select(UserModel.id).where(func.lower(UserModel.email) == email).limit(1))
    if exists.scalar_one_or_none():
        raise HTTPException(409, "E-mail já cadastrado")
    user = UserModel(email=email, name=body.name, hashed_password=hash_password(body.password),
                     is_active=not settings.auth_require_email_verification)
    db.add(user)
    try:
        await db.flush()
        state = AuthAccountState(
            user_id=user.id, pending_verification=settings.auth_require_email_verification,
            policy_version=POLICY_VERSION if body.accepted_policy else None,
            policy_accepted_at=now_utc() if body.accepted_policy else None,
        )
        db.add(state)
        if settings.auth_require_email_verification:
            await queue_code(db, user, "verify", background)
            return TokenResponse(verification_required=True)
        return await issue_tokens(db, user)
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "E-mail já cadastrado")


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, request: Request, db: AsyncSession = Depends(get_db)):
    email = normalize_email(body.email)
    limit_auth(request, "login", email)
    user = await find_user(db, email, lock=True)
    if not user or not password_matches(body.password, user.hashed_password):
        raise HTTPException(401, "Credenciais inválidas")
    if not user.is_active:
        state = await db.get(AuthAccountState, user.id)
        if state and state.pending_verification:
            return TokenResponse(verification_required=True)
        raise HTTPException(401, "Credenciais inválidas")
    return await issue_tokens(db, user)


@router.post("/resend-verification", status_code=202)
async def resend_verification(body: EmailRequest, request: Request, background: BackgroundTasks,
                              db: AsyncSession = Depends(get_db)):
    require_email()
    email = normalize_email(body.email)
    limit_auth(request, "resend", email, 5, 3600)
    user = await find_user(db, email, lock=True)
    if user:
        state = await db.get(AuthAccountState, user.id)
        if state and state.pending_verification and not user.is_active:
            await queue_code(db, user, "verify", background)
    return {"message": "Se houver um cadastro pendente, enviaremos um código."}


@router.post("/verify-email", response_model=TokenResponse)
async def verify_email(body: VerifyRequest, request: Request, db: AsyncSession = Depends(get_db)):
    email = normalize_email(body.email)
    limit_auth(request, "verify", email, 10)
    user = await find_user(db, email, lock=True)
    state = await db.get(AuthAccountState, user.id) if user else None
    if not user or not state or not state.pending_verification or user.is_active:
        raise HTTPException(400, "Código ou cadastro inválido.")
    if not password_matches(body.password, user.hashed_password):
        raise HTTPException(400, "Código ou senha inválida.")
    await consume_code(db, user, "verify", body.code)
    state.pending_verification = False
    state.email_verified_at = now_utc()
    user.is_active = True
    return await issue_tokens(db, user)


@router.post("/forgot-password", status_code=202)
async def forgot_password(body: EmailRequest, request: Request, background: BackgroundTasks,
                          db: AsyncSession = Depends(get_db)):
    require_email()
    email = normalize_email(body.email)
    limit_auth(request, "forgot", email, 5, 3600)
    user = await find_user(db, email, lock=True)
    if user and user.is_active:
        await queue_code(db, user, "reset", background)
    return {"message": "Se houver uma conta ativa, enviaremos um código."}


@router.post("/reset-password", status_code=204)
async def reset_password(body: ResetRequest, request: Request, db: AsyncSession = Depends(get_db)):
    email = normalize_email(body.email)
    limit_auth(request, "reset", email, 10)
    user = await find_user(db, email, lock=True)
    if not user or not user.is_active:
        raise HTTPException(400, "Código inválido ou expirado.")
    await consume_code(db, user, "reset", body.code)
    user.hashed_password = hash_password(body.password)
    state = await db.get(AuthAccountState, user.id)
    if not state:
        state = AuthAccountState(user_id=user.id)
        db.add(state)
    state.password_changed_at = now_utc()
    state.email_verified_at = state.email_verified_at or state.password_changed_at
    await db.execute(update(RefreshTokenModel).where(RefreshTokenModel.user_id == user.id)
                     .values(revoked=True))
    await db.execute(update(AuthSessionModel).where(AuthSessionModel.user_id == user.id).values(revoked=True))
    await db.commit()


@router.post("/refresh", response_model=TokenResponse)
async def refresh(body: RefreshRequest, db: AsyncSession = Depends(get_db)):
    payload = decode_token(body.refresh_token)
    if not payload or payload.get("type") != "refresh":
        raise HTTPException(401, "Refresh token inválido")
    user = await db.get(UserModel, payload["sub"], with_for_update=True)
    if not user or not user.is_active:
        raise HTTPException(401, "Usuário não encontrado")
    session_id = payload.get("sid")
    if session_id:
        session = await db.get(AuthSessionModel, session_id, with_for_update=True)
        if not session or session.revoked or session.user_id != user.id:
            raise HTTPException(401, "Sessão revogada")
    result = await db.execute(select(RefreshTokenModel).where(
        RefreshTokenModel.token.in_((refresh_digest(body.refresh_token), body.refresh_token)),
        RefreshTokenModel.user_id == user.id,
        RefreshTokenModel.revoked == False,
        RefreshTokenModel.expires_at > now_utc(),
    ).with_for_update())
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(401, "Refresh token expirado ou revogado")
    record.revoked = True
    record.token = refresh_digest(body.refresh_token)  # Upgrade legacy records when used.
    return await issue_tokens(db, user, session_id)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(body: RefreshRequest, db: AsyncSession = Depends(get_db)):
    payload = decode_token(body.refresh_token)
    if not payload or payload.get("type") != "refresh":
        return
    user = await db.get(UserModel, payload["sub"], with_for_update=True)
    if not user:
        return
    session_id = payload.get("sid")
    session = await db.get(AuthSessionModel, session_id, with_for_update=True) if session_id else None
    result = await db.execute(select(RefreshTokenModel).where(
        RefreshTokenModel.user_id == user.id,
        RefreshTokenModel.token.in_((refresh_digest(body.refresh_token), body.refresh_token)),
    ).with_for_update())
    record = result.scalar_one_or_none()
    if record:
        record.revoked = True
        record.token = refresh_digest(body.refresh_token)
        if session and session.user_id == user.id:
            session.revoked = True
        await db.commit()
